// Role: consolidated drift CLI unit tests: parseArgs, exitCodeFor, outcomeOf/outcomeOrNotCovered, renderOutcome/renderJson, schema sources, and core CLI invocation.
// Informs HERDR-ADR-0009 (exit codes 0/1/2/3; "could not look" is 3, never 0) and HERDR-ADR-0008 (fakes only).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DriftExitCode, DriftOutcomeKind, SchemaReadKind } from '../../src/constants.ts';
import { parseArgs, renderJson, renderOutcome, runDriftCli } from '../../src/drift/cli.ts';
import { ArgsKind, ReasonText } from '../../src/drift/constants.ts';
import { driftBetween, exitCodeFor, outcomeOf, outcomeOrNotCovered } from '../../src/drift/diff.ts';
import { committedSource, installedSource, parseSchemaText } from '../../src/drift/schema.ts';
import type { DriftOutcome, DriftReport, SchemaDocument, SchemaRead } from '../../src/drift/types.ts';
import { miniSchema } from './support/mini-schema.ts';

const DIR = '/fake/schema';
const SCHEMA_JSON = JSON.stringify(miniSchema());
const VERSION_JSON = JSON.stringify({ version: '0.9.5', protocol: 22 });
const NO_MOVEMENT = { added: [], removed: [] } as const;
const coreBaseline = readFileSync(new URL('../../schema/herdr-core.openrpc.json', import.meta.url), 'utf8');

function reportOf(drifted: boolean): DriftReport {
  return {
    protocol: { committed: 22, installed: 22 },
    herdrVersion: { committed: '0.9.5', installed: '0.9.5' },
    methods: NO_MOVEMENT,
    resultTags: NO_MOVEMENT,
    eventKinds: NO_MOVEMENT,
    subscriptionTypes: NO_MOVEMENT,
    changedShapes: [],
    unmappedMethods: [],
    drifted,
  };
}

function found(schema = miniSchema(), herdrVersion = '0.9.5'): SchemaRead {
  return { kind: SchemaReadKind.Found, schema, herdrVersion };
}

function filesOf(files: Readonly<Record<string, string>>) {
  return (path: string): string => {
    const text = files[path];
    if (text === undefined) {
      throw Object.assign(new Error(`no such file ${path}`), { code: 'ENOENT' });
    }
    return text;
  };
}

function throwing(code: string | number, message: string): () => never {
  return () => {
    throw Object.assign(new Error(message), { code });
  };
}

const NOT_FOUND: SchemaRead = { kind: SchemaReadKind.NotFound, reason: 'herdr is not on PATH' };
const UNREADABLE: SchemaRead = { kind: SchemaReadKind.Unreadable, reason: 'not JSON' };

describe('parseArgs', () => {
  const cases: readonly (readonly [string, readonly string[], ReturnType<typeof parseArgs>])[] = [
    ['defaults', [], { kind: ArgsKind.Run, committed: null, herdr: null, json: false }],
    ['--committed, --herdr and --json', ['--committed', '/x', '--herdr', '/bin/herdr', '--json'], { kind: ArgsKind.Run, committed: '/x', herdr: '/bin/herdr', json: true }],
    ['--core', ['--core'], { kind: ArgsKind.Run, committed: null, herdr: null, json: false, core: true }],
    ['--help', ['--help'], { kind: ArgsKind.Help }],
    ['unknown flag', ['--nope'], { kind: ArgsKind.Usage, message: "unexpected argument '--nope'" }],
    ['flag missing value', ['--herdr'], { kind: ArgsKind.Usage, message: '--herdr needs a value' }],
  ];
  for (const [name, argv, expected] of cases) {
    test(name, () => {
      assert.deepEqual(parseArgs(argv), expected);
    });
  }
});

describe('exitCodeFor', () => {
  const cases: readonly (readonly [string, DriftOutcome, DriftExitCode])[] = [
    ['clean report is 0', { kind: DriftOutcomeKind.Report, report: reportOf(false) }, DriftExitCode.Clean],
    ['drifted report is 1', { kind: DriftOutcomeKind.Report, report: reportOf(true) }, DriftExitCode.Drift],
    ['usage is 2', { kind: DriftOutcomeKind.Usage, message: 'bad flag' }, DriftExitCode.Usage],
    ['not covered is 3', { kind: DriftOutcomeKind.NotCovered, reason: 'herdr is not on PATH' }, DriftExitCode.NotCovered],
  ];
  for (const [name, outcome, expected] of cases) {
    test(name, () => {
      assert.equal(exitCodeFor(outcome), expected);
    });
  }

  test('not covered is never 0', () => {
    assert.notEqual(exitCodeFor({ kind: DriftOutcomeKind.NotCovered, reason: 'x' }), DriftExitCode.Clean);
  });
});

