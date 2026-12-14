// HERDR-ADR-0009
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coreDriftBetween } from '../../src/drift.ts';
import { parseArgs, runDriftCli } from '../../src/drift/cli.ts';

const baseline = readFileSync(new URL('../../schema/herdr-core.openrpc.json', import.meta.url), 'utf8');

function sample() {
  return {
    openrpc: '1.3.2',
    info: { version: '0.1.23' },
    methods: [
      {
        name: 'terminal.send', paramStructure: 'by-name',
        params: [
          { name: 'terminal', required: true, schema: { type: 'string', description: 'a terminal' } },
          { name: 'text', required: true, schema: { type: 'string' } },
        ],
        result: { name: 'result', schema: { $ref: '#/components/schemas/Sent' } },
        errors: [{ code: -32000, data: { kind: 'blocked' } }],
      },
      {
        name: 'doc.set', paramStructure: 'by-name', params: [],
        result: { name: 'result', schema: { type: 'object' } }, errors: [],
      },
    ],
    components: { schemas: { Sent: { type: 'object', properties: { description: { type: 'string' } } } } },
  };
}

test('a copy of the committed core schema is clean', () => {
  const report = coreDriftBetween(JSON.parse(baseline), JSON.parse(baseline));
  assert.equal(report.drifted, false);
  assert.equal(report.coreVersion.committed, '0.1.23');
});

test('by-name params, method order and prose changes do not drift', () => {
  const installed = sample();
  const send = installed.methods[0];
  assert.ok(send?.params[0]);
  send.params[0].schema.description = 'updated explanation';
  send.params.reverse();
  installed.methods.reverse();
  assert.equal(coreDriftBetween(sample(), installed).drifted, false);
});

test('core drift sees parameter requirements, results, faults, methods and referenced schemas', () => {
  const committed = sample();
  const installed = sample();
  const send = installed.methods[0];
  const set = installed.methods[1];
  assert.ok(send?.params[0] && set);
  send.params[0].required = false;
  set.result.schema.type = 'boolean';
  const removed = { ...set, name: 'doc.get' };
  const added = { ...set, name: 'events.subscribe' };
  committed.methods.push(removed);
  installed.methods.push(added);
  installed.components.schemas.Sent.properties.description.type = 'boolean';
  const report = coreDriftBetween(committed, installed);
  assert.equal(report.drifted, true);
  assert.deepEqual(report.changedMethods, ['doc.set', 'terminal.send']);
  assert.deepEqual(report.methods, { added: ['events.subscribe'], removed: ['doc.get'] });
  assert.deepEqual(report.changedSchemas, ['Sent']);

  const changedFault = sample();
  const fault = changedFault.methods[0]?.errors[0];
  assert.ok(fault);
  fault.data.kind = 'finished';
  assert.deepEqual(coreDriftBetween(sample(), changedFault).changedMethods, ['terminal.send']);
});

test('core drift refuses malformed discovery input', () => {
  assert.throws(() => coreDriftBetween(sample(), { methods: [{ name: 'terminal.send' }] }), /OpenRPC/);
  const duplicate = sample();
  duplicate.methods.push(...duplicate.methods);
  assert.throws(() => coreDriftBetween(sample(), duplicate), /duplicate method/);
});

test('core CLI reads the packaged baseline and uses hc schema without a socket', async (t) => {
  const stdout = t.mock.method(process.stdout, 'write', () => true);
  const stderr = t.mock.method(process.stderr, 'write', () => true);
  assert.deepEqual(parseArgs(['--core']), { kind: 'run', committed: null, herdr: null, json: false, core: true });
  let binarySeen: string | undefined;
  let argsSeen: readonly string[] | undefined;
  const clean = await runDriftCli(['--core', '--hc', '/fake/hc', '--json'], (binary) => {
    binarySeen = binary;
    return (args) => {
      argsSeen = args;
      return baseline;
    };
  });
  assert.equal(binarySeen, '/fake/hc');
  assert.deepEqual(argsSeen, ['schema', '--json']);
  assert.equal(clean, 0);
  assert.match(String(stdout.mock.calls[0]?.arguments[0]), /"drifted": false/);
  assert.equal(await runDriftCli(['--core'], () => () => JSON.stringify(sample())), 1);
  assert.match(String(stdout.mock.calls[1]?.arguments[0]), /methods changed: /);
  assert.equal(await runDriftCli(['--core'], () => () => { throw new Error('hc missing'); }), 3);
  assert.match(String(stderr.mock.calls[0]?.arguments[0]), /NOT COVERED.*hc missing/);
});
