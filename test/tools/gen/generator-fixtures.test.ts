// Role: consolidated fixture-driven and committed-schema generator tests covering capabilities, result maps, defaults, docs, events, index parity, def merging, method tables, namespaces, names, nullable/notes, overrides, pattern maps, recursive layout, repeated defs, shapes, shared params, and tsType.
// Informs HERDR-ADR-0002, HERDR-ADR-0005, HERDR-ADR-0007, HERDR-ADR-0008, and HERDR-ADR-0014.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentStatus, CAPABILITY_GATE, DEFAULT_RESULT, ENTRY_METHODS, EventKind, EventMatchKind,
  LONG_POLL, Method, METHOD_RESULT, METHODS, PARAMS_SHAPE, PRESET_METHODS, PROTOCOL,
  ResultTag, SCHEMA_VERSION, STREAM_RETURNS, SubscriptionEventKind, SubscriptionType, TOKEN_NAME_PATTERN,
} from '../../../src/herdr/generated/index.ts';
import { assertClassified, CapabilityClass, classOf, ENTRY_CLASSES, EntryKey, METHOD_CLASS, PRESETS } from '../../../tools/gen/capabilities.ts';
import { CHECK_MESSAGE, checkResultMap } from '../../../tools/gen/check-result-map.ts';
import { assertUniqueKeys, constKey } from '../../../tools/gen/const-key.ts';
import { defaultsByTag, instanceOf } from '../../../tools/gen/emit-defaults.ts';
import type { JsonValue } from '../../../tools/gen/emit-defaults.ts';
import { emitEventsDoc, emitMethodsDoc } from '../../../tools/gen/emit-docs.ts';
import { emitEvents } from '../../../tools/gen/emit-events.ts';
import { methodNames, methodRows, namespaceOf as methodNamespaceOf } from '../../../tools/gen/emit-method-table.ts';
import { tokenNamePattern } from '../../../tools/gen/emit-names.ts';
import { emitNamespaces } from '../../../tools/gen/emit-namespaces.ts';
import { emitParams } from '../../../tools/gen/emit-params.ts';
import { emitResults } from '../../../tools/gen/emit-results.ts';
import { paramsShapeOf } from '../../../tools/gen/emit-shapes.ts';
import { eventFacts, eventMap, FrameName } from '../../../tools/gen/event-map.ts';
import { renderOutputs } from '../../../tools/gen/index.ts';
import { JSON_TYPE } from '../../../tools/gen/json-type.ts';
import { mergeDefinitions, normaliseRefs, structurallyEqual } from '../../../tools/gen/merge-defs.ts';
import { isLoose, METHOD_RESULT_MAP, methodResultTags, RESULT_KIND, RESULT_SOURCE } from '../../../tools/gen/method-result-map.ts';
import type { ResultMap } from '../../../tools/gen/method-result-map.ts';
import { assertOverrides, OVERRIDES, ServerCapability } from '../../../tools/gen/overrides.ts';
import type { Override } from '../../../tools/gen/overrides.ts';
import { branchesOf, constOf, GEN_PATHS, loadSchema, namespaceOf, requestNamespace, SCHEMA_KEY, SCHEMA_NAMESPACE } from '../../../tools/gen/schema.ts';
import type { ApiSchema, JSONSchema } from '../../../tools/gen/schema.ts';
import { refName, tsType } from '../../../tools/gen/ts-type.ts';
import { ApiSchemaFixture } from './fixture-paths.ts';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = join(TEST_DIR, '..', '..', '..');
const HEADER = '';
const EXPECTED_METHOD_COUNT = 102;
const EXPECTED_TAG_COUNT = 63;

const committed = loadSchema(GEN_PATHS.schemaPath);
const committedMethods = methodNames(committed);

const EXPECTED_CLASS_COUNTS: Readonly<Record<string, number>> = {
  'R-meta': 24, 'R-content': 3, 'W': 34, 'I': 6, 'H': 6, 'L': 4, 'C': 4, 'X': 9, 'D': 8, 'S': 4,
};

function withExtraMethod(schema: ApiSchema, method: string): ApiSchema {
  const copy = structuredClone(schema);
  const request = requestNamespace(copy);
  request.oneOf = [...branchesOf(request), {
    properties: { method: { const: method, type: 'string' }, params: { $ref: '#/schemas/request/$defs/EmptyParams' } },
    required: ['method', 'params'],
    type: 'object',
  }];
  return copy;
}

