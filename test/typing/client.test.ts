import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HerdrError } from '../../src/index.ts';
import type { PluginClient } from '../../src/index.ts';
import { owner } from '../../src/pane-tokens.ts';
import type { Owner } from '../../src/pane-tokens.ts';
import { clientPaneInput, clientPaneTokens } from '../../src/typing.ts';

type Call = { readonly method: string; readonly params: unknown };

const OWNER: Owner = (() => {
  const made = owner('herdr-probe');
  if (made.kind === 'err') {
    throw new Error('bad owner');
  }
  return made.value;
})();

const stubClient = (calls: Call[], reply: (method: string) => unknown): PluginClient =>
  ({
    call: async (method: string, params: unknown) => {
      calls.push({ method, params });
      return reply(method);
    },
  }) as unknown as PluginClient;

test('read returns the string tokens of pane.get and leaves out anything else', async () => {
  const calls: Call[] = [];
  const client = stubClient(calls, () => ({ type: 'pane_info', pane: { pane_id: 'w1:p1', tokens: { 'typing-a': '5', odd: 3 } } }));
  assert.deepEqual(await clientPaneTokens(client, OWNER).read('w1:p1'), { kind: 'ok', value: { 'typing-a': '5' } });
  assert.deepEqual(calls, [{ method: 'pane.get', params: { pane_id: 'w1:p1' } }]);
});

test('read of a pane without tokens is an empty map', async () => {
  const client = stubClient([], () => ({ type: 'pane_info', pane: { pane_id: 'w1:p1' } }));
  assert.deepEqual(await clientPaneTokens(client, OWNER).read('w1:p1'), { kind: 'ok', value: {} });
});

test('report writes the tokens under the owner as source, with the time to live', async () => {
  const calls: Call[] = [];
  const client = stubClient(calls, () => ({ type: 'ok' }));
  assert.deepEqual(await clientPaneTokens(client, OWNER).report('w1:p1', { 'typing-herdr-probe': '9', old: null }, 60000), { kind: 'ok', value: undefined });
  assert.deepEqual(calls, [{ method: 'pane.report_metadata', params: { pane_id: 'w1:p1', source: 'herdr-probe', tokens: { 'typing-herdr-probe': '9', old: null }, ttl_ms: 60000 } }]);
});

test('a herdr error reply is a refused fault and a transport failure is an unreachable fault; neither throws', async () => {
  const refusing = stubClient([], (method) => { throw new HerdrError(method, { code: 'pane_not_found', message: 'no such pane' }); });
  const read = await clientPaneTokens(refusing, OWNER).read('w1:p9');
  assert.equal(read.kind, 'err');
  assert.equal(read.kind === 'err' ? read.error.why : '', 'refused');
  const broken = stubClient([], () => { throw new Error('socket closed'); });
  assert.deepEqual(await clientPaneTokens(broken, OWNER).report('w1:p1', {}, 1000), { kind: 'err', error: { why: 'unreachable', detail: 'socket closed' } });
});

test('input sends text and keys through pane.send_text and pane.send_keys, and a failure throws', async () => {
  const calls: Call[] = [];
  const input = clientPaneInput(stubClient(calls, () => ({ type: 'ok' })));
  await input.sendText('w1:p1', 'hello');
  await input.sendKeys('w1:p1', ['enter']);
  assert.deepEqual(calls, [
    { method: 'pane.send_text', params: { pane_id: 'w1:p1', text: 'hello' } },
    { method: 'pane.send_keys', params: { pane_id: 'w1:p1', keys: ['enter'] } },
  ]);
  const failing = clientPaneInput(stubClient([], () => { throw new Error('socket closed'); }));
  await assert.rejects(failing.sendText('w1:p1', 'x'), /socket closed/);
});
