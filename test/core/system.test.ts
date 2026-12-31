import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CoreFiles, CoreMachines, CoreServer, CoreTemplates, CoreTerminals, HcCoreFailureKind,
  HcInterruptOutcome, HcMachineState, isUnknown, must, parseHcAddress,
} from '../../src/core.ts';
import { FakeFault } from '../../src/core/test-kit/fake-core.ts';
import { setupTest } from '../../src/core/test-kit/setup-test.ts';

const target = must(parseHcAddress('remote/t1'));
const caller = must(parseHcAddress('t2'));

const openrpc = JSON.parse(
  readFileSync(new URL('../../schema/herdr-core.openrpc.json', import.meta.url), 'utf8'),
) as {
  methods: { name: string; errors: { code: number; data: { kind: string } }[] }[];
};

const machineRow = {
  name: 'vps', target: 'ssh vps', id: 'm1', host: 'vps.local', version: '0.1.23',
  state: 'connected', session: null, since_ms: null, temporary: false, via: false, why: null,
  keeps_running_after_logout: true, logout_linger_user: 'coder',
};

const holderRow = { pid: 100, instance: 'inst-1', current: true, terminals: 3 };

test('CoreTerminals covers run, kill, rm, keep, label, interrupt and put', async (t) => {
  const { core, link } = await setupTest(t);
  const terminals = new CoreTerminals(link());
  const rawTerminal = { address: 'remote/t1', labels: { role: 'worker' }, state: 'live' };

  core.on('terminal.run', () => ({
    ...rawTerminal,
    output: 'done\n',
    wait: { terminal: 'remote/t1', ended: true, reason: 'exit', turn: 1, status: 'done', from: null, exit_code: 0, signal: null, children: [] },
  }));
  const ran = await terminals.run({
    argv: ['claude'], cwd: '/srv/app', env: { FOO: 'bar' }, keep: true, labels: { role: 'worker' },
    name: 'worker', noNotify: true, noParent: false, on: 'vps', outliveParent: true,
    parent: caller, rm: false, size: { cols: 120, rows: 40 }, timeout: 30, wait: true,
    display: { bg: '#000000', fg: '#ffffff', cell: [8, 16] }, caller,
  });
  assert.equal(ran.kind, 'answer');
  assert.equal(ran.output, 'done\n');
  assert.equal(ran.wait?.exitCode, 0);
  assert.deepEqual(core.seen.at(-1)?.params, {
    argv: ['claude'], caller, cwd: '/srv/app', display: { bg: '#000000', fg: '#ffffff', cell: [8, 16] },
    env: { FOO: 'bar' }, keep: true, labels: { role: 'worker' }, name: 'worker', no_notify: true,
    no_parent: false, on: 'vps', outlive_parent: true, parent: caller, rm: false,
    size: { cols: 120, rows: 40 }, timeout: 30, wait: true,
  });

  core.on('terminal.kill', () => rawTerminal);
  const killed = await terminals.kill(target, { caller });
  assert.equal(killed.kind, 'answer');
  assert.deepEqual(core.seen.at(-1)?.params, { terminal: target, caller });

  core.on('terminal.rm', () => ({ removed: 'remote/t1' }));
  assert.deepEqual(await terminals.rm(target, { caller }), { kind: 'answer', removed: target });
  assert.deepEqual(core.seen.at(-1)?.params, { terminal: target, caller });

  core.on('terminal.keep', () => rawTerminal);
  assert.equal((await terminals.keep(target, true)).kind, 'answer');
  assert.deepEqual(core.seen.at(-1)?.params, { terminal: target, keep: true });

  core.on('terminal.label', () => rawTerminal);
  assert.equal((await terminals.label(target, { role: 'reviewer' })).kind, 'answer');
  assert.deepEqual(core.seen.at(-1)?.params, { terminal: target, labels: { role: 'reviewer' } });

  for (const [method, invoke] of [
    ['terminal.kill', () => terminals.kill(target)],
    ['terminal.keep', () => terminals.keep(target, true)],
    ['terminal.label', () => terminals.label(target, { role: 'reviewer' })],
  ] as const) {
    core.on(method, () => ({ bad: true }));
    const odd = await invoke();
    assert.ok(isUnknown(odd) && odd.why.why === 'unreadable');
  }

  core.on('terminal.interrupt', () => ({ outcome: HcInterruptOutcome.Stopped, key: 'esc' }));
  assert.deepEqual(await terminals.interrupt(target, { timeout: 5 }), { kind: 'answer', outcome: 'stopped', key: 'esc' });
  assert.deepEqual(core.seen.at(-1)?.params, { terminal: target, timeout: 5 });

  core.on('terminal.put', () => ({ path: '/tmp/a.txt', bytes: 4 }));
  assert.deepEqual(await terminals.put(target, 'a.txt', 'ZGF0YQ=='), { kind: 'answer', path: '/tmp/a.txt', bytes: 4 });
  assert.deepEqual(core.seen.at(-1)?.params, { terminal: target, name: 'a.txt', data: 'ZGF0YQ==' });

  for (const [method, call] of [
    ['terminal.run', () => terminals.run({})],
    ['terminal.rm', () => terminals.rm(target)],
    ['terminal.interrupt', () => terminals.interrupt(target)],
    ['terminal.put', () => terminals.put(target, 'a', 'AA==')],
  ] as const) {
    core.on(method, () => ({ bad: true }));
    const odd = await call();
    assert.ok(isUnknown(odd) && odd.why.why === 'unreadable', method);
  }
});