function withRows(change: (map: Record<string, ResultMap[string]>) => void): ResultMap {
  const copy: Record<string, ResultMap[string]> = { ...METHOD_RESULT_MAP };
  change(copy);
  return copy;
}

function membersOf(text: string, name: string): ReadonlyMap<string, string> {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === `export interface ${name} {`);
  const stack: string[] = [];
  const members = new Map<string, string>();
  for (const line of lines.slice(start + 1)) {
    const trimmed = line.trim();
    if (line === '}') break;
    if (trimmed === '};') {
      stack.pop();
      continue;
    }
    const branch = /^([A-Za-z_$"][^:(]*): \{$/.exec(trimmed);
    if (branch?.[1] !== undefined) {
      stack.push(branch[1].split('"').join(''));
      continue;
    }
    const member = /^([A-Za-z_$"][^(]*)\(params/.exec(trimmed);
    if (member?.[1] !== undefined) {
      members.set([...stack, member[1].split('"').join('')].join('.'), line);
    }
  }
  return members;
}

describe('committed schema invariants (capabilities, maps, index, names, shapes, overrides)', () => {
  test('capability table classifies all 102 methods with spec counts and enforces entry class boundaries', () => {
    expect(Object.keys(METHOD_CLASS).length).toBe(EXPECTED_METHOD_COUNT);
    expect([...Object.keys(METHOD_CLASS)].sort()).toEqual([...committedMethods].sort());
    expect(() => assertClassified(committedMethods)).not.toThrow();

    const counts: Record<string, number> = {};
    const allowed = new Set<string>(Object.values(CapabilityClass));
    for (const row of Object.values(METHOD_CLASS)) {
      expect(allowed.has(row.class)).toBe(true);
      counts[row.class] = (counts[row.class] ?? 0) + 1;
    }
    expect(counts).toEqual(EXPECTED_CLASS_COUNTS);

    expect(() => assertClassified([...committedMethods, 'no.such.method'])).toThrow("unclassified method 'no.such.method'");
    expect(() => assertClassified(committedMethods.slice(1))).toThrow(`stale class row '${committedMethods[0]}'`);
    expect(() => classOf('no.such.method')).toThrow("unclassified method 'no.such.method'");

    for (const [key, classes] of Object.entries(ENTRY_CLASSES)) {
      if (key !== EntryKey.Held) expect(classes).not.toContain(CapabilityClass.C);
      expect(classes.some((cls) => cls === CapabilityClass.D || cls === CapabilityClass.S || cls === CapabilityClass.X)).toBe(key === EntryKey.Admin);
    }
    expect([...ENTRY_CLASSES.plugin]).toEqual([...ENTRY_CLASSES.client]);
    const readOnlySet = new Set(ENTRY_CLASSES.readOnly);
    for (const method of PRESETS.SessionsReader) expect(readOnlySet.has(classOf(method))).toBe(true);
  });

  test('method result map covers the schema, refuses incomplete/stale/unknown/reasonless rows, and projects typed rows', () => {
    const rows = Object.entries(METHOD_RESULT_MAP);
    const sources: ReadonlySet<string> = new Set(Object.values(RESULT_SOURCE));
    expect(rows.length).toBe(EXPECTED_METHOD_COUNT);
    const tags = methodResultTags();
    for (const [method, row] of rows) {
      if (row.kind === RESULT_KIND.typed) expect(sources.has(row.source)).toBe(true);
      if (isLoose(row)) expect(row.kind === RESULT_KIND.loose && row.reason.trim().length > 0).toBe(true);
      expect(tags[method]).toBe(row.kind === RESULT_KIND.typed ? row.tag : undefined);
    }

    expect(checkResultMap(committed, METHOD_RESULT_MAP)).toEqual([]);
    expect(checkResultMap(committed, withRows((m) => { delete m.ping; }))).toEqual([`ping ${CHECK_MESSAGE.unmapped}`]);
    expect(checkResultMap(committed, withRows((m) => { m['fake.extra'] = { kind: RESULT_KIND.loose, reason: 'not in the schema' }; }))).toEqual([`fake.extra ${CHECK_MESSAGE.stale}`]);
    expect(checkResultMap(committed, withRows((m) => { m.ping = { kind: RESULT_KIND.typed, tag: 'no_such_tag', source: RESULT_SOURCE.seed }; }))).toEqual([`ping ${CHECK_MESSAGE.unknownTag}: no_such_tag`]);
    expect(checkResultMap(committed, withRows((m) => { m.ping = { kind: RESULT_KIND.loose, reason: '   ' }; }))).toEqual([`ping ${CHECK_MESSAGE.reasonless}`]);
    expect(checkResultMap(committed, withRows((m) => { m.ping = { kind: RESULT_KIND.loose, reason: 'answers several tags' }; }))).toEqual([]);
    expect(checkResultMap(withExtraMethod(committed, 'fake.extra'), METHOD_RESULT_MAP)).toEqual([`fake.extra ${CHECK_MESSAGE.unmapped}`]);
    expect(() => renderOutputs(withExtraMethod(committed, 'fake.extra'))).toThrow('fake.extra');
    expect(() => renderOutputs(committed)).not.toThrow();
  });

  test('generated index matches manifest, version file, method table, name tables, and overrides', () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as { herdr: { protocol: number; schemaVersion: number; testedWith: string } };
    const versionRecord = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'schema', 'herdr-version.json'), 'utf8')) as { version: string };
    expect(PROTOCOL).toBe(manifest.herdr.protocol);
    expect(SCHEMA_VERSION).toBe(manifest.herdr.schemaVersion);
    expect(versionRecord.version).toBe(manifest.herdr.testedWith);

    const names = new Set(METHODS.map((row) => row.name));
    for (const method of Object.keys(METHOD_RESULT)) expect(names.has(method)).toBe(true);

    expect(Method.PaneList).toBe('pane.list');
    expect(TOKEN_NAME_PATTERN).toBe(tokenNamePattern(committed));
    expect(TOKEN_NAME_PATTERN).toBe('^[A-Za-z0-9_-]{1,32}$');
    expect(Object.keys(DEFAULT_RESULT).length).toBe(EXPECTED_TAG_COUNT);
    expect(Object.keys(PARAMS_SHAPE).length).toBe(METHODS.length);
    expect(LONG_POLL['agent.start']?.timeoutPath).toEqual(['timeout_ms']);
    expect(STREAM_RETURNS['events.subscribe']).toBe('Subscription');
    expect(CAPABILITY_GATE['server.live_handoff']).toBe('live_handoff');
    expect(ENTRY_METHODS.held).toEqual(['client.window_title.clear', 'client.window_title.set', 'client_shell.surface.set', 'server.ssh_agent.register']);
    expect(PRESET_METHODS.SessionsReader).toContain('pane.list');

    expect(constKey('pane.selection.read')).toBe('PaneSelectionRead');
    expect(constKey('workspace_created')).toBe('WorkspaceCreated');
    expect(constKey('pong')).toBe('Pong');
    expect(() => assertUniqueKeys(['a.b', 'a_b'])).toThrow("duplicate constant key 'AB'");
    expect(() => assertUniqueKeys(['a.b', 'a.c'])).not.toThrow();

    expect(Object.keys(Method).length).toBe(102);
    expect(Object.keys(EventKind).length).toBe(26);
    expect(Object.keys(SubscriptionEventKind).length).toBe(3);
    expect(Object.keys(SubscriptionType).length).toBe(27);
    expect(Object.keys(EventMatchKind).length).toBe(19);
    expect(Object.keys(ResultTag).length).toBe(63);
    expect(Object.keys(AgentStatus).length).toBe(5);
    for (const table of [Method, EventKind, SubscriptionEventKind, SubscriptionType, EventMatchKind, ResultTag, AgentStatus]) {
      for (const [key, value] of Object.entries(table)) expect(key).toBe(constKey(value));
    }

    const rendered = renderOutputs(committed);
    const nameFiles = Object.keys(rendered).filter((path) => path.startsWith('names/'));
    expect(nameFiles.length).toBeGreaterThan(0);
    for (const path of nameFiles) expect(rendered[path]).toBe(readFileSync(join(GEN_PATHS.outDir, path), 'utf8'));

    expect(() => tokenNamePattern(loadSchema(ApiSchemaFixture.tokenPatternsDiffer))).toThrow('token key patterns differ');

    expect(Object.keys(PARAMS_SHAPE).sort()).toEqual([...committedMethods].sort());
    const agentRead = PARAMS_SHAPE['agent.read'];
    expect([...agentRead.required].sort()).toEqual(['source', 'target']);
    expect(agentRead.fields.format?.enum).toEqual(['text', 'ansi']);
    expect(agentRead.fields.format?.kinds).toEqual(['string']);
    expect(PARAMS_SHAPE['pane.report_metadata'].fields.tokens?.keyPattern).toBe(TOKEN_NAME_PATTERN);
    expect(paramsShapeOf(committed, 'agent.read')).toEqual(agentRead);
    const shared = loadSchema(ApiSchemaFixture.sharedParams);
    expect(paramsShapeOf(shared, 'pane.get')).toEqual(paramsShapeOf(shared, 'pane.focus'));

    for (const method of Object.keys(OVERRIDES)) expect(committedMethods).toContain(method);
    expect(() => assertOverrides(committed, committedMethods)).not.toThrow();
    expect(OVERRIDES['agent.start']?.timeoutBounds).toEqual({ exclusiveMin: 3000, max: 300000 });
    expect(OVERRIDES['server.ssh_agent.register']?.capability).toBe(ServerCapability.SshAgentRegistration);
    expect(OVERRIDES['client_shell.surface.set']?.capability).toBe(ServerCapability.SurfaceInterest);
    expect(OVERRIDES['server.live_handoff']?.capability).toBe(ServerCapability.LiveHandoff);
    const bad = (method: string, override: Override): Readonly<Record<string, Override>> => ({ [method]: override });
    expect(() => assertOverrides(committed, committedMethods, bad('agent.wait', { requiredTimeoutPath: ['no_such_field'] }))).toThrow("override path 'no_such_field' is not in the params of 'agent.wait'");
    expect(() => assertOverrides(committed, committedMethods, bad('agent.prompt', { requiredTimeoutPath: ['wait', 'timeout_ms'], nestedTypes: ['NoSuchType'] }))).toThrow("nested type 'NoSuchType'");
    expect(() => assertOverrides(committed, committedMethods, bad('ping', { capability: 'not_a_capability' as ServerCapability }))).toThrow("unknown capability 'not_a_capability' on 'ping'");
    expect(() => assertOverrides(committed, committedMethods, bad('no.such.method', { requiredTimeoutPath: ['timeout_ms'] }))).toThrow("override for 'no.such.method'");
  });

  test('defaults, docs, event map, method table, and namespace interfaces match the committed schema', () => {
    expect(Object.keys(defaultsByTag(committed)).length).toBe(EXPECTED_TAG_COUNT);
    expect(Object.keys(DEFAULT_RESULT).length).toBe(EXPECTED_TAG_COUNT);
    expect(Object.keys(DEFAULT_RESULT).sort()).toEqual([...Object.values(ResultTag)].sort());
    for (const tag of Object.keys(DEFAULT_RESULT)) {
      const value = DEFAULT_RESULT[tag as keyof typeof DEFAULT_RESULT] as { readonly type?: unknown };
      expect(value.type).toBe(tag);
    }
    expect(Object.keys(DEFAULT_RESULT.pong).sort()).toEqual([...(committed.schemas.success_response?.$defs?.ResponseResult?.oneOf ?? [])
      .find((branch) => branch.properties?.type?.const === 'pong')?.required ?? []].sort());

    const methodsDoc = emitMethodsDoc(committed);
    const eventsDoc = emitEventsDoc(committed);
    expect(methodsDoc.match(/^\| `[^`]+` \| `P\.[^`]+` \| .+ \| (R-meta|R-content|W|I|H|L|C|X|D|S) \| (yes|no) \| /gm)?.length).toBe(102);
    expect(methodsDoc).toContain('| R-meta | 24 |');
    expect(methodsDoc).toContain('| W | 34 |');
    expect(methodsDoc).toContain('| Result tag | Source |');
    expect(methodsDoc).not.toContain('unmapped (phase 3)');
    expect(emitMethodsDoc(committed)).toBe(methodsDoc);
    expect(eventsDoc).toContain('26 event kinds and 27 subscription types');
    expect(eventsDoc).toContain('| — | `pane.output_matched` |');
    expect(eventsDoc).toContain('| — | `pane.scroll_changed` |');
    expect(eventsDoc).toContain('7 kinds are not awaitable');
    expect(eventsDoc).toContain('`pane_output_changed` has no subscription type');
    expect(eventsDoc).toContain('`pane_agent_status_changed` is in both shapes');
    expect(emitEventsDoc(committed)).toBe(eventsDoc);

    const eRows = eventMap(committed);
    const eFacts = eventFacts(eRows);
    expect(eFacts.kindCount).toBe(26);
    expect(eFacts.subscriptionCount).toBe(27);
    for (const row of eRows.filter((c) => c.subscription !== undefined)) expect([FrameName.Event, FrameName.SubscriptionEvent]).toContain(row.frame);
    expect([...eFacts.notAwaitable].sort()).toEqual([
      'layout_updated', 'pane_updated', 'workspace_metadata_updated', 'workspace_reordered',
      'worktree_created', 'worktree_opened', 'worktree_removed',
    ]);
    expect(eFacts.notSubscribable).toEqual(['pane_output_changed']);
    expect([...eFacts.noEventKind].sort()).toEqual(['pane.output_matched', 'pane.scroll_changed']);
    expect(eRows.find((c) => c.kind === 'pane_agent_status_changed')?.frame).toBe(FrameName.SubscriptionEvent);

    const requestNames = new Set(branchesOf(requestNamespace(committed)).map((branch) => constOf(branch, SCHEMA_KEY.method)));
    expect(METHODS.length).toBe(EXPECTED_METHOD_COUNT);
    expect(new Set(METHODS.map((row) => row.name)).size).toBe(EXPECTED_METHOD_COUNT);
    for (const row of METHODS) {
      expect(requestNames.has(row.name)).toBe(true);
      expect([...row.ns, row.name.split('.').at(-1) ?? row.name].join('.')).toBe(row.name);
    }
    const tRows = methodRows(committed);
    for (const row of tRows) {
      expect(row.class).toBe(METHOD_CLASS[row.name]?.class);
      const mapped = METHOD_RESULT_MAP[row.name];
      expect(row.result === null).toBe(mapped !== undefined && isLoose(mapped));
      expect(row.result).toBe(mapped?.kind === RESULT_KIND.typed ? mapped.tag : null);
    }
    expect(tRows.filter((r) => r.longPoll).map((r) => r.name).sort()).toEqual([
      'agent.prompt', 'agent.start', 'agent.wait', 'events.subscribe', 'events.wait', 'pane.wait_for_output',
    ]);

    const emittedNs = emitNamespaces(committed, HEADER);
    const readOnly = membersOf(emittedNs, 'ReadOnlyNamespaces');
    const readOnlyContent = membersOf(emittedNs, 'ReadOnlyContentNamespaces');
    const admin = membersOf(emittedNs, 'AdminNamespaces');
    const held = membersOf(emittedNs, 'HeldNamespaces');
    for (const m of ['pane.read', 'pane.close', 'server.stop', 'client.window_title.set']) expect(readOnly.has(m)).toBe(false);
    expect(readOnlyContent.has('pane.read')).toBe(true);
    expect(readOnlyContent.has('agent.read')).toBe(true);
    expect(admin.has('server.stop')).toBe(true);
    for (const m of ['client.window_title.set', 'client_shell.surface.set', 'server.ssh_agent.register']) expect(admin.has(m)).toBe(false);
    expect([...held.keys()].sort()).toEqual(['client.window_title.clear', 'client.window_title.set', 'client_shell.surface.set', 'server.ssh_agent.register']);
    expect(readOnly.get('agent.wait')).toContain('timeout_ms: number');
    expect(readOnly.get('agent.wait')).toContain('params: Omit<P.AgentWaitParams, "timeout_ms">');
    expect(readOnly.get('ping')).toContain('params?: P.PingParams');
    expect(readOnlyContent.get('agent.read')).toContain('params: P.AgentReadParams');
    expect(readOnly.get('agent.explain')).toContain('Promise<ResultByTag["agent_explain"]>');
    expect(readOnly.get('agent.get')).toContain('Promise<ResultByTag["agent_info"]>');
  });
});

