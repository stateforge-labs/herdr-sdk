import {
  AGENT_MAIL_SCHEMA_VERSION,
  AgentMailErrorKind,
  AgentMailText,
  CoreFaultReason,
  JSONRPC_METHOD_NOT_FOUND,
  MailState,
} from './agent-mail-constants.ts';
import type {
  AgentMailError,
  DocSnapshot,
  MailRecord,
  MailboxDoc,
  ReceiptRecord,
  ResolvedAgentMailConfig,
  SentReceiptRecord,
} from './agent-mail-types.ts';
import { makeAgentMailError, utf8Bytes } from './agent-mail-validation.ts';
import { HcCoreFailureKind, HcDocConflictKind, OutcomeKind, UnknownWhy } from './constants.ts';
import type { CoreDocStore, HcDocOptions, HcJsonValue } from './docs.ts';
import { isUnknown } from './errors.ts';
import type { Unknown } from './errors.ts';
import { err, isErr, ok } from './kernel.ts';
import type { Result } from './kernel.ts';

const UNSUPPORTED_REASONS: ReadonlySet<string> = new Set([
  CoreFaultReason.MethodNotFound,
  HcCoreFailureKind.Incompatible,
  HcCoreFailureKind.NeedsUpdate,
]);

export interface StorageRuntime {
  readonly docs: CoreDocStore;
  readonly docOptions: HcDocOptions | undefined;
  readonly config: ResolvedAgentMailConfig;
  readonly randomFn: () => number;
  readonly sleepFn: (ms: number) => Promise<void>;
}

export interface CasMutation<TDoc, TResult> {
  readonly doc: TDoc;
  readonly result: TResult;
  readonly skipWrite?: boolean;
  readonly json?: HcJsonValue;
}

export function mapBackendUnknown(answer: Unknown): AgentMailError {
  const why = answer.why;
  if (why.why === UnknownWhy.Failed) {
    const unsupported = why.code === JSONRPC_METHOD_NOT_FOUND || (why.reason !== undefined && UNSUPPORTED_REASONS.has(why.reason));
    if (unsupported) {
      return makeAgentMailError(AgentMailErrorKind.UnsupportedBackend, AgentMailText.UnsupportedBackend(why.detail), why.code, why.reason);
    }
    return makeAgentMailError(AgentMailErrorKind.BackendError, AgentMailText.BackendDetail(why.detail), why.code, why.reason);
  }
  if (why.why === UnknownWhy.Timeout) {
    return makeAgentMailError(AgentMailErrorKind.BackendError, AgentMailText.TimeoutDetail);
  }
  if (why.why === UnknownWhy.Unreachable) {
    return makeAgentMailError(AgentMailErrorKind.BackendError, AgentMailText.UnreachableDetail(why.detail));
  }
  if (why.why === UnknownWhy.NotFound) {
    return makeAgentMailError(AgentMailErrorKind.BackendError, AgentMailText.NotFoundDetail(why.what));
  }
  return makeAgentMailError(AgentMailErrorKind.BackendError, AgentMailText.UnreadableDetail(why.detail));
}

export function serializeBounded(value: unknown, maxBytes: number, kind: AgentMailErrorKind, fullDetail: string): Result<HcJsonValue, AgentMailError> {
  const encoded = JSON.stringify(value);
  if (utf8Bytes(encoded) > maxBytes) {
    return err(makeAgentMailError(kind, fullDetail));
  }
  return ok(JSON.parse(encoded) as HcJsonValue);
}

export interface CompactMailboxInput {
  readonly mailbox: MailboxDoc;
  readonly nextCursor: number;
  readonly messages: MailRecord[];
  readonly receipts: ReceiptRecord[];
  readonly sentReceipts: SentReceiptRecord[];
  readonly retiredSentIds: string[];
  readonly retiredReceivedIds: string[];
  readonly droppedAckedCount: number;
  readonly config: ResolvedAgentMailConfig;
  readonly retireSentId: (messageId: string) => string;
  readonly retireReceivedId: (fromAddress: string, messageId: string) => string;
}

