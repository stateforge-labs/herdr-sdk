import { must, ok, ResultKind } from './result.ts';
import type { Result } from './result.ts';
import { RefusalWhy, offeredName, offeredVersion, refuse, tokenName, tokenValue, wireText } from './primitives.ts';
import type { ExchangeVersion, OfferedName, OfferedVersion, OptIn, Owner, Refusal, TokenName, TokenValue } from './primitives.ts';
import type { Exchange } from './exchange.ts';

const CAPABILITY_SUFFIX = '-x';

const KINDS = 'kinds';

const ITEM_SEPARATOR = ',';

const CAPABILITY_SUBJECT = 'capability';

const EXCHANGE_NAME = /^[a-z](?:[a-z0-9-]*[a-z-])?$/;

const EXCHANGE_ITEM = /^([a-z](?:[a-z0-9-]*[a-z-])?)([1-9][0-9]*)$/;

const KINDS_ITEM = /^kinds([1-9][0-9]*)$/;

const EntryKind = { Exchange: 'exchange', Kinds: 'kinds' } as const;

export type ExchangeEntry = { readonly name: OfferedName; readonly version: OfferedVersion };

export type Capability = { readonly exchanges: readonly ExchangeEntry[]; readonly kinds: OfferedVersion | null };

export const SettingState = { On: 'on', Off: 'off' } as const;

export type Setting = (typeof SettingState)[keyof typeof SettingState];

export type SettingCheck = (setting: OptIn) => Setting;

type Entry = { readonly kind: 'exchange'; readonly entry: ExchangeEntry } | { readonly kind: 'kinds'; readonly version: OfferedVersion };

export const capabilityToken = (owner: Owner): TokenName => must(tokenName(`${owner}${CAPABILITY_SUFFIX}`));

function entryOf(item: string): Entry | null {
  const kinds = KINDS_ITEM.exec(item);
  if (kinds?.[1] !== undefined) {
    const version = offeredVersion(Number(kinds[1]));
    return version.kind === ResultKind.Ok ? { kind: EntryKind.Kinds, version: version.value } : null;
  }
  const [, text, digits] = EXCHANGE_ITEM.exec(item) ?? [];
  const name = offeredName(text);
  const version = offeredVersion(Number(digits));
  return name.kind === ResultKind.Ok && version.kind === ResultKind.Ok ? { kind: EntryKind.Exchange, entry: { name: name.value, version: version.value } } : null;
}

const unofferable = (exchange: Exchange): boolean => !EXCHANGE_NAME.test(exchange.name) || exchange.name === KINDS;

const enabled = (isOn: (setting: OptIn) => boolean) => (exchange: Exchange): boolean => exchange.optIn === null || isOn(exchange.optIn);

export function capabilityValue(exchanges: readonly Exchange[], kindsVersion: ExchangeVersion, isOn: (setting: OptIn) => boolean = (): boolean => true): Result<TokenValue, Refusal> {
  const offending = exchanges.find(unofferable);
  if (offending !== undefined) {
    return refuse(RefusalWhy.BadGrammar, offending.name);
  }
  const items = exchanges.filter(enabled(isOn)).map((exchange) => `${exchange.name}${exchange.version}`);
  return tokenValue([...items, `${KINDS}${kindsVersion}`].join(ITEM_SEPARATOR));
}

export function capabilityValueTyped(exchanges: readonly Exchange[], kindsVersion: ExchangeVersion, isOn: SettingCheck = (): Setting => SettingState.On): Result<TokenValue, Refusal> {
  return capabilityValue(exchanges, kindsVersion, (setting) => isOn(setting) === SettingState.On);
}

export function parseCapability(raw: unknown): Result<Capability, Refusal> {
  const text = wireText(raw);
  if (text.kind === ResultKind.Err) {
    return refuse(text.error.reason, CAPABILITY_SUBJECT);
  }
  const exchanges: ExchangeEntry[] = [];
  const kinds: OfferedVersion[] = [];
  for (const item of text.value.split(ITEM_SEPARATOR)) {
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