describe('emitter fixtures (recursive, nullable, pattern maps, shared/repeated defs, method table)', () => {
  test('recursive layout terminates in defaults and declares LayoutNode once in emitParams', () => {
    const recursive = loadSchema(ApiSchemaFixture.recursiveLayout);
    expect(instanceOf(recursive, { $ref: '#/schemas/request/$defs/LayoutNode' } as JSONSchema)).toEqual({ type: 'pane' });
    const output = emitParams(recursive, HEADER);
    expect(output.split('export type LayoutNode =').length - 1).toBe(1);
    expect(output).toContain('"first": LayoutNode;');
    expect(output).toContain('"second": LayoutNode;');
    expect(output).toContain('"layout": LayoutNode;');
  });

  test('nullable types, uint64/default notes, comment escaping, and defaults work through emitParams and instanceOf', () => {
    const nullable = loadSchema(ApiSchemaFixture.nullable);
    expect(instanceOf(nullable, { type: ['integer', 'null'] })).toBeNull();
    const probe: JsonValue | undefined = instanceOf(nullable, { $ref: '#/schemas/request/$defs/NullableProbe' });
    expect(probe).toEqual({ count: null });
    expect(instanceOf(nullable, { type: 'string', pattern: '^x$' })).toBe('default');

    const output = emitParams(nullable, HEADER);
    expect(output).toContain('"count": number | null;');
    expect(output).toContain('"parent"?: (Parent) | (null);');
    expect(output).toContain('/** uint64: values above 2^53 lose precision */ "seq"?: number;');
    expect(output).toContain('/** @default 3 */ "retries"?: number;');
    expect(output).toContain('/** Ends a comment * / early. */ "note"?: string;');
    expect(output).not.toContain('Ends a comment */');
  });

  test('pattern maps document propertyNames patterns while plain maps do not', () => {
    const keyPattern = '^[A-Za-z0-9_-]{1,32}$';
    const output = emitParams(loadSchema(ApiSchemaFixture.patternMaps), HEADER);
    expect(output).toContain('"tokens"?: { [key: string]: string; };');
    expect(output).toContain('"nullable_tokens"?: { [key: string]: string | null; };');
    expect(output).toContain(`/** keys match ${keyPattern} */ "tokens"?:`);
    expect(output).toContain(`/** keys match ${keyPattern} */ "nullable_tokens"?:`);
    expect(output).toContain('"plain"?: { [key: string]: string; };');
    expect(output).not.toContain(`${keyPattern} */ "plain"`);
  });

  test('shared params declare EmptyParams once and emit untagged unions', () => {
    const output = emitParams(loadSchema(ApiSchemaFixture.sharedParams), HEADER);
    expect(output.split('export type EmptyParams =').length - 1).toBe(1);
    expect(output).toContain('"ping": EmptyParams;');
    expect(output).toContain('"server.stop": EmptyParams;');
    expect(output).toContain('"session.snapshot": EmptyParams;');
    expect(output).toContain('"pane.get": PaneTarget;');
    expect(output).toContain('"pane.focus": PaneTarget;');
    expect(output).toContain('export type PopupSize = (number) | (string);');
  });

  test('repeated definitions isolate request/response shapes, deduplicate equal event defs, and refuse conflicts', () => {
    const fixture = loadSchema(join(TEST_DIR, 'fixtures', 'repeated-defs.schema.json'));
    const params = emitParams(fixture, HEADER);
    const results = emitResults(fixture, HEADER);
    expect(params).toContain('export type PaneInfo = { "pane_id": string; };');
    expect(params).not.toContain('"label"');
    expect(results).toContain('export type PaneInfo = { "label": string | null; };');
    expect(results).not.toContain('"pane_id"');

    const events = emitEvents(fixture, HEADER);
    expect(events.split('export type AgentStatus =').length - 1).toBe(1);
    expect(events).toContain('export type SubscriptionEventKind =');
    expect(events).toContain('export type SubscriptionEventData =');

    const sub = namespaceOf(fixture, SCHEMA_NAMESPACE.subscriptionEvent);
    const broken: ApiSchema = {
      ...fixture,
      schemas: {
        ...fixture.schemas,
        [SCHEMA_NAMESPACE.subscriptionEvent]: { ...sub, $defs: { ...sub.$defs, AgentStatus: { enum: ['idle', 'done'], type: 'string' } } },
      },
    };
    expect(() => emitEvents(broken, HEADER)).toThrow("conflicting definition 'AgentStatus' in bundles event and subscription_event");
  });

  test('methods-mini fixture builds namespace paths/rows and rejects duplicate or non-string method consts', () => {
    expect(methodNamespaceOf('ping')).toEqual([]);
    expect(methodNamespaceOf('pane.list')).toEqual(['pane']);
    expect(methodNamespaceOf('pane.selection.read')).toEqual(['pane', 'selection']);

    const fixture = loadSchema(ApiSchemaFixture.methodsMini);
    expect(methodRows(fixture)).toEqual([
      { name: 'ping', class: 'R-meta', result: 'pong', ns: [], longPoll: false },
      { name: 'pane.list', class: 'R-meta', result: 'pane_list', ns: ['pane'], longPoll: false },
      { name: 'pane.selection.read', class: 'R-content', result: null, ns: ['pane', 'selection'], longPoll: false },
    ]);
    const branches = branchesOf(requestNamespace(fixture));
    expect(() => methodRows({ ...fixture, schemas: { [SCHEMA_NAMESPACE.request]: { oneOf: [...branches, branches[0]!] } } })).toThrow('duplicate method');
    expect(() => methodRows({ ...fixture, schemas: { [SCHEMA_NAMESPACE.request]: { oneOf: [...branches, { properties: { [SCHEMA_KEY.method]: { const: 7 } } }] } } })).toThrow('expected a string const');
  });
});

