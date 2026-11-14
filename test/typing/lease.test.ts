import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LEASE_TTL_MS, owner } from '../../src/pane-tokens.ts';
import type { Owner, Result } from '../../src/pane-tokens.ts';
import { createTypingLease, withTypingLease } from '../../src/typing.ts';
import type { LeaseEvent, TypingLease } from '../../src/typing.ts';
import { brokenStore, clockOf, FakePaneTokens } from './support/fake-panes.ts';
import type { Clock } from './support/fake-panes.ts';

const OWNER_NAMES = ['tab-recap', 'herdr-probe'] as const;

const ownerOf = (raw: string): Owner => {
  const made: Result<Owner, unknown> = owner(raw);
  if (made.kind === 'err') {
    throw new Error(`bad owner ${raw}`);
  }
  return made.value;
};

const leaseAt = (who: Owner, clock: Clock, events: LeaseEvent[] = []): { herdr: FakePaneTokens; lease: TypingLease } => {
  const herdr = new FakePaneTokens(clock);
  const lease = createTypingLease({ owner: who, tokens: herdr.store(), clock: clockOf(clock), onEvent: (event) => { events.push(event); } });
  return { herdr, lease };
};

for (const raw of OWNER_NAMES) {
  const who = ownerOf(raw);
  const own = `typing-${raw}`;

  describe(`typing lease for owner ${raw}`, () => {
    test('an earlier live lease of another tool: the owner clears its own and does not type; it takes the lease once the other one is gone', async () => {
      const clock = { at: 1000 };
      const { herdr, lease } = leaseAt(who, clock);
      herdr.write('w1:p1', { 'typing-coordinator': '500' }, LEASE_TTL_MS);
      assert.equal(await lease.acquire('w1:p1', 0), 'busy');
      assert.equal(herdr.read('w1:p1')[own], undefined, 'the own lease is cleared when it is held back');
      herdr.write('w1:p1', { 'typing-coordinator': null }, LEASE_TTL_MS);
      assert.equal(await lease.acquire('w1:p1', 0), 'taken');
    });

    test('a later lease of another tool does not hold the owner back', async () => {
      const clock = { at: 1000 };
      const { herdr, lease } = leaseAt(who, clock);
      herdr.write('w1:p1', { 'typing-coordinator': '5000' }, LEASE_TTL_MS);
      assert.equal(await lease.acquire('w1:p1', 0), 'taken');
      assert.equal(herdr.read('w1:p1')[own], '1000');
    });

    test('a crashed writer\'s lease expires on its own: acquire waits for it, then takes the pane', async () => {
      const clock = { at: 1000 };
      const { herdr, lease } = leaseAt(who, clock);
      herdr.write('w1:p1', { 'typing-coordinator': '500' }, LEASE_TTL_MS);
      assert.equal(await lease.acquire('w1:p1', 3 * LEASE_TTL_MS), 'taken', 'the stale lease ends after its time to live');
      assert.ok(clock.at >= 1000 + LEASE_TTL_MS, 'it waited until the lease was gone');
    });

    test('acquire gives up when the other lease does not go within the wait', async () => {
      const clock = { at: 1000 };
      const { herdr, lease } = leaseAt(who, clock);
      herdr.write('w1:p1', { 'typing-coordinator': '500' }, 10 * LEASE_TTL_MS);
      assert.equal(await lease.acquire('w1:p1', 5000), 'busy');
    });

    test('after typing, the owner clears its lease', async () => {
      const clock = { at: 1000 };
      const { herdr, lease } = leaseAt(who, clock);
      assert.equal(await lease.acquire('w1:p1', 0), 'taken');
      assert.equal(herdr.read('w1:p1')[own], '1000');
      await lease.release('w1:p1');
      assert.equal(herdr.read('w1:p1')[own], undefined);
    });

    test('each acquire and release says what happened as one event', async () => {
      const clock = { at: 1000 };
      const events: LeaseEvent[] = [];
      const { herdr, lease } = leaseAt(who, clock, events);
      await lease.acquire('w1:p1', 0);
      await lease.release('w1:p1');
      herdr.write('w1:p1', { 'typing-coordinator': '500' }, LEASE_TTL_MS);
      await lease.acquire('w1:p1', 0);
      assert.deepEqual(events, [
        { kind: 'LeaseTaken', pane: 'w1:p1' },
        { kind: 'LeaseReleased', pane: 'w1:p1' },
        { kind: 'LeaseBusy', pane: 'w1:p1' },
      ]);
    });

    test('herdr cannot take or read tokens: the lease is unavailable at once, and LeaseUnavailable is said once per outage', async () => {
      const clock = { at: 1000 };
      const events: LeaseEvent[] = [];
      const lease = createTypingLease({ owner: who, tokens: brokenStore, clock: clockOf(clock), onEvent: (event) => { events.push(event); } });
      assert.equal(await lease.acquire('w1:p1'), 'unavailable');
      assert.equal(await lease.acquire('w1:p1'), 'unavailable');
      assert.deepEqual(events, [{ kind: 'LeaseUnavailable', pane: 'w1:p1' }]);
      assert.equal(clock.at, 1000, 'an unavailable lease does not wait');
    });

    test('a lease without onEvent still works', async () => {
      const clock = { at: 1000 };
      const lease = createTypingLease({ owner: who, tokens: new FakePaneTokens(clock).store(), clock: clockOf(clock) });
      assert.equal(await lease.acquire('w1:p1', 0), 'taken');
      await lease.release('w1:p1');
    });
  });
}

describe('withTypingLease', () => {
  const who = ownerOf('herdr-probe');

  test('without a lease the work runs', async () => {
    assert.deepEqual(await withTypingLease(undefined, 'w1:p1', async () => 7), { kind: 'ran', value: 7 });
  });

  test('a taken lease runs the work and is released after it, also when the work throws', async () => {
    const clock = { at: 1000 };
    const { herdr, lease } = leaseAt(who, clock);
    const result = await withTypingLease(lease, 'w1:p1', async () => herdr.read('w1:p1')['typing-herdr-probe'], 0);
    assert.deepEqual(result, { kind: 'ran', value: '1000' });
    assert.equal(herdr.read('w1:p1')['typing-herdr-probe'], undefined);
    await assert.rejects(withTypingLease(lease, 'w1:p1', async () => { throw new Error('typing failed'); }, 0), /typing failed/);
    assert.equal(herdr.read('w1:p1')['typing-herdr-probe'], undefined);
  });

  test('a busy lease does not run the work', async () => {
    const clock = { at: 1000 };
    const { herdr, lease } = leaseAt(who, clock);
    herdr.write('w1:p1', { 'typing-coordinator': '500' }, LEASE_TTL_MS);
    let ran = false;
    assert.deepEqual(await withTypingLease(lease, 'w1:p1', async () => { ran = true; }, 0), { kind: 'busy' });
    assert.equal(ran, false);
  });

  test('an unavailable lease runs the work without it', async () => {
    const clock = { at: 1000 };
    const lease = createTypingLease({ owner: who, tokens: brokenStore, clock: clockOf(clock) });
    assert.deepEqual(await withTypingLease(lease, 'w1:p1', async () => 'typed'), { kind: 'ran', value: 'typed' });
  });
});
