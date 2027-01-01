import { randomBytes as nodeRandomBytes } from 'node:crypto';
import {
  AGENT_MAIL_ADDRESS_PREFIX,
  AGENT_MAIL_ADDRESS_RANDOM_BYTES,
  AGENT_MAIL_ALIAS_PREFIX,
  AGENT_MAIL_CAS_RETRY_BASE_MS,
  AGENT_MAIL_CAS_RETRY_CAP_MS,
  AGENT_MAIL_DEFAULT_INBOX_LIMIT,
  AGENT_MAIL_DEFAULT_POLL_INTERVAL_MS,
  AGENT_MAIL_DEFAULT_TTL_MS,
  AGENT_MAIL_DEFAULT_WAIT_TIMEOUT_MS,
  AGENT_MAIL_INITIAL_GENERATION,
  AGENT_MAIL_MAX_BINDINGS_BYTES,
  AGENT_MAIL_MAX_BODY_BYTES,
  AGENT_MAIL_MAX_CAS_RETRIES,
  AGENT_MAIL_MAX_DIRECTORY_BYTES,
  AGENT_MAIL_MAX_MAILBOX_BYTES,
  AGENT_MAIL_MAX_MESSAGE_ID_BYTES,
  AGENT_MAIL_MAX_MESSAGES,
  AGENT_MAIL_MAX_RECEIPTS,
  AGENT_MAIL_MAX_RETIRED_RECEIVED_IDS,
  AGENT_MAIL_MAX_RETIRED_SENT_IDS,
  AGENT_MAIL_MAX_TTL_MS,
  AgentMailDomain,
  AgentMailErrorKind,
  AgentMailField,
  AgentMailPattern,
  AgentMailStatus,
  AgentMailText,
  EMPTY_AGENT_TEXT,
  HEX_ENCODING,
  LENGTH_SEPARATOR,
  MailState,
  MailStateRank,
  WaitRaceKind,
} from './agent-mail-constants.ts';
import { casUpdateDoc, compactMailbox, readParsedDoc, serializeBounded } from './agent-mail-storage.ts';
import type { StorageRuntime } from './agent-mail-storage.ts';
import type {
  AckInput,
  AckResult,
  AgentMailDocNames,
  AgentMailError,
  AliasRecord,
  BindingRecord,
  BindingsDoc,
  CoreAgentMailOptions,
  CoreEventFeed,
  CoreEventsFactory,
  DirectoryDoc,
  DiscoverAliasEntry,
  DiscoverInput,
  DiscoverResult,
  DocSnapshot,
  EnrollInput,
  EnrollResult,
  MailRecord,
  MailboxDoc,
  ParsedCaller,
  PublicAgentEntry,
  ReadInboxInput,
  ReadInboxResult,
  ReceiptLookupResult,
  ReceiptRecord,
  ReleaseInput,
  ReleaseResult,
  RemoveAliasInput,
  RemoveAliasResult,
  RenewInput,
  RenewResult,
  SendInput,
  SendResult,
  SentReceiptRecord,
  SetAliasInput,
  SetAliasResult,
  WaitForInboxInput,
  WaitForInboxResult,
} from './agent-mail-types.ts';
import {
  agentMailDocNames,
  assertDocByteOption,
  assertNonNegOption,
  assertPositiveOption,
  computeRetiredReceivedId,
  computeRetiredSentId,
  hashWithDomain,
  isValidBoundedText,
  makeAgentMailError,
  normalizeAlias,
  parseAliasSet,
  parseBindingsDoc,
  parseCallerIdentity,
  parseDirectoryDoc,
  parseMailboxDoc,
  parseOptionalLabel,
  parseTtlMs,
  safeEqualHex,
  utf8Bytes,
  validateHashSecret,
} from './agent-mail-validation.ts';
import { HcEventType, HcField, HcKind, MAX_TIMER_MS } from './constants.ts';
import type { HcCoreFeed } from './events.ts';
import { err, isErr, isString, ok } from './kernel.ts';
import type { Result } from './kernel.ts';

interface ResolvedTarget {
  readonly toAddress: string;
  readonly toGeneration: number;
  readonly toAlias?: string;
}

const DEFINITIVE_PRE_WRITE_FAILURE_KINDS: ReadonlySet<AgentMailErrorKind> = new Set([
  AgentMailErrorKind.MailboxFull,
  AgentMailErrorKind.IdempotencyConflict,
  AgentMailErrorKind.RecipientNotFound,
  AgentMailErrorKind.AliasNotFound,
  AgentMailErrorKind.RecipientExpired,
  AgentMailErrorKind.RecipientForbidden,
  AgentMailErrorKind.ScopeForbidden,
  AgentMailErrorKind.StaleBinding,
  AgentMailErrorKind.InvalidInput,
  AgentMailErrorKind.BodyTooLarge,
  AgentMailErrorKind.IncompatibleSchema,
  AgentMailErrorKind.CorruptState,
  AgentMailErrorKind.BindingRevoked,
]);

function countPending(mailbox: MailboxDoc): number {
  let pending = 0;
  for (const message of mailbox.messages) {
    if (message.state === MailState.Stored) {
      pending += 1;
    }
  }
  return pending;
}

function effectiveStatus(entry: PublicAgentEntry | undefined, now: number): AgentMailStatus {
  if (entry === undefined || entry.status !== AgentMailStatus.Active || entry.expiresAtMs <= now) {
    return AgentMailStatus.Expired;
  }
  return AgentMailStatus.Active;
}

function receiptToLookup(receipt: ReceiptRecord, matchingMessage: MailRecord | undefined): ReceiptLookupResult {
  const useMessageState = matchingMessage !== undefined && MailStateRank[matchingMessage.state] > MailStateRank[receipt.state];
  const state = useMessageState ? matchingMessage.state : receipt.state;
  const ackedAtMs = receipt.ackedAtMs ?? matchingMessage?.ackedAtMs;
  const answeredAtMs = receipt.answeredAtMs ?? matchingMessage?.answeredAtMs;
  return {
    messageId: receipt.messageId,
    cursor: receipt.cursor,
    toAddress: receipt.toAddress,
    toGeneration: receipt.toGeneration,
    ...(receipt.toAlias === undefined ? {} : { toAlias: receipt.toAlias }),
    state,
    storedAtMs: receipt.storedAtMs,
    ...(ackedAtMs === undefined ? {} : { ackedAtMs }),
    ...(answeredAtMs === undefined ? {} : { answeredAtMs }),
  };
}

function promoteReceiptState(receipt: ReceiptRecord, nextState: MailState, ackedAtMs: number | undefined, answeredAtMs: number | undefined): ReceiptRecord {
  if (MailStateRank[nextState] <= MailStateRank[receipt.state]) {
    return receipt;
  }
  const mergedAcked = receipt.ackedAtMs ?? ackedAtMs;
  const mergedAnswered = receipt.answeredAtMs ?? answeredAtMs;
  return {
    ...receipt,
    state: nextState,
    ...(mergedAcked === undefined ? {} : { ackedAtMs: mergedAcked }),
    ...(mergedAnswered === undefined ? {} : { answeredAtMs: mergedAnswered }),
  };
}

function docEventMatches(item: HcCoreFeed, mailboxDocName: string): boolean {
  if (item.kind === HcKind.Snapshot || item.kind === HcKind.Missed) {
    return true;
  }
  if (item.kind === HcKind.Heartbeat) {
    return false;
  }
  if (item.type !== HcEventType.Doc) {
    return false;
  }
  const name = Reflect.get(item.data, HcField.Name);
  return !isString(name) || name === mailboxDocName;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => { setTimeout(resolve, ms); });
}

function sleepAbortable(ms: number, signal: AbortSignal | undefined, sleepFn: (ms: number) => Promise<void>): Promise<boolean> {
  if (signal?.aborted === true) {
    return Promise.resolve(true);
  }
  if (signal === undefined) {
    return sleepFn(ms).then(() => false);
  }
  return new Promise<boolean>((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined;
    const cleanup = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      signal.removeEventListener(AgentMailText.AbortEvent, onAbort);
    };
    const onAbort = (): void => { cleanup(); resolve(true); };
    const elapsed = (): void => { cleanup(); resolve(false); };
    signal.addEventListener(AgentMailText.AbortEvent, onAbort, { once: true });
    if (sleepFn === defaultSleep) {
      timer = setTimeout(elapsed, ms);
    } else {
      void sleepFn(ms).then(elapsed, (cause: unknown) => { cleanup(); reject(cause); });
    }
  });
}

function targetMatchesInput(pinned: SentReceiptRecord, requestedTo: string): boolean {
  if (requestedTo.startsWith(AGENT_MAIL_ALIAS_PREFIX)) {
    const alias = normalizeAlias(requestedTo);
    return !isErr(alias) && pinned.toAlias !== undefined && pinned.toAlias === alias.value;
  }
  return AgentMailPattern.Address.test(requestedTo) && pinned.toAddress === requestedTo;
}

export class CoreAgentMail {
  readonly workspace: string;
  readonly docNames: AgentMailDocNames;
  private readonly runtime: StorageRuntime;
  private readonly events: CoreEventsFactory | undefined;
  private readonly nowFn: () => number;
  private readonly hashSecret: string | undefined;
  private readonly randomBytesFn: (size: number) => Buffer;

