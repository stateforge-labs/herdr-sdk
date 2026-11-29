import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRegistry, defineExchange, exchangeName, exchangeVersion, request, requestId, take } from '../../src/pane-tokens.ts';
import type { Exchange, FieldSpec, IdGrammar, Refusal, RequestFields, RequestId, Result } from '../../src/pane-tokens.ts';
import { fieldNameOf, fieldOf, flagTextOf, ownerOf, prefixOf, stagesOf, toolOf, unwrap } from './support/exchanges.ts';

const ID_LEGACY: FieldSpec = { kind: 'id', grammar: 'legacy-length' };
const ID_SAFE: FieldSpec = { kind: 'id', grammar: 'token-safe' };
const NOTE: FieldSpec = { kind: 'rest', name: fieldNameOf('note'), optional: true, maxChars: null };
const TOOL: FieldSpec = { kind: 'word', name: fieldNameOf('tool'), optional: false };
const URGENT: FieldSpec = { kind: 'flag', name: fieldNameOf('urgent'), text: flagTextOf('urgent') };
const PHASE: FieldSpec = { kind: 'word', name: fieldNameOf('phase'), optional: true };

const ALPHA = toolOf('alpha');

const exchangeWith = (specs: readonly FieldSpec[]): Exchange => defineExchange({
  owner: ownerOf('herdr-probe'),
  name: unwrap(exchangeName('codec')),
  version: unwrap(exchangeVersion(1)),
  requestPrefix: prefixOf('codec-req-'),
  request: specs,
  answerStages: stagesOf(['queued']),
  failureReasons: ['interrupted'],
  events: [],
  optIn: null,
  timing: {},
  truncatesAnswer: true,
});

const serialize = (specs: readonly FieldSpec[], value: RequestFields): Result<string, Refusal> => {
  const writes = request(exchangeWith(specs), ALPHA, value);
  if (writes.kind === 'err') {
    return writes;
  }
  return { kind: 'ok', value: String(writes.value[0]?.value) };
};

const wireOf = (specs: readonly FieldSpec[], value: RequestFields): string => unwrap(serialize(specs, value));

const parse = (specs: readonly FieldSpec[], wire: string): RequestFields | undefined => {
  const registry = unwrap(buildRegistry([exchangeWith(specs)], []));
  return take(registry, { 'codec-req-alpha': wire }, () => false).taken[0]?.value;
};

const idOf = (raw: string, grammar: IdGrammar): RequestId => unwrap(requestId(raw, grammar));

function generator(seed: number): <T>(items: readonly T[]) => T {
  let state = seed;
  return <T>(items: readonly T[]): T => {
    state = (state * 1103515245 + 12345) % 2147483648;
    const item = items[Math.floor((state / 2147483648) * items.length)];
    if (item === undefined) {
      throw new Error('empty choice');
    }
    return item;
  };
}

test('an id with a note round-trips, and a rest keeps its colons', () => {
  const specs = [ID_LEGACY, NOTE];
  assert.equal(wireOf(specs, { id: idOf('r.7', 'legacy-length'), note: null }), 'r.7');
  assert.equal(wireOf(specs, { id: idOf('r.7', 'legacy-length'), note: fieldOf('') }), 'r.7:');
  const withColons: RequestFields = { id: idOf('r.7', 'legacy-length'), note: fieldOf('a:b:c') };
  const wire = wireOf(specs, withColons);
  assert.equal(wire, 'r.7:a:b:c');
  assert.deepEqual(parse(specs, wire), withColons);
});

test('an id, a word and a flag round-trip in order, with absent fields at the end', () => {
  const specs = [ID_SAFE, TOOL, URGENT, PHASE];
  const full: RequestFields = { id: idOf('r_7', 'token-safe'), tool: fieldOf('probe'), urgent: true, phase: fieldOf('late') };
  const wire = wireOf(specs, full);
  assert.equal(wire, 'r_7:probe:urgent:late');
  assert.deepEqual(parse(specs, wire), full);
  const short: RequestFields = { id: idOf('r_7', 'token-safe'), tool: fieldOf('probe'), urgent: false, phase: null };
  assert.equal(wireOf(specs, short), 'r_7:probe');
  assert.deepEqual(parse(specs, 'r_7:probe'), short);
});