export function compactMailbox(
  input: CompactMailboxInput,
): Result<{ readonly doc: MailboxDoc; readonly json: HcJsonValue }, AgentMailError> {
  const { mailbox, nextCursor, messages, receipts, sentReceipts, retiredSentIds, retiredReceivedIds, config, retireSentId, retireReceivedId } = input;
  let dropped = input.droppedAckedCount;
  const retiredSentSet = new Set(retiredSentIds);
  const retiredReceivedSet = new Set(retiredReceivedIds);
  const withinTombstoneLimits = (): boolean =>
    retiredSentIds.length <= config.maxRetiredSentIds &&
    retiredReceivedIds.length <= config.maxRetiredReceivedIds;
  const evictOneMessage = (): boolean => {
    const idx = messages.findIndex((msg) => msg.state !== MailState.Stored);
    if (idx < 0) {
      return false;
    }
    messages.splice(idx, 1);
    dropped += 1;
    return true;
  };
  const evictOneReceipt = (): boolean => {
    const storedCursors = new Set<number>();
    for (const msg of messages) {
      if (msg.state === MailState.Stored) {
        storedCursors.add(msg.cursor);
      }
    }
    const idx = receipts.findIndex((receipt) => !storedCursors.has(receipt.cursor));
    if (idx < 0) {
      return false;
    }
    const [evicted] = receipts.splice(idx, 1);
    if (evicted !== undefined) {
      const digest = retireReceivedId(evicted.fromAddress, evicted.messageId);
      if (!retiredReceivedSet.has(digest)) {
        retiredReceivedSet.add(digest);
        retiredReceivedIds.push(digest);
      }
    }
    return true;
  };
  const evictOneSentReceipt = (): boolean => {
    const idx = sentReceipts.findIndex((receipt) => receipt.cursor !== undefined);
    if (idx < 0) {
      return false;
    }
    const [evicted] = sentReceipts.splice(idx, 1);
    if (evicted !== undefined) {
      const digest = retireSentId(evicted.messageId);
      if (!retiredSentSet.has(digest)) {
        retiredSentSet.add(digest);
        retiredSentIds.push(digest);
      }
    }
    return true;
  };
  while (messages.length > config.maxMessages) {
    if (!evictOneMessage()) {
      return err(makeAgentMailError(AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull));
    }
  }
  while (receipts.length > config.maxReceipts) {
    if (!evictOneReceipt() || !withinTombstoneLimits()) {
      return err(makeAgentMailError(AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull));
    }
  }
  while (sentReceipts.length > config.maxReceipts) {
    if (!evictOneSentReceipt() || !withinTombstoneLimits()) {
      return err(makeAgentMailError(AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull));
    }
  }
  if (!withinTombstoneLimits()) {
    return err(makeAgentMailError(AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull));
  }
  const buildCandidate = (): MailboxDoc => {
    const first = messages[0];
    const oldestRetainedCursor = first === undefined ? nextCursor : first.cursor;
    return {
      schemaVersion: AGENT_MAIL_SCHEMA_VERSION,
      address: mailbox.address,
      nextCursor,
      oldestRetainedCursor,
      droppedAckedCount: dropped,
      messages,
      receipts,
      sentReceipts,
      retiredSentIds,
      retiredReceivedIds,
    };
  };
  let candidate = buildCandidate();
  let encoded = JSON.stringify(candidate);
  while (utf8Bytes(encoded) > config.maxMailboxBytes) {
    if (!evictOneMessage() && !evictOneReceipt() && !evictOneSentReceipt()) {
      return err(makeAgentMailError(AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull));
    }
    if (!withinTombstoneLimits()) {
      return err(makeAgentMailError(AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull));
    }
    candidate = buildCandidate();
    encoded = JSON.stringify(candidate);
  }
  return ok({ doc: candidate, json: JSON.parse(encoded) as HcJsonValue });
}

export async function readParsedDoc<T>(
  runtime: StorageRuntime,
  name: string,
  parse: (raw: unknown) => Result<T, AgentMailError>,
): Promise<Result<DocSnapshot<T>, AgentMailError>> {
  const answer = await runtime.docs.get(name, runtime.docOptions);
  if (isUnknown(answer)) {
    return err(mapBackendUnknown(answer));
  }
  const parsed = parse(answer.value);
  if (isErr(parsed)) {
    return parsed;
  }
  return ok({ version: answer.version, doc: parsed.value });
}

function casRetryDelay(config: ResolvedAgentMailConfig, randomFn: () => number, attempt: number): number {
  if (config.casRetryBaseMs === 0) {
    return 0;
  }
  const raw = Math.min(config.casRetryCapMs, config.casRetryBaseMs * 2 ** attempt);
  const jittered = raw * (0.5 + randomFn() * 0.5);
  return Math.max(1, Math.floor(jittered));
}

export async function casUpdateDoc<TDoc, TResult>(
  runtime: StorageRuntime,
  name: string,
  parse: (raw: unknown) => Result<TDoc, AgentMailError>,
  mutate: (doc: TDoc) => Result<CasMutation<TDoc, TResult>, AgentMailError>,
  serialize: (next: CasMutation<TDoc, TResult>) => Result<HcJsonValue, AgentMailError>,
): Promise<Result<TResult, AgentMailError>> {
  for (let attempt = 0; attempt <= runtime.config.maxCasRetries; attempt += 1) {
    const snapshot = await readParsedDoc(runtime, name, parse);
    if (isErr(snapshot)) {
      return snapshot;
    }
    const mutated = mutate(snapshot.value.doc);
    if (isErr(mutated)) {
      return mutated;
    }
    if (mutated.value.skipWrite === true) {
      return ok(mutated.value.result);
    }
    const payload = serialize(mutated.value);
    if (isErr(payload)) {
      return payload;
    }
    const saved = await runtime.docs.set(name, payload.value, snapshot.value.version, runtime.docOptions);
    if (saved.kind === OutcomeKind.Answer) {
      return ok(mutated.value.result);
    }
    if (saved.kind === HcDocConflictKind) {
      if (attempt === runtime.config.maxCasRetries) {
        return err(makeAgentMailError(AgentMailErrorKind.ConflictExhausted, AgentMailText.ConflictExhausted(runtime.config.maxCasRetries)));
      }
      const delay = casRetryDelay(runtime.config, runtime.randomFn, attempt);
      if (delay > 0) {
        await runtime.sleepFn(delay);
      }
      continue;
    }
    return err(mapBackendUnknown(saved));
  }
  return err(makeAgentMailError(AgentMailErrorKind.ConflictExhausted, AgentMailText.ConflictExhausted(runtime.config.maxCasRetries)));
}