  constructor(options: CoreAgentMailOptions) {
    const names = agentMailDocNames(options.workspace);
    if (isErr(names)) {
      throw new Error(names.error.detail);
    }
    const maxTtlMs = assertPositiveOption(options.maxTtlMs ?? AGENT_MAIL_MAX_TTL_MS, AgentMailField.ExpiresAtMs);
    const defaultTtlMs = assertPositiveOption(options.defaultTtlMs ?? AGENT_MAIL_DEFAULT_TTL_MS, AgentMailField.ExpiresAtMs);
    if (defaultTtlMs > maxTtlMs) {
      throw new Error(AgentMailText.InvalidTtl);
    }
    this.workspace = options.workspace;
    this.docNames = names.value;
    this.events = options.events;
    this.nowFn = options.now ?? Date.now;
    this.hashSecret = validateHashSecret(options.hashSecret);
    this.randomBytesFn = options.randomBytes ?? nodeRandomBytes;
    this.runtime = {
      docs: options.docs,
      docOptions: options.docOptions,
      config: {
        defaultTtlMs,
        maxTtlMs,
        maxBodyBytes: assertPositiveOption(options.maxBodyBytes ?? AGENT_MAIL_MAX_BODY_BYTES, AgentMailField.Body),
        maxMessages: assertPositiveOption(options.maxMessages ?? AGENT_MAIL_MAX_MESSAGES, AgentMailField.Messages),
        maxReceipts: assertPositiveOption(options.maxReceipts ?? AGENT_MAIL_MAX_RECEIPTS, AgentMailField.Receipts),
        maxRetiredSentIds: assertPositiveOption(options.maxRetiredSentIds ?? AGENT_MAIL_MAX_RETIRED_SENT_IDS, AgentMailField.RetiredSentIds),
        maxRetiredReceivedIds: assertPositiveOption(options.maxRetiredReceivedIds ?? AGENT_MAIL_MAX_RETIRED_RECEIVED_IDS, AgentMailField.RetiredReceivedIds),
        maxMailboxBytes: assertDocByteOption(options.maxMailboxBytes ?? AGENT_MAIL_MAX_MAILBOX_BYTES, AgentMailField.Messages),
        maxDirectoryBytes: assertDocByteOption(options.maxDirectoryBytes ?? AGENT_MAIL_MAX_DIRECTORY_BYTES, AgentMailField.Agents),
        maxBindingsBytes: assertDocByteOption(options.maxBindingsBytes ?? AGENT_MAIL_MAX_BINDINGS_BYTES, AgentMailField.ByAddress),
        maxCasRetries: assertNonNegOption(options.maxCasRetries ?? AGENT_MAIL_MAX_CAS_RETRIES, AgentMailField.NextCursor),
        casRetryBaseMs: assertNonNegOption(options.casRetryBaseMs ?? AGENT_MAIL_CAS_RETRY_BASE_MS, AgentMailField.UpdatedAtMs),
        casRetryCapMs: assertNonNegOption(options.casRetryCapMs ?? AGENT_MAIL_CAS_RETRY_CAP_MS, AgentMailField.UpdatedAtMs),
      },
      randomFn: options.random ?? Math.random,
      sleepFn: options.sleep ?? defaultSleep,
    };
  }

  async enroll(input: EnrollInput): Promise<Result<EnrollResult, AgentMailError>> {
    const caller = parseCallerIdentity(input.caller, this.workspace, this.hashSecret);
    if (isErr(caller)) {
      return caller;
    }
    const label = parseOptionalLabel(input.label);
    if (isErr(label)) {
      return label;
    }
    const ttlMs = parseTtlMs(input.ttlMs, this.runtime.config.defaultTtlMs, this.runtime.config.maxTtlMs);
    if (isErr(ttlMs)) {
      return ttlMs;
    }
    const fork = input.fork === true;
    const now = this.nowFn();
    const expiresAtMs = now + ttlMs.value;
    const bindingOutcome = await casUpdateDoc(
      this.runtime,
      this.docNames.bindings,
      (raw) => parseBindingsDoc(raw, this.workspace),
      (doc) => this.applyEnroll(doc, caller.value, fork, now, expiresAtMs),
      (next) => serializeBounded(next.doc, this.runtime.config.maxBindingsBytes, AgentMailErrorKind.RegistryFull, AgentMailText.BindingsFull),
    );
    if (isErr(bindingOutcome)) {
      return bindingOutcome;
    }
    const { record, resumed } = bindingOutcome.value;
    const dirOutcome = await this.upsertDirectoryPresence(record, AgentMailStatus.Active, label.value, now, expiresAtMs);
    if (isErr(dirOutcome)) {
      return dirOutcome;
    }
    const mailbox = await this.readMailboxDoc(record.address);
    if (isErr(mailbox)) {
      return mailbox;
    }
    return ok({
      address: record.address,
      generation: record.generation,
      status: AgentMailStatus.Active,
      expiresAtMs,
      resumed,
      pendingCount: countPending(mailbox.value.doc),
    });
  }

  async renew(input: RenewInput): Promise<Result<RenewResult, AgentMailError>> {
    const caller = parseCallerIdentity(input.caller, this.workspace, this.hashSecret);
    if (isErr(caller)) {
      return caller;
    }
    const label = parseOptionalLabel(input.label);
    if (isErr(label)) {
      return label;
    }
    const ttlMs = parseTtlMs(input.ttlMs, this.runtime.config.defaultTtlMs, this.runtime.config.maxTtlMs);
    if (isErr(ttlMs)) {
      return ttlMs;
    }
    const now = this.nowFn();
    const expiresAtMs = now + ttlMs.value;
    const bindingOutcome = await casUpdateDoc(
      this.runtime,
      this.docNames.bindings,
      (raw) => parseBindingsDoc(raw, this.workspace),
      (doc) => {
        const verified = this.verifyBinding(doc, caller.value, now, true);
        if (isErr(verified)) {
          return verified;
        }
        const updated: BindingRecord = { ...verified.value, updatedAtMs: now, expiresAtMs };
        return ok({ doc: { ...doc, byAddress: { ...doc.byAddress, [updated.address]: updated } }, result: updated });
      },
      (next) => serializeBounded(next.doc, this.runtime.config.maxBindingsBytes, AgentMailErrorKind.RegistryFull, AgentMailText.BindingsFull),
    );
    if (isErr(bindingOutcome)) {
      return bindingOutcome;
    }
    const record = bindingOutcome.value;
    const dirOutcome = await this.upsertDirectoryPresence(record, AgentMailStatus.Active, label.value, now, expiresAtMs);
    if (isErr(dirOutcome)) {
      return dirOutcome;
    }
    return ok({
      address: record.address,
      generation: record.generation,
      status: AgentMailStatus.Active,
      expiresAtMs,
    });
  }

  async release(input: ReleaseInput): Promise<Result<ReleaseResult, AgentMailError>> {
    const caller = parseCallerIdentity(input.caller, this.workspace, this.hashSecret);
    if (isErr(caller)) {
      return caller;
    }
    const revoke = input.revoke === true;
    const now = this.nowFn();
    const bindingOutcome = await casUpdateDoc(
      this.runtime,
      this.docNames.bindings,
      (raw) => parseBindingsDoc(raw, this.workspace),
      (doc) => {
        const verified = this.verifyBinding(doc, caller.value, now, false);
        if (isErr(verified)) {
          return verified;
        }
        const expiresAtMs = Math.min(verified.value.expiresAtMs, now);
        const updated: BindingRecord = {
          ...verified.value,
          updatedAtMs: now,
          expiresAtMs,
          ...(revoke ? { revokedAtMs: now } : {}),
        };
        return ok({ doc: { ...doc, byAddress: { ...doc.byAddress, [updated.address]: updated } }, result: updated });
      },
      (next) => serializeBounded(next.doc, this.runtime.config.maxBindingsBytes, AgentMailErrorKind.RegistryFull, AgentMailText.BindingsFull),
    );
    if (isErr(bindingOutcome)) {
      return bindingOutcome;
    }
    const record = bindingOutcome.value;
    const dirOutcome = await this.upsertDirectoryPresence(record, AgentMailStatus.Expired, undefined, now, record.expiresAtMs);
    if (isErr(dirOutcome)) {
      return dirOutcome;
    }
    return ok({
      address: record.address,
      generation: record.generation,
      status: AgentMailStatus.Expired,
      expiresAtMs: record.expiresAtMs,
      revoked: revoke,
    });
  }

