import { ok, ResultKind } from './result.ts';
import type { Result } from './result.ts';
import { requestId, toolName } from './primitives.ts';
import type { ExchangeName, IdText, Refusal, RequestId, TokenValue, ToolName, WireText } from './primitives.ts';
import { answerToken, answerValue, badIdValue, parseRequest } from './exchange.ts';
import type { Exchange } from './exchange.ts';
import { idGrammarOf, idTextOf } from './codec.ts';
import type { RequestFields } from './codec.ts';
import type { Registry } from './registry.ts';
import type { TokenMap, TokenWrite } from './tokens.ts';

export type SeenCheck = (exchange: ExchangeName, tool: ToolName, id: RequestId) => boolean;

export type Taken = { readonly exchange: Exchange; readonly tool: ToolName; readonly id: RequestId; readonly value: RequestFields };

export const SeenState = { Seen: 'seen', Fresh: 'fresh' } as const;

export type Seen = (typeof SeenState)[keyof typeof SeenState];

export type SeenProbe = (exchange: ExchangeName, tool: ToolName, id: RequestId) => Seen;

export type Refused = { readonly exchange: Exchange; readonly tool: ToolName; readonly rawId: IdText; readonly answer: TokenValue };

export type Taking = { readonly taken: readonly Taken[]; readonly refused: readonly Refused[] };

const ReadKind = { Taken: 'taken', Refused: 'refused', None: 'none' } as const;

type Read = { readonly kind: 'taken'; readonly taken: Taken } | { readonly kind: 'refused'; readonly refused: Refused } | { readonly kind: 'none' };

const NONE: Read = { kind: ReadKind.None };

const exchangeOf = (registry: Registry, name: string): Exchange | undefined =>
  registry.exchanges
    .filter((exchange) => name.startsWith(exchange.requestPrefix))
    .toSorted((a, b) => b.requestPrefix.length - a.requestPrefix.length)[0];

function readOne(registry: Registry, seen: SeenCheck, name: string, raw: string): Read {
  const exchange = exchangeOf(registry, name);
  if (exchange === undefined || raw.length === 0) {
    return NONE;
  }
  const tool = toolName(name.slice(exchange.requestPrefix.length));
  const grammar = idGrammarOf(exchange.request);
  if (tool.kind === ResultKind.Err || grammar.kind === ResultKind.Err) {
    return NONE;
  }
  const rawId = idTextOf(raw);
  if (requestId(rawId, grammar.value).kind === ResultKind.Err) {
    return { kind: ReadKind.Refused, refused: { exchange, tool: tool.value, rawId, answer: badIdValue(rawId) } };
  }
  const parsed = parseRequest(exchange, raw);
  if (parsed.kind === ResultKind.Err || seen(exchange.name, tool.value, parsed.value.id)) {
    return NONE;
  }
  return { kind: ReadKind.Taken, taken: { exchange, tool: tool.value, id: parsed.value.id, value: parsed.value } };
}

function takeEntries(registry: Registry, tokens: Iterable<readonly [string, string]>, seen: SeenCheck): Taking {
  const taken: Taken[] = [];
  const refused: Refused[] = [];
  for (const [name, raw] of tokens) {
    const read = readOne(registry, seen, name, raw);
    if (read.kind === ReadKind.Taken) {
      taken.push(read.taken);
    }
    if (read.kind === ReadKind.Refused) {
      refused.push(read.refused);
    }
  }
  return { taken, refused };
}

export const take = (registry: Registry, tokens: TokenMap, seen: SeenCheck): Taking => takeEntries(registry, Object.entries(tokens), seen);

export const takeRequests = (registry: Registry, tokens: ReadonlyMap<WireText, WireText>, seen: SeenProbe): Taking =>
  takeEntries(registry, tokens, (exchange, tool, id) => seen(exchange, tool, id) === SeenState.Seen);

export function answer(exchange: Exchange, id: RequestId, stage: string): Result<TokenWrite, Refusal> {
  const name = answerToken(exchange);
  if (name.kind === ResultKind.Err) {
    return name;
  }
  const value = answerValue(exchange, id, stage);
  return value.kind === ResultKind.Err ? value : ok({ name: name.value, value: value.value });
}

export const answerWrite = (exchange: Exchange, id: RequestId, stage: WireText): Result<TokenWrite, Refusal> => answer(exchange, id, stage);
