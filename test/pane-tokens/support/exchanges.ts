import {
  answerStage, buildRegistry, capabilityToken, defineExchange, eventName, exchangeName, exchangeVersion, fieldName, fieldText, flagText, optIn, owner, requestPrefix, timingMs, timingName, tokenName, toolName,
} from '../../../src/pane-tokens.ts';
import type { AnswerStage, EventName, Exchange, FieldName, FieldText, FlagText, OptIn, Owner, Registry, RequestPrefix, Result, Timing, TokenName, ToolName } from '../../../src/pane-tokens.ts';

export const OWNER_NAMES = ['tab-recap', 'herdr-probe'] as const;

export function unwrap<T, E>(result: Result<T, E>): T {
  if (result.kind === 'err') {
    throw new Error(`refused: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

export const ownerOf = (raw: string): Owner => unwrap(owner(raw));

export const nameOf = (raw: string): TokenName => unwrap(tokenName(raw));

export const fieldNameOf = (raw: string): FieldName => unwrap(fieldName(raw));

export const flagTextOf = (raw: string): FlagText => unwrap(flagText(raw));

export const prefixOf = (raw: string): RequestPrefix => unwrap(requestPrefix(raw));

export const stageOf = (raw: string): AnswerStage => unwrap(answerStage(raw));

export const stagesOf = (raws: readonly string[]): readonly AnswerStage[] => raws.map(stageOf);

export const eventsOf = (raws: readonly string[]): readonly EventName[] => raws.map((raw) => unwrap(eventName(raw)));

export const optInOf = (raw: string): OptIn => unwrap(optIn(raw));

export const fieldOf = (raw: string): FieldText => unwrap(fieldText(raw));

export const timingOf = (raws: Readonly<Record<string, number>>): Timing =>
  Object.fromEntries(Object.entries(raws).map(([name, ms]) => [unwrap(timingName(name)), unwrap(timingMs(ms))]));

export const toolOf = (raw: string): ToolName => unwrap(toolName(raw));

export const compactLike = (who: Owner): Exchange => defineExchange({
  owner: who,
  name: unwrap(exchangeName('compact')),
  version: unwrap(exchangeVersion(1)),
  requestPrefix: prefixOf('compact-req-'),
  request: [
    { kind: 'id', grammar: 'legacy-length' },
    { kind: 'rest', name: fieldNameOf('note'), optional: true, maxChars: null },
  ],
  answerStages: stagesOf(['queued', 'running', 'done']),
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
  requestPrefix: prefixOf('handoff-req-'),
  request: [
    { kind: 'id', grammar: 'token-safe' },
    { kind: 'word', name: fieldNameOf('target'), optional: false },
    { kind: 'flag', name: fieldNameOf('urgent'), text: flagTextOf('urgent') },
  ],
  answerStages: stagesOf(['queued', 'running', 'done']),
  failureReasons: ['bad-id', 'interrupted', 'error'],
  events: [],
  optIn: null,
  timing: timingOf({ 'deadline-ms': 60000 }),
  truncatesAnswer: false,
});

export const registryOf = (who: Owner, exchanges: readonly Exchange[]): Registry => unwrap(buildRegistry(exchanges, [capabilityToken(who)]));