describe('outcomeOf and outcomeOrNotCovered', () => {
  test('any unreadable/missing/malformed read is NOT COVERED; two valid reads produce a report', () => {
    assert.deepEqual(outcomeOf(NOT_FOUND, found()), { kind: DriftOutcomeKind.NotCovered, reason: 'herdr is not on PATH' });
    assert.deepEqual(outcomeOf(UNREADABLE, found()), { kind: DriftOutcomeKind.NotCovered, reason: 'not JSON' });
    assert.equal(outcomeOf(found(), NOT_FOUND).kind, DriftOutcomeKind.NotCovered);
    assert.equal(outcomeOf(found(), UNREADABLE).kind, DriftOutcomeKind.NotCovered);

    const ok = outcomeOf(found(), found());
    assert.equal(ok.kind, DriftOutcomeKind.Report);
    assert.equal(ok.kind === DriftOutcomeKind.Report ? ok.report.drifted : true, false);

    const broken = JSON.parse(JSON.stringify(miniSchema())) as { schemas: { event: { $defs: Record<string, unknown> } } };
    delete broken.schemas.event.$defs.EventData;
    assert.equal(outcomeOf(found(), found(broken as never)).kind, DriftOutcomeKind.NotCovered);
  });

  test('outcomeOrNotCovered passes results through and wraps rejections, sync throws and non-Errors', async () => {
    const usage: DriftOutcome = { kind: DriftOutcomeKind.Usage, message: 'x' };
    assert.deepEqual(await outcomeOrNotCovered(async () => usage), usage);
    assert.deepEqual(await outcomeOrNotCovered(async () => { throw new Error('driftBetween broke'); }), { kind: DriftOutcomeKind.NotCovered, reason: 'driftBetween broke' });
    assert.deepEqual(await outcomeOrNotCovered((): Promise<DriftOutcome> => { throw new TypeError('not a schema'); }), { kind: DriftOutcomeKind.NotCovered, reason: 'not a schema' });
    assert.deepEqual(await outcomeOrNotCovered(async () => { throw 'plain text'; }), { kind: DriftOutcomeKind.NotCovered, reason: 'plain text' });
  });
});

describe('renderOutcome and renderJson', () => {
  test('formats clean, drifted, protocol-moved, NOT COVERED, usage, and JSON outcomes', () => {
    const clean = driftBetween({ schema: miniSchema(), herdrVersion: '0.9.5' }, { schema: miniSchema(), herdrVersion: '0.9.5' });
    assert.deepEqual(renderOutcome({ kind: DriftOutcomeKind.Report, report: clean }), ['herdr-drift: 0 — clean (protocol 22, herdr 0.9.5)']);
    assert.deepEqual(JSON.parse(renderJson({ kind: DriftOutcomeKind.Report, report: clean })), JSON.parse(JSON.stringify(clean)));
    assert.deepEqual(JSON.parse(renderJson({ kind: DriftOutcomeKind.NotCovered, reason: 'x' })), { kind: 'not-covered', reason: 'x' });

    const drifted = driftBetween({ schema: miniSchema(), herdrVersion: '0.9.5' }, { schema: miniSchema({ methods: ['ping', 'pane.new'] }), herdrVersion: '0.9.5' });
    const lines = renderOutcome({ kind: DriftOutcomeKind.Report, report: drifted });
    assert.equal(lines[0], 'methods: herdr ADDED 1 the copy lacks: pane.new · herdr REMOVED 1 the copy still has: workspace.list');
    assert.ok(lines.includes('methods without a METHOD_RESULT row: pane.new'), lines.join('\n'));
    assert.equal(lines.at(-1), 'herdr-drift: 1 — 2 finding(s)');

    const moved = driftBetween({ schema: miniSchema(), herdrVersion: '0.9.5' }, { schema: miniSchema({ protocol: 23 }), herdrVersion: '0.9.5' });
    assert.ok(renderOutcome({ kind: DriftOutcomeKind.Report, report: moved }).includes('protocol moved 22 -> 23'));
    assert.deepEqual(renderOutcome({ kind: DriftOutcomeKind.NotCovered, reason: 'herdr is not on PATH' }), ['herdr-drift: 3 — NOT COVERED: herdr is not on PATH']);
    assert.deepEqual(renderOutcome({ kind: DriftOutcomeKind.Usage, message: 'bad' }), ['herdr-drift: 2 — USAGE: bad']);
  });
});

