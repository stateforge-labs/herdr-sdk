import { Buffer } from 'node:buffer';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  AGENT_MAIL_ADDRESS_PREFIX,
  AGENT_MAIL_ALIAS_PREFIX,
  AGENT_MAIL_BND_SUFFIX,
  AGENT_MAIL_DIR_SUFFIX,
  AGENT_MAIL_DOC_LIMIT_BYTES,
  AGENT_MAIL_FIRST_CURSOR,
  AGENT_MAIL_MAILBOX_SEGMENT,
  AGENT_MAIL_MAX_LABEL_BYTES,
  AGENT_MAIL_MAX_SCOPE_BYTES,
  AGENT_MAIL_MAX_SESSION_BYTES,
  AGENT_MAIL_RETIRED_ID_HEX_LEN,
  AGENT_MAIL_SCHEMA_VERSION,
  AGENT_MAIL_WORKSPACE_HASH_LEN,
  AgentMailDomain,
  AgentMailErrorKind,
  AgentMailField,
  AgentMailPattern,
  AgentMailStatus,
  AgentMailText,
  CORE_AGENT_DOC_PREFIX,
  CORE_DOC_MAX_NAME_LENGTH,
  EMPTY_AGENT_TEXT,
  HASH_ALGORITHM,
  HEX_ENCODING,
  LENGTH_SEPARATOR,
  MailState,
  NUL_SEPARATOR,
  UTF8_ENCODING,
} from './agent-mail-constants.ts';
import type {
  AgentMailDocNames,
  AgentMailError,
  AliasRecord,
  BindingRecord,
  BindingsDoc,
  CallerIdentity,
  DirectoryDoc,
  MailRecord,
  MailboxDoc,
  ParsedCaller,
  PublicAgentEntry,
  ReceiptRecord,
  SentReceiptRecord,
} from './agent-mail-types.ts';
import { err, isErr, isFields, isNumber, isString, ok } from './kernel.ts';
import type { Result } from './kernel.ts';

const VALID_STATUSES: ReadonlySet<string> = new Set([AgentMailStatus.Active, AgentMailStatus.Expired]);
const VALID_MAIL_STATES: ReadonlySet<string> = new Set([MailState.Stored, MailState.Acknowledged, MailState.Answered]);

export function makeAgentMailError(kind: AgentMailErrorKind, detail: string, code?: number, reason?: string): AgentMailError {
  return {
    kind,
    detail,
    ...(code === undefined ? {} : { code }),
    ...(reason === undefined ? {} : { reason }),
  };
}

export function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return isFields(value) && !Array.isArray(value);
}

export function isSafeNonNegInt(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}

export function isSafePosInt(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value) && value > 0;
}

export function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, UTF8_ENCODING);
}

export function hashWithDomain(domain: string, parts: readonly string[], secret?: string): string {
  const hasher = secret !== undefined
    ? createHmac(HASH_ALGORITHM, secret)
    : createHash(HASH_ALGORITHM);
  const encodedParts = [domain, ...parts].map((part) => String(utf8Bytes(part)) + LENGTH_SEPARATOR + part);
  hasher.update(encodedParts.join(NUL_SEPARATOR), UTF8_ENCODING);
  return hasher.digest(HEX_ENCODING);
}

export function computeRetiredSentId(workspace: string, senderAddress: string, messageId: string, secret?: string): string {
  return hashWithDomain(AgentMailDomain.RetiredSent, [workspace, senderAddress, messageId], secret).slice(0, AGENT_MAIL_RETIRED_ID_HEX_LEN);
}

export function computeRetiredReceivedId(workspace: string, senderAddress: string, recipientAddress: string, messageId: string, secret?: string): string {
  return hashWithDomain(AgentMailDomain.RetiredReceived, [workspace, senderAddress, recipientAddress, messageId], secret).slice(0, AGENT_MAIL_RETIRED_ID_HEX_LEN);
}

