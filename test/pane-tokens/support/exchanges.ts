import { buildRegistry, capabilityToken, defineExchange, exchangeName, exchangeVersion, owner, tokenName, toolName } from '../../../src/pane-tokens.ts';
import type { Exchange, Owner, Registry, Result, TokenName, ToolName } from '../../../src/pane-tokens.ts';

export const OWNER_NAMES = ['tab-recap', 'herdr-probe'] as const;

export function unwrap<T, E>(result: Result<T, E>): T {
  if (result.kind === 'err') {
    throw new Error(`refused: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

export const ownerOf = (raw: string): Owner => unwrap(owner(raw));

export const nameOf = (raw: string): TokenName => unwrap(tokenName(raw));

export const toolOf = (raw: string): ToolName => unwrap(toolName(raw));

export const compactLike = (who: Owner): Exchange => defineExchange({
  owner: who,
  name: unwrap(exchangeName('compact')),
  version: unwrap(exchangeVersion(1)),
  requestPrefix: 'compact-req-',
  request: [
    { kind: 'id', grammar: 'legacy-length' },
    { kind: 'rest', name: 'note', optional: true, maxChars: null },
  ],
  answerStages: ['queued', 'running', 'done'],
  failureReasons: ['bad-id', 'interrupted', 'error'],
  events: [],
  optIn: null,
  timing: {},
  truncatesAnswer: true,
});

export const handoffLike = (who: Owner): Exchange => defineExchange({
  owner: who,
  name: unwrap(exchangeName('handoff')),
  version: unwrap(exchangeVersion(1)),
  requestPrefix: 'handoff-req-',
  request: [
    { kind: 'id', grammar: 'token-safe' },
    { kind: 'word', name: 'target', optional: false },
    { kind: 'flag', name: 'urgent', text: 'urgent' },
  ],
  answerStages: ['queued', 'running', 'done'],
  failureReasons: ['bad-id', 'interrupted', 'error'],
  events: [],
  optIn: null,
  timing: { 'deadline-ms': 60000 },
  truncatesAnswer: false,
});

export const registryOf = (who: Owner, exchanges: readonly Exchange[]): Registry => unwrap(buildRegistry(exchanges, [capabilityToken(who)]));
