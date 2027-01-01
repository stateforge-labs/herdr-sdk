import { HC_DOC_MAX_BYTES } from './constants.ts';

export const AGENT_MAIL_SCHEMA_VERSION = 1;
export const CORE_AGENT_DOC_PREFIX = 'a.';
export const CORE_DOC_MAX_NAME_LENGTH = 32;
export const AGENT_MAIL_ADDRESS_PREFIX = 'ag_';
export const AGENT_MAIL_ALIAS_PREFIX = '@';
export const AGENT_MAIL_DIR_SUFFIX = '.dir';
export const AGENT_MAIL_BND_SUFFIX = '.bnd';
export const AGENT_MAIL_MAILBOX_SEGMENT = '.m.';
export const AGENT_MAIL_WORKSPACE_HASH_LEN = 8;
export const AGENT_MAIL_RETIRED_ID_HEX_LEN = 24;
export const AGENT_MAIL_ADDRESS_RANDOM_BYTES = 8;
export const AGENT_MAIL_DEFAULT_TTL_MS = 3_600_000;
export const AGENT_MAIL_MAX_TTL_MS = 86_400_000;
export const AGENT_MAIL_MAX_BODY_BYTES = 16_384;
export const AGENT_MAIL_MAX_MESSAGES = 200;
export const AGENT_MAIL_MAX_RECEIPTS = 500;
export const AGENT_MAIL_MAX_RETIRED_SENT_IDS = 4_096;
export const AGENT_MAIL_MAX_RETIRED_RECEIVED_IDS = 4_096;
export const AGENT_MAIL_MAX_MAILBOX_BYTES = 524_288;
export const AGENT_MAIL_MAX_DIRECTORY_BYTES = 524_288;
export const AGENT_MAIL_MAX_BINDINGS_BYTES = 524_288;
export const AGENT_MAIL_DOC_LIMIT_BYTES = HC_DOC_MAX_BYTES;
export const AGENT_MAIL_MAX_CAS_RETRIES = 8;
export const AGENT_MAIL_CAS_RETRY_BASE_MS = 10;
export const AGENT_MAIL_CAS_RETRY_CAP_MS = 250;
export const AGENT_MAIL_DEFAULT_INBOX_LIMIT = 50;
export const AGENT_MAIL_DEFAULT_WAIT_TIMEOUT_MS = 30_000;
export const AGENT_MAIL_DEFAULT_POLL_INTERVAL_MS = 500;
export const AGENT_MAIL_MAX_LABEL_BYTES = 64;
export const AGENT_MAIL_MAX_SCOPE_BYTES = 128;
export const AGENT_MAIL_MAX_MESSAGE_ID_BYTES = 128;
export const AGENT_MAIL_MAX_SESSION_BYTES = 512;
export const AGENT_MAIL_FIRST_CURSOR = 1;
export const AGENT_MAIL_INITIAL_GENERATION = 1;
export const JSONRPC_METHOD_NOT_FOUND = -32601;

export const HASH_ALGORITHM = 'sha256';
export const HEX_ENCODING = 'hex';
export const UTF8_ENCODING = 'utf8';
export const NUL_SEPARATOR = '\0';
export const LENGTH_SEPARATOR = ':';
export const EMPTY_AGENT_TEXT = '';

export const AgentMailDomain = {
  Workspace: 'herdr.agent.v1.workspace',
  Session: 'herdr.agent.v1.session',
  Handle: 'herdr.agent.v1.handle',
  Payload: 'herdr.agent.v1.payload',
  RetiredSent: 'herdr.agent.v1.retired-sent',
  RetiredReceived: 'herdr.agent.v1.retired-received',
} as const;

export const AgentMailPattern = {
  CoreDocName: /^[a-z0-9][a-z0-9._-]*$/,
  CoreAgentDocName: /^a\.[0-9a-f]{8}\.(?:dir|bnd|m\.[0-9a-f]{16})$/,
  TerminalAddress: /^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/,
  WorkspaceSlug: /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/,
  AliasSlug: /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/,
  Address: /^ag_[0-9a-f]{16}$/,
  Kind: /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/,
  HexDigest: /^[0-9a-f]{64}$/,
  RetiredSentId: /^[0-9a-f]{24}$/,
  ControlChars: /[\u0000-\u001f\u007f]/,
} as const;