export function safeEqualHex(expectedHex: string, actualHex: string): boolean {
  if (!AgentMailPattern.HexDigest.test(expectedHex) || !AgentMailPattern.HexDigest.test(actualHex)) {
    return false;
  }
  const expected = Buffer.from(expectedHex, HEX_ENCODING);
  const actual = Buffer.from(actualHex, HEX_ENCODING);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function isValidBoundedText(value: unknown, maxBytes: number): value is string {
  return isString(value) && value.length > 0 && !AgentMailPattern.ControlChars.test(value) && utf8Bytes(value) <= maxBytes;
}

function isValidSessionText(value: unknown): value is string {
  return (
    isString(value) &&
    value.length > 0 &&
    value === value.trim() &&
    !AgentMailPattern.ControlChars.test(value) &&
    utf8Bytes(value) <= AGENT_MAIL_MAX_SESSION_BYTES
  );
}

export function validateHashSecret(secret: string | undefined): string | undefined {
  if (secret === undefined) {
    return undefined;
  }
  if (!isString(secret) || secret.length === 0 || secret !== secret.trim() || AgentMailPattern.ControlChars.test(secret)) {
    throw new Error(AgentMailText.InvalidHashSecret);
  }
  return secret;
}

export function isValidCoreDocName(name: string): boolean {
  return (
    isString(name) &&
    name.length > 0 &&
    name.length <= CORE_DOC_MAX_NAME_LENGTH &&
    AgentMailPattern.CoreDocName.test(name) &&
    !AgentMailPattern.TerminalAddress.test(name)
  );
}

export function isCoreAgentDocName(name: string): boolean {
  return isString(name) && AgentMailPattern.CoreAgentDocName.test(name);
}

export function agentMailDocNames(workspace: string): Result<AgentMailDocNames, AgentMailError> {
  if (!isString(workspace) || !AgentMailPattern.WorkspaceSlug.test(workspace)) {
    return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidWorkspace));
  }
  const ws8 = hashWithDomain(AgentMailDomain.Workspace, [workspace]).slice(0, AGENT_MAIL_WORKSPACE_HASH_LEN);
  const prefix = CORE_AGENT_DOC_PREFIX + ws8;
  const directory = prefix + AGENT_MAIL_DIR_SUFFIX;
  const bindings = prefix + AGENT_MAIL_BND_SUFFIX;
  if (!isValidCoreDocName(directory) || !isValidCoreDocName(bindings)) {
    return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidDocName(directory)));
  }
  return ok({
    prefix,
    directory,
    bindings,
    mailbox(address: string): string {
      if (!isString(address) || !AgentMailPattern.Address.test(address)) {
        throw new Error(AgentMailText.InvalidAddress);
      }
      const id16 = address.slice(AGENT_MAIL_ADDRESS_PREFIX.length);
      const name = prefix + AGENT_MAIL_MAILBOX_SEGMENT + id16;
      if (!isValidCoreDocName(name)) {
        throw new Error(AgentMailText.InvalidDocName(name));
      }
      return name;
    },
  });
}

export function normalizeAlias(raw: string): Result<string, AgentMailError> {
  if (!isString(raw)) {
    return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidAlias));
  }
  const stripped = raw.startsWith(AGENT_MAIL_ALIAS_PREFIX) ? raw.slice(1) : raw;
  const lower = stripped.toLowerCase();
  if (!AgentMailPattern.AliasSlug.test(lower)) {
    return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidAlias));
  }
  return ok(lower);
}

export function parseAliasSet(rawAliases: readonly string[] | undefined): Result<ReadonlySet<string> | null, AgentMailError> {
  if (rawAliases === undefined) {
    return ok(null);
  }
  const result = new Set<string>();
  for (const raw of rawAliases) {
    const normalized = normalizeAlias(raw);
    if (isErr(normalized)) {
      return normalized;
    }
    result.add(normalized.value);
  }
  return ok(result);
}

