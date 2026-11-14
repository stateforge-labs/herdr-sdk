import type { Result } from '../pane-tokens/result.ts';
import type { TokenMap } from '../pane-tokens/tokens.ts';

export type PaneId = string;

export type TokenFault = { readonly why: 'unreachable' | 'refused'; readonly detail: string };

export interface PaneTokenStore {
  read(pane: PaneId): Promise<Result<TokenMap, TokenFault>>;
  report(pane: PaneId, tokens: Readonly<Record<string, string | null>>, ttlMs: number): Promise<Result<void, TokenFault>>;
}

export interface PaneInput {
  sendText(pane: PaneId, text: string): Promise<void>;
  sendKeys(pane: PaneId, keys: readonly string[]): Promise<void>;
}

export interface LeaseClock {
  now(): number;
  pause(ms: number): Promise<void>;
}
