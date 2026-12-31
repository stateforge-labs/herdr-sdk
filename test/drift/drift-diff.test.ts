// Role: consolidated drift diff invariants for herdr (protocol 22) and herdr-core (OpenRPC): driftBetween, coreDriftBetween, inventoryOf, nameDiff, and stableText.
// Informs HERDR-ADR-0009 (drift reports changed facets, field shapes, faults, and unmapped methods; wording changes are not drift).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coreDriftBetween } from '../../src/drift.ts';
import { driftBetween, hasMovement, nameDiff } from '../../src/drift/diff.ts';
import { inventoryOf, stableText } from '../../src/drift/schema.ts';
import { METHOD_RESULT } from '../../src/herdr/generated/index.ts';
import { MalformedSchemaError } from '../../src/herdr/errors.ts';
import type { DriftReport, SchemaDocument } from '../../src/drift/types.ts';
import { miniSchema } from './support/mini-schema.ts';
import { committedSchemaDocument } from './support/real-schema.ts';

const VERSION = '0.9.5';
const COMMITTED_METHOD_COUNT = 102;
const KNOWN_UNMAPPED_METHODS = 52;
const coreBaseline = readFileSync(new URL('../../schema/herdr-core.openrpc.json', import.meta.url), 'utf8');

function withDescriptionProperty(type: string): SchemaDocument {
  const schema = JSON.parse(JSON.stringify(miniSchema())) as { schemas: { request: { $defs: { Params: { properties: Record<string, unknown> } } } } };
  schema.schemas.request.$defs.Params.properties.description = { type };
  return schema as SchemaDocument;
}

function between(committed: SchemaDocument, installed: SchemaDocument, installedVersion = VERSION): DriftReport {
  return driftBetween(
    { schema: committed, herdrVersion: VERSION },
    { schema: installed, herdrVersion: installedVersion },
  );
}