test('CoreTemplates, CoreServer, CoreMachines and CoreFiles forward params and parse replies', async (t) => {
  const { core, link } = await setupTest(t);
  const conn = link();
  const templates = new CoreTemplates(conn);
  const server = new CoreServer(conn);
  const machines = new CoreMachines(conn);
  const files = new CoreFiles(conn);

  core.on('templates.list', () => ({ templates: [{ name: 'reviewer', description: 'Code reviewer', command: 'claude', error: null }] }));
  assert.deepEqual(await templates.list(), {
    kind: 'answer',
    templates: [{ name: 'reviewer', description: 'Code reviewer', command: 'claude', error: null }],
  });

  core.on('server.status', () => ({
    core: { id: 'c1', name: 'laptop' }, version: '0.1.23', pid: 42, uptime_ms: 9000,
    holder: holderRow, holders: [holderRow], live: 3, finished: 1,
    installed_by: null, keeps_running_after_logout: true, logout_linger_user: 'crisap94',
  }));
  const status = await server.status();
  assert.equal(status.kind, 'answer');
  assert.equal(status.core.id, 'c1');
  assert.equal(status.holder?.terminals, 3);
  assert.equal(status.installedBy, null);

  core.on('machine.list', () => ({ machines: [machineRow] }));
  const list = await machines.list();
  assert.equal(list.kind, 'answer');
  assert.equal(list.machines[0]?.state, HcMachineState.Connected);

  core.on('machine.add', () => machineRow);
  const added = await machines.add({ name: 'vps', target: 'ssh vps', session: 'work', temporary: true, via: 'ssh' });
  assert.equal(added.kind, 'answer');
  assert.equal(added.machine.name, 'vps');
  assert.deepEqual(core.seen.at(-1)?.params, { name: 'vps', target: 'ssh vps', session: 'work', temporary: true, via: 'ssh' });

  core.on('machine.connect', () => machineRow);
  const connected = await machines.connect('vps');
  assert.equal(connected.kind, 'answer');
  assert.equal(connected.machine.state, 'connected');
  assert.deepEqual(core.seen.at(-1)?.params, { machine: 'vps' });

  core.on('machine.rename', () => ({ ...machineRow, name: 'box' }));
  const renamed = await machines.rename('vps', 'box');
  assert.equal(renamed.kind, 'answer');
  assert.equal(renamed.machine.name, 'box');
  assert.deepEqual(core.seen.at(-1)?.params, { machine: 'vps', new_name: 'box' });

  core.on('machine.rm', () => ({ removed: 'box' }));
  assert.deepEqual(await machines.rm('box'), { kind: 'answer', removed: 'box' });
  assert.deepEqual(core.seen.at(-1)?.params, { machine: 'box' });

  core.on('machine.exec', () => ({ stdout: 'b2sK', stderr: '', code: 0, signal: null, truncated: false, timed_out: false, ms: 12 }));
  const exec = await machines.exec({ line: 'echo ok', cwd: '/tmp', env: { A: '1' }, input: 'aGk=', on: 'vps', timeout: 10 });
  assert.deepEqual(exec, { kind: 'answer', stdout: 'b2sK', stderr: '', code: 0, signal: null, truncated: false, timedOut: false, ms: 12 });
  assert.deepEqual(core.seen.at(-1)?.params, { line: 'echo ok', cwd: '/tmp', env: { A: '1' }, input: 'aGk=', on: 'vps', timeout: 10 });

  core.on('file.read', () => ({ text: 'line1\n', first: 1, last: 1, lines: 5 }));
  assert.deepEqual(await files.read('a.txt', { cwd: '/tmp', on: 'vps', limit: 1, offset: 1 }), {
    kind: 'answer', text: 'line1\n', first: 1, last: 1, lines: 5,
  });
  assert.deepEqual(core.seen.at(-1)?.params, { path: 'a.txt', cwd: '/tmp', on: 'vps', limit: 1, offset: 1 });

  core.on('file.write', () => ({ path: '/tmp/a.txt', bytes: 6 }));
  assert.deepEqual(await files.write('a.txt', 'bGluZTEK', { cwd: '/tmp', on: 'vps' }), {
    kind: 'answer', path: '/tmp/a.txt', bytes: 6,
  });
  assert.deepEqual(core.seen.at(-1)?.params, { path: 'a.txt', data: 'bGluZTEK', cwd: '/tmp', on: 'vps' });

  core.on('file.edit', () => ({ path: '/tmp/a.txt', bytes: 7 }));
  assert.deepEqual(await files.edit('a.txt', [{ old: 'a', new: 'ab' }], { cwd: '/tmp', on: 'vps' }), {
    kind: 'answer', path: '/tmp/a.txt', bytes: 7,
  });
  assert.deepEqual(core.seen.at(-1)?.params, { path: 'a.txt', edits: [{ old: 'a', new: 'ab' }], cwd: '/tmp', on: 'vps' });

  for (const [method, call] of [
    ['templates.list', () => templates.list()],
    ['server.status', () => server.status()],
    ['machine.list', () => machines.list()],
    ['machine.add', () => machines.add({})],
    ['machine.connect', () => machines.connect('vps')],
    ['machine.rename', () => machines.rename('vps', 'box')],
    ['machine.rm', () => machines.rm('box')],
    ['machine.exec', () => machines.exec({})],
    ['file.read', () => files.read('a.txt')],
    ['file.write', () => files.write('a.txt', '')],
    ['file.edit', () => files.edit('a.txt', [])],
  ] as const) {
    core.on(method, () => ({ bad: true }));
    const odd = await call();
    assert.ok(isUnknown(odd) && odd.why.why === 'unreadable', method);
  }
});