export function parseCallerIdentity(
  caller: CallerIdentity,
  workspace: string,
  hashSecret?: string,
): Result<ParsedCaller, AgentMailError> {
  if (!isPlainRecord(caller) || !isValidBoundedText(caller.scope, AGENT_MAIL_MAX_SCOPE_BYTES)) {
    return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidScope));
  }
  if (Object.hasOwn(caller, AgentMailField.BindingToken)) {
    return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.BindingTokenRemoved));
  }
  let sessionKeyHash: string | null = null;
  if (caller.sessionKey !== undefined) {
    if (!isValidSessionText(caller.sessionKey)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidSessionValue));
    }
    sessionKeyHash = hashWithDomain(AgentMailDomain.Session, [workspace, caller.scope, caller.sessionKey], hashSecret);
  } else if (caller.bindingHandle !== undefined) {
    if (!isValidSessionText(caller.bindingHandle)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidSessionValue));
    }
    sessionKeyHash = hashWithDomain(AgentMailDomain.Handle, [workspace, caller.scope, caller.bindingHandle], hashSecret);
  }
  let address: string | null = null;
  if (caller.address !== undefined) {
    if (!isString(caller.address) || !AgentMailPattern.Address.test(caller.address)) {
      return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidAddress));
    }
    address = caller.address;
  }
  if (sessionKeyHash === null) {
    return err(makeAgentMailError(AgentMailErrorKind.BindingRequired, AgentMailText.BindingRequired));
  }
  return ok({ scope: caller.scope, sessionKeyHash, address });
}

export function parseOptionalLabel(label: string | undefined): Result<string | undefined, AgentMailError> {
  if (label === undefined) {
    return ok(undefined);
  }
  const trimmed = isString(label) ? label.trim() : EMPTY_AGENT_TEXT;
  if (!isValidBoundedText(trimmed, AGENT_MAIL_MAX_LABEL_BYTES)) {
    return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidLabel));
  }
  return ok(trimmed);
}

export function parseTtlMs(ttlMs: number | undefined, defaultTtlMs: number, maxTtlMs: number): Result<number, AgentMailError> {
  const value = ttlMs ?? defaultTtlMs;
  if (!isSafePosInt(value) || value > maxTtlMs) {
    return err(makeAgentMailError(AgentMailErrorKind.InvalidInput, AgentMailText.InvalidTtl));
  }
  return ok(value);
}

export function assertPositiveOption(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(AgentMailText.InvalidOption(name));
  }
  return value;
}

export function assertNonNegOption(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(AgentMailText.InvalidOption(name));
  }
  return value;
}

export function assertDocByteOption(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1 || value >= AGENT_MAIL_DOC_LIMIT_BYTES) {
    throw new Error(AgentMailText.InvalidOption(name));
  }
  return value;
}

function emptyDirectory(workspace: string): DirectoryDoc {
  return { schemaVersion: AGENT_MAIL_SCHEMA_VERSION, workspace, agents: {}, aliases: {} };
}

function emptyBindings(workspace: string): BindingsDoc {
  return { schemaVersion: AGENT_MAIL_SCHEMA_VERSION, workspace, byAddress: {}, bySessionKey: {} };
}

export function emptyMailbox(address: string): MailboxDoc {
  return {
    schemaVersion: AGENT_MAIL_SCHEMA_VERSION,
    address,
    nextCursor: AGENT_MAIL_FIRST_CURSOR,
    oldestRetainedCursor: AGENT_MAIL_FIRST_CURSOR,
    droppedAckedCount: 0,
    messages: [],
    receipts: [],
    sentReceipts: [],
    retiredSentIds: [],
    retiredReceivedIds: [],
  };
}

function checkDocSchemaVersion(raw: unknown): Result<Readonly<Record<string, unknown>>, AgentMailError> {
  if (!isPlainRecord(raw)) {
    return err(makeAgentMailError(AgentMailErrorKind.IncompatibleSchema, AgentMailText.IncompatibleSchema(typeof raw)));
  }
  const version = raw[AgentMailField.SchemaVersion];
  if (!isSafePosInt(version) || version !== AGENT_MAIL_SCHEMA_VERSION) {
    return err(makeAgentMailError(AgentMailErrorKind.IncompatibleSchema, AgentMailText.IncompatibleSchema(version)));
  }
  return ok(raw);
}