function coreSample() {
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

describe('driftBetween', () => {
  test('identical schemas are clean with every diff empty', () => {
    const report = between(miniSchema(), miniSchema());
    assert.equal(report.drifted, false);
    for (const diff of [report.methods, report.resultTags, report.eventKinds, report.subscriptionTypes]) {
      assert.deepEqual(diff, { added: [], removed: [] });
    }
    assert.deepEqual(report.changedShapes, []);
    assert.deepEqual(report.unmappedMethods, []);
  });

  test('the committed schema matches itself, and its only finding is the known METHOD_RESULT gap', () => {
    const report = between(committedSchemaDocument(), committedSchemaDocument());
    assert.equal(report.unmappedMethods.length, KNOWN_UNMAPPED_METHODS);
    assert.equal(report.drifted, true);
    for (const diff of [report.methods, report.resultTags, report.eventKinds, report.subscriptionTypes]) {
      assert.deepEqual(diff, { added: [], removed: [] });
    }
    assert.deepEqual(report.changedShapes, []);
  });

  test('facet, protocol, version, shape, description-property, and unmapped diffs each drift on their own', () => {
    const addedMethod = between(miniSchema(), miniSchema({ methods: ['ping', 'workspace.list', 'pane.new'] }));
    assert.deepEqual(addedMethod.methods, { added: ['pane.new'], removed: [] });
    assert.equal(addedMethod.drifted, true);

    const removedMethod = between(miniSchema(), miniSchema({ methods: ['ping'] }));
    assert.deepEqual(removedMethod.methods, { added: [], removed: ['workspace.list'] });
    assert.equal(removedMethod.drifted, true);

    assert.deepEqual(between(miniSchema(), miniSchema({ results: ['pong', 'workspace_list', 'new_result'] })).resultTags,
      { added: ['new_result'], removed: [] });
    assert.deepEqual(between(miniSchema(), miniSchema({ events: [] })).eventKinds,
      { added: [], removed: ['workspace_created'] });
    assert.deepEqual(between(miniSchema(), miniSchema({ subscriptions: ['workspace.created'] })).subscriptionTypes,
      { added: [], removed: ['pane.output_matched'] });

    const movedProtocol = between(miniSchema(), miniSchema({ protocol: 23 }));
    assert.deepEqual(movedProtocol.protocol, { committed: 22, installed: 23 });
    assert.equal(movedProtocol.drifted, true);

    const movedVersion = between(miniSchema(), miniSchema(), '0.9.6');
    assert.deepEqual(movedVersion.herdrVersion, { committed: '0.9.5', installed: '0.9.6' });
    assert.equal(movedVersion.drifted, true);

    const narrowed = between(miniSchema(), miniSchema({ limitType: 'string' }));
    assert.deepEqual(narrowed.changedShapes, ['request.Params']);
    assert.equal(narrowed.drifted, true);

    const retypedDesc = between(withDescriptionProperty('string'), withDescriptionProperty('integer'));
    assert.deepEqual(retypedDesc.changedShapes, ['request.Params']);
    assert.equal(retypedDesc.drifted, true);

    assert.deepEqual(between(withDescriptionProperty('string'), miniSchema()).changedShapes, ['request.Params']);

    const unmapped = between(miniSchema(), miniSchema({ methods: ['ping', 'workspace.list', 'fake.method'] }));
    assert.deepEqual(unmapped.unmappedMethods, ['fake.method']);
    assert.equal(unmapped.drifted, true);
  });
});

describe('coreDriftBetween', () => {
  test('committed core schema is clean; parameter order, method order and prose changes do not drift', () => {
    const clean = coreDriftBetween(JSON.parse(coreBaseline), JSON.parse(coreBaseline));
    assert.equal(clean.drifted, false);
    assert.equal(clean.coreVersion.committed, '0.1.23');

    const installed = coreSample();
    const send = installed.methods[0];
    assert.ok(send?.params[0]);
    send.params[0].schema.description = 'updated explanation';
    send.params.reverse();
    installed.methods.reverse();
    assert.equal(coreDriftBetween(coreSample(), installed).drifted, false);
  });

  test('detects parameter requirements, results, faults, methods, and referenced schemas, and refuses malformed input', () => {
    const committed = coreSample();
    const installed = coreSample();
    const send = installed.methods[0];
    const set = installed.methods[1];
    assert.ok(send?.params[0] && set);
    send.params[0].required = false;
    set.result.schema.type = 'boolean';
    committed.methods.push({ ...set, name: 'doc.get' });
    installed.methods.push({ ...set, name: 'events.subscribe' });
    installed.components.schemas.Sent.properties.description.type = 'boolean';
    const report = coreDriftBetween(committed, installed);
    assert.equal(report.drifted, true);
    assert.deepEqual(report.changedMethods, ['doc.set', 'terminal.send']);
    assert.deepEqual(report.methods, { added: ['events.subscribe'], removed: ['doc.get'] });
    assert.deepEqual(report.changedSchemas, ['Sent']);

    const changedFault = coreSample();
    const fault = changedFault.methods[0]?.errors[0];
    assert.ok(fault);
    fault.data.kind = 'finished';
    assert.deepEqual(coreDriftBetween(coreSample(), changedFault).changedMethods, ['terminal.send']);

    assert.throws(() => coreDriftBetween(coreSample(), { methods: [{ name: 'terminal.send' }] }), /OpenRPC/);
    const duplicate = coreSample();
    duplicate.methods.push(...duplicate.methods);
    assert.throws(() => coreDriftBetween(coreSample(), duplicate), /duplicate method/);
  });
});

describe('inventoryOf, nameDiff and stableText', () => {
  test('inventoryOf reads the committed schema, sorts facets, rejects missing ResponseResult, and records field shapes', () => {
    const committed = inventoryOf(committedSchemaDocument(), VERSION);
    assert.equal(committed.protocol, 22);
    assert.equal(committed.herdrVersion, VERSION);
    assert.equal(committed.methods.length, COMMITTED_METHOD_COUNT);
    assert.ok(Object.keys(METHOD_RESULT).every((method) => committed.methods.includes(method)));
    assert.deepEqual(committed.methods, committed.methods.toSorted());

    const mini = inventoryOf(miniSchema({ methods: ['workspace.list', 'ping'] }), VERSION);
    assert.deepEqual(mini.methods, ['ping', 'workspace.list']);
    assert.deepEqual(mini.resultTags, ['pong', 'workspace_list']);
    assert.deepEqual(mini.eventKinds, ['workspace_created']);
    assert.deepEqual(mini.subscriptionTypes, ['pane.output_matched', 'workspace.created']);
    assert.ok(Object.hasOwn(mini.fieldShapes, 'request.Params'));
    assert.ok(Object.hasOwn(mini.fieldShapes, 'success_response.Result'));

    const broken = JSON.parse(JSON.stringify(miniSchema())) as { schemas: { success_response: { $defs: Record<string, unknown> } } };
    delete broken.schemas.success_response.$defs.ResponseResult;
    assert.throws(() => inventoryOf(broken as never, VERSION), MalformedSchemaError);
  });

  test('nameDiff separates added and removed names sorted, and tracks movement', () => {
    assert.deepEqual(nameDiff(['ping'], ['ping', 'zeta', 'alpha']), { added: ['alpha', 'zeta'], removed: [] });
    assert.deepEqual(nameDiff(['zeta', 'ping', 'alpha'], ['ping']), { added: [], removed: ['alpha', 'zeta'] });
    const equal = nameDiff(['b', 'a'], ['a', 'b']);
    assert.deepEqual(equal, { added: [], removed: [] });
    assert.equal(hasMovement(equal), false);
    assert.equal(hasMovement({ added: ['x'], removed: [] }), true);
    assert.equal(hasMovement({ added: [], removed: ['x'] }), true);
  });

  test('stableText ignores schema description keywords while keeping properties/$defs named description and sorting keys', () => {
    assert.equal(
      stableText({ type: 'string', description: 'first wording' }),
      stableText({ type: 'string', description: 'second wording' }),
    );
    assert.equal(stableText({ type: 'string', description: 'x' }), stableText({ type: 'string' }));
    const str = stableText({ properties: { description: { type: 'string' } } });
    const int = stableText({ properties: { description: { type: 'integer' } } });
    assert.notEqual(str, int);
    assert.ok(str.includes('"description"'), str);
    assert.ok(stableText({ $defs: { description: { type: 'string' } } }).includes('"description"'));
    assert.equal(stableText({ b: 1, a: { d: 2, c: 3 } }), stableText({ a: { c: 3, d: 2 }, b: 1 }));
  });
});
