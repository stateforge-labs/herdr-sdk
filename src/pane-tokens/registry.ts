import { err, ok, ResultKind } from './result.ts';
import type { Result } from './result.ts';
import { LIMITS, detailOf, exchangeName, exchangeVersion } from './primitives.ts';
import type { Owner, RefusalDetail, RequestPrefix, TokenName } from './primitives.ts';
import { answerToken, FAILURE_PREFIX, INTERRUPTED_REASON, terminalStage, terminalsOf } from './exchange.ts';
import type { Exchange } from './exchange.ts';
import { capabilityToken } from './capability.ts';

export type RegistryRefusal = {
  readonly reason: 'duplicate-name' | 'duplicate-prefix' | 'prefix-overlap' | 'bad-name' | 'bad-version' | 'name-too-long' | 'value-too-long' | 'too-many-own-names' | 'missing-interrupted' | 'mixed-owners';
  readonly detail: RefusalDetail;
};

export type Registry = { readonly owner: Owner; readonly exchanges: readonly Exchange[]; readonly ownNames: readonly TokenName[] };

export type OwnerTable = { readonly writable: readonly TokenName[]; readonly readPrefixes: readonly RequestPrefix[] };

const Why = {
  DuplicateName: 'duplicate-name',
  DuplicatePrefix: 'duplicate-prefix',
  PrefixOverlap: 'prefix-overlap',
  BadName: 'bad-name',
  BadVersion: 'bad-version',
  NameTooLong: 'name-too-long',
  ValueTooLong: 'value-too-long',
  TooManyOwnNames: 'too-many-own-names',
  MissingInterrupted: 'missing-interrupted',
  MixedOwners: 'mixed-owners',
} as const;

const NO_OWNER = 'no exchange names an owner';

const refusal = (reason: RegistryRefusal['reason'], detail: string): Result<never, RegistryRefusal> => err({ reason, detail: detailOf(detail) });

const firstDuplicate = <T extends string>(values: readonly T[]): T | null => values.find((value, at) => values.indexOf(value) !== at) ?? null;

const firstPrefixOfAnother = (prefixes: readonly RequestPrefix[]): RequestPrefix | null =>
  prefixes.find((prefix) => prefixes.some((other) => other !== prefix && other.startsWith(prefix))) ?? null;

function longestAnswer(exchange: Exchange): number {
  const stages = exchange.answerStages.map((stage) => stage.length);
  const terminals = terminalsOf(exchange).map((terminal) => terminalStage(terminal).length);
  return Math.max(0, ...stages, ...terminals);
}

function checkExchange(exchange: Exchange): Result<TokenName, RegistryRefusal> {
  if (exchangeName(exchange.name).kind === ResultKind.Err) {
    return refusal(Why.BadName, exchange.name);
  }
  if (exchangeVersion(exchange.version).kind === ResultKind.Err) {
    return refusal(Why.BadVersion, String(exchange.version));
  }
  if (!exchange.failureReasons.includes(INTERRUPTED_REASON)) {
    return refusal(Why.MissingInterrupted, exchange.name);
  }
  const answer = answerToken(exchange);
  if (answer.kind === ResultKind.Err || exchange.requestPrefix.length + LIMITS.toolMax > LIMITS.nameMax) {
    return refusal(Why.NameTooLong, exchange.name);
  }
  if (!exchange.truncatesAnswer && LIMITS.idMax + 1 + longestAnswer(exchange) > LIMITS.valueMax) {
    return refusal(Why.ValueTooLong, exchange.name);
  }
  return ok(answer.value);
}

export function buildRegistry(exchanges: readonly Exchange[], fixedOwnNames: readonly TokenName[]): Result<Registry, RegistryRefusal> {
  const [first] = exchanges;
  if (first === undefined) {
    return refusal(Why.MixedOwners, NO_OWNER);
  }
  const stranger = exchanges.find((exchange) => exchange.owner !== first.owner);
  if (stranger !== undefined) {
    return refusal(Why.MixedOwners, stranger.name);
  }
  const duplicateName = firstDuplicate(exchanges.map((exchange) => exchange.name));
  if (duplicateName !== null) {
    return refusal(Why.DuplicateName, duplicateName);
  }
  const prefixes = exchanges.map((exchange) => exchange.requestPrefix);
  const duplicatePrefix = firstDuplicate(prefixes);
  if (duplicatePrefix !== null) {
    return refusal(Why.DuplicatePrefix, duplicatePrefix);
  }
  const overlapping = firstPrefixOfAnother(prefixes);
  if (overlapping !== null) {
    return refusal(Why.PrefixOverlap, overlapping);
  }
  const answers: TokenName[] = [];
  for (const exchange of exchanges) {
    const checked = checkExchange(exchange);
    if (checked.kind === ResultKind.Err) {
      return checked;
    }
    answers.push(checked.value);
  }
  const ownNames = [...fixedOwnNames, ...answers];
  if (ownNames.length > LIMITS.ownNamesPerPane) {
    return refusal(Why.TooManyOwnNames, `${ownNames.length} names, at most ${LIMITS.ownNamesPerPane} per pane`);
  }
  return ok({ owner: first.owner, exchanges, ownNames });
}

export const ownerTable = (registry: Registry): OwnerTable => ({
  writable: registry.ownNames,
  readPrefixes: registry.exchanges.map((exchange) => exchange.requestPrefix),
});

const wireNamesOf = (exchange: Exchange): readonly string[] => {
  const answer = answerToken(exchange);
  return [exchange.requestPrefix, ...(answer.kind === ResultKind.Ok ? [answer.value] : []), ...exchange.events];
};

export function wireNames(registry: Registry): ReadonlySet<string> {
  return new Set([capabilityToken(registry.owner), FAILURE_PREFIX, ...registry.exchanges.flatMap(wireNamesOf)]);
}
