import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, answerToken, buildRegistry, defineExchange, exchangeName, exchangeVersion, request, requestId, tokenName, wireNames, withdraw } from '../../src/pane-tokens.ts';
import type { Exchange, Owner, RegistryRefusal, Result, TokenName } from '../../src/pane-tokens.ts';
import { OWNER_NAMES, eventsOf, fieldNameOf, fieldOf, ownerOf, prefixOf, stageOf, stagesOf, toolOf, unwrap } from './support/exchanges.ts';

const probe = (who: Owner, raw: string, over: Partial<Exchange> = {}): Exchange => defineExchange({
  owner: who,
  name: unwrap(exchangeName(raw)),
  version: unwrap(exchangeVersion(1)),
  requestPrefix: prefixOf('probe-req-'),
  request: [{ kind: 'id', grammar: 'token-safe' }],
  answerStages: stagesOf(['queued', 'running', 'done']),
  failureReasons: ['bad-id', 'interrupted'],
  events: [],
  optIn: null,
  timing: {},
  truncatesAnswer: false,
  ...over,
});

const names = (raws: readonly string[]): readonly TokenName[] => raws.map((raw) => unwrap(tokenName(raw)));

const refused = (result: Result<unknown, RegistryRefusal>): RegistryRefusal => {
  if (result.kind === 'ok') {
    throw new Error('the registry was built');
  }
  return result.error;
};

