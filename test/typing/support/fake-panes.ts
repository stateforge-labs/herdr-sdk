import type { TokenMap } from '../../../src/pane-tokens.ts';
import type { LeaseClock, PaneTokenStore } from '../../../src/typing.ts';

type Held = { readonly value: string; readonly expires: number };

export type Clock = { at: number };

export class FakePaneTokens {
  private readonly panes = new Map<string, Map<string, Held>>();
  private readonly clock: Clock;

  constructor(clock: Clock) {
    this.clock = clock;
  }

  write(pane: string, tokens: Readonly<Record<string, string | null>>, ttlMs: number): void {
    const held = this.panes.get(pane) ?? new Map<string, Held>();
    for (const [name, value] of Object.entries(tokens)) {
      if (value === null) {
        held.delete(name);
      } else {
        held.set(name, { value, expires: this.clock.at + ttlMs });
      }
    }
    this.panes.set(pane, held);
  }

  read(pane: string): TokenMap {
    const held = this.panes.get(pane) ?? new Map<string, Held>();
    return Object.fromEntries([...held].filter(([, token]) => token.expires > this.clock.at).map(([name, token]) => [name, token.value]));
  }

  store(): PaneTokenStore {
    return {
      read: async (pane) => ({ kind: 'ok', value: this.read(pane) }),
      report: async (pane, tokens, ttlMs) => {
        this.write(pane, tokens, ttlMs);
        return { kind: 'ok', value: undefined };
      },
    };
  }
}

export const brokenStore: PaneTokenStore = {
  read: async () => ({ kind: 'err', error: { why: 'unreachable', detail: 'no pane.get' } }),
  report: async () => ({ kind: 'err', error: { why: 'unreachable', detail: 'no pane.report_metadata' } }),
};

export const clockOf = (clock: Clock): LeaseClock => ({
  now: (): number => clock.at,
  pause: async (ms: number): Promise<void> => {
    clock.at += ms;
  },
});
