import { must, ResultKind } from './result.ts';
import type { Result } from './result.ts';
import { LIMITS, idText, tokenName, tokenValue, wireText } from './primitives.ts';
import type { AnswerStage, EventName, ExchangeName, ExchangeVersion, IdText, OptIn, Owner, Refusal, RequestPrefix, TimingMs, TimingName, TokenName, TokenValue, ToolName, WireText } from './primitives.ts';
import { parseValue, serializeValue } from './codec.ts';
import type { FieldSpec, RequestFields } from './codec.ts';

export const INTERRUPTED_REASON = 'interrupted';

export type Timing = Readonly<Record<TimingName, TimingMs>>;

export type Exchange<Reason extends string = string> = {
  readonly owner: Owner;
  readonly name: ExchangeName;
  readonly version: ExchangeVersion;
  readonly requestPrefix: RequestPrefix;
  readonly request: readonly FieldSpec[];
  readonly answerStages: readonly AnswerStage[];
  readonly failureReasons: readonly Reason[];
  readonly refusalReasons?: readonly Reason[];
  readonly unsupportedReasons?: readonly Reason[];
  readonly events: readonly EventName[];
  readonly optIn: OptIn | null;
  readonly timing: Timing;
  readonly truncatesAnswer: boolean;
};

export const FAILURE_PREFIX = 'failed-';

export const REFUSED_PREFIX = 'refused-';

export const UNSUPPORTED_PREFIX = 'unsupported-';

const OWNER_SEPARATOR = '-';

export const ANSWER_SEPARATOR = ':';

const JsType = { String: 'string' } as const;

const BAD_ID_REASON = 'bad-id';

export const TerminalKind = { Failed: 'failed', Refused: 'refused', Unsupported: 'unsupported' } as const;

export type Terminal<Reason extends string = string> = { readonly kind: 'failed' | 'refused' | 'unsupported'; readonly reason: Reason };

const TERMINAL_PREFIX = {
  failed: FAILURE_PREFIX,
  refused: REFUSED_PREFIX,
  unsupported: UNSUPPORTED_PREFIX,
} as const satisfies Readonly<Record<Terminal['kind'], string>>;

export const answerPrefix = (owner: Owner): string => `${owner}${OWNER_SEPARATOR}`;

export const defineExchange = <Reason extends string>(exchange: Exchange<Reason>): Exchange<Reason> => exchange;

export type FailureStage<Reason extends string = string> = `${typeof FAILURE_PREFIX}${Reason}`;

export type TerminalStage<Reason extends string = string> = `${typeof FAILURE_PREFIX | typeof REFUSED_PREFIX | typeof UNSUPPORTED_PREFIX}${Reason}`;

export const failureStage = <Reason extends string>(reason: Reason): FailureStage<Reason> => `${FAILURE_PREFIX}${reason}`;

const isStageText = (stage: unknown): stage is string => typeof stage === JsType.String;

export const isFailureStage = (stage: unknown): stage is FailureStage => isStageText(stage) && stage.startsWith(FAILURE_PREFIX);

export const terminalStage = <Reason extends string>(terminal: Terminal<Reason>): TerminalStage<Reason> => `${TERMINAL_PREFIX[terminal.kind]}${terminal.reason}`;

export const terminalsOf = <Reason extends string>(exchange: Exchange<Reason>): readonly Terminal<Reason>[] => [
  ...exchange.failureReasons.map((reason): Terminal<Reason> => ({ kind: TerminalKind.Failed, reason })),
  ...(exchange.refusalReasons ?? []).map((reason): Terminal<Reason> => ({ kind: TerminalKind.Refused, reason })),
  ...(exchange.unsupportedReasons ?? []).map((reason): Terminal<Reason> => ({ kind: TerminalKind.Unsupported, reason })),
];

export const answerToken = (exchange: Exchange): Result<TokenName, Refusal> => tokenName(`${answerPrefix(exchange.owner)}${exchange.name}`);

export const requestName = (exchange: Exchange, tool: ToolName): Result<TokenName, Refusal> => tokenName(`${exchange.requestPrefix}${tool}`);

const answerText = (id: string, stage: string): string => `${id}${ANSWER_SEPARATOR}${stage}`;

export function answerValue(exchange: Exchange, id: string, stage: string): Result<TokenValue, Refusal> {
  const text = answerText(id, stage);
  return tokenValue(exchange.truncatesAnswer ? text.slice(0, LIMITS.valueMax) : text);
}

export const badIdValue = (rawId: string): TokenValue => must(tokenValue(answerText(rawId.slice(0, LIMITS.idMax), failureStage(BAD_ID_REASON))));

export type AnswerSplit = { readonly id: IdText; readonly stage: WireText };

export const splitAnswer = (raw: string): AnswerSplit | null => {
  const cut = raw.indexOf(ANSWER_SEPARATOR);
  const id = cut < 0 ? null : idText(raw.slice(0, cut));
  const stage = cut < 0 ? null : wireText(raw.slice(cut + ANSWER_SEPARATOR.length));
  return id?.kind === ResultKind.Ok && stage?.kind === ResultKind.Ok ? { id: id.value, stage: stage.value } : null;
};

export const parseRequest = (exchange: Exchange, raw: string): Result<RequestFields, Refusal> => {
  const wire = wireText(raw);
  return wire.kind === ResultKind.Ok ? parseValue(exchange.request, wire.value) : wire;
};

export const serializeRequest = (exchange: Exchange, value: RequestFields): Result<TokenValue, Refusal> => serializeValue(exchange.request, value);
