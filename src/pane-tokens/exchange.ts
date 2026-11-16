import { must } from './result.ts';
import type { Result } from './result.ts';
import { LIMITS, tokenName, tokenValue } from './primitives.ts';
import type { ExchangeName, ExchangeVersion, Owner, Refusal, TokenName, TokenValue, ToolName } from './primitives.ts';
import { parseValue, serializeValue } from './codec.ts';
import type { FieldSpec, RequestFields } from './codec.ts';

export const INTERRUPTED_REASON = 'interrupted';

export type Exchange<Reason extends string = string> = {
  readonly owner: Owner;
  readonly name: ExchangeName;
  readonly version: ExchangeVersion;
  readonly requestPrefix: string;
  readonly request: readonly FieldSpec[];
  readonly answerStages: readonly string[];
  readonly failureReasons: readonly Reason[];
  readonly refusalReasons?: readonly Reason[];
  readonly unsupportedReasons?: readonly Reason[];
  readonly events: readonly string[];
  readonly optIn: string | null;
  readonly timing: Readonly<Record<string, number>>;
  readonly truncatesAnswer: boolean;
};

export const FAILURE_PREFIX = 'failed-';

export const REFUSED_PREFIX = 'refused-';

export const UNSUPPORTED_PREFIX = 'unsupported-';

const OWNER_SEPARATOR = '-';

const ANSWER_SEPARATOR = ':';

const BAD_ID_REASON = 'bad-id';

export const TerminalKind = { Failed: 'failed', Refused: 'refused', Unsupported: 'unsupported' } as const;

export type Terminal<Reason extends string = string> = { readonly kind: 'failed' | 'refused' | 'unsupported'; readonly reason: Reason };

const TERMINAL_PREFIX: Readonly<Record<Terminal['kind'], string>> = {
  failed: FAILURE_PREFIX,
  refused: REFUSED_PREFIX,
  unsupported: UNSUPPORTED_PREFIX,
};

export const defineExchange = <Reason extends string>(exchange: Exchange<Reason>): Exchange<Reason> => exchange;

export const failureStage = (reason: string): string => `${FAILURE_PREFIX}${reason}`;

export const isFailureStage = (stage: string): boolean => stage.startsWith(FAILURE_PREFIX);

export const terminalStage = (terminal: Terminal): string => `${TERMINAL_PREFIX[terminal.kind]}${terminal.reason}`;

export const terminalsOf = <Reason extends string>(exchange: Exchange<Reason>): readonly Terminal<Reason>[] => [
  ...exchange.failureReasons.map((reason): Terminal<Reason> => ({ kind: TerminalKind.Failed, reason })),
  ...(exchange.refusalReasons ?? []).map((reason): Terminal<Reason> => ({ kind: TerminalKind.Refused, reason })),
  ...(exchange.unsupportedReasons ?? []).map((reason): Terminal<Reason> => ({ kind: TerminalKind.Unsupported, reason })),
];

export const answerToken = (exchange: Exchange): Result<TokenName, Refusal> => tokenName(`${exchange.owner}${OWNER_SEPARATOR}${exchange.name}`);

export const requestName = (exchange: Exchange, tool: ToolName): Result<TokenName, Refusal> => tokenName(`${exchange.requestPrefix}${tool}`);

const answerText = (id: string, stage: string): string => `${id}${ANSWER_SEPARATOR}${stage}`;

export function answerValue(exchange: Exchange, id: string, stage: string): Result<TokenValue, Refusal> {
  const text = answerText(id, stage);
  return tokenValue(exchange.truncatesAnswer ? text.slice(0, LIMITS.valueMax) : text);
}

export const badIdValue = (rawId: string): TokenValue => must(tokenValue(answerText(rawId.slice(0, LIMITS.idMax), failureStage(BAD_ID_REASON))));

export const splitAnswer = (raw: string): { readonly id: string; readonly stage: string } | null => {
  const cut = raw.indexOf(ANSWER_SEPARATOR);
  return cut < 0 ? null : { id: raw.slice(0, cut), stage: raw.slice(cut + ANSWER_SEPARATOR.length) };
};

export const parseRequest = (exchange: Exchange, raw: string): Result<RequestFields, Refusal> => parseValue(exchange.request, raw);

export const serializeRequest = (exchange: Exchange, value: RequestFields): Result<TokenValue, Refusal> => serializeValue(exchange.request, value);
