import { defineExchange, exchangeName, exchangeVersion } from '../../../src/pane-tokens.ts';
import type { Exchange, Owner } from '../../../src/pane-tokens.ts';
import { eventsOf, fieldNameOf, flagTextOf, optInOf, prefixOf, stagesOf, timingOf, unwrap } from './exchanges.ts';

const COMPACT_REASONS = ['bad-id', 'not-a-lane', 'interrupted', 'no-target', 'skipped', 'busy', 'lane-busy', 'error'];

const HANDOFF_REFUSALS = [
  'not-offered', 'bad-request', 'target-elsewhere', 'not-a-lane', 'source-unavailable', 'task-ambiguous', 'source-equals-target', 'status-not-ready', 'in-flight', 'lane-busy',
  'typing-lease-busy', 'content-empty', 'ledger-empty', 'too-large',
];

const HANDOFF_FAILURES = ['transport', 'unconfirmed', 'internal-error', 'source-unreadable', 'expired', 'interrupted'];

export const publishedCompact = (who: Owner): Exchange => defineExchange({
  owner: who,
  name: unwrap(exchangeName('compact')),
  version: unwrap(exchangeVersion(1)),
  requestPrefix: prefixOf('compact-req-'),
  request: [
    { kind: 'id', grammar: 'legacy-length' },
    { kind: 'rest', name: fieldNameOf('note'), optional: true, maxChars: null },
  ],
  answerStages: stagesOf(['queued', 'running', 'done']),
  failureReasons: COMPACT_REASONS,
  events: eventsOf(['compact-queued', 'compact-running', 'compact-done', 'compact-failed']),
  optIn: optInOf('TAB_RECAP_HERDR_EVENTS'),
  timing: {},
  truncatesAnswer: true,
});

export const publishedHandoff = (who: Owner): Exchange => defineExchange({
  owner: who,
  name: unwrap(exchangeName('handoff')),
  version: unwrap(exchangeVersion(1)),
  requestPrefix: prefixOf('handoff-req-'),
  request: [
    { kind: 'id', grammar: 'token-safe' },
    { kind: 'word', name: fieldNameOf('workspace'), optional: false, shape: 'pane-part' },
    { kind: 'word', name: fieldNameOf('pane'), optional: false, shape: 'pane-part' },
    { kind: 'flag', name: fieldNameOf('refresh'), text: flagTextOf('refresh') },
  ],
  answerStages: stagesOf(['queued', 'running', 'delivered']),
  refusalReasons: HANDOFF_REFUSALS,
  unsupportedReasons: ['no-plan'],
  failureReasons: HANDOFF_FAILURES,
  events: eventsOf(['handoff-queued', 'handoff-running', 'handoff-delivered', 'handoff-failed']),
  optIn: optInOf('TAB_RECAP_HANDOFF_REQUESTS'),
  timing: timingOf({ 'deadline-ms': 200_000 }),
  truncatesAnswer: false,
});
