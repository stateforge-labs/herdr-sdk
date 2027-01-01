import type { AgentMailErrorKind, AgentMailStatus, MailState } from './agent-mail-constants.ts';
import type { CoreDocStore, HcDocOptions } from './docs.ts';
import type { CoreEventsFilters, HcCoreFeed } from './events.ts';

export interface AgentMailError {
  readonly kind: AgentMailErrorKind;
  readonly detail: string;
  readonly code?: number;
  readonly reason?: string;
}

export interface CoreEventFeed {
  readonly feed: AsyncIterable<HcCoreFeed>;
  start(): void;
  close(): Promise<void>;
}

export type CoreEventsFactory = (filters: CoreEventsFilters) => CoreEventFeed;

export interface AgentMailDocNames {
  readonly prefix: string;
  readonly directory: string;
  readonly bindings: string;
  mailbox(address: string): string;
}

export interface CallerIdentity {
  readonly scope: string;
  readonly sessionKey?: string;
  readonly bindingHandle?: string;
  readonly address?: string;
}

export interface PublicAgentEntry {
  readonly address: string;
  readonly label?: string;
  readonly generation: number;
  readonly status: AgentMailStatus;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly expiresAtMs: number;
}

export interface AliasRecord {
  readonly alias: string;
  readonly address: string;
  readonly generation: number;
  readonly updatedAtMs: number;
}

export interface DirectoryDoc {
  readonly schemaVersion: number;
  readonly workspace: string;
  readonly agents: Readonly<Record<string, PublicAgentEntry>>;
  readonly aliases: Readonly<Record<string, AliasRecord>>;
}

export interface BindingRecord {
  readonly address: string;
  readonly scope: string;
  readonly sessionKeyHash?: string;
  readonly generation: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly expiresAtMs: number;
  readonly revokedAtMs?: number;
  readonly forkedFrom?: string;
}

export interface BindingsDoc {
  readonly schemaVersion: number;
  readonly workspace: string;
  readonly byAddress: Readonly<Record<string, BindingRecord>>;
  readonly bySessionKey: Readonly<Record<string, string>>;
}

export interface MailRecord {
  readonly cursor: number;
  readonly messageId: string;
  readonly fromAddress: string;
  readonly fromGeneration: number;
  readonly toAddress: string;
  readonly toGeneration: number;
  readonly toAlias?: string;
  readonly kind: string;
  readonly body: string;
  readonly replyTo?: string;
  readonly createdAtMs: number;
  readonly state: MailState;
  readonly ackedAtMs?: number;
  readonly answeredAtMs?: number;
  readonly answeredByMessageId?: string;
}

export interface ReceiptRecord {
  readonly fromAddress: string;
  readonly messageId: string;
  readonly payloadHash: string;
  readonly cursor: number;
  readonly toAddress: string;
  readonly toGeneration: number;
  readonly toAlias?: string;
  readonly state: MailState;
  readonly storedAtMs: number;
  readonly ackedAtMs?: number;
  readonly answeredAtMs?: number;
}

export interface SentReceiptRecord {
  readonly messageId: string;
  readonly payloadHash: string;
  readonly toAddress: string;
  readonly toGeneration: number;
  readonly toAlias?: string;
  readonly cursor?: number;
  readonly storedAtMs?: number;
  readonly contended?: true;
}

export interface ReceiptLookupResult {
  readonly messageId: string;
  readonly cursor: number;
  readonly toAddress: string;
  readonly toGeneration: number;
  readonly toAlias?: string;
  readonly state: MailState;
  readonly storedAtMs: number;
  readonly ackedAtMs?: number;
  readonly answeredAtMs?: number;
}

export interface MailboxDoc {
  readonly schemaVersion: number;
  readonly address: string;
  readonly nextCursor: number;
  readonly oldestRetainedCursor: number;
  readonly droppedAckedCount: number;
  readonly messages: readonly MailRecord[];
  readonly receipts: readonly ReceiptRecord[];
  readonly sentReceipts: readonly SentReceiptRecord[];
  readonly retiredSentIds: readonly string[];
  readonly retiredReceivedIds: readonly string[];
}