for (const raw of OWNER_NAMES) {
  const who = ownerOf(raw);

  describe(`registry for owner ${raw}`, () => {
    test('a registry of distinct exchanges lists the fixed names and one answer token per exchange', () => {
      const built = unwrap(buildRegistry([probe(who, 'probe'), probe(who, 'other-x', { requestPrefix: prefixOf('other-req-') })], names(['status'])));
      assert.equal(built.owner, raw);
      assert.deepEqual(built.ownNames, ['status', `${raw}-probe`, `${raw}-other-x`]);
    });

    test('two exchanges sharing a name are refused', () => {
      const result = buildRegistry([probe(who, 'probe'), probe(who, 'probe', { requestPrefix: prefixOf('other-req-') })], []);
      assert.deepEqual(refused(result), { reason: 'duplicate-name', detail: 'probe' });
    });

    test('two exchanges sharing a request prefix are refused', () => {
      const result = buildRegistry([probe(who, 'probe'), probe(who, 'other-x')], []);
      assert.deepEqual(refused(result), { reason: 'duplicate-prefix', detail: 'probe-req-' });
    });

    test('a request prefix that lets a 20-character tool name pass 32 characters is refused, 12 is accepted', () => {
      const tooLong = buildRegistry([probe(who, 'probe', { requestPrefix: prefixOf('probe-req-xyz') })], []);
      assert.deepEqual(refused(tooLong), { reason: 'name-too-long', detail: 'probe' });
      assert.equal(buildRegistry([probe(who, 'probe', { requestPrefix: prefixOf('compact-req-') })], []).kind, 'ok');
    });

    test('an exchange that does not declare the restart reason interrupted is refused: a restart answers every exchange with it', () => {
      assert.deepEqual(refused(buildRegistry([probe(who, 'probe', { failureReasons: ['bad-id'] })], [])), { reason: 'missing-interrupted', detail: 'probe' });
      assert.equal(buildRegistry([probe(who, 'probe', { failureReasons: ['bad-id', 'interrupted'] })], []).kind, 'ok');
    });

    test('a derived answer longer than 80 characters is refused, unless the exchange truncates it', () => {
      const longStage = { answerStages: stagesOf(['x'.repeat(64)]) };
      assert.deepEqual(refused(buildRegistry([probe(who, 'probe', longStage)], [])), { reason: 'value-too-long', detail: 'probe' });
      assert.equal(buildRegistry([probe(who, 'probe', { answerStages: stagesOf(['x'.repeat(63)]) })], []).kind, 'ok');
      assert.equal(buildRegistry([probe(who, 'probe', { ...longStage, truncatesAnswer: true })], []).kind, 'ok');
    });

    test('a registry whose own names exceed ten per pane is refused, and ten is accepted', () => {
      const fixed = names(Array.from({ length: 9 }, (_, at) => `fixed-${at}`));
      assert.equal(buildRegistry([probe(who, 'probe')], fixed).kind, 'ok');
      const result = buildRegistry([probe(who, 'probe'), probe(who, 'other-x', { requestPrefix: prefixOf('other-req-') })], fixed);
      assert.deepEqual(refused(result), { reason: 'too-many-own-names', detail: '11 names, at most 10 per pane' });
    });

    test('the answer token and request names derive from the owner and the exchange', () => {
      const exchange = probe(who, 'probe');
      assert.equal(unwrap(answerToken(exchange)), `${raw}-probe`);
      assert.deepEqual(unwrap(withdraw(exchange, toolOf('coordinator'))), [{ name: 'probe-req-coordinator', value: null }]);
    });

    test('a truncating exchange cuts its answer at 80 characters', () => {
      const exchange = probe(who, 'compact', { request: [{ kind: 'id', grammar: 'legacy-length' }], truncatesAnswer: true });
      const stage = `failed-${'z'.repeat(90)}`;
      const written = unwrap(answer(exchange, unwrap(requestId('r.7', 'legacy-length')), stage));
      assert.deepEqual(written, { name: `${raw}-compact`, value: `r.7:${stage}`.slice(0, 80) });
    });

    test('a refusing exchange refuses a value longer than 80 characters instead of truncating it', () => {
      const exchange = probe(who, 'probe');
      const id = unwrap(requestId('r_7', 'token-safe'));
      assert.deepEqual(answer(exchange, id, 'x'.repeat(80)), { kind: 'err', error: { reason: 'too-long', subject: 'TokenValue' } });
    });

    test('a request is serialized by its exchange descriptor', () => {
      const exchange = probe(who, 'probe', { request: [{ kind: 'id', grammar: 'token-safe' }, { kind: 'word', name: fieldNameOf('tool'), optional: false }] });
      const id = unwrap(requestId('r_7', 'token-safe'));
      assert.deepEqual(request(exchange, toolOf('alpha'), { id, tool: fieldOf('coordinator') }), { kind: 'ok', value: [{ name: 'probe-req-alpha', value: 'r_7:coordinator' }] });
    });

    test('a request prefix that is a prefix of another exchange\'s prefix is refused, so the longest-match rule is never needed', () => {
      const result = buildRegistry([probe(who, 'probe'), probe(who, 'other-x', { requestPrefix: prefixOf('probe-req-deep-') })], []);
      assert.deepEqual(refused(result), { reason: 'prefix-overlap', detail: 'probe-req-' });
    });

    test('the wire names are the capability token, the failure prefix, and each exchange\'s request prefix, answer token and events', () => {
      const registry = unwrap(buildRegistry([probe(who, 'probe', { events: eventsOf(['probe-queued', 'probe-done']) })], []));
      assert.deepEqual([...wireNames(registry)], [`${raw}-x`, 'failed-', 'probe-req-', `${raw}-probe`, 'probe-queued', 'probe-done']);
    });
  });
}

test('exchanges of two owners are refused in one registry', () => {
  const result = buildRegistry([probe(ownerOf('tab-recap'), 'probe'), probe(ownerOf('herdr-probe'), 'other-x', { requestPrefix: prefixOf('other-req-') })], []);
  assert.deepEqual(refused(result), { reason: 'mixed-owners', detail: 'other-x' });
});

test('a registry with no exchange is refused, since no exchange names its owner', () => {
  assert.deepEqual(refused(buildRegistry([], [])), { reason: 'mixed-owners', detail: 'no exchange names an owner' });
});

test('an owner and exchange name whose answer token passes 32 characters is refused as too long', () => {
  const result = buildRegistry([probe(ownerOf('a'.repeat(16)), 'b'.repeat(16))], []);
  assert.deepEqual(refused(result), { reason: 'name-too-long', detail: 'b'.repeat(16) });
});
