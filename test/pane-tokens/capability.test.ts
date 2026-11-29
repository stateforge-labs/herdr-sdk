import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { capabilityToken, capabilityValue, capabilityValueTyped, exchangeName, exchangeVersion, ownerTable, parseCapability, tokenName } from '../../src/pane-tokens.ts';
import type { Exchange, ExchangeVersion } from '../../src/pane-tokens.ts';
import { compactLike, handoffLike, nameOf, optInOf, OWNER_NAMES, ownerOf, registryOf, unwrap } from './support/exchanges.ts';

const version = (n: number): ExchangeVersion => unwrap(exchangeVersion(n));

const renamed = (exchange: Exchange, name: string, n: number): Exchange => ({ ...exchange, name: unwrap(exchangeName(name)), version: version(n) });

for (const raw of OWNER_NAMES) {
  const who = ownerOf(raw);
  const compact = compactLike(who);
  const handoff = handoffLike(who);

  describe(`capability for owner ${raw}`, () => {
    test('the capability token is the owner followed by -x, and is a valid token name', () => {
      assert.equal(capabilityToken(who), `${raw}-x`);
      assert.equal(tokenName(capabilityToken(who)).kind, 'ok');
    });

    test('the capability value for compact alone is compact1 with the kinds version', () => {
      assert.equal(unwrap(capabilityValue([compact], version(1))), 'compact1,kinds1');
    });

    test('the capability value lists exchanges in registry order, then the kinds version', () => {
      assert.equal(unwrap(capabilityValue([compact, handoff], version(1))), 'compact1,handoff1,kinds1');
      assert.equal(unwrap(capabilityValue([handoff, compact], version(1))), 'handoff1,compact1,kinds1');
    });

    test('with no exchange enabled the capability value is the kinds version alone', () => {
      assert.equal(unwrap(capabilityValue([], version(1))), 'kinds1');
    });

    test('a two-digit version is written in full', () => {
      assert.equal(unwrap(capabilityValue([renamed(handoff, 'handoff', 12)], version(3))), 'handoff12,kinds3');
    });

    test('an exchange whose name ends in a digit is refused, since its entry could not be read back', () => {
      assert.equal(capabilityValue([renamed(compact, 'v2', 1)], version(1)).kind, 'err');
    });

    test('an exchange named kinds is refused, since its entry would read as the kinds entry', () => {
      assert.equal(capabilityValue([renamed(compact, 'kinds', 1)], version(1)).kind, 'err');
    });

    test('a capability value parses back to the exchanges and kinds it was written from', () => {
      const cases: readonly (readonly [readonly Exchange[], number])[] = [
        [[compact], 1],
        [[compact, handoff], 1],
        [[renamed(handoff, 'handoff-next', 12), compact], 7],
        [[], 1],
      ];
      for (const [exchanges, kinds] of cases) {
        const value = unwrap(capabilityValue(exchanges, version(kinds)));
        assert.deepEqual(unwrap(parseCapability(value)), {
          exchanges: exchanges.map((exchange) => ({ name: exchange.name, version: exchange.version })),
          kinds,
        });
      }
    });

    test('a capability value with a malformed entry is refused', () => {
      for (const malformed of ['', 'Compact1,kinds1', 'compact,kinds1', 'compact1,kinds', 'compact1,kinds1,kinds2', 'compact01,kinds1']) {
        assert.equal(parseCapability(malformed).kind, 'err', malformed);
      }
    });

    test('the owner table lists the registry own names and each exchange request prefix', () => {
      const owners = ownerTable(registryOf(who, [compact, handoff]));
      assert.deepEqual(owners.writable, [capabilityToken(who), nameOf(`${raw}-compact`), nameOf(`${raw}-handoff`)]);
      assert.deepEqual(owners.readPrefixes, ['compact-req-', 'handoff-req-']);
    });

    test('an exchange whose switch is off is not advertised, and is advertised once the switch is on', () => {
      const switched: Exchange = { ...handoff, optIn: optInOf('PROBE_HANDOFF') };
      assert.equal(unwrap(capabilityValue([compact, switched], version(1), () => false)), 'compact1,kinds1');
      assert.equal(unwrap(capabilityValue([compact, switched], version(1), (setting) => setting === 'PROBE_HANDOFF')), 'compact1,handoff1,kinds1');
    });

    test('an exchange with no switch is always advertised', () => {
      assert.equal(unwrap(capabilityValue([compact], version(1), () => false)), 'compact1,kinds1');
    });
  });
}

test('the capability token of the longest owner is a checked token name', () => {
  const longest = 'a'.repeat(16);
  assert.equal(capabilityToken(ownerOf(longest)), `${longest}-x`);
  assert.equal(tokenName(capabilityToken(ownerOf(longest))).kind, 'ok');
});

for (const raw of OWNER_NAMES) {
  const who = ownerOf(raw);
  const compact = compactLike(who);
  const switched: Exchange = { ...handoffLike(who), optIn: optInOf('PROBE_HANDOFF') };

  test(`for owner ${raw} the typed twin reads its switches as on or off`, () => {
    assert.equal(unwrap(capabilityValueTyped([compact, switched], version(1), () => 'off')), 'compact1,kinds1');
    assert.equal(unwrap(capabilityValueTyped([compact, switched], version(1), (setting) => (setting === 'PROBE_HANDOFF' ? 'on' : 'off'))), 'compact1,handoff1,kinds1');
    assert.equal(unwrap(capabilityValueTyped([compact, switched], version(1))), 'compact1,handoff1,kinds1');
  });
}

test('a capability value is read whole, with any version its grammar matches, and a non-string is refused', () => {
  const wide = unwrap(parseCapability('compact123456,handoff1,kinds7'));
  assert.deepEqual(wide, { exchanges: [{ name: 'compact', version: 123456 }, { name: 'handoff', version: 1 }], kinds: 7 });
  assert.deepEqual(parseCapability(7), { kind: 'err', error: { reason: 'bad-grammar', subject: 'capability' } });
  assert.deepEqual(unwrap(parseCapability('kinds1')), { exchanges: [], kinds: 1 });
});
