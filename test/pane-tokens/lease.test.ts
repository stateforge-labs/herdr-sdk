import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LEASE_RETRY_MS, LEASE_TTL_MS, leaseBlocked, leaseToken, tokenName } from '../../src/pane-tokens.ts';
import { OWNER_NAMES, ownerOf } from './support/exchanges.ts';

test('the lease lives 60 seconds and a busy lease is tried again every second', () => {
  assert.equal(LEASE_TTL_MS, 60_000);
  assert.equal(LEASE_RETRY_MS, 1000);
});

for (const raw of OWNER_NAMES) {
  const who = ownerOf(raw);

  describe(`lease for owner ${raw}`, () => {
    test('the lease token is typing- followed by the owner', () => {
      assert.equal(leaseToken(who), `typing-${raw}`);
    });

    test('an earlier foreign typing stamp blocks, a later one does not', () => {
      assert.equal(leaseBlocked(who, { 'typing-coordinator': '500' }, 1000), true);
      assert.equal(leaseBlocked(who, { 'typing-coordinator': '5000' }, 1000), false);
    });

    test('the own stamp, names outside typing-, empty and unreadable stamps never block', () => {
      assert.equal(leaseBlocked(who, { [`typing-${raw}`]: '1' }, 1000), false);
      assert.equal(leaseBlocked(who, { 'other-token': '1' }, 1000), false);
      assert.equal(leaseBlocked(who, { 'typing-coordinator': '' }, 1000), false);
      assert.equal(leaseBlocked(who, { 'typing-coordinator': '  ' }, 1000), false);
      assert.equal(leaseBlocked(who, { 'typing-coordinator': 'soon' }, 1000), false);
      assert.equal(leaseBlocked(who, { 'typing-coordinator': '0' }, 1000), false);
    });

    test('equal stamps break on name order', () => {
      assert.equal(leaseBlocked(who, { 'typing-a': '1000' }, 1000), 'typing-a' < `typing-${raw}`);
      assert.equal(leaseBlocked(who, { 'typing-zzz': '1000' }, 1000), 'typing-zzz' < `typing-${raw}`);
    });
  });
}

test('the lease token of the longest owner is a checked token name', () => {
  const longest = 'a'.repeat(16);
  assert.equal(leaseToken(ownerOf(longest)), `typing-${longest}`);
  assert.equal(tokenName(leaseToken(ownerOf(longest))).kind, 'ok');
});