function parsePublicAgentEntry(key: string, raw: unknown): Result<PublicAgentEntry, AgentMailError> {
  if (!AgentMailPattern.Address.test(key) || !isPlainRecord(raw)) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.Agents)));
  }
  const address = raw[AgentMailField.Address];
  const label = raw[AgentMailField.Label];
  const generation = raw[AgentMailField.Generation];
  const status = raw[AgentMailField.Status];
  const createdAtMs = raw[AgentMailField.CreatedAtMs];
  const updatedAtMs = raw[AgentMailField.UpdatedAtMs];
  const expiresAtMs = raw[AgentMailField.ExpiresAtMs];
  if (
    address !== key ||
    (label !== undefined && !isString(label)) ||
    !isSafePosInt(generation) ||
    !isString(status) ||
    !VALID_STATUSES.has(status) ||
    !isSafeNonNegInt(createdAtMs) ||
    !isSafeNonNegInt(updatedAtMs) ||
    !isSafeNonNegInt(expiresAtMs)
  ) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.Agents)));
  }
  return ok({
    address,
    ...(label === undefined ? {} : { label }),
    generation,
    status: status as AgentMailStatus,
    createdAtMs,
    updatedAtMs,
    expiresAtMs,
  });
}

function parseAliasRecord(key: string, raw: unknown): Result<AliasRecord, AgentMailError> {
  if (!AgentMailPattern.AliasSlug.test(key) || !isPlainRecord(raw)) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.Aliases)));
  }
  const alias = raw[AgentMailField.Alias];
  const address = raw[AgentMailField.Address];
  const generation = raw[AgentMailField.Generation];
  const updatedAtMs = raw[AgentMailField.UpdatedAtMs];
  if (
    alias !== key ||
    !isString(address) ||
    !AgentMailPattern.Address.test(address) ||
    !isSafePosInt(generation) ||
    !isSafeNonNegInt(updatedAtMs)
  ) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.Aliases)));
  }
  return ok({ alias, address, generation, updatedAtMs });
}

export function parseDirectoryDoc(raw: unknown, expectedWorkspace: string): Result<DirectoryDoc, AgentMailError> {
  if (raw === null) {
    return ok(emptyDirectory(expectedWorkspace));
  }
  const checked = checkDocSchemaVersion(raw);
  if (isErr(checked)) {
    return checked;
  }
  const doc = checked.value;
  if (doc[AgentMailField.Workspace] !== expectedWorkspace) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.WorkspaceMismatch));
  }
  const rawAgents = doc[AgentMailField.Agents];
  const rawAliases = doc[AgentMailField.Aliases];
  if (!isPlainRecord(rawAgents) || !isPlainRecord(rawAliases)) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.Agents)));
  }
  const agents: Record<string, PublicAgentEntry> = {};
  for (const [key, value] of Object.entries(rawAgents)) {
    const parsed = parsePublicAgentEntry(key, value);
    if (isErr(parsed)) {
      return parsed;
    }
    agents[key] = parsed.value;
  }
  const aliases: Record<string, AliasRecord> = {};
  for (const [key, value] of Object.entries(rawAliases)) {
    const parsed = parseAliasRecord(key, value);
    if (isErr(parsed)) {
      return parsed;
    }
    aliases[key] = parsed.value;
  }
  return ok({ schemaVersion: AGENT_MAIL_SCHEMA_VERSION, workspace: expectedWorkspace, agents, aliases });
}

