import { ok, ResultKind } from './result.ts';
import type { Result } from './result.ts';
import { idTextOf } from './primitives.ts';
import type { IdText, Refusal, RequestId, ToolName } from './primitives.ts';
import { answerToken, requestName, serializeRequest, splitAnswer, terminalStage, terminalsOf, TerminalKind } from './exchange.ts';
import type { Exchange, Terminal } from './exchange.ts';
import type { RequestFields } from './codec.ts';
import type { TokenMap, TokenSnapshot, TokenWrite } from './tokens.ts';

export type AnswerState<Reason extends string = string> =
  | { readonly kind: 'not-seen' | 'queued' | 'running' | 'done' | 'delivered' | 'unreadable' }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'refused' | 'unsupported'; readonly reason: Reason }
  | { readonly kind: 'foreign-id'; readonly id: IdText };

type LiveStage = 'queued' | 'running' | 'done' | 'delivered';

const LIVE_STAGES: readonly string[] = ['queued', 'running', 'done', 'delivered'] satisfies readonly LiveStage[];

const AnswerKind = { NotSeen: 'not-seen', Unreadable: 'unreadable', ForeignId: 'foreign-id' } as const;

const isLiveStage = (stage: string): stage is LiveStage => LIVE_STAGES.includes(stage);

const observedTerminal = <Reason extends string>(terminal: Terminal<Reason>): AnswerState<Reason> => {
  if (terminal.kind === TerminalKind.Failed) {
    return { kind: TerminalKind.Failed, reason: terminal.reason };
  }
  if (terminal.kind === TerminalKind.Refused) {
    return { kind: TerminalKind.Refused, reason: terminal.reason };
  }
  return { kind: TerminalKind.Unsupported, reason: terminal.reason };
};

function stageObservation<Reason extends string>(exchange: Exchange<Reason>, stage: string): AnswerState<Reason> {
  const terminal = terminalsOf(exchange).find((each) => terminalStage(each) === stage);
  if (terminal !== undefined) {
    return observedTerminal(terminal);
  }
  return exchange.answerStages.some((known) => known === stage) && isLiveStage(stage) ? { kind: stage } : { kind: AnswerKind.Unreadable };
}

export function observe<Reason extends string>(exchange: Exchange<Reason>, tokens: TokenSnapshot | TokenMap, id: RequestId): Result<AnswerState<Reason>, Refusal> {
  const name = answerToken(exchange);
  if (name.kind === ResultKind.Err) {
    return name;
  }
  const raw = tokens[name.value];
  if (raw === undefined || raw.length === 0) {
    return ok({ kind: AnswerKind.NotSeen });
  }
  const answer = splitAnswer(raw);
  if (answer === null) {
    return ok({ kind: AnswerKind.Unreadable });
  }
  return ok(answer.id === idTextOf(id) ? stageObservation(exchange, answer.stage) : { kind: AnswerKind.ForeignId, id: answer.id });
}

export function request(exchange: Exchange, tool: ToolName, value: RequestFields): Result<readonly TokenWrite[], Refusal> {
  const name = requestName(exchange, tool);
  if (name.kind === ResultKind.Err) {
    return name;
  }
  const text = serializeRequest(exchange, value);
  return text.kind === ResultKind.Err ? text : ok([{ name: name.value, value: text.value }]);
}

export function withdraw(exchange: Exchange, tool: ToolName): Result<readonly TokenWrite[], Refusal> {
  const name = requestName(exchange, tool);
  return name.kind === ResultKind.Err ? name : ok([{ name: name.value, value: null }]);
}