export interface CoreAgentMailOptions {
  readonly docs: CoreDocStore;
  readonly workspace: string;
  readonly events?: CoreEventsFactory;
  readonly docOptions?: HcDocOptions;
  readonly now?: () => number;
  readonly hashSecret?: string;
  readonly defaultTtlMs?: number;
  readonly maxTtlMs?: number;
  readonly maxBodyBytes?: number;
  readonly maxMessages?: number;
  readonly maxReceipts?: number;
  readonly maxRetiredSentIds?: number;
  readonly maxRetiredReceivedIds?: number;
  readonly maxMailboxBytes?: number;
  readonly maxDirectoryBytes?: number;
  readonly maxBindingsBytes?: number;
  readonly maxCasRetries?: number;
  readonly casRetryBaseMs?: number;
  readonly casRetryCapMs?: number;
  readonly randomBytes?: (size: number) => Buffer;
  readonly random?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface EnrollInput {
  readonly caller: CallerIdentity;
  readonly label?: string;
  readonly ttlMs?: number;
  readonly fork?: boolean;
}

export interface EnrollResult {
  readonly address: string;
  readonly generation: number;
  readonly status: AgentMailStatus;
  readonly expiresAtMs: number;
  readonly resumed: boolean;
  readonly pendingCount: number;
}

export interface RenewInput {
  readonly caller: CallerIdentity;
  readonly ttlMs?: number;
  readonly label?: string;
}

export interface RenewResult {
  readonly address: string;
  readonly generation: number;
  readonly status: AgentMailStatus;
  readonly expiresAtMs: number;
}

export interface ReleaseInput {
  readonly caller: CallerIdentity;
  readonly revoke?: boolean;
}

export interface ReleaseResult {
  readonly address: string;
  readonly generation: number;
  readonly status: AgentMailStatus;
  readonly expiresAtMs: number;
  readonly revoked: boolean;
}

export interface CheckReceiptInput {
  readonly recipient: string;
  readonly messageId: string;
}

export interface DiscoverInput {
  readonly caller?: CallerIdentity;
  readonly allowedScopes?: readonly string[];
  readonly allowedAddresses?: readonly string[];
  readonly allowedAliases?: readonly string[];
  readonly allowedRecipients?: readonly string[];
  readonly includeExpired?: boolean;
  readonly checkReceipt?: CheckReceiptInput;
}

export interface DiscoverAliasEntry {
  readonly alias: string;
  readonly address: string;
  readonly generation: number;
  readonly status: AgentMailStatus;
}

export interface DiscoverResult {
  readonly workspace: string;
  readonly agents: readonly PublicAgentEntry[];
  readonly aliases: readonly DiscoverAliasEntry[];
  readonly pendingCount?: number;
  readonly receipt?: ReceiptLookupResult | null;
}

export interface SetAliasInput {
  readonly alias: string;
  readonly address: string;
  readonly generation?: number;
  readonly coordinatorAuthorized: boolean;
}

export interface SetAliasResult {
  readonly alias: string;
  readonly address: string;
  readonly generation: number;
  readonly updatedAtMs: number;
}

export interface RemoveAliasInput {
  readonly alias: string;
  readonly coordinatorAuthorized: boolean;
}

export interface RemoveAliasResult {
  readonly alias: string;
  readonly removed: boolean;
}

export interface SendInput {
  readonly caller: CallerIdentity;
  readonly to: string;
  readonly messageId: string;
  readonly kind: string;
  readonly body: string;
  readonly replyTo?: string;
  readonly allowedScopes?: readonly string[];
  readonly allowedRecipients?: readonly string[];
}

export interface SendResult extends ReceiptLookupResult {
  readonly fromAddress: string;
  readonly payloadHash: string;
  readonly duplicate: boolean;
  readonly replyMarked: boolean;
}

export interface ReadInboxInput {
  readonly caller: CallerIdentity;
  readonly since?: number;
  readonly limit?: number;
  readonly unreadOnly?: boolean;
}

export interface ReadInboxResult {
  readonly address: string;
  readonly messages: readonly MailRecord[];
  readonly nextCursor: number;
  readonly oldestRetainedCursor: number;
  readonly droppedAckedCount: number;
  readonly truncated: boolean;
  readonly pendingCount: number;
}

export interface WaitForInboxInput extends ReadInboxInput {
  readonly timeoutMs?: number;
  readonly pollIntervalMs?: number;
  readonly signal?: AbortSignal;
}

export interface WaitForInboxResult extends ReadInboxResult {
  readonly timedOut: boolean;
  readonly aborted: boolean;
  readonly usedEvents: boolean;
}

export interface ScopedMessageRef {
  readonly fromAddress: string;
  readonly messageId: string;
}

export interface AckInput {
  readonly caller: CallerIdentity;
  readonly cursors?: readonly number[];
  readonly scopedMessages?: readonly ScopedMessageRef[];
  readonly messageIds?: readonly string[];
  readonly upToCursor?: number;
}

export interface AckResult {
  readonly address: string;
  readonly acknowledgedCount: number;
  readonly alreadyAcknowledgedCount: number;
  readonly pendingCount: number;
  readonly nextCursor: number;
}

export interface ParsedCaller {
  readonly scope: string;
  readonly sessionKeyHash: string;
  readonly address: string | null;
}

export interface DocSnapshot<T> {
  readonly version: number;
  readonly doc: T;
}

export interface ResolvedAgentMailConfig {
  readonly defaultTtlMs: number;
  readonly maxTtlMs: number;
  readonly maxBodyBytes: number;
  readonly maxMessages: number;
  readonly maxReceipts: number;
  readonly maxRetiredSentIds: number;
  readonly maxRetiredReceivedIds: number;
  readonly maxMailboxBytes: number;
  readonly maxDirectoryBytes: number;
  readonly maxBindingsBytes: number;
  readonly maxCasRetries: number;
  readonly casRetryBaseMs: number;
  readonly casRetryCapMs: number;
}
