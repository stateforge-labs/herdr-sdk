import { must, ok } from './result.ts';
import type { Result } from './result.ts';
import { RefusalWhy, refuse, tokenName, tokenValue } from './primitives.ts';
import type { ExchangeVersion, Owner, Refusal, TokenName, TokenValue } from './primitives.ts';
import type { Exchange } from './exchange.ts';

const CAPABILITY_SUFFIX = '-x';

const KINDS = 'kinds';

const ITEM_SEPARATOR = ',';

const CAPABILITY_SUBJECT = 'capability';

const EXCHANGE_NAME = /^[a-z](?:[a-z0-9-]*[a-z-])?$/;

const EXCHANGE_ITEM = /^([a-z](?:[a-z0-9-]*[a-z-])?)([1-9][0-9]*)$/;

const KINDS_ITEM = /^kinds([1-9][0-9]*)$/;

const EntryKind = { Exchange: 'exchange', Kinds: 'kinds' } as const;

export type Capability = { readonly exchanges: readonly { readonly name: string; readonly version: number }[]; readonly kinds: number | null };

type ExchangeEntry = { readonly name: string; readonly version: number };

type Entry = { readonly kind: 'exchange'; readonly entry: ExchangeEntry } | { readonly kind: 'kinds'; readonly version: number };

export const capabilityToken = (owner: Owner): TokenName => must(tokenName(`${owner}${CAPABILITY_SUFFIX}`));

const entryOf = (item: string): Entry | null => {
  const kinds = KINDS_ITEM.exec(item);
  if (kinds?.[1] !== undefined) {
    return { kind: EntryKind.Kinds, version: Number(kinds[1]) };
  }
  const [, name, digits] = EXCHANGE_ITEM.exec(item) ?? [];
  return name === undefined || digits === undefined ? null : { kind: EntryKind.Exchange, entry: { name, version: Number(digits) } };
};

const unofferable = (exchange: Exchange): boolean => !EXCHANGE_NAME.test(exchange.name) || exchange.name === KINDS;

const enabled = (isOn: (setting: string) => boolean) => (exchange: Exchange): boolean => exchange.optIn === null || isOn(exchange.optIn);

export function capabilityValue(exchanges: readonly Exchange[], kindsVersion: ExchangeVersion, isOn: (setting: string) => boolean = (): boolean => true): Result<TokenValue, Refusal> {
  const offending = exchanges.find(unofferable);
  if (offending !== undefined) {
    return refuse(RefusalWhy.BadGrammar, offending.name);
  }
  const items = exchanges.filter(enabled(isOn)).map((exchange) => `${exchange.name}${exchange.version}`);
  return tokenValue([...items, `${KINDS}${kindsVersion}`].join(ITEM_SEPARATOR));
}

export function parseCapability(raw: string): Result<Capability, Refusal> {
  const exchanges: ExchangeEntry[] = [];
  const kinds: number[] = [];
  for (const item of raw.split(ITEM_SEPARATOR)) {
    const entry = entryOf(item);
    if (entry === null) {
      return refuse(RefusalWhy.BadGrammar, CAPABILITY_SUBJECT);
    }
    if (entry.kind === EntryKind.Kinds) {
      kinds.push(entry.version);
    } else {
      exchanges.push(entry.entry);
    }
  }
  return kinds.length > 1 ? refuse(RefusalWhy.BadGrammar, CAPABILITY_SUBJECT) : ok({ exchanges, kinds: kinds[0] ?? null });
}
