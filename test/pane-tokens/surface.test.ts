import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as paneTokens from '../../src/pane-tokens.ts';
import * as typing from '../../src/typing.ts';
import { answerToken, capabilityToken, defineExchange, exchangeName, exchangeVersion, leaseToken, owner } from '../../src/pane-tokens.ts';
import { prefixOf, stagesOf, unwrap } from './support/exchanges.ts';

const PANE_TOKEN_VALUES = [
  'ANSWER_SEPARATOR', 'FAILURE_PREFIX', 'INTERRUPTED_REASON', 'LEASE_RETRY_MS', 'LEASE_TTL_MS', 'LIMITS', 'REFUSED_PREFIX', 'SeenState', 'SettingState', 'UNSUPPORTED_PREFIX',
  'answer', 'answerPrefix', 'answerStage', 'answerToken', 'answerValue', 'answerWrite', 'badIdValue', 'buildRegistry', 'capabilityToken', 'capabilityValue',
  'capabilityValueTyped', 'charCount', 'charLimit', 'defineExchange', 'err', 'eventName', 'exchangeName', 'exchangeVersion', 'failureStage',
  'fieldName', 'fieldText', 'flagText', 'idGrammarOf', 'idText', 'idTextOf', 'isFailureStage', 'leaseBlocked', 'leaseToken', 'must', 'observe', 'offeredName',
  'offeredVersion', 'ok', 'optIn', 'owner', 'ownerTable', 'parseCapability', 'parseRequest', 'refusalDetail', 'request', 'requestId', 'requestPrefix',
  'segmentIndex', 'serializeRequest', 'take', 'takeRequests', 'terminalStage', 'terminalsOf', 'timingMs', 'timingName', 'tokenName', 'tokenValue', 'toolName', 'wireNames', 'wireText',
  'withdraw',
];

const TYPING_VALUES = ['clientPaneInput', 'clientPaneTokens', 'createTypingLease', 'pluginPaneOpen', 'typeLine', 'typedLine', 'withTypingLease'];

const TYPES = [
  'Result', 'Brand', 'TokenName', 'TokenValue', 'RequestId', 'ToolName', 'ExchangeName', 'ExchangeVersion', 'Owner', 'Word', 'FieldName', 'FlagText', 'CharLimit', 'IdText',
  'WireText', 'FieldText', 'FlagValue', 'FieldValue', 'SegmentIndex', 'RequestPrefix', 'AnswerStage', 'EventName', 'OptIn', 'TimingName', 'TimingMs', 'RefusalDetail',
  'CharCount', 'OfferedName', 'OfferedVersion', 'IdGrammar', 'WordShape', 'Refusal', 'TokenMap', 'TokenSnapshot', 'TokenWrite', 'FieldSpec', 'RequestFields', 'Exchange',
  'Timing', 'Terminal', 'AnswerSplit', 'FailureStage', 'TerminalStage', 'RegistryRefusal', 'Registry', 'OwnerTable', 'Capability', 'ExchangeEntry', 'Setting', 'SettingCheck',
  'AnswerState', 'Seen', 'SeenCheck', 'SeenProbe', 'Taken', 'Refused', 'Taking', 'PaneId', 'TokenFault', 'PaneTokenStore', 'PaneInput', 'LeaseClock', 'LeaseEvent',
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
    requestPrefix: prefixOf('compact-req-'),
    request: [{ kind: 'id', grammar: 'legacy-length' }],
    answerStages: stagesOf(['queued']),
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
