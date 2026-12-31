import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_REQUIRED_TARGET_ARG, APP_TARGET_ID_ARGS, AppClient, AppFailureKind, DEFAULT_DENIED_APP_COMMANDS,
  buildAppCheckArgs, buildAppDoArgs, buildAppShotArgs, isAppFailure, isOk,
} from '../../src/app.ts';

test('AppClient parses ls, status, commands, shot, check, version and do through injected runner', async () => {
  const seen: (readonly string[])[] = [];
  const replies: Record<string, string> = {
    ls: JSON.stringify({
      spaces: [{
        id: 'sp1', name: 'api', folder: '/srv/api', machine: null, active: true,
        tabs: [{
          id: 'tb1', name: '1', active: true, settled: false,
          terminals: [{ terminal: 't1', pane: 'p1', status: 'idle', app: 'claude', name: null, sub_agents: [] }],
        }],
      }],
    }),
    status: JSON.stringify({
      zoom: 1, font_size: 14, ui_font_size: 13, space: 'sp1', tab: 'tb1', focused_pane: 'p1',
      layout: 'default', agent: 't1', floats: {}, overlays: [], errors: [],
    }),
    commands: JSON.stringify([
      { name: 'tab.new', args: [{ name: 'name', required: false }, { name: 'focus', required: false }], about: 'New tab' },
      { name: 'pane.split', args: [{ name: 'direction', required: true }], about: 'Split' },
    ]),
    shot: '/tmp/shot.png\n',
    check: '{"ok":true}\n',
    '--version': 'herdr-app 0.1.21\n',
    do: JSON.stringify({ pane: 'p2', terminal: 't2' }),
  };

  const client = new AppClient(async (args) => {
    seen.push(args);
    return replies[args[0] ?? ''] ?? '';
  });

  const ls = await client.ls();
  assert.equal(ls.kind, 'answer');
  assert.equal(ls.spaces[0]?.tabs[0]?.terminals[0]?.pane, 'p1');

  const status = await client.status();
  assert.equal(status.kind, 'answer');
  assert.equal(status.focused_pane, 'p1');

  const commands = await client.commands();
  assert.equal(commands.kind, 'answer');
  assert.equal(commands.commands.length, 2);

  assert.deepEqual(await client.shot('/tmp/shot.png'), { kind: 'answer', output: '/tmp/shot.png' });
  assert.deepEqual(await client.check('/tmp/mod'), { kind: 'answer', output: '{"ok":true}', result: { ok: true } });
  assert.deepEqual(await client.version(), { kind: 'answer', version: 'herdr-app 0.1.21' });

  const created = await client.do('tab.new', { name: 'fix $(id) && rm -rf /', space: 'sp1' });
  assert.deepEqual(created, { kind: 'answer', result: { pane: 'p2', terminal: 't2' } });
  assert.deepEqual(seen.at(-1), ['do', 'tab.new', '{"name":"fix $(id) && rm -rf /","space":"sp1","focus":false}']);

  await client.do('space.new', { name: 'x', focus: true });
  assert.deepEqual(seen.at(-1), ['do', 'space.new', '{"name":"x","focus":true}']);

  await client.do('tab.new', { name: 'x' }, { preserveFocusDefault: true });
  assert.deepEqual(seen.at(-1), ['do', 'tab.new', '{"name":"x"}']);
});