export const AgentMailStatus = {
  Active: 'active',
  Expired: 'expired',
} as const;
export type AgentMailStatus = (typeof AgentMailStatus)[keyof typeof AgentMailStatus];

export const MailState = {
  Stored: 'stored',
  Acknowledged: 'acknowledged',
  Answered: 'answered',
} as const;
export type MailState = (typeof MailState)[keyof typeof MailState];

export const MailStateRank: Readonly<Record<MailState, number>> = {
  [MailState.Stored]: 0,
  [MailState.Acknowledged]: 1,
  [MailState.Answered]: 2,
};

export const AgentMailErrorKind = {
  InvalidInput: 'invalid_input',
  AmbiguousMessageId: 'ambiguous_message_id',
  BindingRequired: 'binding_required',
  Unauthorized: 'unauthorized',
  BindingExpired: 'binding_expired',
  BindingRevoked: 'binding_revoked',
  CoordinatorRequired: 'coordinator_required',
  RecipientNotFound: 'recipient_not_found',
  AliasNotFound: 'alias_not_found',
  RecipientExpired: 'recipient_expired',
  RecipientForbidden: 'recipient_forbidden',
  ScopeForbidden: 'scope_forbidden',
  StaleBinding: 'stale_binding',
  BodyTooLarge: 'body_too_large',
  IdempotencyConflict: 'idempotency_conflict',
  ReplayRetired: 'replay_retired',
  MailboxFull: 'mailbox_full',
  RegistryFull: 'registry_full',
  ConflictExhausted: 'conflict_exhausted',
  IncompatibleSchema: 'incompatible_schema',
  CorruptState: 'corrupt_state',
  UnsupportedBackend: 'unsupported_backend',
  BackendError: 'backend_error',
} as const;
export type AgentMailErrorKind = (typeof AgentMailErrorKind)[keyof typeof AgentMailErrorKind];

export const CoreFaultReason = {
  MethodNotFound: 'method_not_found',
} as const;

export const AgentMailField = {
  SchemaVersion: 'schemaVersion',
  Workspace: 'workspace',
  Agents: 'agents',
  Aliases: 'aliases',
  ByAddress: 'byAddress',
  BySessionKey: 'bySessionKey',
  Address: 'address',
  Alias: 'alias',
  Label: 'label',
  Scope: 'scope',
  SessionKeyHash: 'sessionKeyHash',
  BindingToken: 'bindingToken',
  Generation: 'generation',
  Status: 'status',
  CreatedAtMs: 'createdAtMs',
  UpdatedAtMs: 'updatedAtMs',
  ExpiresAtMs: 'expiresAtMs',
  RevokedAtMs: 'revokedAtMs',
  ForkedFrom: 'forkedFrom',
  NextCursor: 'nextCursor',
  OldestRetainedCursor: 'oldestRetainedCursor',
  DroppedAckedCount: 'droppedAckedCount',
  Messages: 'messages',
  Receipts: 'receipts',
  SentReceipts: 'sentReceipts',
  RetiredSentIds: 'retiredSentIds',
  RetiredReceivedIds: 'retiredReceivedIds',
  Cursor: 'cursor',
  MessageId: 'messageId',
  FromAddress: 'fromAddress',
  FromGeneration: 'fromGeneration',
  ToAddress: 'toAddress',
  ToGeneration: 'toGeneration',
  ToAlias: 'toAlias',
  Kind: 'kind',
  Body: 'body',
  ReplyTo: 'replyTo',
  State: 'state',
  AckedAtMs: 'ackedAtMs',
  AnsweredAtMs: 'answeredAtMs',
  AnsweredByMessageId: 'answeredByMessageId',
  PayloadHash: 'payloadHash',
  StoredAtMs: 'storedAtMs',
  Contended: 'contended',
} as const;

export const WaitRaceKind = {
  Step: 'step',
  Error: 'error',
  Stop: 'stop',
} as const;

