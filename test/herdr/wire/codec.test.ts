// Role: consolidated wire codec tests covering envelope helpers, NDJSON LineSplitter, and protocol policy.
// Informs HERDR-ADR-0016 (W2 framing, W3 error envelope) and HERDR-ADR-0009 (protocol-tied versioning).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ProtocolPolicy } from '../../../src/constants.ts';
import { PROTOCOL } from '../../../src/herdr/generated/index.ts';
import { encodeRequest, isErrorEnvelope, isObject, isSupportedProtocol, LineSplitter } from '../../../src/herdr/wire/codec.ts';

describe('envelope helpers', () => {
  test('isErrorEnvelope distinguishes error and success envelopes', () => {
    assert.equal(isErrorEnvelope({ id: 'x', error: { code: 'c', message: 'm' } }), true);
    assert.equal(isErrorEnvelope({ id: 'x', result: { type: 'ok' } }), false);
  });

  test('isObject accepts plain objects and rejects null, arrays, strings and numbers', () => {
    assert.equal(isObject({ id: 'x' }), true);
    assert.equal(isObject(null), false);
    assert.equal(isObject([1]), false);
    assert.equal(isObject('text'), false);
    assert.equal(isObject(7), false);
  });

  test('encodeRequest emits one JSON object line with no newline', () => {
    const line = encodeRequest('sdk-1-abc', 'ping', {});
    assert.equal(line.includes('\n'), false);
    assert.deepEqual(JSON.parse(line), { id: 'sdk-1-abc', method: 'ping', params: {} });
  });
});

describe('LineSplitter', () => {
  test('joins split lines, splits batched chunks, drops empty lines, and retains pending tail', () => {
    const splitter = new LineSplitter();
    assert.deepEqual(splitter.push('{"id":'), []);
    assert.deepEqual(splitter.push('"a"}\n'), ['{"id":"a"}']);
    assert.deepEqual(splitter.push('one\ntwo\nthree\n'), ['one', 'two', 'three']);
    assert.deepEqual(splitter.push('\n\nalpha\n\n'), ['alpha']);
    assert.deepEqual(splitter.push('done\npart'), ['done']);
    assert.equal(splitter.pending, 'part');
    assert.deepEqual(splitter.push('ial\n'), ['partial']);
    assert.equal(splitter.pending, '');
  });
});

describe('isSupportedProtocol', () => {
  test('enforces exact (default) and minimum protocol policies', () => {
    assert.equal(isSupportedProtocol(PROTOCOL, ProtocolPolicy.Exact, PROTOCOL), true);
    assert.equal(isSupportedProtocol(PROTOCOL - 1, ProtocolPolicy.Exact, PROTOCOL), false);
    assert.equal(isSupportedProtocol(PROTOCOL + 1, ProtocolPolicy.Exact, PROTOCOL), false);
    assert.equal(isSupportedProtocol(PROTOCOL, ProtocolPolicy.Minimum, PROTOCOL), true);
    assert.equal(isSupportedProtocol(PROTOCOL + 1, ProtocolPolicy.Minimum, PROTOCOL), true);
    assert.equal(isSupportedProtocol(PROTOCOL - 1, ProtocolPolicy.Minimum, PROTOCOL), false);
    assert.equal(isSupportedProtocol(PROTOCOL + 1), false);
    assert.equal(isSupportedProtocol(PROTOCOL), true);
  });
});