function parseBindingRecord(key: string, raw: unknown): Result<BindingRecord, AgentMailError> {
  if (!AgentMailPattern.Address.test(key) || !isPlainRecord(raw)) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.ByAddress)));
  }
  const address = raw[AgentMailField.Address];
  const scope = raw[AgentMailField.Scope];
  const sessionKeyHash = raw[AgentMailField.SessionKeyHash];
  const generation = raw[AgentMailField.Generation];
  const createdAtMs = raw[AgentMailField.CreatedAtMs];
  const updatedAtMs = raw[AgentMailField.UpdatedAtMs];
  const expiresAtMs = raw[AgentMailField.ExpiresAtMs];
  const revokedAtMs = raw[AgentMailField.RevokedAtMs];
  const forkedFrom = raw[AgentMailField.ForkedFrom];
  if (
    address !== key ||
    !isString(scope) ||
    scope.length === 0 ||
    (sessionKeyHash !== undefined && (!isString(sessionKeyHash) || !AgentMailPattern.HexDigest.test(sessionKeyHash))) ||
    !isSafePosInt(generation) ||
    !isSafeNonNegInt(createdAtMs) ||
    !isSafeNonNegInt(updatedAtMs) ||
    !isSafeNonNegInt(expiresAtMs) ||
    (revokedAtMs !== undefined && !isSafeNonNegInt(revokedAtMs)) ||
    (forkedFrom !== undefined && (!isString(forkedFrom) || !AgentMailPattern.Address.test(forkedFrom)))
  ) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.ByAddress)));
  }
  return ok({
    address,
    scope,
    ...(sessionKeyHash === undefined ? {} : { sessionKeyHash }),
    generation,
    createdAtMs,
    updatedAtMs,
    expiresAtMs,
    ...(revokedAtMs === undefined ? {} : { revokedAtMs }),
    ...(forkedFrom === undefined ? {} : { forkedFrom }),
  });
}

export function parseBindingsDoc(raw: unknown, expectedWorkspace: string): Result<BindingsDoc, AgentMailError> {
  if (raw === null) {
    return ok(emptyBindings(expectedWorkspace));
  }
  const checked = checkDocSchemaVersion(raw);
  if (isErr(checked)) {
    return checked;
  }
  const doc = checked.value;
  if (doc[AgentMailField.Workspace] !== expectedWorkspace) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.WorkspaceMismatch));
  }
  const rawByAddress = doc[AgentMailField.ByAddress];
  const rawBySessionKey = doc[AgentMailField.BySessionKey];
  if (!isPlainRecord(rawByAddress) || !isPlainRecord(rawBySessionKey)) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.ByAddress)));
  }
  const byAddress: Record<string, BindingRecord> = {};
  for (const [key, value] of Object.entries(rawByAddress)) {
    const parsed = parseBindingRecord(key, value);
    if (isErr(parsed)) {
      return parsed;
    }
    byAddress[key] = parsed.value;
  }
  const bySessionKey: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawBySessionKey)) {
    if (!AgentMailPattern.HexDigest.test(key) || !isString(value) || !AgentMailPattern.Address.test(value)) {
      return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.BySessionKey)));
    }
    bySessionKey[key] = value;
  }
  return ok({ schemaVersion: AGENT_MAIL_SCHEMA_VERSION, workspace: expectedWorkspace, byAddress, bySessionKey });
}

function parseMailRecord(raw: unknown): Result<MailRecord, AgentMailError> {
  if (!isPlainRecord(raw)) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.Messages)));
  }
  const cursor = raw[AgentMailField.Cursor];
  const messageId = raw[AgentMailField.MessageId];
  const fromAddress = raw[AgentMailField.FromAddress];
  const fromGeneration = raw[AgentMailField.FromGeneration];
  const toAddress = raw[AgentMailField.ToAddress];
  const toGeneration = raw[AgentMailField.ToGeneration];
  const toAlias = raw[AgentMailField.ToAlias];
  const kind = raw[AgentMailField.Kind];
  const body = raw[AgentMailField.Body];
  const replyTo = raw[AgentMailField.ReplyTo];
  const createdAtMs = raw[AgentMailField.CreatedAtMs];
  const state = raw[AgentMailField.State];
  const ackedAtMs = raw[AgentMailField.AckedAtMs];
  const answeredAtMs = raw[AgentMailField.AnsweredAtMs];
  const answeredByMessageId = raw[AgentMailField.AnsweredByMessageId];
  if (
    !isSafePosInt(cursor) ||
    !isString(messageId) ||
    messageId.length === 0 ||
    !isString(fromAddress) ||
    !AgentMailPattern.Address.test(fromAddress) ||
    !isSafePosInt(fromGeneration) ||
    !isString(toAddress) ||
    !AgentMailPattern.Address.test(toAddress) ||
    !isSafePosInt(toGeneration) ||
    (toAlias !== undefined && !isString(toAlias)) ||
    !isString(kind) ||
    kind.length === 0 ||
    !isString(body) ||
    (replyTo !== undefined && !isString(replyTo)) ||
    !isSafeNonNegInt(createdAtMs) ||
    !isString(state) ||
    !VALID_MAIL_STATES.has(state) ||
    (ackedAtMs !== undefined && !isSafeNonNegInt(ackedAtMs)) ||
    (answeredAtMs !== undefined && !isSafeNonNegInt(answeredAtMs)) ||
    (answeredByMessageId !== undefined && !isString(answeredByMessageId))
  ) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.Messages)));
  }
  return ok({
    cursor,
    messageId,
    fromAddress,
    fromGeneration,
    toAddress,
    toGeneration,
    ...(toAlias === undefined ? {} : { toAlias }),
    kind,
    body,
    ...(replyTo === undefined ? {} : { replyTo }),
    createdAtMs,
    state: state as MailState,
    ...(ackedAtMs === undefined ? {} : { ackedAtMs }),
    ...(answeredAtMs === undefined ? {} : { answeredAtMs }),
    ...(answeredByMessageId === undefined ? {} : { answeredByMessageId }),
  });
}