export const AgentMailText = {
  AbortEvent: 'abort',
  InvalidWorkspace: 'workspace must be a lowercase slug of 1-64 characters ([a-z0-9_-], starting and ending with alphanumeric)',
  InvalidAddress: 'address must match ag_<16 lowercase hex chars>',
  InvalidAlias: 'alias must be a lowercase slug of 1-64 characters (with optional leading @)',
  InvalidDocName: (name: string): string => `generated core document name is invalid: ${name}`,
  InvalidOption: (name: string): string => `invalid CoreAgentMail option: ${name}`,
  InvalidHashSecret: 'invalid_input: hashSecret must be a non-empty string without surrounding whitespace or control characters',
  InvalidScope: 'caller scope must be a non-empty string without control characters (at most 128 UTF-8 bytes)',
  InvalidLabel: 'label must be a non-empty string without control characters (at most 64 UTF-8 bytes)',
  InvalidTtl: 'ttlMs must be a positive finite integer within maxTtlMs',
  InvalidMessageId: 'messageId must be a non-empty string without control characters (at most 128 UTF-8 bytes)',
  InvalidKind: 'kind must match /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/',
  InvalidReplyTo: 'replyTo must be a non-empty string without control characters (at most 128 UTF-8 bytes)',
  InvalidCursor: 'cursor must be a non-negative safe integer',
  InvalidPositiveCursor: 'each cursor must be a positive safe integer',
  InvalidLimit: 'limit must be a positive safe integer',
  InvalidAck: 'ack requires cursors, scopedMessages, messageIds, or upToCursor',
  AmbiguousMessageId: (messageId: string, count: number): string =>
    `messageId "${messageId}" matches ${count} messages from multiple senders; use cursors or scopedMessages to acknowledge unambiguously`,
  InvalidTimeout: 'timeoutMs and pollIntervalMs must be non-negative finite integers',
  InvalidSessionValue: 'sessionKey/bindingHandle must be a non-empty string without surrounding whitespace or control characters (at most 512 UTF-8 bytes)',
  BindingTokenRemoved: 'bindingToken is not supported; pass trusted host sessionKey or bindingHandle',
  BindingRequired: 'a verifiable caller binding (sessionKey or bindingHandle) is required',
  ForkBindingRequired: 'fork requires a verifiable sessionKey or bindingHandle',
  CheckReceiptAuthRequired: 'checkReceipt requires a verified active caller binding',
  ScopeQueryAuthRequired: 'allowedScopes filtering requires a verified active caller binding',
  Unauthorized: 'caller binding is not authorized for this address or scope',
  BindingExpired: 'caller binding has expired; enroll to resume',
  BindingRevoked: 'caller binding has been revoked',
  CoordinatorRequired: 'alias mutations require coordinatorAuthorized: true',
  RecipientNotFound: (address: string): string => `recipient address not found: ${address}`,
  AliasNotFound: (alias: string): string => `alias not found: ${alias}`,
  RecipientExpired: 'recipient binding is expired or inactive',
  RecipientForbidden: 'recipient is not allowed by the active allowlist',
  ScopeForbidden: 'recipient scope is not permitted for this sender',
  StaleBinding: 'target binding generation does not match the resolved pointer',
  BodyTooLarge: (maxBytes: number): string => `message body exceeds ${maxBytes} UTF-8 bytes`,
  IdempotencyConflict: (messageId: string): string => `messageId already stored with a different payload or recipient: ${messageId}`,
  ReplayRetired: (messageId: string): string => `messageId "${messageId}" has already been retired from replay history and will not be redelivered; use enroll({ fork: true }) to rotate if replay capacity fills`,
  MailboxFull: 'mailbox has reached its bounded capacity with unacknowledged messages, unfinalized pins, or replay tombstones (retiredSentIds/retiredReceivedIds)',
  DirectoryFull: 'directory document exceeds its bounded byte limit',
  BindingsFull: 'bindings document exceeds its bounded byte limit',
  ConflictExhausted: (retries: number): string => `compare-and-set failed after ${retries} retries`,
  IncompatibleSchema: (found: unknown): string => `unsupported agent mail document schemaVersion: ${String(found)}`,
  CorruptDoc: (detail: string): string => `agent mail document failed validation: ${detail}`,
  WorkspaceMismatch: 'document workspace does not match configured workspace',
  MailboxAddressMismatch: 'mailbox document address does not match requested address',
  MissingBindingForSession: 'session index references a missing binding record',
  UnsupportedBackend: (detail: string): string => `core backend does not support required document operations: ${detail}`,
  BackendDetail: (detail: string): string => detail,
  TimeoutDetail: 'backend call timed out',
  UnreachableDetail: (detail: string): string => `backend unreachable: ${detail}`,
  NotFoundDetail: (what: string): string => `backend resource not found: ${what}`,
  UnreadableDetail: (detail: string): string => `backend reply unreadable: ${detail}`,
} as const;