describe('schema sources and parseSchemaText', () => {
  test('committedSource handles valid files, missing, EACCES, EISDIR, version errors, and bad JSON', async () => {
    const valid = await committedSource(DIR, filesOf({
      [`${DIR}/herdr-api.schema.json`]: SCHEMA_JSON,
      [`${DIR}/herdr-version.json`]: VERSION_JSON,
    }))();
    assert.equal(valid.kind, SchemaReadKind.Found);
    assert.equal(valid.kind === SchemaReadKind.Found ? valid.herdrVersion : '', '0.9.5');
    assert.deepEqual(await committedSource(DIR, filesOf({}))(), { kind: SchemaReadKind.NotFound, reason: ReasonText.CommittedMissing });
    assert.deepEqual(await committedSource(DIR, (p) => (p.endsWith('herdr-api.schema.json') ? throwing('EACCES', 'denied')() : VERSION_JSON))(), { kind: SchemaReadKind.Unreadable, reason: ReasonText.CommittedUnreadable });
    assert.equal((await committedSource(DIR, (p) => (p.endsWith('herdr-api.schema.json') ? throwing('EISDIR', 'dir')() : VERSION_JSON))()).kind, SchemaReadKind.Unreadable);
    assert.deepEqual(await committedSource(DIR, (p) => (p.endsWith('herdr-version.json') ? throwing('EACCES', 'denied')() : SCHEMA_JSON))(), { kind: SchemaReadKind.Unreadable, reason: ReasonText.VersionFileUnreadable });
    assert.deepEqual(await committedSource(DIR, (p) => (p.endsWith('herdr-version.json') ? throwing('ENOENT', 'missing')() : SCHEMA_JSON))(), { kind: SchemaReadKind.NotFound, reason: ReasonText.VersionMissing });
    assert.deepEqual(await committedSource(DIR, filesOf({ [`${DIR}/herdr-api.schema.json`]: '{not json', [`${DIR}/herdr-version.json`]: VERSION_JSON }))(), { kind: SchemaReadKind.Unreadable, reason: ReasonText.NotJson });
  });

  test('installedSource handles ENOENT, EACCES, non-zero exit, semver output, and missing version', async () => {
    assert.deepEqual(await installedSource(throwing('ENOENT', 'spawn herdr ENOENT'))(), { kind: SchemaReadKind.NotFound, reason: ReasonText.HerdrMissing });
    assert.deepEqual(await installedSource(throwing('EACCES', 'permission denied'))(), { kind: SchemaReadKind.Unreadable, reason: ReasonText.HerdrRefused });
    assert.deepEqual(await installedSource(throwing(1, 'exit 1'))(), { kind: SchemaReadKind.Unreadable, reason: ReasonText.HerdrRefused });
    const ok = await installedSource((args) => (args[0] === '--version' ? 'herdr 0.9.6\n' : SCHEMA_JSON))();
    assert.equal(ok.kind === SchemaReadKind.Found ? ok.herdrVersion : '', '0.9.6');
    assert.deepEqual(await installedSource((args) => (args[0] === '--version' ? 'no version here' : SCHEMA_JSON))(), { kind: SchemaReadKind.Unreadable, reason: ReasonText.HerdrVersionMissing });
  });

  test('parseSchemaText accepts valid schema and rejects bad JSON or missing protocol', () => {
    assert.deepEqual(parseSchemaText('{', '0.9.5'), { kind: SchemaReadKind.Unreadable, reason: ReasonText.NotJson });
    assert.deepEqual(parseSchemaText('{"schemas":{}}', '0.9.5'), { kind: SchemaReadKind.Unreadable, reason: ReasonText.NoProtocol });
    const read = parseSchemaText(SCHEMA_JSON, '0.9.5');
    assert.equal(read.kind, SchemaReadKind.Found);
    assert.deepEqual(read.kind === SchemaReadKind.Found ? read.schema : {}, miniSchema() as SchemaDocument);
  });
});

test('core CLI reads the packaged baseline and uses hc schema without a socket', async (t) => {
  const stdout = t.mock.method(process.stdout, 'write', () => true);
  const stderr = t.mock.method(process.stderr, 'write', () => true);
  let binarySeen: string | undefined;
  let argsSeen: readonly string[] | undefined;
  const clean = await runDriftCli(['--core', '--hc', '/fake/hc', '--json'], (binary) => {
    binarySeen = binary;
    return (args) => {
      argsSeen = args;
      return coreBaseline;
    };
  });
  assert.equal(binarySeen, '/fake/hc');
  assert.deepEqual(argsSeen, ['schema', '--json']);
  assert.equal(clean, 0);
  assert.match(String(stdout.mock.calls[0]?.arguments[0]), /"drifted": false/);
  const drifted = JSON.parse(coreBaseline) as { methods: { name: string }[] };
  drifted.methods.pop();
  assert.equal(await runDriftCli(['--core'], () => () => JSON.stringify(drifted)), 1);
  assert.match(String(stdout.mock.calls[1]?.arguments[0]), /hc REMOVED 1.*rpc\.discover/);
  assert.equal(await runDriftCli(['--core'], () => () => { throw new Error('hc missing'); }), 3);
  assert.match(String(stderr.mock.calls[0]?.arguments[0]), /NOT COVERED.*hc missing/);
});
