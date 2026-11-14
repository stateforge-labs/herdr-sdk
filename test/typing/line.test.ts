import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pluginPaneOpen, typedLine, typeLine } from '../../src/typing.ts';
import type { LeaseClock, PaneInput } from '../../src/typing.ts';
import { owner } from '../../src/pane-tokens.ts';

test('a typed line holds its pieces, and a piece with a line break is refused', () => {
  assert.deepEqual(typedLine('/compact ', 'keep the plan'), { kind: 'ok', value: { pieces: ['/compact ', 'keep the plan'] } });
  assert.deepEqual(typedLine('a', 'b\nc'), { kind: 'err', error: { reason: 'line-break' } });
  assert.deepEqual(typedLine('a\r'), { kind: 'err', error: { reason: 'line-break' } });
});

test('typeLine sends each piece in order, waits the enter delay, then presses enter', async () => {
  const seen: string[] = [];
  const input: PaneInput = {
    sendText: async (pane, text) => { seen.push(`text ${pane} ${text}`); },
    sendKeys: async (pane, keys) => { seen.push(`keys ${pane} ${keys.join(',')}`); },
  };
  const clock: LeaseClock = { now: () => 0, pause: async (ms) => { seen.push(`pause ${ms}`); } };
  const line = typedLine('one ', 'two');
  assert.equal(line.kind, 'ok');
  if (line.kind === 'ok') {
    await typeLine(input, clock, 'w1:p1', line.value, 150);
  }
  assert.deepEqual(seen, ['text w1:p1 one ', 'text w1:p1 two', 'pause 150', 'keys w1:p1 enter']);
});

test('a failing send escapes typeLine and nothing after it is sent', async () => {
  const seen: string[] = [];
  const input: PaneInput = {
    sendText: async () => { throw new Error('socket closed'); },
    sendKeys: async () => { seen.push('keys'); },
  };
  const clock: LeaseClock = { now: () => 0, pause: async () => { seen.push('pause'); } };
  await assert.rejects(typeLine(input, clock, 'w1:p1', { pieces: ['x'] }, 10), /socket closed/);
  assert.deepEqual(seen, []);
});

test('a split request opens the owner\'s pane beside the target pane, with the fields in herdr\'s order', () => {
  const made = owner('herdr-probe');
  assert.equal(made.kind, 'ok');
  if (made.kind !== 'ok') {
    return;
  }
  const params = pluginPaneOpen({ owner: made.value, entrypoint: 'column', placement: { kind: 'split', direction: 'down', targetPane: 'w1:p2' }, focus: false, env: { A: '1' } });
  assert.equal(JSON.stringify(params), JSON.stringify({ plugin_id: 'herdr-probe', entrypoint: 'column', placement: 'split', direction: 'down', target_pane_id: 'w1:p2', focus: false, env: { A: '1' } }));
});

test('a popup request opens the owner\'s pane with its size', () => {
  const made = owner('herdr-probe');
  assert.equal(made.kind, 'ok');
  if (made.kind !== 'ok') {
    return;
  }
  const params = pluginPaneOpen({ owner: made.value, entrypoint: 'note', placement: { kind: 'popup', width: '60%', height: '40%' }, focus: true, env: {} });
  assert.equal(JSON.stringify(params), JSON.stringify({ plugin_id: 'herdr-probe', entrypoint: 'note', placement: 'popup', width: '60%', height: '40%', focus: true, env: {} }));
});
