import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerToken, answerWrite, buildRegistry, observe, requestId, takeRequests, tokenValue, wireText } from '../../src/pane-tokens.ts';
import { answerValue, badIdValue, parseRequest, serializeRequest } from '../../src/pane-tokens/exchange.ts';
import type { Exchange, Refusal, RequestFields, RequestId, Result, TokenValue } from '../../src/pane-tokens.ts';
import { fieldOf, ownerOf, unwrap } from './support/exchanges.ts';
import { publishedCompact, publishedHandoff } from './support/published-exchanges.ts';

type Step =
  | { readonly write: { readonly name: string; readonly value: string | null } }
  | { readonly answer: { readonly id: string; readonly stage: string } }
  | { readonly take: { readonly taken: readonly unknown[]; readonly refused: readonly unknown[] } }
  | { readonly observe: { readonly id: string; readonly expect: unknown } };

type Trace = { readonly name: string; readonly steps: readonly Step[] };

type Vector = {
  readonly exchange: string;
  readonly exchangeVersion: number;
  readonly requestPrefix: string;
  readonly answerToken: string;
  readonly timing: Readonly<Record<string, number>>;
  readonly requests: readonly { readonly raw: string; readonly expect: unknown }[];
  readonly serializes: readonly { readonly value: Readonly<Record<string, string | boolean | null>>; readonly expect: unknown }[];
  readonly answers: readonly { readonly id: string; readonly stage: string; readonly expect: unknown }[];
  readonly badIds: readonly { readonly rawId: string; readonly expect: string }[];
  readonly traces: readonly Trace[];
};

type Replay = { readonly tokens: Map<string, string>; readonly remembered: Set<string> };

const OWNER = ownerOf('tab-recap');

const EXCHANGES = [publishedCompact(OWNER), publishedHandoff(OWNER)];

const REGISTRY = unwrap(buildRegistry(EXCHANGES, []));

const loadVector = (exchange: Exchange): Vector => JSON.parse(readFileSync(new URL(`./vectors/${exchange.name}.json`, import.meta.url), 'utf8')) as Vector;

const refusedOf = (error: Refusal): unknown => ({ kind: 'refused', reason: error.reason, subject: error.subject });

const parsedOf = (result: Result<RequestFields, Refusal>): unknown =>
  result.kind === 'ok' ? { kind: 'parsed', id: result.value.id, note: result.value.note ?? null } : refusedOf(result.error);

const valueOf = (result: Result<TokenValue, Refusal>): unknown => (result.kind === 'ok' ? { kind: 'value', value: result.value } : refusedOf(result.error));

const idOf = (exchange: Exchange, raw: string): RequestId => {
  const grammar = exchange.request[0];
  return unwrap(requestId(raw, grammar?.kind === 'id' ? grammar.grammar : 'token-safe'));
};

const fieldsOf = (exchange: Exchange, value: Vector['serializes'][number]['value']): RequestFields => ({
  ...Object.fromEntries(Object.entries(value).map(([key, field]) => [key, typeof field === 'string' ? fieldOf(field) : field])),
  id: idOf(exchange, String(value.id)),
});

const snapshotOf = (tokens: ReadonlyMap<string, string>): Readonly<Record<string, TokenValue>> =>
  Object.fromEntries([...tokens].map(([name, value]) => [name, unwrap(tokenValue(value))]));

const runStep = (exchange: Exchange, replay: Replay, trace: Trace, step: Step): void => {
  if ('write' in step) {
    if (step.write.value === null) {
      replay.tokens.delete(step.write.name);
    } else {
      replay.tokens.set(step.write.name, step.write.value);
    }
  } else if ('answer' in step) {
    const written = unwrap(answerWrite(exchange, idOf(exchange, step.answer.id), unwrap(wireText(step.answer.stage))));
    replay.tokens.set(written.name, String(written.value));
  } else if ('take' in step) {
    const wire = new Map([...replay.tokens].map(([name, value]) => [unwrap(wireText(name)), unwrap(wireText(value))]));
    const taking = takeRequests(REGISTRY, wire, (name, tool, id) => (replay.remembered.has(`${name}|${tool}|${id}`) ? 'seen' : 'fresh'));
    assert.deepEqual(
      {
        taken: taking.taken.map((item) => ({ tool: item.tool, id: item.id, note: item.value.note ?? null })),
        refused: taking.refused.map((item) => ({ tool: item.tool, rawId: item.rawId, answer: item.answer })),
      },
      step.take,
      trace.name,
    );
    for (const item of taking.taken) {
      replay.remembered.add(`${item.exchange.name}|${item.tool}|${item.id}`);
    }
  } else {
    const observed = observe(exchange, snapshotOf(replay.tokens), idOf(exchange, step.observe.id));
    assert.deepEqual(observed.kind === 'ok' ? observed.value : refusedOf(observed.error), step.observe.expect, trace.name);
  }
};

for (const exchange of EXCHANGES) {
  const vector = loadVector(exchange);

  test(`${exchange.name}: the vector header matches the descriptor, byte for byte`, () => {
    assert.equal(vector.exchange, exchange.name);
    assert.equal(vector.exchangeVersion, exchange.version);
    assert.equal(vector.requestPrefix, exchange.requestPrefix);
    assert.equal(vector.answerToken, unwrap(answerToken(exchange)));
    assert.deepEqual(vector.timing, exchange.timing);
  });

  test(`${exchange.name}: request values parse as published`, () => {
    for (const item of vector.requests) {
      assert.deepEqual(parsedOf(parseRequest(exchange, item.raw)), item.expect, JSON.stringify(item.raw));
    }
  });

  test(`${exchange.name}: parsed values serialize as published`, () => {
    for (const item of vector.serializes) {
      assert.deepEqual(valueOf(serializeRequest(exchange, fieldsOf(exchange, item.value))), item.expect, JSON.stringify(item));
    }
  });

  test(`${exchange.name}: answers are id and stage, cut and refused as published`, () => {
    for (const item of vector.answers) {
      assert.deepEqual(valueOf(answerValue(exchange, item.id, item.stage)), item.expect, JSON.stringify(item));
    }
  });

  test(`${exchange.name}: bad ids are answered as published`, () => {
    for (const item of vector.badIds) {
      assert.equal(badIdValue(item.rawId), item.expect, JSON.stringify(item.rawId));
    }
  });

  test(`${exchange.name}: traces observe the published states`, () => {
    for (const trace of vector.traces) {
      const replay: Replay = { tokens: new Map(), remembered: new Set() };
      for (const step of trace.steps) {
        runStep(exchange, replay, trace, step);
      }
    }
  });
}