describe('mergeDefinitions and tsType primitives', () => {
  test('normaliseRefs, structurallyEqual, and mergeDefinitions handle matching and conflicting defs', () => {
    expect(normaliseRefs({ properties: { status: { $ref: '#/schemas/event/$defs/AgentStatus' }, list: { items: { $ref: '#/schemas/event/$defs/PaneInfo' } } } }))
      .toEqual({ properties: { status: { $ref: 'AgentStatus' }, list: { items: { $ref: 'PaneInfo' } } } });
    expect(normaliseRefs({ const: 'ping', type: 'string' })).toEqual({ const: 'ping', type: 'string' });

    const s1: JSONSchema = { enum: ['idle', 'working'], type: 'string' };
    const s2: JSONSchema = { type: 'string', enum: ['idle', 'working'] };
    const diff: JSONSchema = { enum: ['idle', 'done'], type: 'string' };
    expect(structurallyEqual({ properties: { s: { $ref: '#/schemas/event/$defs/AgentStatus' } } }, { properties: { s: { $ref: '#/schemas/subscription_event/$defs/AgentStatus' } } })).toBe(true);
    expect(structurallyEqual(s1, s2)).toBe(true);
    expect(structurallyEqual(s1, diff)).toBe(false);

    const mergedSame = mergeDefinitions([{ name: 'event', defs: { AgentStatus: s1 } }, { name: 'subscription_event', defs: { AgentStatus: s2 } }]);
    expect(mergedSame.AgentStatus).toBe(s1);
    expect(Object.keys(mergedSame)).toEqual(['AgentStatus']);
    expect(Object.keys(mergeDefinitions([{ name: 'event', defs: { AgentStatus: s1 } }, { name: 'subscription_event', defs: { PaneScrollInfo: { type: 'object' } } }]))).toEqual(['AgentStatus', 'PaneScrollInfo']);
    expect(() => mergeDefinitions([{ name: 'event', defs: { AgentStatus: s1 } }, { name: 'subscription_event', defs: { AgentStatus: diff } }])).toThrow("conflicting definition 'AgentStatus' in bundles event and subscription_event");
  });

  test('tsType and refName map every JSON Schema scalar, nullable array, and composition keyword', () => {
    const ref = '#/schemas/request/$defs/PaneTarget';
    const cases: readonly (readonly [JSONSchema, string])[] = [
      [{ type: JSON_TYPE.string }, 'string'],
      [{ type: JSON_TYPE.integer }, 'number'],
      [{ type: JSON_TYPE.number }, 'number'],
      [{ type: JSON_TYPE.boolean }, 'boolean'],
      [{ type: JSON_TYPE.null }, 'null'],
      [{ type: JSON_TYPE.array, items: { type: JSON_TYPE.string } }, 'Array<string>'],
      [{ type: JSON_TYPE.array }, 'Array<unknown>'],
      [{ type: JSON_TYPE.object }, 'Record<string, never>'],
      [{ type: [JSON_TYPE.integer, JSON_TYPE.null] }, 'number | null'],
      [{ const: 'pong' }, '"pong"'],
      [{ enum: ['a', 'b'] }, '"a" | "b"'],
      [{ anyOf: [{ type: JSON_TYPE.string }, { type: JSON_TYPE.null }] }, '(string) | (null)'],
      [{ allOf: [{ $ref: ref }, { type: JSON_TYPE.object }] }, '(PaneTarget) & (Record<string, never>)'],
      [{ $ref: ref }, 'PaneTarget'],
    ];
    for (const [schema, expected] of cases) expect(tsType(schema)).toBe(expected);
    expect(refName(ref)).toBe('PaneTarget');
  });
});