test('all new core RPC methods map every OpenRPC error kind and preserve unknown reasons', async (t) => {
  const { core, link } = await setupTest(t);
  const conn = link();
  const terminals = new CoreTerminals(conn);
  const machines = new CoreMachines(conn);
  const files = new CoreFiles(conn);

  const invokers: readonly (readonly [string, () => Promise<unknown>])[] = [
    ['terminal.run', () => terminals.run({})],
    ['terminal.kill', () => terminals.kill(target)],
    ['terminal.rm', () => terminals.rm(target)],
    ['terminal.keep', () => terminals.keep(target, true)],
    ['terminal.label', () => terminals.label(target, { a: '1' })],
    ['terminal.interrupt', () => terminals.interrupt(target)],
    ['terminal.put', () => terminals.put(target, 'x', 'AA==')],
    ['machine.add', () => machines.add({ target: 'ssh x' })],
    ['machine.connect', () => machines.connect('x')],
    ['machine.rename', () => machines.rename('x', 'y')],
    ['machine.rm', () => machines.rm('x')],
    ['machine.exec', () => machines.exec({ argv: ['true'] })],
    ['file.read', () => files.read('a')],
    ['file.write', () => files.write('a', 'AA==')],
    ['file.edit', () => files.edit('a', [{ old: 'a', new: 'b' }])],
  ];

  const knownKinds = new Set<string>(Object.values(HcCoreFailureKind));
  for (const [methodName, invoke] of invokers) {
    const spec = openrpc.methods.find((m) => m.name === methodName);
    assert.ok(spec, `${methodName} missing from OpenRPC baseline`);
    for (const error of spec.errors) {
      assert.ok(knownKinds.has(error.data.kind), `${methodName} error kind ${error.data.kind} missing from HcCoreFailureKind`);
      core.on(methodName, () => { throw new FakeFault(error.code, error.data.kind, 'refused'); });
      assert.deepEqual(await invoke(), { kind: error.data.kind, code: error.code, detail: `${error.data.kind}: refused` });
    }
    core.on(methodName, () => { throw new FakeFault(-32000, 'future_reason', 'refused'); });
    const future = await invoke() as { kind: string; why?: { why: string; reason?: string } };
    assert.equal(future.kind, 'unknown');
    assert.equal(future.why?.why, 'failed');
    assert.equal(future.why?.reason, 'future_reason');
  }
});
