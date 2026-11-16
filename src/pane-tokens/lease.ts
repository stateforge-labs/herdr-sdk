import { tokenName } from './primitives.ts';
import type { Owner, TokenName } from './primitives.ts';
import { must } from './result.ts';
import type { TokenMap } from './tokens.ts';

export const LEASE_TTL_MS = 60_000;

export const LEASE_RETRY_MS = 1000;

const LEASE_PREFIX = 'typing-';

const FOREIGN = /^typing-.+$/;

export const leaseToken = (owner: Owner): TokenName => must(tokenName(`${LEASE_PREFIX}${owner}`));

export function leaseBlocked(owner: Owner, tokens: TokenMap, stamp: number): boolean {
  const own = leaseToken(owner);
  return Object.entries(tokens).some(([name, value]) => {
    if (!FOREIGN.test(name) || name === own) {
      return false;
    }
    const theirs = value.trim().length === 0 ? 0 : Number(value);
    return Number.isFinite(theirs) && theirs > 0 && (theirs < stamp || (theirs === stamp && name < own));
  });
}