function parseReceiptRecord(raw: unknown): Result<ReceiptRecord, AgentMailError> {
  if (!isPlainRecord(raw)) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.Receipts)));
  }
  const fromAddress = raw[AgentMailField.FromAddress];
  const messageId = raw[AgentMailField.MessageId];
  const payloadHash = raw[AgentMailField.PayloadHash];
  const cursor = raw[AgentMailField.Cursor];
  const toAddress = raw[AgentMailField.ToAddress];
  const toGeneration = raw[AgentMailField.ToGeneration];
  const toAlias = raw[AgentMailField.ToAlias];
  const state = raw[AgentMailField.State];
  const storedAtMs = raw[AgentMailField.StoredAtMs];
  const ackedAtMs = raw[AgentMailField.AckedAtMs];
  const answeredAtMs = raw[AgentMailField.AnsweredAtMs];
  if (
    !isString(fromAddress) ||
    !AgentMailPattern.Address.test(fromAddress) ||
    !isString(messageId) ||
    messageId.length === 0 ||
    !isString(payloadHash) ||
    !AgentMailPattern.HexDigest.test(payloadHash) ||
    !isSafePosInt(cursor) ||
    !isString(toAddress) ||
    !AgentMailPattern.Address.test(toAddress) ||
    !isSafePosInt(toGeneration) ||
    (toAlias !== undefined && !isString(toAlias)) ||
    !isString(state) ||
    !VALID_MAIL_STATES.has(state) ||
    !isSafeNonNegInt(storedAtMs) ||
    (ackedAtMs !== undefined && !isSafeNonNegInt(ackedAtMs)) ||
    (answeredAtMs !== undefined && !isSafeNonNegInt(answeredAtMs))
  ) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.Receipts)));
  }
  return ok({
    fromAddress,
    messageId,
    payloadHash,
    cursor,
    toAddress,
    toGeneration,
    ...(toAlias === undefined ? {} : { toAlias }),
    state: state as MailState,
    storedAtMs,
    ...(ackedAtMs === undefined ? {} : { ackedAtMs }),
    ...(answeredAtMs === undefined ? {} : { answeredAtMs }),
  });
}

function parseSentReceiptRecord(raw: unknown): Result<SentReceiptRecord, AgentMailError> {
  if (!isPlainRecord(raw)) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.SentReceipts)));
  }
  const messageId = raw[AgentMailField.MessageId];
  const payloadHash = raw[AgentMailField.PayloadHash];
  const toAddress = raw[AgentMailField.ToAddress];
  const toGeneration = raw[AgentMailField.ToGeneration];
  const toAlias = raw[AgentMailField.ToAlias];
  const cursor = raw[AgentMailField.Cursor];
  const storedAtMs = raw[AgentMailField.StoredAtMs];
  const contended = raw[AgentMailField.Contended];
  if (
    (contended !== undefined && contended !== true) ||
    !isString(messageId) ||
    messageId.length === 0 ||
    !isString(payloadHash) ||
    !AgentMailPattern.HexDigest.test(payloadHash) ||
    !isString(toAddress) ||
    !AgentMailPattern.Address.test(toAddress) ||
    !isSafePosInt(toGeneration) ||
    (toAlias !== undefined && !isString(toAlias)) ||
    (cursor !== undefined && !isSafePosInt(cursor)) ||
    (storedAtMs !== undefined && !isSafeNonNegInt(storedAtMs))
  ) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.SentReceipts)));
  }
  return ok({
    messageId,
    payloadHash,
    toAddress,
    toGeneration,
    ...(toAlias === undefined ? {} : { toAlias }),
    ...(contended === true ? { contended } : {}),
    ...(cursor === undefined ? {} : { cursor }),
    ...(storedAtMs === undefined ? {} : { storedAtMs }),
  });
}

