// HERDR-ADR-0020
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoreTerminals, HcSendCondition, HcSendFailureKind, HcWaitChildren, HcWaitReason, duration, isUnknown, must, parseHcAddress } from '../../src/core.ts';
import { FakeFault, later } from '../../src/core/test-kit/fake-core.ts';
import { setupTest } from '../../src/core/test-kit/setup-test.ts';

const target = must(parseHcAddress('remote/t1'));
const caller = must(parseHcAddress('t2'));
const child = {
  terminal: 'remote/t1', ended: true, reason: 'exit', turn: 7, children: [],
  status: 'done', exit_code: 2, signal: null,
};

test('send forwards all options and reads a nested turn outcome', async (t) => {
  const { core, link } = await setupTest(t);
  core.on('terminal.send', () => ({ started: true, status: 'working', turn: 7, wait: child }));
  const sent = await new CoreTerminals(link()).send(target, 'line one\nline two', {
    if: HcSendCondition.Idle, wait: true, force: false, timeout: 1.5, caller,
  });
  assert.equal(sent.kind, 'answer');
  assert.deepEqual(sent, {
    kind: 'answer', started: true, status: 'working', turn: 7, wait: {
      terminal: target, ended: true, reason: HcWaitReason.Exit, turn: 7,
      status: 'done', from: null, exitCode: 2, signal: null, children: [],
    },
  });
  assert.deepEqual(core.seen.at(-1)?.params, {
    terminal: target, text: 'line one\nline two', if: 'idle', wait: true, force: false, timeout: 1.5, caller,
  });
});

test('send distinguishes core refusal kinds sharing the same RPC code', async (t) => {
  const { core, link } = await setupTest(t);
  const terminals = new CoreTerminals(link());
  for (const kind of [HcSendFailureKind.Blocked, HcSendFailureKind.StatusMismatch, HcSendFailureKind.Finished]) {
    core.on('terminal.send', () => { throw new FakeFault(-32000, kind, 'refused'); });
    const refused = await terminals.send(target, 'hello');
    assert.deepEqual(refused, { kind, code: -32000, detail: `${kind}: refused` });
  }
  core.on('terminal.send', () => { throw new FakeFault(-32000, 'future_reason', 'refused'); });
  const future = await terminals.send(target, 'hello');
  assert.ok(isUnknown(future) && future.why.why === 'failed');
  assert.equal(future.why.reason, 'future_reason');
});

test('send reads nullable fields and rejects an invalid reply', async (t) => {
  const { core, link } = await setupTest(t);
  const terminals = new CoreTerminals(link());
  core.on('terminal.send', () => ({ turn: 0 }));
  assert.deepEqual(await terminals.send(target, ''), { kind: 'answer', turn: 0, started: null, status: null, wait: null });
  assert.deepEqual(core.seen.at(-1)?.params, { terminal: target, text: '' });
  core.on('terminal.send', () => ({ turn: 1, started: 'yes' }));
  const odd = await terminals.send(target, 'hello');
  assert.ok(isUnknown(odd) && odd.why.why === 'unreadable');
});

test('terminal wait returns a message sender and forwards output and timeout', async (t) => {
  const { core, link } = await setupTest(t);
  core.on('terminal.wait', () => ({
    terminal: target, ended: false, reason: 'message', from: 'remote/t7', turn: 0, children: [],
  }));
  const result = await new CoreTerminals(link()).wait(target, { timeout: 0, caller, output: 'ready' });
  assert.ok(result.kind === 'answer');
  assert.equal(result.reason, HcWaitReason.Message);
  assert.equal(result.ended, false);
  assert.equal(result.from, 'remote/t7');
  assert.deepEqual(core.seen.at(-1)?.params, { terminal: target, timeout: 0, caller, output: 'ready' });
  core.on('terminal.wait', () => ({
    terminal: target, ended: false, reason: 'message', from: null, turn: 0, children: [],
  }));
  const human = await new CoreTerminals(link()).wait(target);
  assert.ok(human.kind === 'answer');
  assert.equal(human.from, null);
});

