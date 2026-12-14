// HERDR-ADR-0019
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../../ci/tag-release.sh', import.meta.url));
const common = fileURLToPath(new URL('../../../ci/lib/common.sh', import.meta.url));
const curl = fileURLToPath(new URL('./fixtures/tag-release/curl', import.meta.url));
const apiUrl = 'https://example.com/api/v4';
const tagsUrl = `${apiUrl}/projects/42/repository/tags`;
const tagUrl = `${tagsUrl}/v0.7.0`;
const credential = 'fixture-credential';

function fixture(t: TestContext, release = true) {
  const cwd = mkdtempSync(join(tmpdir(), 'herdr-sdk-tag-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'ci', 'lib'), { recursive: true });
  copyFileSync(common, join(cwd, 'ci', 'lib', 'common.sh'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.name', 'Release Test');
  git('config', 'user.email', 'release-test@example.com');
  git('config', 'commit.gpgSign', 'false');
  git('config', 'core.hooksPath', join(cwd, 'unused-hooks'));
  const commit = (message: string) => {
    git('add', 'package.json', 'CHANGELOG.md');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  writeFileSync(join(cwd, 'package.json'), '{"version":"0.6.0"}\n');
  writeFileSync(join(cwd, 'CHANGELOG.md'), '## Unreleased\n\n## 0.6.0 - 2026-11-29\n');
  commit('previous release');
  git('tag', 'v0.6.0');
  writeFileSync(join(cwd, 'package.json'), '{"version":"0.7.0"}\n');
  if (release) {
    writeFileSync(join(cwd, 'CHANGELOG.md'), '## Unreleased\n\n## 0.7.0 - 2026-12-14\n');
  }
  const versionCommit = commit('set package version');
  git('commit', '--allow-empty', '-qm', 'later CI commit');
  const head = git('rev-parse', 'HEAD');

  const codes = join(cwd, 'curl-codes');
  const requests = join(cwd, 'curl-requests');
  const run = (responses: readonly number[], token = credential) => {
    writeFileSync(codes, responses.map((code) => `${code}\n`).join(''));
    writeFileSync(requests, '');
    const result = spawnSync('bash', [script], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        CURL: curl,
        CURL_CODES: codes,
        CURL_REQUESTS: requests,
        CI_API_V4_URL: apiUrl,
        CI_PROJECT_ID: '42',
        CI_COMMIT_SHA: head,
        RELEASE_TOKEN: token,
      },
    });
    assert.ifError(result.error);
    const calls = readFileSync(requests, 'utf8').trim().split('\n').filter(Boolean);
    assert.ok(![result.stdout, result.stderr, ...calls].some((text) => text.includes(credential)));
    return { ...result, calls };
  };
  return { git, run, versionCommit, head };
}

test('an undated version is skipped before checking for a credential', (t) => {
  const { run } = fixture(t, false);
  const result = run([], '');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No dated changelog section/);
  assert.deepEqual(result.calls, []);
});

test('an existing tag needs only the lookup', (t) => {
  const { run } = fixture(t);
  const result = run([200]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /already exists/);
  assert.deepEqual(result.calls.filter((arg) => arg.startsWith('https://')), [tagUrl]);
});

test('creates a missing tag at the version commit and skips prerelease tags', (t) => {
  const { git, run, versionCommit, head } = fixture(t);
  git('tag', 'v2.0.0-rc.1');
  const result = run([404, 201]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`Tagged v0.7.0 at ${versionCommit}`));
  assert.deepEqual(result.calls.filter((arg) => arg.startsWith('https://')), [tagUrl, tagsUrl]);
  assert.ok(result.calls.includes('POST'));
  assert.ok(result.calls.includes('tag_name=v0.7.0'));
  assert.ok(result.calls.includes(`ref=${versionCommit}`));
  assert.ok(!result.calls.includes(`ref=${head}`));
});

test('a version below the newest release cannot be tagged', (t) => {
  const { git, run } = fixture(t);
  git('tag', 'v0.10.0');
  const result = run([404]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /v0\.7\.0 is not greater than the newest release v0\.10\.0/);
  assert.ok(!result.calls.includes('POST'));
});

test('a release without RELEASE_TOKEN fails before calling the API', (t) => {
  const { run } = fixture(t);
  const result = run([], '');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /RELEASE_TOKEN is not set/);
  assert.deepEqual(result.calls, []);
});

test('a lookup other than 200 or 404 fails without attempting creation', (t) => {
  const { run } = fixture(t);
  const result = run([403]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /checking for v0\.7\.0 answered HTTP 403/);
  assert.ok(!result.calls.includes('POST'));
});

test('create failure reports the HTTP code and version commit when the tag is still missing', (t) => {
  const { run, versionCommit } = fixture(t);
  const result = run([404, 403, 404]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(`creating v0.7.0 answered HTTP 403 \\(create it by hand at ${versionCommit}\\)`));
  assert.deepEqual(result.calls.filter((arg) => arg.startsWith('https://')), [tagUrl, tagsUrl, tagUrl]);
});

test('a tag created concurrently after lookup is a successful no-op', (t) => {
  const { run } = fixture(t);
  const result = run([404, 400, 200]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /was created meanwhile/);
});