export function parseMailboxDoc(raw: unknown, expectedAddress: string): Result<MailboxDoc, AgentMailError> {
  if (raw === null) {
    return ok(emptyMailbox(expectedAddress));
  }
  const checked = checkDocSchemaVersion(raw);
  if (isErr(checked)) {
    return checked;
  }
  const doc = checked.value;
  if (doc[AgentMailField.Address] !== expectedAddress) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.MailboxAddressMismatch));
  }
  const nextCursor = doc[AgentMailField.NextCursor];
  const oldestRetainedCursor = doc[AgentMailField.OldestRetainedCursor];
  const droppedAckedCount = doc[AgentMailField.DroppedAckedCount];
  const rawMessages = doc[AgentMailField.Messages];
  const rawReceipts = doc[AgentMailField.Receipts];
  const rawSentReceipts = doc[AgentMailField.SentReceipts] ?? [];
  const rawRetiredSentIds = doc[AgentMailField.RetiredSentIds] ?? [];
  const rawRetiredReceivedIds = doc[AgentMailField.RetiredReceivedIds] ?? [];
  if (
    !isSafePosInt(nextCursor) ||
    !isSafePosInt(oldestRetainedCursor) ||
    !isSafeNonNegInt(droppedAckedCount) ||
    !Array.isArray(rawMessages) ||
    !Array.isArray(rawReceipts) ||
    !Array.isArray(rawSentReceipts) ||
    !Array.isArray(rawRetiredSentIds) ||
    !Array.isArray(rawRetiredReceivedIds)
  ) {
    return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.Messages)));
  }
  const messages: MailRecord[] = [];
  for (const item of rawMessages) {
    const parsed = parseMailRecord(item);
    if (isErr(parsed)) {
      return parsed;
    }
    messages.push(parsed.value);
  }
  const receipts: ReceiptRecord[] = [];
  for (const item of rawReceipts) {
    const parsed = parseReceiptRecord(item);
    if (isErr(parsed)) {
      return parsed;
    }
    receipts.push(parsed.value);
  }
  const sentReceipts: SentReceiptRecord[] = [];
  for (const item of rawSentReceipts) {
    const parsed = parseSentReceiptRecord(item);
    if (isErr(parsed)) {
      return parsed;
    }
    sentReceipts.push(parsed.value);
  }
  const retiredSentIds: string[] = [];
  for (const item of rawRetiredSentIds) {
    if (!isString(item) || !AgentMailPattern.RetiredSentId.test(item)) {
      return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.RetiredSentIds)));
    }
    retiredSentIds.push(item);
  }
  const retiredReceivedIds: string[] = [];
  for (const item of rawRetiredReceivedIds) {
    if (!isString(item) || !AgentMailPattern.RetiredSentId.test(item)) {
      return err(makeAgentMailError(AgentMailErrorKind.CorruptState, AgentMailText.CorruptDoc(AgentMailField.RetiredReceivedIds)));
    }
    retiredReceivedIds.push(item);
  }
  return ok({
    schemaVersion: AGENT_MAIL_SCHEMA_VERSION,
    address: expectedAddress,
    nextCursor,
    oldestRetainedCursor,
    droppedAckedCount,
    messages,
    receipts,
    sentReceipts,
    retiredSentIds,
    retiredReceivedIds,
  });
}
