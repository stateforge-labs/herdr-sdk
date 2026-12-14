// HERDR-ADR-0020
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoreDocs, HC_DOC_MAX_BYTES, isUnknown } from '../../src/core.ts';
import type { HcJsonValue } from '../../src/core.ts';
import { FakeFault } from '../../src/core/test-kit/fake-core.ts';
import { setupTest } from '../../src/core/test-kit/setup-test.ts';

test('documents read and compare-and-set remote JSON with versions, conflicts and deletion', async (t) => {
  const { core, link } = await setupTest(t);
  const docs = new CoreDocs(link());
  let saved: unknown = null;
  let version = 0;
  core.on('doc.get', () => ({ value: saved, version }));
  core.on('doc.set', (params) => {
    if (params.version !== version) {
      throw new FakeFault(-32000, 'conflict', 'version has moved');
    }
    saved = params.value;
    version += 1;
    return { version };
  });
  const options = { on: 'remote' };
  assert.deepEqual(await docs.get('routing/state', options), { kind: 'answer', value: null, version: 0 });
  assert.deepEqual(core.seen.at(-1)?.params, { name: 'routing/state', on: 'remote' });
  const value = [false, { agents: ['t1'], kind: 'unknown' }];
  assert.deepEqual(await docs.set('routing/state', value, 0, options), { kind: 'answer', version: 1 });
  assert.deepEqual(core.seen.at(-1)?.params, { name: 'routing/state', on: 'remote', value, version: 0 });
  assert.deepEqual(await docs.set('routing/state', null, 0, options), { kind: 'conflict', detail: 'conflict: version has moved' });
  assert.deepEqual(await docs.get('routing/state', options), { kind: 'answer', value, version: 1 });
  assert.deepEqual(await docs.set('routing/state', null, 1), { kind: 'answer', version: 2 });
  assert.deepEqual(await docs.get('routing/state'), { kind: 'answer', value: null, version: 2 });
});

test('documents refuse invalid JSON and oversized UTF-8 values before sending', async (t) => {
  const { core, link } = await setupTest(t);
  const docs = new CoreDocs(link());
  const circle: HcJsonValue[] = [];
  circle.push(circle);
  for (const value of [Number.NaN, circle, 'é'.repeat(HC_DOC_MAX_BYTES / 2)]) {
    const result = await docs.set('state', value, 0);
    assert.ok(isUnknown(result) && result.why.why === 'unreadable');
  }
  const invalidVersion = await docs.set('state', null, -1);
  assert.ok(isUnknown(invalidVersion) && invalidVersion.why.why === 'unreadable');
  assert.deepEqual(core.seen, []);
});

test('document replies require value and a safe version, and other failures stay Unknown', async (t) => {
  const { core, link } = await setupTest(t);
  const docs = new CoreDocs(link());
  core.on('doc.get', () => ({ version: 0 }));
  const missing = await docs.get('state');
  assert.ok(isUnknown(missing) && missing.why.why === 'unreadable');
  core.on('doc.set', () => ({ version: Number.MAX_SAFE_INTEGER + 1 }));
  const unsafe = await docs.set('state', false, 0);
  assert.ok(isUnknown(unsafe) && unsafe.why.why === 'unreadable');
  core.on('doc.set', () => { throw new FakeFault(-32000, 'unavailable', 'machine is offline'); });
  const unavailable = await docs.set('state', false, 0);
  assert.ok(isUnknown(unavailable) && unavailable.why.why === 'failed');
  assert.equal(unavailable.why.reason, 'unavailable');
});