  async discover(input: DiscoverInput = {}): Promise<Result<DiscoverResult, AgentMailError>> {
    const now = this.nowFn();
    if ((input.checkReceipt !== undefined || input.allowedScopes !== undefined) && input.caller === undefined) {
      return err(makeAgentMailError(
        AgentMailErrorKind.BindingRequired,
        input.checkReceipt !== undefined ? AgentMailText.CheckReceiptAuthRequired : AgentMailText.ScopeQueryAuthRequired,
      ));
    }
    const directory = await this.readDirectoryDoc();
    if (isErr(directory)) {
      return directory;
    }
    const dirDoc = directory.value.doc;
    let bindingsDoc: BindingsDoc | null = null;
    let verifiedCaller: BindingRecord | null = null;
    let scopeAllowedAddresses: ReadonlySet<string> | null = null;
    if (input.caller !== undefined || input.allowedScopes !== undefined || input.checkReceipt !== undefined) {
      const bindings = await this.readBindingsDoc();
      if (isErr(bindings)) {
        return bindings;
      }
      bindingsDoc = bindings.value.doc;
      if (input.caller !== undefined) {
        const parsedCaller = parseCallerIdentity(input.caller, this.workspace, this.hashSecret);
        if (isErr(parsedCaller)) {
          return parsedCaller;
        }
        const verified = this.verifyBinding(bindingsDoc, parsedCaller.value, now, true);
        if (isErr(verified)) {
          return verified;
        }
        verifiedCaller = verified.value;
      }
      if (input.allowedScopes !== undefined) {
        const allowed = new Set(input.allowedScopes);
        const permitted = new Set<string>();
        for (const [address, record] of Object.entries(bindingsDoc.byAddress)) {
          if (allowed.has(record.scope)) {
            permitted.add(address);
          }
        }
        scopeAllowedAddresses = permitted;
      }
    }
    const allowedAddresses = input.allowedAddresses === undefined ? null : new Set(input.allowedAddresses);
    const allowedAliasesResult = parseAliasSet(input.allowedAliases);
    if (isErr(allowedAliasesResult)) {
      return allowedAliasesResult;
    }
    const allowedAliases = allowedAliasesResult.value;
    const includeExpired = input.includeExpired === true;
    const agents: PublicAgentEntry[] = [];
    for (const entry of Object.values(dirDoc.agents)) {
      const status = effectiveStatus(entry, now);
      if (!includeExpired && status !== AgentMailStatus.Active) {
        continue;
      }
      if (allowedAddresses !== null && !allowedAddresses.has(entry.address)) {
        continue;
      }
      if (scopeAllowedAddresses !== null && !scopeAllowedAddresses.has(entry.address)) {
        continue;
      }
      agents.push({ ...entry, status });
    }
    const aliases: DiscoverAliasEntry[] = [];
    for (const record of Object.values(dirDoc.aliases)) {
      if (allowedAliases !== null && !allowedAliases.has(record.alias)) {
        continue;
      }
      if (allowedAddresses !== null && !allowedAddresses.has(record.address)) {
        continue;
      }
      if (scopeAllowedAddresses !== null && !scopeAllowedAddresses.has(record.address)) {
        continue;
      }
      const status = effectiveStatus(dirDoc.agents[record.address], now);
      if (!includeExpired && status !== AgentMailStatus.Active) {
        continue;
      }
      aliases.push({ alias: record.alias, address: record.address, generation: record.generation, status });
    }
    let pendingCount: number | undefined;
    let ownMailboxDoc: MailboxDoc | null = null;
    if (verifiedCaller !== null) {
      const ownMailbox = await this.readMailboxDoc(verifiedCaller.address);
      if (isErr(ownMailbox)) {
        return ownMailbox;
      }
      ownMailboxDoc = ownMailbox.value.doc;
      pendingCount = countPending(ownMailboxDoc);
    }
    let receipt: ReceiptLookupResult | null | undefined;
    if (input.checkReceipt !== undefined && verifiedCaller !== null && bindingsDoc !== null && ownMailboxDoc !== null) {
      const lookup = await this.lookupSafeReceipt(dirDoc, bindingsDoc, ownMailboxDoc, verifiedCaller, input);
      if (isErr(lookup)) {
        return lookup;
      }
      receipt = lookup.value;
    }
    return ok({
      workspace: this.workspace,
      agents,
      aliases,
      ...(pendingCount === undefined ? {} : { pendingCount }),
      ...(receipt === undefined ? {} : { receipt }),
    });
  }