test('an id alone round-trips', () => {
  const specs = [ID_SAFE];
  const only: RequestFields = { id: idOf('r_7', 'token-safe') };
  assert.equal(wireOf(specs, only), 'r_7');
  assert.deepEqual(parse(specs, 'r_7'), { id: only.id });
});

test('a serialized value of 80 characters is accepted and one of 81 is refused', () => {
  const specs = [ID_LEGACY, NOTE];
  const id = idOf('r.7', 'legacy-length');
  assert.equal(serialize(specs, { id, note: fieldOf('x'.repeat(76)) }).kind, 'ok');
  assert.deepEqual(serialize(specs, { id, note: fieldOf('x'.repeat(77)) }), { kind: 'err', error: { reason: 'too-long', subject: 'TokenValue' } });
});

test('an absent field followed by a present one is refused, never written ambiguously', () => {
  const specs = [ID_SAFE, TOOL, URGENT, PHASE];
  const id = idOf('r_7', 'token-safe');
  assert.deepEqual(serialize(specs, { id, tool: fieldOf('probe'), urgent: false, phase: fieldOf('late') }), { kind: 'err', error: { reason: 'bad-grammar', subject: 'phase' } });
  assert.deepEqual(serialize(specs, { id, tool: null, urgent: false, phase: null }), { kind: 'err', error: { reason: 'bad-grammar', subject: 'tool' } });
});

test('a layout whose first field is not the id, or whose rest is not last, is refused', () => {
  const id = idOf('r_7', 'token-safe');
  assert.deepEqual(serialize([TOOL], { id, tool: fieldOf('probe') }), { kind: 'err', error: { reason: 'bad-grammar', subject: 'layout' } });
  assert.deepEqual(serialize([ID_SAFE, NOTE, TOOL], { id, note: fieldOf('x'), tool: fieldOf('probe') }), { kind: 'err', error: { reason: 'bad-grammar', subject: 'layout' } });
});

test('a generated set of values round-trips, and both accepted and refused values occur', () => {
  const specs = [ID_SAFE, TOOL, URGENT, PHASE, NOTE];
  const pick = generator(7);
  const ids = ['r_7', 'a1', 'Z-9', 'q'].map((raw) => idOf(raw, 'token-safe'));
  const words = ['probe', 'b-2', 'c_3'].map(fieldOf);
  const phrases = ['', 'x', 'a:b', 'two:colons:here', 'y'.repeat(40), 'z'.repeat(70)].map(fieldOf);
  let accepted = 0;
  let refused = 0;
  for (let round = 0; round < 800; round += 1) {
    const value: RequestFields = {
      id: pick(ids),
      tool: pick([null, ...words]),
      urgent: pick([true, false]),
      phase: pick([null, ...words]),
      note: pick([null, ...phrases]),
    };
    const wire = serialize(specs, value);
    if (wire.kind === 'err') {
      refused += 1;
      continue;
    }
    accepted += 1;
    assert.deepEqual(parse(specs, wire.value), value, wire.value);
  }
  assert.ok(accepted >= 100, 'the generator produced too few accepted values');
  assert.ok(refused > 0, 'the generator never reached a refusal');
});

test('a request id is checked against the id grammar of the layout before it is written', () => {
  const dotted = unwrap(requestId('r.7', 'legacy-length'));
  assert.deepEqual(serialize([ID_SAFE, TOOL], { id: dotted, tool: fieldOf('alpha') }), { kind: 'err', error: { reason: 'bad-characters', subject: 'RequestId' } });
  assert.equal(serialize([ID_LEGACY, TOOL], { id: dotted, tool: fieldOf('alpha') }).kind, 'ok');
});

test('a flag takes only true, false or absent; any other value is refused', () => {
  const id = unwrap(requestId('r7', 'token-safe'));
  assert.deepEqual(serialize([ID_SAFE, URGENT], { id, urgent: fieldOf('yes') }), { kind: 'err', error: { reason: 'bad-grammar', subject: 'urgent' } });
  assert.equal(wireOf([ID_SAFE, URGENT], { id, urgent: false }), wireOf([ID_SAFE, URGENT], { id }));
  assert.notEqual(wireOf([ID_SAFE, URGENT], { id, urgent: true }), wireOf([ID_SAFE, URGENT], { id }));
});