test('children wait supports any with a parent and all with an implicit parent', async (t) => {
  const { core, link } = await setupTest(t);
  const terminals = new CoreTerminals(link());
  core.on('terminal.wait', () => ({ terminal: caller, ended: true, reason: 'children', turn: 9, children: [child] }));
  const any = await terminals.wait({ children: HcWaitChildren.Any, terminal: caller });
  assert.deepEqual(core.seen.at(-1)?.params, { children: 'any', terminal: caller });
  assert.ok(any.kind === 'answer');
  assert.equal(any.children[0]?.terminal, target);
  assert.equal(any.children[0]?.exitCode, 2);
  const all = await terminals.wait({ children: HcWaitChildren.All, caller });
  assert.deepEqual(core.seen.at(-1)?.params, { children: 'all', caller });
  assert.ok(all.kind === 'answer');
  assert.equal(all.reason, HcWaitReason.Children);
  core.on('terminal.wait', () => ({ terminal: caller, ended: true, reason: 'children', turn: 9, children: [null] }));
  const odd = await terminals.wait({ children: HcWaitChildren.All, caller });
  assert.ok(isUnknown(odd) && odd.why.why === 'unreadable');
});

test('send that times out during hello never sends the request after hello', async (t) => {
  const { core, link } = await setupTest(t);
  core.delay('hello', 90);
  const terminals = new CoreTerminals(link(), duration(25));
  const result = await terminals.send(target, 'hello');
  assert.ok(isUnknown(result) && result.why.why === 'timeout');
  await later(130);
  assert.deepEqual(core.seen.map(({ method }) => method), ['hello']);
});

test('keys forwards params, parses nullable status, rejects odd replies and maps schema error kinds', async (t) => {
  const { core, link } = await setupTest(t);
  const openrpc = JSON.parse(readFileSync(new URL('../../schema/herdr-core.openrpc.json', import.meta.url), 'utf8')) as {
    methods: { name: string; errors: { code: number; data: { kind: string } }[] }[];
  };
  const spec = openrpc.methods.find((method) => method.name === 'terminal.keys');
  assert.ok(spec, 'terminal.keys missing from OpenRPC baseline');
  const terminals = new CoreTerminals(link());

  core.on('terminal.keys', () => ({ turn: 4, status: 'idle' }));
  assert.deepEqual(await terminals.keys(target, ['ctrl+c', 'enter'], { caller }), {
    kind: 'answer', turn: 4, status: 'idle',
  });
  assert.deepEqual(core.seen.at(-1)?.params, { terminal: target, keys: ['ctrl+c', 'enter'], caller });

  core.on('terminal.keys', () => ({ turn: 5 }));
  assert.deepEqual(await terminals.keys(target, ['esc']), { kind: 'answer', turn: 5, status: null });
  assert.deepEqual(core.seen.at(-1)?.params, { terminal: target, keys: ['esc'] });

  core.on('terminal.keys', () => ({ turn: 'bad' }));
  const odd = await terminals.keys(target, ['tab']);
  assert.ok(isUnknown(odd) && odd.why.why === 'unreadable');

  for (const error of spec.errors) {
    core.on('terminal.keys', () => { throw new FakeFault(error.code, error.data.kind, 'refused'); });
    const refused = await terminals.keys(target, ['enter']);
    assert.deepEqual(refused, { kind: error.data.kind, code: error.code, detail: `${error.data.kind}: refused` });
  }

  core.on('terminal.keys', () => { throw new FakeFault(-32000, 'future_reason', 'refused'); });
  const future = await terminals.keys(target, ['enter']);
  assert.ok(isUnknown(future) && future.why.why === 'failed');
  assert.equal(future.why.reason, 'future_reason');
});
