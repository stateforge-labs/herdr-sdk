import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, answerWrite, requestId, take, takeRequests, wireText } from '../../src/pane-tokens.ts';
import type { ExchangeName, RequestId, SeenCheck, SeenProbe, Taking, ToolName, WireText } from '../../src/pane-tokens.ts';
import { compactLike, handoffLike, OWNER_NAMES, ownerOf, registryOf, unwrap } from './support/exchanges.ts';

const nothingSeen: SeenCheck = () => false;

const onlyHandoffAlphaR1Seen: SeenCheck = (exchange: ExchangeName, tool: ToolName, id: RequestId) => exchange === 'handoff' && tool === 'alpha' && id === 'r1';

const idOf = (raw: string): RequestId => unwrap(requestId(raw, 'token-safe'));

const badIdAnswer = (rawId: string): string => `${rawId.slice(0, 16)}:failed-bad-id`;

for (const raw of OWNER_NAMES) {
  const who = ownerOf(raw);
  const compact = compactLike(who);
  const handoff = handoffLike(who);
  const registry = registryOf(who, [compact, handoff]);
  const takeFrom = (tokens: Record<string, string>, seen: SeenCheck = nothingSeen): Taking => take(registry, tokens, seen);
  const refusedOf = (tokens: Record<string, string>): { rawId: string; answer: string }[] =>
    takeFrom(tokens).refused.map((refusal) => ({ rawId: refusal.rawId, answer: refusal.answer }));

  describe(`responder for owner ${raw}`, () => {
    test('a request token with a registered prefix is taken with its tool, id and parsed value', () => {
      const result = takeFrom({ 'handoff-req-alpha': 'r1:beta:urgent' });
      assert.deepEqual(result.refused, []);
      assert.deepEqual(
        result.taken.map(({ exchange, tool, id, value }) => ({ exchange, tool, id, value })),
        [{ exchange: handoff, tool: 'alpha', id: 'r1', value: { id: 'r1', target: 'beta', urgent: true } }],
      );
    });

    test('the answer token, the capability token and unregistered names are not requests', () => {
      const result = takeFrom({ [`${raw}-handoff`]: 'r1:done', [`${raw}-x`]: 'handoff1,kinds1', 'other-req-alpha': 'r1:beta' });
      assert.deepEqual(result, { taken: [], refused: [] });
    });

    test('an empty request value is no request', () => {
      assert.deepEqual(takeFrom({ 'handoff-req-alpha': '' }), { taken: [], refused: [] });
    });

    test('a tool name that is not a valid ToolName is no request', () => {
      assert.deepEqual(takeFrom({ [`handoff-req-${'a'.repeat(21)}`]: 'r1:beta' }), { taken: [], refused: [] });
    });

    test('a request whose id the seen check knows is not taken again', () => {
      assert.deepEqual(takeFrom({ 'handoff-req-alpha': 'r1:beta' }, onlyHandoffAlphaR1Seen), { taken: [], refused: [] });
      assert.equal(takeFrom({ 'handoff-req-alpha': 'r2:beta' }, onlyHandoffAlphaR1Seen).taken.length, 1);
    });

    test('a token-safe request with a dotted id is refused, answered failed-bad-id, and requests nothing', () => {
      assert.deepEqual(takeFrom({ 'handoff-req-alpha': 'r.7:beta' }).taken, []);
      assert.deepEqual(refusedOf({ 'handoff-req-alpha': 'r.7:beta' }), [{ rawId: 'r.7', answer: 'r.7:failed-bad-id' }]);
    });

    test('a bad compact id is refused with its first 16 characters and failed-bad-id', () => {
      for (const rawId of ['', 'x'.repeat(17), 'r'.repeat(40)]) {
        assert.deepEqual(refusedOf({ 'compact-req-coordinator': `${rawId}:note` }).map((refusal) => refusal.answer), [badIdAnswer(rawId)], `id ${JSON.stringify(rawId)}`);
      }
    });

    test('a legacy compact id with a dot is taken', () => {
      assert.deepEqual(
        takeFrom({ 'compact-req-coordinator': 'r.7:why' }).taken.map(({ id, value }) => ({ id, value })),
        [{ id: 'r.7', value: { id: 'r.7', note: 'why' } }],
      );
    });

    test('a request whose body breaks its grammar is neither taken nor refused', () => {
      assert.deepEqual(takeFrom({ 'handoff-req-alpha': 'r1' }), { taken: [], refused: [] });
    });

    test('an answer is the id and stage in the owner\'s answer token', () => {
      assert.deepEqual(unwrap(answer(handoff, idOf('r1'), 'running')), { name: `${raw}-handoff`, value: 'r1:running' });
    });

    test('an answer that would exceed 80 characters is refused where the exchange does not truncate', () => {
      assert.equal(answer(handoff, idOf('r1'), 'x'.repeat(78)).kind, 'err');
    });

    test('a compact answer is truncated to 80 characters', () => {
      const written = unwrap(answer(compact, unwrap(requestId('r1', 'legacy-length')), 'x'.repeat(78)));
      assert.equal(written.value, `r1:${'x'.repeat(78)}`.slice(0, 80));
    });
  });
}

for (const raw of OWNER_NAMES) {
  const who = ownerOf(raw);
  const registry = registryOf(who, [compactLike(who), handoffLike(who)]);

  describe(`typed responder for owner ${raw}`, () => {
    const wire = (entries: readonly (readonly [string, string])[]): ReadonlyMap<WireText, WireText> =>
      new Map(entries.map(([name, value]) => [unwrap(wireText(name)), unwrap(wireText(value))]));

    test('takeRequests reads a map of wire texts like take reads a record, in map order', () => {
      const result = takeRequests(registry, wire([['handoff-req-alpha', 'r1:beta'], ['compact-req-coord', 'r2:why']]), () => 'fresh');
      assert.deepEqual(result.taken.map((item) => [item.tool, item.id]), [['alpha', 'r1'], ['coord', 'r2']]);
    });

    test('takeRequests skips a request the probe has seen and refuses a bad id with the published answer', () => {
      const seen: SeenProbe = (_exchange, tool) => (tool === 'alpha' ? 'seen' : 'fresh');
      const result = takeRequests(registry, wire([['handoff-req-alpha', 'r1:beta'], ['handoff-req-gamma', 'bad.id:beta']]), seen);
      assert.deepEqual(result.taken, []);
      assert.deepEqual(result.refused.map((item) => [item.rawId, item.answer]), [['bad.id', 'bad.id:failed-bad-id']]);
    });

    test('answerWrite writes the answer token of the exchange with the id and the stage', () => {
      const write = unwrap(answerWrite(handoffLike(who), idOf('r1'), unwrap(wireText('queued'))));
      assert.deepEqual(write, { name: `${raw}-handoff`, value: 'r1:queued' });
    });
  });
}
