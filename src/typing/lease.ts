import { LEASE_RETRY_MS, LEASE_TTL_MS, leaseBlocked, leaseToken } from '../pane-tokens/lease.ts';
import type { Owner } from '../pane-tokens/primitives.ts';
import { ResultKind } from '../pane-tokens/result.ts';
import type { LeaseClock, PaneId, PaneTokenStore } from './ports.ts';

export type LeaseEvent = { readonly kind: 'LeaseTaken' | 'LeaseBusy' | 'LeaseUnavailable' | 'LeaseReleased'; readonly pane: PaneId };

export type Acquired = 'taken' | 'busy' | 'unavailable';

export interface TypingLease {
  acquire(pane: PaneId, waitMs?: number): Promise<Acquired>;
  release(pane: PaneId): Promise<void>;
}

export type Leased<T> = { readonly kind: 'busy' } | { readonly kind: 'ran'; readonly value: T };

const AcquiredKind = { Taken: 'taken', Busy: 'busy', Unavailable: 'unavailable' } as const;

const LeaseEventKind = { Taken: 'LeaseTaken', Busy: 'LeaseBusy', Unavailable: 'LeaseUnavailable', Released: 'LeaseReleased' } as const;

const LeasedKind = { Busy: 'busy', Ran: 'ran' } as const;

export function createTypingLease(deps: { readonly owner: Owner; readonly tokens: PaneTokenStore; readonly clock: LeaseClock; readonly onEvent?: (event: LeaseEvent) => void }): TypingLease {
  const name = leaseToken(deps.owner);
  let outage = false;
  const emit = (kind: LeaseEvent['kind'], pane: PaneId): void => {
    deps.onEvent?.({ kind, pane });
  };
  const clear = async (pane: PaneId): Promise<void> => {
    await deps.tokens.report(pane, { [name]: null }, LEASE_TTL_MS);
  };
  const take = async (pane: PaneId): Promise<Acquired> => {
    const stamp = deps.clock.now();
    const wrote = await deps.tokens.report(pane, { [name]: String(stamp) }, LEASE_TTL_MS);
    if (wrote.kind === ResultKind.Err) {
      return AcquiredKind.Unavailable;
    }
    const read = await deps.tokens.read(pane);
    if (read.kind === ResultKind.Err) {
      await clear(pane);
      return AcquiredKind.Unavailable;
    }
    if (leaseBlocked(deps.owner, read.value, stamp)) {
      await clear(pane);
      return AcquiredKind.Busy;
    }
    outage = false;
    return AcquiredKind.Taken;
  };
  return {
    async acquire(pane: PaneId, waitMs: number = LEASE_TTL_MS): Promise<Acquired> {
      const until = deps.clock.now() + waitMs;
      let got = await take(pane);
      while (got === AcquiredKind.Busy && deps.clock.now() < until) {
        await deps.clock.pause(LEASE_RETRY_MS);
        got = await take(pane);
      }
      if (got === AcquiredKind.Taken) {
        emit(LeaseEventKind.Taken, pane);
      } else if (got === AcquiredKind.Busy) {
        emit(LeaseEventKind.Busy, pane);
      } else if (!outage) {
        outage = true;
        emit(LeaseEventKind.Unavailable, pane);
      }
      return got;
    },
    async release(pane: PaneId): Promise<void> {
      await clear(pane);
      emit(LeaseEventKind.Released, pane);
    },
  };
}

export async function withTypingLease<T>(lease: TypingLease | undefined, pane: PaneId, run: () => Promise<T>, waitMs?: number): Promise<Leased<T>> {
  if (lease === undefined) {
    return { kind: LeasedKind.Ran, value: await run() };
  }
  const acquired = await lease.acquire(pane, waitMs);
  if (acquired === AcquiredKind.Busy) {
    return { kind: LeasedKind.Busy };
  }
  try {
    return { kind: LeasedKind.Ran, value: await run() };
  } finally {
    if (acquired === AcquiredKind.Taken) {
      await lease.release(pane);
    }
  }
}
