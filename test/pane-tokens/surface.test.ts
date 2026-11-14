import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as paneTokens from '../../src/pane-tokens.ts';
import * as typing from '../../src/typing.ts';
import { answerToken, capabilityToken, defineExchange, exchangeName, exchangeVersion, leaseToken, owner } from '../../src/pane-tokens.ts';
import { unwrap } from './support/exchanges.ts';

const PANE_TOKEN_VALUES = [
  'INTERRUPTED_REASON', 'LEASE_RETRY_MS', 'LEASE_TTL_MS', 'LIMITS', 'answer', 'answerToken', 'buildRegistry', 'capabilityToken', 'capabilityValue',
  'defineExchange', 'err', 'exchangeName', 'exchangeVersion', 'failureStage', 'isFailureStage', 'leaseBlocked', 'leaseToken', 'must', 'observe',
  'ok', 'owner', 'ownerTable', 'parseCapability', 'request', 'requestId', 'take', 'terminalStage', 'tokenName', 'tokenValue', 'toolName',
  'wireNames', 'withdraw',
];

const TYPING_VALUES = ['clientPaneInput', 'clientPaneTokens', 'createTypingLease', 'pluginPaneOpen', 'typeLine', 'typedLine', 'withTypingLease'];

const TYPES = [
  'Result', 'TokenName', 'TokenValue', 'RequestId', 'ToolName', 'ExchangeName', 'ExchangeVersion', 'Owner', 'IdGrammar', 'WordShape', 'Refusal',
  'TokenMap', 'TokenWrite', 'FieldSpec', 'RequestFields', 'Exchange', 'Terminal', 'RegistryRefusal', 'Registry', 'OwnerTable', 'Capability',
  'AnswerState', 'SeenCheck', 'Taken', 'Refused', 'Taking', 'PaneId', 'TokenFault', 'PaneTokenStore', 'PaneInput', 'LeaseClock', 'LeaseEvent',
  'Acquired', 'TypingLease', 'Leased', 'TypedLine', 'LineRefusal', 'PanePlacement', 'PluginPaneRequest',
];

const DOC = new URL('../../docs/api/pane-tokens.md', import.meta.url);

test('./pane-tokens exports exactly the values of the contract', () => {
  assert.deepEqual(Object.keys(paneTokens).toSorted(), PANE_TOKEN_VALUES.toSorted());
});

test('./typing exports exactly the values of the contract', () => {
  assert.deepEqual(Object.keys(typing).toSorted(), TYPING_VALUES.toSorted());
});

test('the hand-written reference names every export of both subpaths', () => {
  const text = readFileSync(DOC, 'utf8');
  for (const name of [...PANE_TOKEN_VALUES, ...TYPING_VALUES, ...TYPES]) {
    assert.ok(text.includes(`\`${name}\``), `docs/api/pane-tokens.md does not name ${name}`);
  }
});

test('the owner tab-recap yields the token names tab-recap writes today, byte for byte', () => {
  const tabRecap = unwrap(owner('tab-recap'));
  const exchange = defineExchange({
    owner: tabRecap,
    name: unwrap(exchangeName('compact')),
    version: unwrap(exchangeVersion(1)),
    requestPrefix: 'compact-req-',
    request: [{ kind: 'id', grammar: 'legacy-length' }],
    answerStages: ['queued'],
    failureReasons: ['interrupted'],
    events: [],
    optIn: null,
    timing: {},
    truncatesAnswer: true,
  });
  assert.equal(unwrap(answerToken(exchange)), 'tab-recap-compact');
  assert.equal(capabilityToken(tabRecap), 'tab-recap-x');
  assert.equal(leaseToken(tabRecap), 'typing-tab-recap');
});