test('buildAppDoArgs enforces denied commands, target ID invariants, command specs and safe paths', () => {
  for (const denied of DEFAULT_DENIED_APP_COMMANDS) {
    const res = buildAppDoArgs(denied);
    assert.equal(isOk(res), false, denied);
    if (!isOk(res)) {
      assert.equal(res.error.kind, AppFailureKind.DeniedCommand);
    }
  }

  for (const [command, argName] of Object.entries(APP_REQUIRED_TARGET_ARG)) {
    for (const badArgs of [undefined, {}, { [argName]: '' }, { [argName]: '   ' }, { [argName]: null }, { [argName]: 7 }]) {
      const res = buildAppDoArgs(command, badArgs);
      assert.equal(isOk(res), false, `${command} ${JSON.stringify(badArgs)}`);
      if (!isOk(res)) {
        assert.equal(res.error.kind, AppFailureKind.InvalidArgs);
      }
    }
    const okRes = buildAppDoArgs(command, { [argName]: 'target-1' });
    assert.equal(isOk(okRes), true, command);
  }

  for (const key of APP_TARGET_ID_ARGS) {
    for (const badVal of [123, true, {}, []]) {
      const res = buildAppDoArgs('pane.focus', { [key]: badVal });
      assert.equal(isOk(res), false, `${key}=${JSON.stringify(badVal)}`);
    }
    const nullRes = buildAppDoArgs('pane.focus', { [key]: null });
    assert.equal(isOk(nullRes), true, `${key}=null`);
  }

  for (const badCommand of ['', '-x', 'tab.new;id', 'UPPER.case', 'noperiod']) {
    const res = buildAppDoArgs(badCommand);
    assert.equal(isOk(res), false, badCommand);
    if (!isOk(res)) {
      assert.equal(res.error.kind, AppFailureKind.InvalidCommand);
    }
  }

  const spec = { name: 'pane.split', args: [{ name: 'direction', required: true }, { name: 'pane', required: false }], about: '' };
  assert.equal(isOk(buildAppDoArgs('pane.split', {}, { spec })), false);
  assert.equal(isOk(buildAppDoArgs('pane.split', { direction: 'right', extra: 1 }, { spec })), false);
  assert.equal(isOk(buildAppDoArgs('pane.split', { direction: 'right', pane: 'p1' }, { spec })), true);

  assert.equal(isOk(buildAppDoArgs('tab.new', { name: 'a\0b' })), false);
  assert.equal(isOk(buildAppShotArgs('-bad')), false);
  assert.equal(isOk(buildAppShotArgs('a\nb.png')), false);
  assert.equal(isOk(buildAppShotArgs()), true);
  assert.equal(isOk(buildAppCheckArgs('')), false);
  assert.equal(isOk(buildAppCheckArgs('--flag')), false);
  assert.equal(isOk(buildAppCheckArgs('/mods/demo')), true);
});

test('AppClient surfaces command errors, malformed JSON and runner failures as AppFailure', async () => {
  const errClient = new AppClient(() => JSON.stringify({ error: 'no such pane' }));
  const cmdErr = await errClient.do('pane.close', { pane: 'p999' });
  assert.ok(isAppFailure(cmdErr) && cmdErr.kind === AppFailureKind.CommandError);
  assert.equal(cmdErr.detail, 'no such pane');

  const badClient = new AppClient(() => 'not-json');
  for (const call of [() => badClient.ls(), () => badClient.status(), () => badClient.commands(), () => badClient.do('pane.focus')]) {
    const res = await call();
    assert.ok(isAppFailure(res) && res.kind === AppFailureKind.Unreadable);
  }
  const plainCheck = await badClient.check('/mods/demo');
  assert.deepEqual(plainCheck, { kind: 'answer', output: 'not-json', result: null });

  const throwClient = new AppClient(() => { throw new Error('ENOENT'); });
  const runnerErr = await throwClient.status();
  assert.ok(isAppFailure(runnerErr) && runnerErr.kind === AppFailureKind.RunnerFailed);
  assert.match(runnerErr.detail, /ENOENT/);

  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const cyclicRes = await errClient.do('tab.new', { props: cyclic });
  assert.ok(isAppFailure(cyclicRes) && cyclicRes.kind === AppFailureKind.InvalidArgs);

  const mismatched = await errClient.do('tab.new', { direction: 'right' }, {
    spec: { name: 'pane.split', args: [{ name: 'direction', required: true }] },
  });
  assert.ok(isAppFailure(mismatched) && mismatched.kind === AppFailureKind.InvalidArgs);

  const fnArg = await errClient.do('pane.split', { direction: () => 'right' });
  assert.ok(isAppFailure(fnArg) && fnArg.kind === AppFailureKind.InvalidArgs);

  const nanArg = await errClient.do('pane.resize', { direction: 'right', px: Number.NaN });
  assert.ok(isAppFailure(nanArg) && nanArg.kind === AppFailureKind.InvalidArgs);

  const shared = { label: 'ok' };
  const sharedRes = await errClient.do('tab.new', { props: { a: shared, b: shared } });
  assert.ok(isAppFailure(sharedRes) && sharedRes.kind === AppFailureKind.CommandError);
});
