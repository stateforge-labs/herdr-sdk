import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { observe, request, requestId, take, withdraw } from '../../src/pane-tokens.ts';
import type { AnswerState, IdGrammar, RequestFields, RequestId } from '../../src/pane-tokens.ts';
import { compactLike, fieldOf, handoffLike, OWNER_NAMES, ownerOf, registryOf, toolOf, unwrap } from './support/exchanges.ts';

const idOf = (raw: string, grammar: IdGrammar): RequestId => unwrap(requestId(raw, grammar));

for (const raw of OWNER_NAMES) {
  const who = ownerOf(raw);
  const compact = compactLike(who);
  const handoff = handoffLike(who);
  const registry = registryOf(who, [compact, handoff]);
  const parsedOf = (name: string, value: string): RequestFields => {
    const taken = take(registry, { [name]: value }, () => false).taken[0];
    if (taken === undefined) {
      throw new Error(`no request in ${name}=${value}`);
    }
    return taken.value;
  };
  const observeOwn = (value: string, id: string): AnswerState => unwrap(observe(handoff, { [`${raw}-handoff`]: value }, idOf(id, 'token-safe')));

  describe(`requester for owner ${raw}`, () => {
    test('an absent or empty answer is not seen', () => {
      assert.deepEqual(observeOwn('', 'r1'), { kind: 'not-seen' });
      assert.deepEqual(unwrap(observe(handoff, {}, idOf('r1', 'token-safe'))), { kind: 'not-seen' });
    });

    test('the three live stages of the own id are observed as their kind', () => {
      assert.deepEqual(observeOwn('r1:queued', 'r1'), { kind: 'queued' });
      assert.deepEqual(observeOwn('r1:running', 'r1'), { kind: 'running' });
      assert.deepEqual(observeOwn('r1:done', 'r1'), { kind: 'done' });
    });

    test('a declared failure stage is observed with its reason', () => {
      assert.deepEqual(observeOwn('r1:failed-error', 'r1'), { kind: 'failed', reason: 'error' });
      assert.deepEqual(observeOwn('r1:failed-bad-id', 'r1'), { kind: 'failed', reason: 'bad-id' });
    });

    test('a declared refusal and unsupported stage are observed with their reason', () => {
      const declared = { ...handoff, refusalReasons: ['busy'], unsupportedReasons: ['no-plan'] };
      const token = { [`${raw}-handoff`]: 'r1:refused-busy' };
      assert.deepEqual(unwrap(observe(declared, token, idOf('r1', 'token-safe'))), { kind: 'refused', reason: 'busy' });
      assert.deepEqual(unwrap(observe(declared, { [`${raw}-handoff`]: 'r1:unsupported-no-plan' }, idOf('r1', 'token-safe'))), { kind: 'unsupported', reason: 'no-plan' });
    });

    test('a stage the descriptor does not declare is unreadable', () => {
      assert.deepEqual(observeOwn('r1:failed-unknown', 'r1'), { kind: 'unreadable' });
      assert.deepEqual(observeOwn('r1:compacted', 'r1'), { kind: 'unreadable' });
      assert.deepEqual(observeOwn('r1', 'r1'), { kind: 'unreadable' });
    });

    test('an answer under another owner\'s token is not seen', () => {
      assert.deepEqual(unwrap(observe(handoff, { 'someone-else-handoff': 'r1:done' }, idOf('r1', 'token-safe'))), { kind: 'not-seen' });
    });

    test('an answer for another id is foreign, and names that id', () => {
      assert.deepEqual(observeOwn('b2:done', 'a1'), { kind: 'foreign-id', id: 'b2' });
      assert.deepEqual(observeOwn('b2:queued', 'r1'), { kind: 'foreign-id', id: 'b2' });
    });

    test('a request writes its serialized value under the tool request name', () => {
      const writes = unwrap(request(handoff, toolOf('alpha'), parsedOf('handoff-req-x', 'r1:beta:urgent')));
      assert.deepEqual(writes, [{ name: 'handoff-req-alpha', value: 'r1:beta:urgent' }]);
    });

    test('a compact request keeps its legacy note as the rest of the value', () => {
      const writes = unwrap(request(compact, toolOf('coordinator'), parsedOf('compact-req-x', 'r.7:why')));
      assert.deepEqual(writes, [{ name: 'compact-req-coordinator', value: 'r.7:why' }]);
    });

    test('a request that breaks its field grammar is refused and writes nothing', () => {
      const value = { ...parsedOf('handoff-req-x', 'r1:beta'), target: fieldOf('two words') };
      assert.deepEqual(request(handoff, toolOf('alpha'), value), { kind: 'err', error: { reason: 'bad-characters', subject: 'target' } });
    });

    test('withdrawing a request clears its name', () => {
      assert.deepEqual(unwrap(withdraw(handoff, toolOf('alpha'))), [{ name: 'handoff-req-alpha', value: null }]);
    });
  });
}