  async setAlias(input: SetAliasInput): Promise<Result<SetAliasResult, AgentMailError>> {
    if (input.coordinatorAuthorized !== true) {
      return err(makeAgentMailError(AgentMailErrorKind.CoordinatorRequired, AgentMailText.CoordinatorRequired));
    }
    const alias = normalizeAlias(input.alias);
    if (isErr(alias)) {
      return alias;
    }
    if (!isString(input.address) || !AgentMailPattern.Address.test(input.address)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidAddress));
    }
    if (input.generation !== undefined && (!Number.isSafeInteger(input.generation) || input.generation < 1)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.StaleBinding));
    }
    const bindings = await this.readBindingsDoc();
    if (isErr(bindings)) {
      return bindings;
    }
    const target = bindings.value.doc.byAddress[input.address];
    if (target === undefined) {
      return err(makeAgentMailError(AgentMailErrorKind.RecipientNotFound, AgentMailText.RecipientNotFound(input.address)));
    }
    if (target.revokedAtMs !== undefined) {
      return err(makeAgentMailError(AgentMailErrorKind.BindingRevoked, AgentMailText.BindingRevoked));
    }
    if (input.generation !== undefined && target.generation !== input.generation) {
      return err(makeAgentMailError(AgentMailErrorKind.StaleBinding, AgentMailText.StaleBinding));
    }
    const now = this.nowFn();
    const record: AliasRecord = {
      alias: alias.value,
      address: target.address,
      generation: target.generation,
      updatedAtMs: now,
    };
    return casUpdateDoc(
      this.runtime,
      this.docNames.directory,
      (raw) => parseDirectoryDoc(raw, this.workspace),
      (doc) => ok({ doc: { ...doc, aliases: { ...doc.aliases, [record.alias]: record } }, result: record }),
      (next) => serializeBounded(next.doc, this.runtime.config.maxDirectoryBytes, AgentMailErrorKind.RegistryFull, AgentMailText.DirectoryFull),
    );
  }

  async removeAlias(input: RemoveAliasInput): Promise<Result<RemoveAliasResult, AgentMailError>> {
    if (input.coordinatorAuthorized !== true) {
      return err(makeAgentMailError(AgentMailErrorKind.CoordinatorRequired, AgentMailText.CoordinatorRequired));
    }
    const alias = normalizeAlias(input.alias);
    if (isErr(alias)) {
      return alias;
    }
    const outcome = await casUpdateDoc(
      this.runtime,
      this.docNames.directory,
      (raw) => parseDirectoryDoc(raw, this.workspace),
      (doc) => {
        if (!Object.hasOwn(doc.aliases, alias.value)) {
          return ok({ doc, result: false, skipWrite: true });
        }
        const nextAliases: Record<string, AliasRecord> = {};
        for (const [key, value] of Object.entries(doc.aliases)) {
          if (key !== alias.value) {
            nextAliases[key] = value;
          }
        }
        return ok({ doc: { ...doc, aliases: nextAliases }, result: true });
      },
      (next) => serializeBounded(next.doc, this.runtime.config.maxDirectoryBytes, AgentMailErrorKind.RegistryFull, AgentMailText.DirectoryFull),
    );
    if (isErr(outcome)) {
      return outcome;
    }
    return ok({ alias: alias.value, removed: outcome.value });
  }

  async send(input: SendInput): Promise<Result<SendResult, AgentMailError>> {
    const validated = this.validateSendInput(input);
    if (isErr(validated)) {
      return validated;
    }
    const now = this.nowFn();
    const bindings = await this.readBindingsDoc();
    if (isErr(bindings)) {
      return bindings;
    }
    const sender = this.verifyBinding(bindings.value.doc, validated.value, now, true);
    if (isErr(sender)) {
      return sender;
    }
    const senderMailbox = await this.readMailboxDoc(sender.value.address);
    if (isErr(senderMailbox)) {
      return senderMailbox;
    }
    const existingPin = senderMailbox.value.doc.sentReceipts.find((item) => item.messageId === input.messageId);
    let pinned: SentReceiptRecord;
    let isRetry = false;
    let createdPin = false;
    let directoryDoc: DirectoryDoc | null = null;
    if (existingPin !== undefined) {
      const pinnedTarget: ResolvedTarget = {
        toAddress: existingPin.toAddress,
        toGeneration: existingPin.toGeneration,
        ...(existingPin.toAlias === undefined ? {} : { toAlias: existingPin.toAlias }),
      };
      const accessCheck = this.validateReceiptAccessPolicy(
        bindings.value.doc,
        sender.value,
        pinnedTarget,
        input.allowedScopes,
        input.allowedRecipients,
      );
      if (isErr(accessCheck)) {
        return accessCheck;
      }
      if (!targetMatchesInput(existingPin, input.to)) {
        return err(makeAgentMailError(AgentMailErrorKind.IdempotencyConflict, AgentMailText.IdempotencyConflict(input.messageId)));
      }
      const retryHash = this.computePayloadHash(sender.value, existingPin.toAddress, existingPin.toGeneration, existingPin.toAlias, input);
      if (!safeEqualHex(existingPin.payloadHash, retryHash)) {
        return err(makeAgentMailError(AgentMailErrorKind.IdempotencyConflict, AgentMailText.IdempotencyConflict(input.messageId)));
      }
      pinned = existingPin;
      isRetry = true;
    } else {
      const retiredId = this.retiredIdFor(sender.value.address, input.messageId);
      if (senderMailbox.value.doc.retiredSentIds.includes(retiredId)) {
        return err(makeAgentMailError(AgentMailErrorKind.ReplayRetired, AgentMailText.ReplayRetired(input.messageId)));
      }
      const directory = await this.readDirectoryDoc();
      if (isErr(directory)) {
        return directory;
      }
      directoryDoc = directory.value.doc;
      const resolved = this.resolveRecipientFromDir(directoryDoc, input.to);
      if (isErr(resolved)) {
        return resolved;
      }
      const allowedCheck = this.validateRecipientPolicy(
        directoryDoc,
        bindings.value.doc,
        sender.value,
        resolved.value,
        input.allowedScopes,
        input.allowedRecipients,
        now,
      );
      if (isErr(allowedCheck)) {
        return allowedCheck;
      }
      const payloadHash = this.computePayloadHash(sender.value, resolved.value.toAddress, resolved.value.toGeneration, resolved.value.toAlias, input);
      const pinOutcome = await this.pinSentReceipt(sender.value, input, resolved.value, payloadHash, retiredId);
      if (isErr(pinOutcome)) {
        return pinOutcome;
      }
      pinned = pinOutcome.value.record;
      isRetry = pinOutcome.value.existing;
      createdPin = !pinOutcome.value.existing;
    }

    if (isRetry) {
      const pinnedTarget: ResolvedTarget = {
        toAddress: pinned.toAddress,
        toGeneration: pinned.toGeneration,
        ...(pinned.toAlias === undefined ? {} : { toAlias: pinned.toAlias }),
      };
      const accessCheck = this.validateReceiptAccessPolicy(
        bindings.value.doc,
        sender.value,
        pinnedTarget,
        input.allowedScopes,
        input.allowedRecipients,
      );
      if (isErr(accessCheck)) {
        return accessCheck;
      }
      const recipientMailbox = await this.readMailboxDoc(pinned.toAddress);
      if (isErr(recipientMailbox)) {
        return recipientMailbox;
      }
      const existingReceipt = recipientMailbox.value.doc.receipts.find(
        (item) => item.fromAddress === sender.value.address && item.messageId === input.messageId,
      );
      if (existingReceipt !== undefined) {
        if (!safeEqualHex(existingReceipt.payloadHash, pinned.payloadHash)) {
          return err(makeAgentMailError(AgentMailErrorKind.IdempotencyConflict, AgentMailText.IdempotencyConflict(input.messageId)));
        }
        if (pinned.cursor === undefined) {
          const finalized = await this.finalizeSentReceipt(sender.value.address, pinned, existingReceipt.cursor, existingReceipt.storedAtMs);
          if (isErr(finalized)) {
            return finalized;
          }
        }
        const replyMarked = input.replyTo === undefined
          ? false
          : await this.markReplyAnswered(sender.value.address, pinned.toAddress, input.replyTo, input.messageId, now);
        const matchingMsg = recipientMailbox.value.doc.messages.find((msg) => msg.cursor === existingReceipt.cursor);
        return ok({
          ...receiptToLookup(existingReceipt, matchingMsg),
          fromAddress: existingReceipt.fromAddress,
          payloadHash: existingReceipt.payloadHash,
          duplicate: true,
          replyMarked,
        });
      }
      if (pinned.cursor !== undefined && pinned.storedAtMs !== undefined) {
        return ok({
          messageId: pinned.messageId,
          cursor: pinned.cursor,
          toAddress: pinned.toAddress,
          toGeneration: pinned.toGeneration,
          ...(pinned.toAlias === undefined ? {} : { toAlias: pinned.toAlias }),
          state: MailState.Acknowledged,
          storedAtMs: pinned.storedAtMs,
          fromAddress: sender.value.address,
          payloadHash: pinned.payloadHash,
          duplicate: true,
          replyMarked: false,
        });
      }
      const receivedTombstone = this.retiredReceivedIdFor(sender.value.address, pinned.toAddress, input.messageId);
      if (recipientMailbox.value.doc.retiredReceivedIds.includes(receivedTombstone)) {
        const retired = await this.releaseSentPin(sender.value.address, pinned, AgentMailErrorKind.ReplayRetired);
        if (isErr(retired)) {
          return retired;
        }
        return err(makeAgentMailError(AgentMailErrorKind.ReplayRetired, AgentMailText.ReplayRetired(input.messageId)));
      }
      const dirForCheck = directoryDoc !== null ? ok(directoryDoc) : await this.readDirectoryOrNull();
      if (isErr(dirForCheck)) {
        return dirForCheck;
      }
      const policy = this.validateRecipientPolicy(dirForCheck.value, bindings.value.doc, sender.value, pinnedTarget, input.allowedScopes, input.allowedRecipients, now);
      if (isErr(policy)) {
        return policy;
      }
      if (pinned.contended !== true) {
        const claim = await this.pinSentReceipt(
          sender.value, input, pinnedTarget, pinned.payloadHash, this.retiredIdFor(sender.value.address, input.messageId),
        );
        if (isErr(claim)) {
          return claim;
        }
        pinned = claim.value.record;
        createdPin = !claim.value.existing;
      }
    }

    const stored = await this.deliverToRecipient(sender.value, pinned, input, now);
    if (isErr(stored)) {
      if (stored.error.kind === AgentMailErrorKind.ReplayRetired ||
        (createdPin && DEFINITIVE_PRE_WRITE_FAILURE_KINDS.has(stored.error.kind))) {
        const released = await this.releaseSentPin(sender.value.address, pinned, stored.error.kind);
        if (isErr(released)) {
          return released;
        }
      }
      return stored;
    }
    if (!stored.value.duplicate || pinned.cursor === undefined) {
      const finalized = await this.finalizeSentReceipt(sender.value.address, pinned, stored.value.receipt.cursor, stored.value.receipt.storedAtMs);
      if (isErr(finalized)) {
        return finalized;
      }
    }
    const replyMarked = input.replyTo === undefined
      ? false
      : await this.markReplyAnswered(sender.value.address, pinned.toAddress, input.replyTo, input.messageId, now);
    return ok({
      ...receiptToLookup(stored.value.receipt, stored.value.matchingMessage),
      fromAddress: stored.value.receipt.fromAddress,
      payloadHash: stored.value.receipt.payloadHash,
      duplicate: stored.value.duplicate,
      replyMarked,
    });
  }

  async readInbox(input: ReadInboxInput): Promise<Result<ReadInboxResult, AgentMailError>> {
    const caller = parseCallerIdentity(input.caller, this.workspace, this.hashSecret);
    if (isErr(caller)) {
      return caller;
    }
    const since = input.since ?? 0;
    if (!Number.isSafeInteger(since) || since < 0) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidCursor));
    }
    const limit = input.limit ?? AGENT_MAIL_DEFAULT_INBOX_LIMIT;
    if (!Number.isSafeInteger(limit) || limit < 1) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidLimit));
    }
    const boundedLimit = Math.min(limit, this.runtime.config.maxMessages);
    const now = this.nowFn();
    const bindings = await this.readBindingsDoc();
    if (isErr(bindings)) {
      return bindings;
    }
    const verified = this.verifyBinding(bindings.value.doc, caller.value, now, true);
    if (isErr(verified)) {
      return verified;
    }
    const mailbox = await this.readMailboxDoc(verified.value.address);
    if (isErr(mailbox)) {
      return mailbox;
    }
    const doc = mailbox.value.doc;
    const unreadOnly = input.unreadOnly === true;
    const sorted = [...doc.messages].sort((left, right) => left.cursor - right.cursor);
    const matching = sorted.filter((msg) => msg.cursor > since && (!unreadOnly || msg.state === MailState.Stored));
    const page = matching.slice(0, boundedLimit);
    const lastReturned = page.at(-1);
    return ok({
      address: doc.address,
      messages: page,
      nextCursor: lastReturned === undefined ? since : lastReturned.cursor,
      oldestRetainedCursor: doc.oldestRetainedCursor,
      droppedAckedCount: doc.droppedAckedCount,
      truncated: matching.length > boundedLimit,
      pendingCount: countPending(doc),
    });
  }

  async waitForInbox(input: WaitForInboxInput): Promise<Result<WaitForInboxResult, AgentMailError>> {
    const timeoutMs = input.timeoutMs ?? AGENT_MAIL_DEFAULT_WAIT_TIMEOUT_MS;
    const pollIntervalMs = input.pollIntervalMs ?? AGENT_MAIL_DEFAULT_POLL_INTERVAL_MS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || !Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 0) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidTimeout));
    }
    const initial = await this.readInbox(input);
    if (isErr(initial)) {
      return initial;
    }
    if (initial.value.messages.length > 0) {
      return ok({ ...initial.value, timedOut: false, aborted: false, usedEvents: false });
    }
    if (input.signal?.aborted === true) {
      return ok({ ...initial.value, timedOut: false, aborted: true, usedEvents: false });
    }
    if (timeoutMs === 0) {
      return ok({ ...initial.value, timedOut: true, aborted: false, usedEvents: false });
    }
    const deadlineMs = performance.now() + Math.min(timeoutMs, MAX_TIMER_MS);
    const mailboxDocName = this.docNames.mailbox(initial.value.address);
    let latest = initial.value;
    let usedEvents = false;
    if (this.events !== undefined) {
      const eventWait = await this.waitWithEvents(mailboxDocName, input, latest, deadlineMs);
      if (isErr(eventWait)) {
        return eventWait;
      }
      latest = eventWait.value.latest;
      usedEvents = eventWait.value.usedEvents;
      if (eventWait.value.done) {
        return ok({ ...latest, timedOut: eventWait.value.timedOut, aborted: eventWait.value.aborted, usedEvents });
      }
    }
    const effectivePoll = pollIntervalMs === 0 ? 1 : pollIntervalMs;
    while (true) {
      const remaining = deadlineMs - performance.now();
      if (remaining <= 0) {
        return ok({ ...latest, timedOut: true, aborted: false, usedEvents });
      }
      const aborted = await sleepAbortable(Math.min(effectivePoll, Math.ceil(remaining)), input.signal, this.runtime.sleepFn);
      if (aborted) {
        return ok({ ...latest, timedOut: false, aborted: true, usedEvents });
      }
      const polled = await this.readInbox(input);
      if (isErr(polled)) {
        return polled;
      }
      latest = polled.value;
      if (latest.messages.length > 0) {
        return ok({ ...latest, timedOut: false, aborted: false, usedEvents });
      }
    }
  }

  async ack(input: AckInput): Promise<Result<AckResult, AgentMailError>> {
    const caller = parseCallerIdentity(input.caller, this.workspace, this.hashSecret);
    if (isErr(caller)) {
      return caller;
    }
    if (
      input.cursors === undefined &&
      input.scopedMessages === undefined &&
      input.messageIds === undefined &&
      input.upToCursor === undefined
    ) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidAck));
    }
    if (input.upToCursor !== undefined && (!Number.isSafeInteger(input.upToCursor) || input.upToCursor < 0)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidCursor));
    }
    const cursorSet = new Set<number>();
    if (input.cursors !== undefined) {
      for (const cursor of input.cursors) {
        if (!Number.isSafeInteger(cursor) || cursor < 1) {
          return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidPositiveCursor));
        }
        cursorSet.add(cursor);
      }
    }
    const scopedKeys = new Set<string>();
    if (input.scopedMessages !== undefined) {
      for (const ref of input.scopedMessages) {
        if (!isString(ref.fromAddress) || !AgentMailPattern.Address.test(ref.fromAddress)) {
          return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidAddress));
        }
        if (!isValidBoundedText(ref.messageId, AGENT_MAIL_MAX_MESSAGE_ID_BYTES)) {
          return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidMessageId));
        }
        scopedKeys.add(ref.fromAddress + LENGTH_SEPARATOR + ref.messageId);
      }
    }
    const ids = input.messageIds === undefined ? [] : input.messageIds;
    for (const id of ids) {
      if (!isValidBoundedText(id, AGENT_MAIL_MAX_MESSAGE_ID_BYTES)) {
        return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidMessageId));
      }
    }
    const now = this.nowFn();
    const bindings = await this.readBindingsDoc();
    if (isErr(bindings)) {
      return bindings;
    }
    const verified = this.verifyBinding(bindings.value.doc, caller.value, now, true);
    if (isErr(verified)) {
      return verified;
    }
    const address = verified.value.address;
    return casUpdateDoc(
      this.runtime,
      this.docNames.mailbox(address),
      (raw) => parseMailboxDoc(raw, address),
      (doc) => this.applyAck(doc, address, cursorSet, scopedKeys, ids, input.upToCursor, now),
      (next) => serializeBounded(next.doc, this.runtime.config.maxMailboxBytes, AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull),
    );
  }

  private retiredIdFor(senderAddress: string, messageId: string): string {
    return computeRetiredSentId(this.workspace, senderAddress, messageId, this.hashSecret);
  }

  private retiredReceivedIdFor(senderAddress: string, recipientAddress: string, messageId: string): string {
    return computeRetiredReceivedId(this.workspace, senderAddress, recipientAddress, messageId, this.hashSecret);
  }

  private applyAck(
    doc: MailboxDoc,
    address: string,
    cursorSet: ReadonlySet<number>,
    scopedKeys: ReadonlySet<string>,
    bareMessageIds: readonly string[],
    upToCursor: number | undefined,
    now: number,
  ) {
    const bareIdSet = new Set(bareMessageIds);
    for (const messageId of bareIdSet) {
      const count = doc.messages.filter((msg) => msg.messageId === messageId).length;
      if (count > 1) {
        return err(makeAgentMailError(AgentMailErrorKind.AmbiguousMessageId, AgentMailText.AmbiguousMessageId(messageId, count)));
      }
    }
    let acknowledgedCount = 0;
    let alreadyAcknowledgedCount = 0;
    const ackedCursors = new Set<number>();
    const nextMessages = doc.messages.map((msg) => {
      const matchesCursor = cursorSet.has(msg.cursor) || (upToCursor !== undefined && msg.cursor <= upToCursor);
      const matchesScoped = scopedKeys.has(msg.fromAddress + LENGTH_SEPARATOR + msg.messageId);
      const matchesBare = bareIdSet.has(msg.messageId);
      if (!matchesCursor && !matchesScoped && !matchesBare) {
        return msg;
      }
      if (msg.state === MailState.Stored) {
        acknowledgedCount += 1;
        ackedCursors.add(msg.cursor);
        return { ...msg, state: MailState.Acknowledged, ackedAtMs: now };
      }
      alreadyAcknowledgedCount += 1;
      return msg;
    });
    const nextReceipts = doc.receipts.map((receipt) =>
      ackedCursors.has(receipt.cursor) ? promoteReceiptState(receipt, MailState.Acknowledged, now, undefined) : receipt,
    );
    const pendingCount = nextMessages.filter((msg) => msg.state === MailState.Stored).length;
    const result: AckResult = {
      address,
      acknowledgedCount,
      alreadyAcknowledgedCount,
      pendingCount,
      nextCursor: Math.max(0, doc.nextCursor - 1),
    };
    if (acknowledgedCount === 0) {
      return ok({ doc, result, skipWrite: true });
    }
    return ok({ doc: { ...doc, messages: nextMessages, receipts: nextReceipts }, result });
  }

  private validateSendInput(input: SendInput): Result<ParsedCaller, AgentMailError> {
    const caller = parseCallerIdentity(input.caller, this.workspace, this.hashSecret);
    if (isErr(caller)) {
      return caller;
    }
    if (!isValidBoundedText(input.messageId, AGENT_MAIL_MAX_MESSAGE_ID_BYTES)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidMessageId));
    }
    if (!isString(input.kind) || !AgentMailPattern.Kind.test(input.kind)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidKind));
    }
    if (!isString(input.body)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.CorruptDoc(AgentMailField.Body)));
    }
    if (utf8Bytes(input.body) > this.runtime.config.maxBodyBytes) {
      return err(makeAgentMailError(AgentMailErrorKind.BodyTooLarge, AgentMailText.BodyTooLarge(this.runtime.config.maxBodyBytes)));
    }
    if (input.replyTo !== undefined && !isValidBoundedText(input.replyTo, AGENT_MAIL_MAX_MESSAGE_ID_BYTES)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidReplyTo));
    }
    return caller;
  }

  private computePayloadHash(sender: BindingRecord, toAddress: string, toGeneration: number, toAlias: string | undefined, input: SendInput): string {
    return hashWithDomain(
      AgentMailDomain.Payload,
      [
        sender.address,
        String(sender.generation),
        toAddress,
        String(toGeneration),
        toAlias ?? EMPTY_AGENT_TEXT,
        input.kind,
        input.body,
        input.replyTo ?? EMPTY_AGENT_TEXT,
      ],
      this.hashSecret,
    );
  }

  private validateReceiptAccessPolicy(
    bindings: BindingsDoc,
    sender: BindingRecord,
    target: ResolvedTarget,
    allowedScopes: readonly string[] | undefined,
    allowedRecipients: readonly string[] | undefined,
  ): Result<BindingRecord, AgentMailError> {
    if (allowedRecipients !== undefined && !this.isRecipientAllowed(allowedRecipients, target.toAddress, target.toAlias)) {
      return err(makeAgentMailError(AgentMailErrorKind.RecipientForbidden, AgentMailText.RecipientForbidden));
    }
    const recipientBinding = bindings.byAddress[target.toAddress];
    if (recipientBinding === undefined) {
      return err(makeAgentMailError(AgentMailErrorKind.RecipientNotFound, AgentMailText.RecipientNotFound(target.toAddress)));
    }
    const permittedScopes = allowedScopes ?? [sender.scope];
    if (!permittedScopes.includes(recipientBinding.scope)) {
      return err(makeAgentMailError(AgentMailErrorKind.ScopeForbidden, AgentMailText.ScopeForbidden));
    }
    return ok(recipientBinding);
  }

  private validateRecipientPolicy(
    directory: DirectoryDoc,
    bindings: BindingsDoc,
    sender: BindingRecord,
    target: ResolvedTarget,
    allowedScopes: readonly string[] | undefined,
    allowedRecipients: readonly string[] | undefined,
    now: number,
  ): Result<BindingRecord, AgentMailError> {
    const access = this.validateReceiptAccessPolicy(bindings, sender, target, allowedScopes, allowedRecipients);
    if (isErr(access)) {
      return access;
    }
    const recipientBinding = access.value;
    if (recipientBinding.revokedAtMs !== undefined) {
      return err(makeAgentMailError(AgentMailErrorKind.BindingRevoked, AgentMailText.BindingRevoked));
    }
    if (recipientBinding.generation !== target.toGeneration) {
      return err(makeAgentMailError(AgentMailErrorKind.StaleBinding, AgentMailText.StaleBinding));
    }
    const dirStatus = effectiveStatus(directory.agents[target.toAddress], now);
    if (recipientBinding.expiresAtMs <= now || dirStatus !== AgentMailStatus.Active) {
      return err(makeAgentMailError(AgentMailErrorKind.RecipientExpired, AgentMailText.RecipientExpired));
    }
    return ok(recipientBinding);
  }

  private async pinSentReceipt(
    sender: BindingRecord,
    input: SendInput,
    target: ResolvedTarget,
    payloadHash: string,
    retiredId: string,
  ): Promise<Result<{ readonly record: SentReceiptRecord; readonly existing: boolean }, AgentMailError>> {
    const newRecord: SentReceiptRecord = {
      messageId: input.messageId,
      payloadHash,
      toAddress: target.toAddress,
      toGeneration: target.toGeneration,
      ...(target.toAlias === undefined ? {} : { toAlias: target.toAlias }),
    };
    return casUpdateDoc<MailboxDoc, { readonly record: SentReceiptRecord; readonly existing: boolean }>(
      this.runtime,
      this.docNames.mailbox(sender.address),
      (raw) => parseMailboxDoc(raw, sender.address),
      (doc) => {
        const found = doc.sentReceipts.find((item) => item.messageId === input.messageId);
        if (found !== undefined) {
          if (!targetMatchesInput(found, input.to) || !safeEqualHex(found.payloadHash, payloadHash)) {
            return err(makeAgentMailError(AgentMailErrorKind.IdempotencyConflict, AgentMailText.IdempotencyConflict(input.messageId)));
          }
          if (found.cursor !== undefined || found.contended === true) {
            return ok({ doc, result: { record: found, existing: true }, skipWrite: true });
          }
          const shared: SentReceiptRecord = { ...found, contended: true };
          const sentReceipts = doc.sentReceipts.map((item) => item === found ? shared : item);
          return ok({ doc: { ...doc, sentReceipts }, result: { record: shared, existing: true } });
        }
        if (doc.retiredSentIds.includes(retiredId)) {
          return err(makeAgentMailError(AgentMailErrorKind.ReplayRetired, AgentMailText.ReplayRetired(input.messageId)));
        }
        const compacted = compactMailbox({
          mailbox: doc,
          nextCursor: doc.nextCursor,
          messages: [...doc.messages],
          receipts: [...doc.receipts],
          sentReceipts: [...doc.sentReceipts, newRecord],
          retiredSentIds: [...doc.retiredSentIds],
          retiredReceivedIds: [...doc.retiredReceivedIds],
          droppedAckedCount: doc.droppedAckedCount,
          config: this.runtime.config,
          retireSentId: (id) => this.retiredIdFor(sender.address, id),
          retireReceivedId: (fromAddress, id) => this.retiredReceivedIdFor(fromAddress, sender.address, id),
        });
        if (isErr(compacted)) {
          return compacted;
        }
        return ok({ doc: compacted.value.doc, json: compacted.value.json, result: { record: newRecord, existing: false } });
      },
      (next) => (next.json === undefined ? serializeBounded(next.doc, this.runtime.config.maxMailboxBytes, AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull) : ok(next.json)),
    );
  }

  private releaseSentPin(senderAddress: string, pinned: SentReceiptRecord, reason: AgentMailErrorKind): Promise<Result<boolean, AgentMailError>> {
    const { messageId, payloadHash } = pinned;
    const retired = reason === AgentMailErrorKind.ReplayRetired;
    return casUpdateDoc(
      this.runtime,
      this.docNames.mailbox(senderAddress),
      (raw) => parseMailboxDoc(raw, senderAddress),
      (doc) => {
        const idx = doc.sentReceipts.findIndex((item) => item.messageId === messageId);
        if (idx < 0) {
          return ok({ doc, result: false, skipWrite: true });
        }
        const current = doc.sentReceipts[idx];
        if (current === undefined || current.cursor !== undefined || (!retired && current.contended === true) || !safeEqualHex(current.payloadHash, payloadHash)) {
          return ok({ doc, result: false, skipWrite: true });
        }
        const nextSent = [...doc.sentReceipts.slice(0, idx), ...doc.sentReceipts.slice(idx + 1)];
        const compacted = compactMailbox({
          mailbox: doc,
          nextCursor: doc.nextCursor,
          messages: [...doc.messages],
          receipts: [...doc.receipts],
          sentReceipts: nextSent,
          retiredSentIds: retired ? [...doc.retiredSentIds, this.retiredIdFor(senderAddress, messageId)] : [...doc.retiredSentIds],
          retiredReceivedIds: [...doc.retiredReceivedIds],
          droppedAckedCount: doc.droppedAckedCount,
          config: this.runtime.config,
          retireSentId: (id) => this.retiredIdFor(senderAddress, id),
          retireReceivedId: (fromAddress, id) => this.retiredReceivedIdFor(fromAddress, senderAddress, id),
        });
        if (isErr(compacted)) {
          return compacted;
        }
        return ok({ doc: compacted.value.doc, json: compacted.value.json, result: true });
      },
      (next) => (next.json === undefined ? serializeBounded(next.doc, this.runtime.config.maxMailboxBytes, AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull) : ok(next.json)),
    );
  }

  private finalizeSentReceipt(senderAddress: string, pinned: SentReceiptRecord, cursor: number, storedAtMs: number): Promise<Result<boolean, AgentMailError>> {
    return casUpdateDoc(
      this.runtime,
      this.docNames.mailbox(senderAddress),
      (raw) => parseMailboxDoc(raw, senderAddress),
      (doc) => {
        const idx = doc.sentReceipts.findIndex((item) => item.messageId === pinned.messageId);
        if (idx < 0) {
          return ok({ doc, result: false, skipWrite: true });
        }
        const current = doc.sentReceipts[idx];
        if (current !== undefined && !safeEqualHex(current.payloadHash, pinned.payloadHash)) {
          return err(makeAgentMailError(AgentMailErrorKind.IdempotencyConflict, AgentMailText.IdempotencyConflict(pinned.messageId)));
        }
        if (current === undefined || current.cursor !== undefined) {
          return ok({ doc, result: false, skipWrite: true });
        }
        const nextSent = [...doc.sentReceipts];
        const { contended: _contended, ...record } = current;
        nextSent[idx] = { ...record, cursor, storedAtMs };
        const compacted = compactMailbox({
          mailbox: doc,
          nextCursor: doc.nextCursor,
          messages: [...doc.messages],
          receipts: [...doc.receipts],
          sentReceipts: nextSent,
          retiredSentIds: [...doc.retiredSentIds],
          retiredReceivedIds: [...doc.retiredReceivedIds],
          droppedAckedCount: doc.droppedAckedCount,
          config: this.runtime.config,
          retireSentId: (id) => this.retiredIdFor(senderAddress, id),
          retireReceivedId: (fromAddress, id) => this.retiredReceivedIdFor(fromAddress, senderAddress, id),
        });
        if (isErr(compacted)) {
          return compacted;
        }
        return ok({ doc: compacted.value.doc, json: compacted.value.json, result: true });
      },
      (next) => (next.json === undefined ? serializeBounded(next.doc, this.runtime.config.maxMailboxBytes, AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull) : ok(next.json)),
    );
  }

  private async deliverToRecipient(
    sender: BindingRecord,
    pinned: SentReceiptRecord,
    input: SendInput,
    now: number,
  ): Promise<Result<{ readonly receipt: ReceiptRecord; readonly matchingMessage: MailRecord | undefined; readonly duplicate: boolean }, AgentMailError>> {
    const receivedTombstone = this.retiredReceivedIdFor(sender.address, pinned.toAddress, input.messageId);
    return casUpdateDoc<MailboxDoc, { readonly receipt: ReceiptRecord; readonly matchingMessage: MailRecord | undefined; readonly duplicate: boolean }>(
      this.runtime,
      this.docNames.mailbox(pinned.toAddress),
      (raw) => parseMailboxDoc(raw, pinned.toAddress),
      (doc) => {
        const existing = doc.receipts.find(
          (item) => item.fromAddress === sender.address && item.messageId === input.messageId,
        );
        if (existing !== undefined) {
          if (!safeEqualHex(existing.payloadHash, pinned.payloadHash)) {
            return err(makeAgentMailError(AgentMailErrorKind.IdempotencyConflict, AgentMailText.IdempotencyConflict(input.messageId)));
          }
          const matchingMessage = doc.messages.find((msg) => msg.cursor === existing.cursor);
          return ok({ doc, result: { receipt: existing, matchingMessage, duplicate: true }, skipWrite: true });
        }
        if (doc.retiredReceivedIds.includes(receivedTombstone)) {
          return err(makeAgentMailError(AgentMailErrorKind.ReplayRetired, AgentMailText.ReplayRetired(input.messageId)));
        }
        const cursor = doc.nextCursor;
        const mailRecord: MailRecord = {
          cursor,
          messageId: input.messageId,
          fromAddress: sender.address,
          fromGeneration: sender.generation,
          toAddress: pinned.toAddress,
          toGeneration: pinned.toGeneration,
          ...(pinned.toAlias === undefined ? {} : { toAlias: pinned.toAlias }),
          kind: input.kind,
          body: input.body,
          ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
          createdAtMs: now,
          state: MailState.Stored,
        };
        const receipt: ReceiptRecord = {
          fromAddress: sender.address,
          messageId: input.messageId,
          payloadHash: pinned.payloadHash,
          cursor,
          toAddress: pinned.toAddress,
          toGeneration: pinned.toGeneration,
          ...(pinned.toAlias === undefined ? {} : { toAlias: pinned.toAlias }),
          state: MailState.Stored,
          storedAtMs: now,
        };
        const compacted = compactMailbox({
          mailbox: doc,
          nextCursor: cursor + 1,
          messages: [...doc.messages, mailRecord],
          receipts: [...doc.receipts, receipt],
          sentReceipts: [...doc.sentReceipts],
          retiredSentIds: [...doc.retiredSentIds],
          retiredReceivedIds: [...doc.retiredReceivedIds],
          droppedAckedCount: doc.droppedAckedCount,
          config: this.runtime.config,
          retireSentId: (id) => this.retiredIdFor(pinned.toAddress, id),
          retireReceivedId: (fromAddress, id) => this.retiredReceivedIdFor(fromAddress, pinned.toAddress, id),
        });
        if (isErr(compacted)) {
          return compacted;
        }
        return ok({ doc: compacted.value.doc, json: compacted.value.json, result: { receipt, matchingMessage: mailRecord, duplicate: false } });
      },
      (next) => (next.json === undefined ? serializeBounded(next.doc, this.runtime.config.maxMailboxBytes, AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull) : ok(next.json)),
    );
  }

  private async markReplyAnswered(
    senderAddress: string,
    recipientAddress: string,
    replyToMessageId: string,
    answerMessageId: string,
    now: number,
  ): Promise<boolean> {
    const outcome = await casUpdateDoc(
      this.runtime,
      this.docNames.mailbox(senderAddress),
      (raw) => parseMailboxDoc(raw, senderAddress),
      (doc) => {
        const idx = doc.messages.findIndex((msg) => msg.fromAddress === recipientAddress && msg.messageId === replyToMessageId);
        const receiptIdx = doc.receipts.findIndex((item) => item.fromAddress === recipientAddress && item.messageId === replyToMessageId);
        if (idx < 0 && receiptIdx < 0) {
          return ok({ doc, result: false, skipWrite: true });
        }
        const currentMsg = idx < 0 ? undefined : doc.messages[idx];
        const currentReceipt = receiptIdx < 0 ? undefined : doc.receipts[receiptIdx];
        if (currentMsg !== undefined && currentMsg.state === MailState.Answered) {
          return ok({ doc, result: currentMsg.answeredByMessageId === answerMessageId, skipWrite: true });
        }
        if (currentMsg === undefined && currentReceipt !== undefined && currentReceipt.state === MailState.Answered) {
          return ok({ doc, result: false, skipWrite: true });
        }
        const nextMessages = [...doc.messages];
        if (currentMsg !== undefined) {
          nextMessages[idx] = {
            ...currentMsg,
            state: MailState.Answered,
            ackedAtMs: currentMsg.ackedAtMs ?? now,
            answeredAtMs: now,
            answeredByMessageId: answerMessageId,
          };
        }
        const nextReceipts = [...doc.receipts];
        if (currentReceipt !== undefined) {
          nextReceipts[receiptIdx] = promoteReceiptState(currentReceipt, MailState.Answered, now, now);
        }
        const compacted = compactMailbox({
          mailbox: doc,
          nextCursor: doc.nextCursor,
          messages: nextMessages,
          receipts: nextReceipts,
          sentReceipts: [...doc.sentReceipts],
          retiredSentIds: [...doc.retiredSentIds],
          retiredReceivedIds: [...doc.retiredReceivedIds],
          droppedAckedCount: doc.droppedAckedCount,
          config: this.runtime.config,
          retireSentId: (id) => this.retiredIdFor(senderAddress, id),
          retireReceivedId: (fromAddress, id) => this.retiredReceivedIdFor(fromAddress, senderAddress, id),
        });
        if (isErr(compacted)) {
          return ok({ doc, result: false, skipWrite: true });
        }
        return ok({ doc: compacted.value.doc, json: compacted.value.json, result: true });
      },
      (next) => (next.json === undefined ? serializeBounded(next.doc, this.runtime.config.maxMailboxBytes, AgentMailErrorKind.MailboxFull, AgentMailText.MailboxFull) : ok(next.json)),
    );
    return isErr(outcome) ? false : outcome.value;
  }

  private async lookupSafeReceipt(
    directory: DirectoryDoc,
    bindings: BindingsDoc,
    ownMailbox: MailboxDoc,
    caller: BindingRecord,
    input: DiscoverInput,
  ): Promise<Result<ReceiptLookupResult | null, AgentMailError>> {
    const check = input.checkReceipt;
    if (check === undefined) {
      return ok(null);
    }
    if (!isValidBoundedText(check.messageId, AGENT_MAIL_MAX_MESSAGE_ID_BYTES)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidMessageId));
    }
    const target = this.resolveRecipientFromDir(directory, check.recipient);
    if (isErr(target)) {
      return target;
    }
    const access = this.validateReceiptAccessPolicy(bindings, caller, target.value, input.allowedScopes, input.allowedRecipients);
    if (isErr(access)) {
      return access;
    }
    const retiredId = this.retiredIdFor(caller.address, check.messageId);
    if (ownMailbox.retiredSentIds.includes(retiredId)) {
      return err(makeAgentMailError(AgentMailErrorKind.ReplayRetired, AgentMailText.ReplayRetired(check.messageId)));
    }
    const recipientMailbox = await this.readMailboxDoc(target.value.toAddress);
    if (isErr(recipientMailbox)) {
      return recipientMailbox;
    }
    const found = recipientMailbox.value.doc.receipts.find(
      (item) => item.fromAddress === caller.address && item.messageId === check.messageId,
    );
    if (found === undefined) {
      return ok(null);
    }
    const matchingMessage = recipientMailbox.value.doc.messages.find((msg) => msg.cursor === found.cursor);
    return ok(receiptToLookup(found, matchingMessage));
  }

  private async upsertDirectoryPresence(
    record: BindingRecord,
    status: AgentMailStatus,
    label: string | undefined,
    now: number,
    expiresAtMs: number,
  ): Promise<Result<PublicAgentEntry, AgentMailError>> {
    return casUpdateDoc(
      this.runtime,
      this.docNames.directory,
      (raw) => parseDirectoryDoc(raw, this.workspace),
      (doc) => {
        const previous = doc.agents[record.address];
        const nextLabel = label ?? previous?.label;
        const entry: PublicAgentEntry = {
          address: record.address,
          ...(nextLabel === undefined ? {} : { label: nextLabel }),
          generation: record.generation,
          status,
          createdAtMs: previous?.createdAtMs ?? record.createdAtMs,
          updatedAtMs: now,
          expiresAtMs,
        };
        return ok({ doc: { ...doc, agents: { ...doc.agents, [record.address]: entry } }, result: entry });
      },
      (next) => serializeBounded(next.doc, this.runtime.config.maxDirectoryBytes, AgentMailErrorKind.RegistryFull, AgentMailText.DirectoryFull),
    );
  }

  private async waitWithEvents(
    mailboxDocName: string,
    input: WaitForInboxInput,
    initial: ReadInboxResult,
    deadlineMs: number,
  ): Promise<Result<{ readonly latest: ReadInboxResult; readonly done: boolean; readonly timedOut: boolean; readonly aborted: boolean; readonly usedEvents: boolean }, AgentMailError>> {
    const factory = this.events;
    if (factory === undefined) {
      return ok({ latest: initial, done: false, timedOut: false, aborted: false, usedEvents: false });
    }
    let subscription: CoreEventFeed;
    try {
      subscription = factory({ docs: [mailboxDocName] });
      subscription.start();
    } catch {
      return ok({ latest: initial, done: false, timedOut: false, aborted: false, usedEvents: false });
    }
    const iterator = subscription.feed[Symbol.asyncIterator]();
    let timer: NodeJS.Timeout | null = null;
    let onAbort: (() => void) | null = null;
    const stopPromise = new Promise<boolean>((resolve) => {
      const remaining = Math.max(0, Math.ceil(deadlineMs - performance.now()));
      timer = setTimeout(() => { resolve(false); }, remaining);
      if (input.signal !== undefined) {
        onAbort = (): void => { resolve(true); };
        input.signal.addEventListener(AgentMailText.AbortEvent, onAbort, { once: true });
        if (input.signal.aborted) {
          onAbort();
        }
      }
    });
    let latest = initial;
    try {
      while (true) {
        const raced = await Promise.race([
          iterator.next().then(
            (step) => ({ kind: WaitRaceKind.Step, step }),
            () => ({ kind: WaitRaceKind.Error, step: null }),
          ),
          stopPromise.then((aborted) => ({ kind: WaitRaceKind.Stop, aborted })),
        ]);
        if (raced.kind === WaitRaceKind.Stop) {
          return ok({ latest, done: true, timedOut: !raced.aborted, aborted: raced.aborted, usedEvents: true });
        }
        if (raced.kind === WaitRaceKind.Error || raced.step === null || raced.step.done === true) {
          return ok({ latest, done: false, timedOut: false, aborted: false, usedEvents: false });
        }
        if (!docEventMatches(raced.step.value, mailboxDocName)) {
          continue;
        }
        const refreshed = await this.readInbox(input);
        if (isErr(refreshed)) {
          return refreshed;
        }
        latest = refreshed.value;
        if (latest.messages.length > 0) {
          return ok({ latest, done: true, timedOut: false, aborted: false, usedEvents: true });
        }
      }
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
      if (onAbort !== null && input.signal !== undefined) {
        input.signal.removeEventListener(AgentMailText.AbortEvent, onAbort);
      }
      try {
        await subscription.close();
      } catch {
      }
    }
  }

  private generateAddress(existing: Readonly<Record<string, BindingRecord>>): string {
    while (true) {
      const id16 = this.randomBytesFn(AGENT_MAIL_ADDRESS_RANDOM_BYTES).toString(HEX_ENCODING);
      const candidate = AGENT_MAIL_ADDRESS_PREFIX + id16;
      if (!Object.hasOwn(existing, candidate) && AgentMailPattern.Address.test(candidate)) {
        return candidate;
      }
    }
  }

  private verifyBinding(doc: BindingsDoc, caller: ParsedCaller, now: number, requireActive: boolean): Result<BindingRecord, AgentMailError> {
    const mapped = doc.bySessionKey[caller.sessionKeyHash];
    if (mapped === undefined) {
      return err(makeAgentMailError(AgentMailErrorKind.Unauthorized, AgentMailText.Unauthorized));
    }
    const found = doc.byAddress[mapped];
    if (found === undefined || found.sessionKeyHash === undefined || !safeEqualHex(found.sessionKeyHash, caller.sessionKeyHash)) {
      return err(makeAgentMailError(AgentMailErrorKind.Unauthorized, AgentMailText.Unauthorized));
    }
    if (caller.address !== null && caller.address !== found.address) {
      return err(makeAgentMailError(AgentMailErrorKind.Unauthorized, AgentMailText.Unauthorized));
    }
    if (found.scope !== caller.scope) {
      return err(makeAgentMailError(AgentMailErrorKind.Unauthorized, AgentMailText.Unauthorized));
    }
    if (found.revokedAtMs !== undefined) {
      return err(makeAgentMailError(AgentMailErrorKind.BindingRevoked, AgentMailText.BindingRevoked));
    }
    if (requireActive && found.expiresAtMs <= now) {
      return err(makeAgentMailError(AgentMailErrorKind.BindingExpired, AgentMailText.BindingExpired));
    }
    return ok(found);
  }

  private applyEnroll(
    doc: BindingsDoc,
    caller: ParsedCaller,
    fork: boolean,
    now: number,
    expiresAtMs: number,
  ): Result<{ readonly doc: BindingsDoc; readonly result: { readonly record: BindingRecord; readonly resumed: boolean } }, AgentMailError> {
    const existingAddress = doc.bySessionKey[caller.sessionKeyHash];
    if (existingAddress !== undefined) {
      const existing = doc.byAddress[existingAddress];
      if (existing === undefined) {
        return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.MissingBindingForSession));
      }
      if (existing.scope !== caller.scope || existing.sessionKeyHash === undefined || !safeEqualHex(existing.sessionKeyHash, caller.sessionKeyHash)) {
        return err(makeAgentMailError(AgentMailErrorKind.Unauthorized, AgentMailText.Unauthorized));
      }
      if (caller.address !== null && caller.address !== existingAddress) {
        return err(makeAgentMailError(AgentMailErrorKind.Unauthorized, AgentMailText.Unauthorized));
      }
      if (existing.revokedAtMs !== undefined) {
        return err(makeAgentMailError(AgentMailErrorKind.BindingRevoked, AgentMailText.BindingRevoked));
      }
      if (!fork) {
        const updated: BindingRecord = { ...existing, updatedAtMs: now, expiresAtMs };
        return ok({ doc: { ...doc, byAddress: { ...doc.byAddress, [updated.address]: updated } }, result: { record: updated, resumed: true } });
      }
      const detachedOld: BindingRecord = {
        address: existing.address,
        scope: existing.scope,
        generation: existing.generation,
        createdAtMs: existing.createdAtMs,
        updatedAtMs: now,
        expiresAtMs: existing.expiresAtMs,
        ...(existing.revokedAtMs === undefined ? {} : { revokedAtMs: existing.revokedAtMs }),
        ...(existing.forkedFrom === undefined ? {} : { forkedFrom: existing.forkedFrom }),
      };
      const newAddress = this.generateAddress(doc.byAddress);
      const forkedRecord: BindingRecord = {
        address: newAddress,
        scope: caller.scope,
        sessionKeyHash: caller.sessionKeyHash,
        generation: AGENT_MAIL_INITIAL_GENERATION,
        createdAtMs: now,
        updatedAtMs: now,
        expiresAtMs,
        forkedFrom: existing.address,
      };
      return ok({
        doc: {
          ...doc,
          byAddress: { ...doc.byAddress, [detachedOld.address]: detachedOld, [newAddress]: forkedRecord },
          bySessionKey: { ...doc.bySessionKey, [caller.sessionKeyHash]: newAddress },
        },
        result: { record: forkedRecord, resumed: false },
      });
    }
    if (caller.address !== null) {
      return err(makeAgentMailError(AgentMailErrorKind.Unauthorized, AgentMailText.Unauthorized));
    }
    const newAddress = this.generateAddress(doc.byAddress);
    const created: BindingRecord = {
      address: newAddress,
      scope: caller.scope,
      sessionKeyHash: caller.sessionKeyHash,
      generation: AGENT_MAIL_INITIAL_GENERATION,
      createdAtMs: now,
      updatedAtMs: now,
      expiresAtMs,
    };
    return ok({
      doc: {
        ...doc,
        byAddress: { ...doc.byAddress, [newAddress]: created },
        bySessionKey: { ...doc.bySessionKey, [caller.sessionKeyHash]: newAddress },
      },
      result: { record: created, resumed: false },
    });
  }

  private resolveRecipientFromDir(directory: DirectoryDoc, target: string): Result<ResolvedTarget, AgentMailError> {
    if (!isString(target) || target.length === 0) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidAddress));
    }
    if (target.startsWith(AGENT_MAIL_ALIAS_PREFIX)) {
      const normalized = normalizeAlias(target);
      if (isErr(normalized)) {
        return normalized;
      }
      const aliasRecord = directory.aliases[normalized.value];
      if (aliasRecord === undefined) {
        return err(makeAgentMailError(AgentMailErrorKind.AliasNotFound, AgentMailText.AliasNotFound(normalized.value)));
      }
      return ok({ toAddress: aliasRecord.address, toGeneration: aliasRecord.generation, toAlias: aliasRecord.alias });
    }
    if (!AgentMailPattern.Address.test(target)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidAddress));
    }
    const entry = directory.agents[target];
    if (entry === undefined) {
      return err(makeAgentMailError(AgentMailErrorKind.RecipientNotFound, AgentMailText.RecipientNotFound(target)));
    }
    return ok({ toAddress: entry.address, toGeneration: entry.generation });
  }

  private isRecipientAllowed(allowed: readonly string[], toAddress: string, toAlias: string | undefined): boolean {
    if (allowed.includes(toAddress)) {
      return true;
    }
    if (toAlias === undefined) {
      return false;
    }
    return allowed.includes(AGENT_MAIL_ALIAS_PREFIX + toAlias) || allowed.includes(toAlias);
  }

  private async readDirectoryOrNull(): Promise<Result<DirectoryDoc, AgentMailError>> {
    const directory = await this.readDirectoryDoc();
    return isErr(directory) ? directory : ok(directory.value.doc);
  }

  private readDirectoryDoc(): Promise<Result<DocSnapshot<DirectoryDoc>, AgentMailError>> {
    return readParsedDoc(this.runtime, this.docNames.directory, (raw) => parseDirectoryDoc(raw, this.workspace));
  }

  private readBindingsDoc(): Promise<Result<DocSnapshot<BindingsDoc>, AgentMailError>> {
    return readParsedDoc(this.runtime, this.docNames.bindings, (raw) => parseBindingsDoc(raw, this.workspace));
  }

  private readMailboxDoc(address: string): Promise<Result<DocSnapshot<MailboxDoc>, AgentMailError>> {
    return readParsedDoc(this.runtime, this.docNames.mailbox(address), (raw) => parseMailboxDoc(raw, address));
  }
}
