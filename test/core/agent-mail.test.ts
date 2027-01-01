import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AGENT_MAIL_SCHEMA_VERSION,
  AgentMailErrorKind,
  AgentMailStatus,
  CORE_AGENT_DOC_PREFIX,
  CORE_DOC_MAX_NAME_LENGTH,
  CoreAgentMail,
  CoreDocs,
  MailState,
  agentMailDocNames,
  duration,
  isCoreAgentDocName,
  isErr,
  isOk,
  isValidCoreDocName,
  must,
  parseCount,
  parseNonEmptyText,
  unknown,
} from '../../src/core.ts';
import type {
  BindingsDoc,
  CallerIdentity,
  CoreDocStore,
  CoreEventFeed,
  DirectoryDoc,
  HcCoreFeed,
  HcDocConflict,
  HcDocOptions,
  HcDocVersion,
  HcDocument,
  HcJsonValue,
  MailboxDoc,
  Unknown,
} from '../../src/core.ts';
import { computeRetiredReceivedId } from '../../src/core/agent-mail-validation.ts';
import { AsyncQueue } from '../../src/core/kernel.ts';
import { FakeFault } from '../../src/core/test-kit/fake-core.ts';
import { setupTest } from '../../src/core/test-kit/setup-test.ts';

interface StoredEntry {
  value: HcJsonValue;
  version: number;
}

class MemoryDocStore implements CoreDocStore {
  readonly docs = new Map<string, StoredEntry>();
  failNextConflicts = new Map<string, number>();
  failOnceOnSet = new Map<string, Unknown>();
  getFault?: Unknown;
  setFault?: Unknown;

  async get(name: string, _options?: HcDocOptions): Promise<HcDocument | Unknown> {
    if (this.getFault !== undefined) {
      return this.getFault;
    }
    assertValidDocName(name);
    const found = this.docs.get(name);
    if (found === undefined) {
      return { kind: 'answer', version: must(parseCount(0)), value: null };
    }
    return {
      kind: 'answer',
      version: must(parseCount(found.version)),
      value: structuredClone(found.value),
    };
  }

  async set(name: string, value: HcJsonValue, version: number, _options?: HcDocOptions): Promise<HcDocVersion | HcDocConflict | Unknown> {
    if (this.setFault !== undefined) {
      return this.setFault;
    }
    const once = this.failOnceOnSet.get(name);
    if (once !== undefined) {
      this.failOnceOnSet.delete(name);
      return once;
    }
    assertValidDocName(name);
    const remainingConflicts = this.failNextConflicts.get(name) ?? 0;
    if (remainingConflicts > 0) {
      this.failNextConflicts.set(name, remainingConflicts - 1);
      return { kind: 'conflict', detail: 'conflict: injected' };
    }
    const current = this.docs.get(name);
    const currentVersion = current?.version ?? 0;
    if (version !== currentVersion) {
      return { kind: 'conflict', detail: 'conflict: version moved' };
    }
    const nextVersion = currentVersion + 1;
    this.docs.set(name, { value: structuredClone(value), version: nextVersion });
    return { kind: 'answer', version: must(parseCount(nextVersion)) };
  }
}

function assertValidDocName(name: string): void {
  assert.ok(name.length <= CORE_DOC_MAX_NAME_LENGTH, `doc name too long (${name.length}): ${name}`);
  assert.match(name, /^[a-z0-9][a-z0-9._-]*$/);
  assert.doesNotMatch(name, /^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/);
}

function createClock(start = 1_700_000_000_000): { readonly now: () => number; advance(ms: number): void } {
  let value = start;
  return {
    now: () => value,
    advance: (ms: number) => { value += ms; },
  };
}

function createMail(store: CoreDocStore, extra: Partial<ConstructorParameters<typeof CoreAgentMail>[0]> = {}): CoreAgentMail {
  return new CoreAgentMail({
    docs: store,
    workspace: 'team-alpha',
    casRetryBaseMs: 0,
    casRetryCapMs: 0,
    random: () => 0.5,
    sleep: async () => undefined,
    ...extra,
  });
}

test('compact Core doc names enforce exact Core 0.1.23 rules and narrow agent-doc matching', () => {
  assert.equal(CORE_AGENT_DOC_PREFIX, 'a.');
  assert.equal(CORE_DOC_MAX_NAME_LENGTH, 32);

  for (const valid of ['t0', 't01', 't20a', 'tango', 'a'.repeat(32)]) {
    assert.equal(isValidCoreDocName(valid), true, `expected valid: ${valid}`);
  }
  for (const invalid of ['t1b', 't3wg', 't7', 't403', 'a'.repeat(33), 'A.upper', '.leading', 'has/slash', '']) {
    assert.equal(isValidCoreDocName(invalid), false, `expected invalid: ${invalid}`);
  }

  const names = must(agentMailDocNames('team-alpha'));
  assertValidDocName(names.directory);
  assertValidDocName(names.bindings);
  assert.equal(names.directory.length, 14);
  assert.equal(names.bindings.length, 14);

  const sampleAddr = 'ag_0123456789abcdef';
  const mailboxDoc = names.mailbox(sampleAddr);
  assertValidDocName(mailboxDoc);
  assert.equal(mailboxDoc.length, 29);

  assert.equal(isCoreAgentDocName(names.directory), true);
  assert.equal(isCoreAgentDocName(names.bindings), true);
  assert.equal(isCoreAgentDocName(mailboxDoc), true);

  for (const unrelated of ['a.notes', 'a.status', 'a.12345678.other', 'a.12345678.m.short', 'a.12345678.m.GGGGGGGGGGGGGGGG', 'a.12345678.dir.extra']) {
    assert.equal(isCoreAgentDocName(unrelated), false, `expected non-agent doc: ${unrelated}`);
  }

  assert.throws(() => names.mailbox('ag_nothexzzzzzzzz'));
  assert.ok(isErr(agentMailDocNames('Invalid.Workspace')));
});

test('enrollment requires trusted host metadata, rejects bindingToken and weak secrets, and hides secrets from public directory', async () => {
  const store = new MemoryDocStore();
  const clock = createClock();
  for (const badSecret of ['', '   ', ' lead', 'trail ', 'bad\nsecret']) {
    assert.throws(() => createMail(store, { hashSecret: badSecret }));
  }

  const mail = createMail(store, { now: clock.now, hashSecret: 'test-hmac-secret' });

  const missing = await mail.enroll({ caller: { scope: 'scope-one' } });
  assert.ok(isErr(missing));
  assert.equal(missing.error.kind, AgentMailErrorKind.BindingRequired);

  const addressOnly = await mail.enroll({ caller: { scope: 'scope-one', address: 'ag_0123456789abcdef' } });
  assert.ok(isErr(addressOnly));
  assert.equal(addressOnly.error.kind, AgentMailErrorKind.BindingRequired);

  const runtimeToken = await mail.enroll({
    caller: { scope: 'scope-one', sessionKey: 'sess-ok', bindingToken: 'tok-forbidden' } as unknown as CallerIdentity,
  });
  assert.ok(isErr(runtimeToken));
  assert.equal(runtimeToken.error.kind, AgentMailErrorKind.InvalidInput);

  const emptyRuntimeToken = await mail.enroll({
    caller: { scope: 'scope-one', sessionKey: 'sess-ok', bindingToken: '' } as unknown as CallerIdentity,
  });
  assert.ok(isErr(emptyRuntimeToken));
  assert.equal(emptyRuntimeToken.error.kind, AgentMailErrorKind.InvalidInput);

  for (const badSession of ['', '   ', ' lead', 'trail ', 'has\nnewline']) {
    const badRes = await mail.enroll({ caller: { scope: 'scope-one', sessionKey: badSession } });
    assert.ok(isErr(badRes));
    assert.equal(badRes.error.kind, AgentMailErrorKind.InvalidInput);
    const badHandle = await mail.enroll({ caller: { scope: 'scope-one', bindingHandle: badSession } });
    assert.ok(isErr(badHandle));
    assert.equal(badHandle.error.kind, AgentMailErrorKind.InvalidInput);
  }

  const rawSession = 'raw-thread-secret-id-001';
  const rawHandle = 'raw-launch-handle-002';
  const enrolledA = await mail.enroll({ caller: { scope: 'scope-one', sessionKey: rawSession }, label: 'Lead A' });
  assert.ok(isOk(enrolledA));
  assert.equal(enrolledA.value.resumed, false);
  assert.equal(enrolledA.value.generation, 1);
  assert.equal(enrolledA.value.pendingCount, 0);
  assert.equal('bindingToken' in enrolledA.value, false);
  assertValidDocName(mail.docNames.mailbox(enrolledA.value.address));

  const enrolledOtherScope = await mail.enroll({ caller: { scope: 'scope-two', sessionKey: rawSession } });
  const enrolledHandle = await mail.enroll({ caller: { scope: 'scope-one', bindingHandle: rawSession } });
  const enrolledHandle2 = await mail.enroll({ caller: { scope: 'scope-one', bindingHandle: rawHandle } });
  assert.ok(isOk(enrolledOtherScope) && isOk(enrolledHandle) && isOk(enrolledHandle2));
  assert.notEqual(enrolledOtherScope.value.address, enrolledA.value.address);
  assert.notEqual(enrolledHandle.value.address, enrolledA.value.address);
  assert.notEqual(enrolledHandle2.value.address, enrolledHandle.value.address);

  const rawDir = JSON.stringify(store.docs.get(mail.docNames.directory)?.value);
  assert.ok(!rawDir.includes(rawSession));
  assert.ok(!rawDir.includes(rawHandle));
  assert.ok(!rawDir.includes('scope-one'));
  assert.ok(!rawDir.includes('scope-two'));
  assert.ok(!rawDir.includes('sessionKeyHash'));
  assert.ok(!rawDir.includes('tokenHash'));

  const rawBindings = JSON.stringify(store.docs.get(mail.docNames.bindings)?.value);
  assert.ok(!rawBindings.includes(rawSession));
  assert.ok(!rawBindings.includes(rawHandle));
  assert.ok(!rawBindings.includes('test-hmac-secret'));
  assert.ok(!rawBindings.includes('tokenHash'));

  const noSecretMail = createMail(new MemoryDocStore(), { now: clock.now });
  const plainEnrolled = must(await noSecretMail.enroll({ caller: { scope: 'scope-plain', bindingHandle: 'handle-plain' } }));
  assert.equal(plainEnrolled.generation, 1);
});

test('resume preserves mail, fork detaches old sessionKey and isolates mail, expiry and revocation block access', async () => {
  const store = new MemoryDocStore();
  const clock = createClock();
  const mail = createMail(store, { now: clock.now, defaultTtlMs: 1_000, maxTtlMs: 10_000 });

  const alice = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'alice' }, label: 'Alice' }));
  must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'bob' }, label: 'Bob' }));

  must(await mail.send({
    caller: { scope: 'team', sessionKey: 'bob' },
    to: alice.address,
    messageId: 'm1',
    kind: 'status',
    body: 'hello alice',
  }));

  const released = must(await mail.release({ caller: { scope: 'team', sessionKey: 'alice' } }));
  assert.equal(released.status, AgentMailStatus.Expired);
  assert.equal(released.revoked, false);

  const sendExpired = await mail.send({
    caller: { scope: 'team', sessionKey: 'bob' },
    to: alice.address,
    messageId: 'm2',
    kind: 'status',
    body: 'should fail',
  });
  assert.ok(isErr(sendExpired));
  assert.equal(sendExpired.error.kind, AgentMailErrorKind.RecipientExpired);

  const readExpired = await mail.readInbox({ caller: { scope: 'team', sessionKey: 'alice' } });
  assert.ok(isErr(readExpired));
  assert.equal(readExpired.error.kind, AgentMailErrorKind.BindingExpired);

  const renewExpired = await mail.renew({ caller: { scope: 'team', sessionKey: 'alice' } });
  assert.ok(isErr(renewExpired));
  assert.equal(renewExpired.error.kind, AgentMailErrorKind.BindingExpired);

  clock.advance(500);
  const resumed = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'alice' } }));
  assert.equal(resumed.address, alice.address);
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.pendingCount, 1);

  const renewed = must(await mail.renew({ caller: { scope: 'team', sessionKey: 'alice' }, ttlMs: 5_000 }));
  assert.equal(renewed.expiresAtMs, clock.now() + 5_000);

  const forked = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'alice' }, fork: true }));
  assert.notEqual(forked.address, alice.address);
  assert.equal(forked.generation, 1);
  assert.equal(forked.resumed, false);
  assert.equal(forked.pendingCount, 0);

  const bindingsDoc = store.docs.get(mail.docNames.bindings)?.value as unknown as BindingsDoc;
  assert.equal(bindingsDoc.byAddress[alice.address]?.sessionKeyHash, undefined);
  assert.equal(bindingsDoc.byAddress[forked.address]?.forkedFrom, alice.address);

  const forkedInbox = must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'alice' } }));
  assert.equal(forkedInbox.address, forked.address);
  assert.equal(forkedInbox.messages.length, 0);

  const oldMailbox = store.docs.get(mail.docNames.mailbox(alice.address))?.value as unknown as MailboxDoc;
  assert.equal(oldMailbox.messages.length, 1);

  const revoked = must(await mail.release({ caller: { scope: 'team', sessionKey: 'alice' }, revoke: true }));
  assert.equal(revoked.revoked, true);
  const afterRevoke = await mail.enroll({ caller: { scope: 'team', sessionKey: 'alice' } });
  assert.ok(isErr(afterRevoke));
  assert.equal(afterRevoke.error.kind, AgentMailErrorKind.BindingRevoked);
});

test('coordinator-only aliases, pinned alias retry, scope enforcement, and safe state-aware receipt lookup', async () => {
  const store = new MemoryDocStore();
  const clock = createClock();
  const mail = createMail(store, { now: clock.now, maxMessages: 1, maxReceipts: 10 });

  const a1 = must(await mail.enroll({ caller: { scope: 'team-a', sessionKey: 'a1' } }));
  const a2 = must(await mail.enroll({ caller: { scope: 'team-a', sessionKey: 'a2' } }));
  const b1 = must(await mail.enroll({ caller: { scope: 'team-b', sessionKey: 'b1' } }));

  assert.equal((await mail.setAlias({ alias: '@lead', address: a1.address, coordinatorAuthorized: false })).kind, 'err');
  assert.equal((await mail.removeAlias({ alias: '@lead', coordinatorAuthorized: false })).kind, 'err');

  const stale = await mail.setAlias({ alias: '@lead', address: a1.address, generation: 99, coordinatorAuthorized: true });
  assert.ok(isErr(stale));
  assert.equal(stale.error.kind, AgentMailErrorKind.StaleBinding);

  must(await mail.setAlias({ alias: '@lead', address: a1.address, coordinatorAuthorized: true }));
  store.failOnceOnSet.set(mail.docNames.mailbox(a1.address), unknown({ why: 'timeout', after: duration(10) }));
  const firstAttempt = await mail.send({
    caller: { scope: 'team-a', sessionKey: 'a2' },
    to: '@lead',
    messageId: 'pinned-1',
    kind: 'question',
    body: 'secret-body-for-a1',
  });
  assert.ok(isErr(firstAttempt));

  must(await mail.setAlias({ alias: '@lead', address: a2.address, coordinatorAuthorized: true }));
  const retry = must(await mail.send({
    caller: { scope: 'team-a', sessionKey: 'a2' },
    to: '@lead',
    messageId: 'pinned-1',
    kind: 'question',
    body: 'secret-body-for-a1',
  }));
  assert.equal(retry.toAddress, a1.address);
  assert.equal(retry.duplicate, false);
  assert.equal(must(await mail.readInbox({ caller: { scope: 'team-a', sessionKey: 'a2' } })).messages.length, 0);

  const retryDup = must(await mail.send({
    caller: { scope: 'team-a', sessionKey: 'a2' },
    to: '@lead',
    messageId: 'pinned-1',
    kind: 'question',
    body: 'secret-body-for-a1',
  }));
  assert.equal(retryDup.toAddress, a1.address);
  assert.equal(retryDup.duplicate, true);

  must(await mail.ack({ caller: { scope: 'team-a', sessionKey: 'a1' }, cursors: [1] }));
  must(await mail.send({
    caller: { scope: 'team-a', sessionKey: 'a2' },
    to: a1.address,
    messageId: 'evict-trigger',
    kind: 'note',
    body: 'newer',
  }));
  const senderCheck = must(await mail.discover({
    caller: { scope: 'team-a', sessionKey: 'a2' },
    checkReceipt: { recipient: a1.address, messageId: 'pinned-1' },
  }));
  assert.equal(senderCheck.receipt?.state, MailState.Acknowledged);
  assert.equal(senderCheck.receipt?.messageId, 'pinned-1');
  assert.equal('body' in (senderCheck.receipt ?? {}), false);
  assert.equal('payloadHash' in (senderCheck.receipt ?? {}), false);

  const crossDenied = await mail.send({
    caller: { scope: 'team-a', sessionKey: 'a1' },
    to: b1.address,
    messageId: 'cross-1',
    kind: 'note',
    body: 'blocked',
  });
  assert.ok(isErr(crossDenied));
  assert.equal(crossDenied.error.kind, AgentMailErrorKind.ScopeForbidden);

  must(await mail.send({
    caller: { scope: 'team-a', sessionKey: 'a1' },
    to: b1.address,
    messageId: 'cross-1',
    kind: 'note',
    body: 'allowed',
    allowedScopes: ['team-a', 'team-b'],
  }));

  const crossReceiptDenied = await mail.discover({
    caller: { scope: 'team-a', sessionKey: 'a1' },
    checkReceipt: { recipient: b1.address, messageId: 'cross-1' },
  });
  assert.ok(isErr(crossReceiptDenied));
  assert.equal(crossReceiptDenied.error.kind, AgentMailErrorKind.ScopeForbidden);

  const crossReceiptAllowed = must(await mail.discover({
    caller: { scope: 'team-a', sessionKey: 'a1' },
    allowedScopes: ['team-a', 'team-b'],
    checkReceipt: { recipient: b1.address, messageId: 'cross-1' },
  }));
  assert.equal(crossReceiptAllowed.receipt?.state, MailState.Stored);

  const anonReceipt = await mail.discover({ checkReceipt: { recipient: b1.address, messageId: 'cross-1' } });
  assert.ok(isErr(anonReceipt));
  assert.equal(anonReceipt.error.kind, AgentMailErrorKind.BindingRequired);

  const anonDir = await mail.discover({ allowedScopes: ['team-a'] });
  assert.ok(isErr(anonDir));
  assert.equal(anonDir.error.kind, AgentMailErrorKind.BindingRequired);

  const unscopedDir = must(await mail.discover());
  assert.equal(unscopedDir.pendingCount, undefined);
  assert.equal(unscopedDir.agents.length, 3);

  const scopedActiveDir = must(await mail.discover({
    caller: { scope: 'team-a', sessionKey: 'a1' },
    allowedScopes: ['team-a'],
  }));
  assert.equal(scopedActiveDir.agents.length, 2);
  assert.equal(scopedActiveDir.pendingCount, 1);

  const unenrolledScoped = await mail.discover({
    caller: { scope: 'team-a', sessionKey: 'nobody' },
    allowedScopes: ['team-a'],
  });
  assert.ok(isErr(unenrolledScoped));
  assert.equal(unenrolledScoped.error.kind, AgentMailErrorKind.Unauthorized);

  must(await mail.release({ caller: { scope: 'team-a', sessionKey: 'a2' } }));
  const expiredScoped = await mail.discover({
    caller: { scope: 'team-a', sessionKey: 'a2' },
    allowedScopes: ['team-a'],
  });
  assert.ok(isErr(expiredScoped));
  assert.equal(expiredScoped.error.kind, AgentMailErrorKind.BindingExpired);

  must(await mail.release({ caller: { scope: 'team-a', sessionKey: 'a2' }, revoke: true }));
  const revokedScoped = await mail.discover({
    caller: { scope: 'team-a', sessionKey: 'a2' },
    allowedScopes: ['team-a'],
  });
  assert.ok(isErr(revokedScoped));
  assert.equal(revokedScoped.error.kind, AgentMailErrorKind.BindingRevoked);

  assert.equal(must(await mail.removeAlias({ alias: '@lead', coordinatorAuthorized: true })).removed, true);
  assert.equal(must(await mail.removeAlias({ alias: '@lead', coordinatorAuthorized: true })).removed, false);
});

test('scoped replyTo matching, unambiguous ack, and monotonicity', async () => {
  const store = new MemoryDocStore();
  const clock = createClock();
  const mail = createMail(store, { now: clock.now });

  const alice = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'alice' } }));
  const bob = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'bob' } }));
  const carol = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'carol' } }));

  must(await mail.send({ caller: { scope: 'team', sessionKey: 'bob' }, to: alice.address, messageId: '1', kind: 'request', body: 'from bob' }));
  must(await mail.send({ caller: { scope: 'team', sessionKey: 'carol' }, to: alice.address, messageId: '1', kind: 'request', body: 'from carol' }));

  clock.advance(10);
  const reply = must(await mail.send({
    caller: { scope: 'team', sessionKey: 'alice' },
    to: carol.address,
    messageId: 'rep-carol',
    kind: 'reply',
    body: 'to carol',
    replyTo: '1',
  }));
  assert.equal(reply.replyMarked, true);

  const aliceInbox = must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'alice' } }));
  assert.equal(aliceInbox.messages[0]?.fromAddress, bob.address);
  assert.equal(aliceInbox.messages[0]?.state, MailState.Stored);
  assert.equal(aliceInbox.messages[1]?.fromAddress, carol.address);
  assert.equal(aliceInbox.messages[1]?.state, MailState.Answered);

  const ambiguous = await mail.ack({ caller: { scope: 'team', sessionKey: 'alice' }, messageIds: ['1'] });
  assert.ok(isErr(ambiguous));
  assert.equal(ambiguous.error.kind, AgentMailErrorKind.AmbiguousMessageId);

  const invalidBareId = await mail.ack({ caller: { scope: 'team', sessionKey: 'alice' }, messageIds: [''] });
  assert.ok(isErr(invalidBareId));
  assert.equal(invalidBareId.error.kind, AgentMailErrorKind.InvalidInput);

  const ackBob = must(await mail.ack({
    caller: { scope: 'team', sessionKey: 'alice' },
    scopedMessages: [{ fromAddress: bob.address, messageId: '1' }],
  }));
  assert.equal(ackBob.acknowledgedCount, 1);
  assert.equal(ackBob.pendingCount, 0);

  const ackCarolCursor = must(await mail.ack({ caller: { scope: 'team', sessionKey: 'alice' }, cursors: [2] }));
  assert.equal(ackCarolCursor.acknowledgedCount, 0);
  assert.equal(ackCarolCursor.alreadyAcknowledgedCount, 1);
  assert.equal(ackCarolCursor.nextCursor, 2);

  const aliceAfter = must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'alice' } }));
  assert.equal(aliceAfter.messages[0]?.state, MailState.Acknowledged);
  assert.equal(aliceAfter.messages[1]?.state, MailState.Answered);
});

test('send enforces idempotency_conflict and body limit', async () => {
  const store = new MemoryDocStore();
  const mail = createMail(store, { maxBodyBytes: 32 });
  must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'alice' } }));
  const bob = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'bob' } }));

  const tooBig = await mail.send({
    caller: { scope: 'team', sessionKey: 'alice' },
    to: bob.address,
    messageId: 'big-1',
    kind: 'note',
    body: 'é'.repeat(20),
  });
  assert.ok(isErr(tooBig));
  assert.equal(tooBig.error.kind, AgentMailErrorKind.BodyTooLarge);

  const first = must(await mail.send({
    caller: { scope: 'team', sessionKey: 'alice' },
    to: bob.address,
    messageId: 'req-1',
    kind: 'request',
    body: 'status?',
  }));
  assert.equal(first.duplicate, false);

  const conflict = await mail.send({
    caller: { scope: 'team', sessionKey: 'alice' },
    to: bob.address,
    messageId: 'req-1',
    kind: 'request',
    body: 'tampered',
  });
  assert.ok(isErr(conflict));
  assert.equal(conflict.error.kind, AgentMailErrorKind.IdempotencyConflict);
});

test('readInbox resume cursor pagination never skips messages across pages and new arrivals', async () => {
  const store = new MemoryDocStore();
  const mail = createMail(store);
  must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'src' } }));
  const dst = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'dst' } }));

  for (const id of ['p1', 'p2', 'p3']) {
    must(await mail.send({ caller: { scope: 'team', sessionKey: 'src' }, to: dst.address, messageId: id, kind: 'note', body: id }));
  }

  const page1 = must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'dst' }, limit: 1 }));
  assert.deepEqual(page1.messages.map((m) => m.messageId), ['p1']);
  assert.equal(page1.nextCursor, 1);
  assert.equal(page1.truncated, true);

  const page2 = must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'dst' }, since: page1.nextCursor, limit: 1 }));
  assert.deepEqual(page2.messages.map((m) => m.messageId), ['p2']);
  assert.equal(page2.nextCursor, 2);
  assert.equal(page2.truncated, true);

  const page3 = must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'dst' }, since: page2.nextCursor, limit: 1 }));
  assert.deepEqual(page3.messages.map((m) => m.messageId), ['p3']);
  assert.equal(page3.nextCursor, 3);
  assert.equal(page3.truncated, false);

  const page4 = must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'dst' }, since: page3.nextCursor, limit: 1 }));
  assert.deepEqual(page4.messages, []);
  assert.equal(page4.nextCursor, 3);

  must(await mail.send({ caller: { scope: 'team', sessionKey: 'src' }, to: dst.address, messageId: 'p4', kind: 'note', body: 'p4' }));
  const page5 = must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'dst' }, since: page4.nextCursor, limit: 1 }));
  assert.deepEqual(page5.messages.map((m) => m.messageId), ['p4']);
  assert.equal(page5.nextCursor, 4);
});

test('CAS retries preserve concurrent sends and exhaustion returns conflict_exhausted', async () => {
  const store = new MemoryDocStore();
  const mail = createMail(store, { maxCasRetries: 4 });
  must(await mail.enroll({ caller: { scope: 'team', sessionKey: 's1' } }));
  must(await mail.enroll({ caller: { scope: 'team', sessionKey: 's2' } }));
  const target = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'dst' } }));

  store.failNextConflicts.set(mail.docNames.mailbox(target.address), 2);
  const [r1, r2] = await Promise.all([
    mail.send({ caller: { scope: 'team', sessionKey: 's1' }, to: target.address, messageId: 'c1', kind: 'note', body: 'one' }),
    mail.send({ caller: { scope: 'team', sessionKey: 's2' }, to: target.address, messageId: 'c2', kind: 'note', body: 'two' }),
  ]);
  assert.ok(isOk(r1) && isOk(r2));
  assert.notEqual(r1.value.cursor, r2.value.cursor);
  assert.equal(must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'dst' } })).messages.length, 2);

  store.failNextConflicts.set(mail.docNames.mailbox(target.address), 10);
  const exhausted = await mail.send({
    caller: { scope: 'team', sessionKey: 's1' },
    to: target.address,
    messageId: 'c3',
    kind: 'note',
    body: 'three',
  });
  assert.ok(isErr(exhausted));
  assert.equal(exhausted.error.kind, AgentMailErrorKind.ConflictExhausted);
});

test('bounded eviction drops only acked mail, keeps monotonic cursors, and refuses unread overflow with mailbox_full', async () => {
  const store = new MemoryDocStore();
  const mail = createMail(store, { maxMessages: 2, maxReceipts: 3, maxMailboxBytes: 4_096 });
  must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'src' } }));
  const dst = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'dst' } }));

  must(await mail.send({ caller: { scope: 'team', sessionKey: 'src' }, to: dst.address, messageId: 'u1', kind: 'note', body: 'first' }));
  must(await mail.send({ caller: { scope: 'team', sessionKey: 'src' }, to: dst.address, messageId: 'u2', kind: 'note', body: 'second' }));

  const overflow = await mail.send({
    caller: { scope: 'team', sessionKey: 'src' },
    to: dst.address,
    messageId: 'u3',
    kind: 'note',
    body: 'third-message',
  });
  assert.ok(isErr(overflow));
  assert.equal(overflow.error.kind, AgentMailErrorKind.MailboxFull);

  must(await mail.ack({ caller: { scope: 'team', sessionKey: 'dst' }, upToCursor: 1 }));
  const third = must(await mail.send({
    caller: { scope: 'team', sessionKey: 'src' },
    to: dst.address,
    messageId: 'u3',
    kind: 'note',
    body: 'third-message',
  }));
  assert.equal(third.cursor, 3);

  const inbox = must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'dst' }, since: 0 }));
  assert.deepEqual(inbox.messages.map((m) => m.messageId), ['u2', 'u3']);
  assert.equal(inbox.nextCursor, 3);
  assert.equal(inbox.oldestRetainedCursor, 2);
  assert.equal(inbox.droppedAckedCount, 1);
  assert.equal(inbox.pendingCount, 2);
});

test('mixed schema versions and unsupported backend faults fail cleanly without overwriting', async () => {
  const store = new MemoryDocStore();
  const mail = createMail(store);
  const futureDir: DirectoryDoc = { schemaVersion: AGENT_MAIL_SCHEMA_VERSION + 1, workspace: 'team-alpha', agents: {}, aliases: {} };
  store.docs.set(mail.docNames.directory, { value: futureDir as unknown as HcJsonValue, version: 3 });

  const incompatible = await mail.discover();
  assert.ok(isErr(incompatible));
  assert.equal(incompatible.error.kind, AgentMailErrorKind.IncompatibleSchema);
  assert.equal(store.docs.get(mail.docNames.directory)?.version, 3);

  store.docs.set(mail.docNames.directory, {
    value: { schemaVersion: AGENT_MAIL_SCHEMA_VERSION, workspace: 'other-workspace', agents: {}, aliases: {} } as unknown as HcJsonValue,
    version: 4,
  });
  const mismatch = await mail.discover();
  assert.ok(isErr(mismatch));
  assert.equal(mismatch.error.kind, AgentMailErrorKind.CorruptState);

  store.getFault = unknown({ why: 'failed', code: -32601, reason: 'method_not_found', detail: 'no doc.get' });
  const unsupported = await mail.discover();
  assert.ok(isErr(unsupported));
  assert.equal(unsupported.error.kind, AgentMailErrorKind.UnsupportedBackend);
});

test('waitForInbox wakes on matching doc event, ignores heartbeats, and falls back to polling when events end', async () => {
  const store = new MemoryDocStore();
  const queue = new AsyncQueue<HcCoreFeed>();
  let closed = false;
  let watchedDocs: readonly string[] = [];
  const feed: CoreEventFeed = {
    feed: queue,
    start: () => undefined,
    close: async () => { closed = true; queue.end(); },
  };
  const mail = createMail(store, {
    events: (filters) => {
      watchedDocs = filters.docs ?? [];
      return feed;
    },
  });
  must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'src' } }));
  const dst = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'dst' } }));
  const mailboxDoc = mail.docNames.mailbox(dst.address);

  const waitPromise = mail.waitForInbox({ caller: { scope: 'team', sessionKey: 'dst' }, timeoutMs: 2_000, pollIntervalMs: 50 });
  await new Promise((resolve) => { setTimeout(resolve, 10); });
  queue.push({ kind: 'heartbeat', seq: must(parseCount(1)) });
  await mail.send({ caller: { scope: 'team', sessionKey: 'src' }, to: dst.address, messageId: 'ev-1', kind: 'ping', body: 'wake' });
  queue.push({
    kind: 'event',
    seq: must(parseCount(2)),
    terminal: null,
    type: must(parseNonEmptyText('doc')),
    data: { name: mailboxDoc, version: 1 } as unknown as object,
  } as unknown as HcCoreFeed);

  const woken = must(await waitPromise);
  assert.deepEqual(watchedDocs, [mailboxDoc]);
  assert.equal(woken.usedEvents, true);
  assert.equal(woken.timedOut, false);
  assert.equal(woken.aborted, false);
  assert.equal(woken.messages[0]?.messageId, 'ev-1');
  assert.equal(closed, true);

  const fallbackMail = new CoreAgentMail({
    docs: store,
    workspace: 'team-alpha',
    events: () => ({
      feed: {
        async *[Symbol.asyncIterator]() {
          return;
        },
      },
      start: () => undefined,
      close: async () => undefined,
    }),
  });
  const pollWait = fallbackMail.waitForInbox({
    caller: { scope: 'team', sessionKey: 'dst' },
    since: 1,
    timeoutMs: 1_000,
    pollIntervalMs: 15,
  });
  setTimeout(() => {
    void fallbackMail.send({ caller: { scope: 'team', sessionKey: 'src' }, to: dst.address, messageId: 'poll-1', kind: 'ping', body: 'polled' });
  }, 25);
  const polled = must(await pollWait);
  assert.equal(polled.usedEvents, false);
  assert.equal(polled.timedOut, false);
  assert.equal(polled.messages[0]?.messageId, 'poll-1');

  const ac = new AbortController();
  setTimeout(() => { ac.abort(); }, 15);
  const aborted = must(await new CoreAgentMail({ docs: store, workspace: 'team-alpha' }).waitForInbox({
    caller: { scope: 'team', sessionKey: 'dst' },
    since: 2,
    timeoutMs: 2_000,
    pollIntervalMs: 500,
    signal: ac.signal,
  }));
  assert.equal(aborted.aborted, true);
  assert.equal(aborted.timedOut, false);
});

test('CoreDocs satisfies CoreDocStore directly over FakeHcCore socket and detects unsupported RPC faults', async (t) => {
  const { core, link } = await setupTest(t);
  const docs: CoreDocStore = new CoreDocs(link());
  const savedDocs = new Map<string, { value: unknown; version: number }>();

  core.on('doc.get', (params) => {
    const name = String(params.name);
    assertValidDocName(name);
    const entry = savedDocs.get(name);
    return entry === undefined ? { value: null, version: 0 } : entry;
  });
  core.on('doc.set', (params) => {
    const name = String(params.name);
    assertValidDocName(name);
    const current = savedDocs.get(name)?.version ?? 0;
    if (params.version !== current) {
      throw new FakeFault(-32000, 'conflict', 'version moved');
    }
    const next = current + 1;
    savedDocs.set(name, { value: params.value, version: next });
    return { version: next };
  });

  const mail = new CoreAgentMail({ docs, workspace: 'socket-ws' });
  const a = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 's-a' } }));
  const b = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 's-b' } }));
  must(await mail.send({ caller: { scope: 'team', sessionKey: 's-a' }, to: b.address, messageId: 'sock-1', kind: 'ping', body: 'hi' }));
  const inbox = must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 's-b' } }));
  assert.equal(inbox.messages.length, 1);
  assert.equal(inbox.messages[0]?.fromAddress, a.address);

  core.on('doc.get', () => { throw new FakeFault(-32601, 'method_not_found', 'unknown method doc.get'); });
  const unsupported = await mail.discover();
  assert.ok(isErr(unsupported));
  assert.equal(unsupported.error.kind, AgentMailErrorKind.UnsupportedBackend);
});

test('a full mailbox snapshot cannot undo a concurrent delivery when sender finalization is interrupted', async () => {
  const store = new MemoryDocStore();
  const mail = createMail(store, { maxMessages: 1 });
  const caller = { scope: 'team', sessionKey: 'sender' };
  const reader = { scope: 'team', sessionKey: 'reader' };
  const a = must(await mail.enroll({ caller }));
  const b = must(await mail.enroll({ caller: reader }));
  const c = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'other' } }));
  must(await mail.setAlias({ alias: '@team', address: b.address, coordinatorAuthorized: true }));
  const input = { caller, to: '@team', messageId: 'same', kind: 'note', body: 'deliver once' };
  must(await mail.send({ ...input, messageId: 'fill' }));

  const get = store.get.bind(store);
  const set = store.set.bind(store);
  store.get = async (name, options) => {
    const snapshot = await get(name, options);
    if (name === mail.docNames.mailbox(b.address)) {
      store.get = get;
      must(await mail.ack({ caller: reader, cursors: [1] }));
      store.set = async (key, value, version, opts) => {
        if (key === mail.docNames.mailbox(a.address) &&
          (value as unknown as MailboxDoc).sentReceipts.some((r) => r.messageId === input.messageId && r.cursor !== undefined)) {
          store.set = set;
          return unknown({ why: 'timeout', after: duration(5) });
        }
        return set(key, value, version, opts);
      };
      const overlapping = await mail.send(input);
      assert.ok(isErr(overlapping) && overlapping.error.kind === AgentMailErrorKind.BackendError);
    }
    return snapshot;
  };

  const failed = await mail.send(input);
  assert.ok(isErr(failed) && failed.error.kind === AgentMailErrorKind.MailboxFull);
  must(await mail.setAlias({ alias: '@team', address: c.address, coordinatorAuthorized: true }));
  const retry = must(await mail.send(input));
  assert.equal(retry.toAddress, b.address);
  assert.equal(retry.duplicate, true);
  assert.equal(store.docs.has(mail.docNames.mailbox(c.address)), false);
});

test('sentReceipts free capacity on mailbox_full, never redeliver evicted finalized sends, and enforce scope/recipient policy on retry', async () => {
  const store = new MemoryDocStore();
  const mail = createMail(store, { maxMessages: 1, maxReceipts: 2 });
  const a = must(await mail.enroll({ caller: { scope: 'scope-a', sessionKey: 'a' } }));
  const b = must(await mail.enroll({ caller: { scope: 'scope-a', sessionKey: 'b' } }));
  const c = must(await mail.enroll({ caller: { scope: 'scope-a', sessionKey: 'c' } }));
  const d = must(await mail.enroll({ caller: { scope: 'scope-d', sessionKey: 'd' } }));

  const first = must(await mail.send({ caller: { scope: 'scope-a', sessionKey: 'a' }, to: b.address, messageId: 'first', kind: 'note', body: 'one' }));
  assert.equal(first.cursor, 1);

  const full1 = await mail.send({ caller: { scope: 'scope-a', sessionKey: 'a' }, to: b.address, messageId: 'full-1', kind: 'note', body: 'blocked-1' });
  const full2 = await mail.send({ caller: { scope: 'scope-a', sessionKey: 'a' }, to: b.address, messageId: 'full-2', kind: 'note', body: 'blocked-2' });
  assert.ok(isErr(full1) && full1.error.kind === AgentMailErrorKind.MailboxFull);
  assert.ok(isErr(full2) && full2.error.kind === AgentMailErrorKind.MailboxFull);

  const toC = must(await mail.send({ caller: { scope: 'scope-a', sessionKey: 'a' }, to: c.address, messageId: 'to-c', kind: 'note', body: 'ok' }));
  assert.equal(toC.toAddress, c.address);

  must(await mail.ack({ caller: { scope: 'scope-a', sessionKey: 'b' }, cursors: [1] }));
  for (const id of ['ev-2', 'ev-3']) {
    must(await mail.send({ caller: { scope: 'scope-a', sessionKey: 'c' }, to: b.address, messageId: id, kind: 'note', body: id }));
    must(await mail.ack({ caller: { scope: 'scope-a', sessionKey: 'b' }, upToCursor: 10 }));
  }
  const bDoc = store.docs.get(mail.docNames.mailbox(b.address))?.value as unknown as MailboxDoc;
  assert.equal(bDoc.receipts.some((r) => r.fromAddress === a.address && r.messageId === 'first'), false);

  const retryEvicted = must(await mail.send({
    caller: { scope: 'scope-a', sessionKey: 'a' },
    to: b.address,
    messageId: 'first',
    kind: 'note',
    body: 'one',
  }));
  assert.equal(retryEvicted.duplicate, true);
  assert.equal(retryEvicted.cursor, 1);
  assert.equal(retryEvicted.state, MailState.Acknowledged);
  assert.equal(retryEvicted.replyMarked, false);
  assert.equal(must(await mail.readInbox({ caller: { scope: 'scope-a', sessionKey: 'b' } })).pendingCount, 0);

  must(await mail.send({
    caller: { scope: 'scope-a', sessionKey: 'a' },
    to: d.address,
    messageId: 'cross-retry',
    kind: 'note',
    body: 'hi d',
    allowedScopes: ['scope-a', 'scope-d'],
  }));
  const scopeBlockedRetry = await mail.send({
    caller: { scope: 'scope-a', sessionKey: 'a' },
    to: d.address,
    messageId: 'cross-retry',
    kind: 'note',
    body: 'different-body-must-not-leak-conflict',
  });
  assert.ok(isErr(scopeBlockedRetry));
  assert.equal(scopeBlockedRetry.error.kind, AgentMailErrorKind.ScopeForbidden);

  const allowlistBlockedRetry = await mail.send({
    caller: { scope: 'scope-a', sessionKey: 'a' },
    to: d.address,
    messageId: 'cross-retry',
    kind: 'note',
    body: 'hi d',
    allowedScopes: ['scope-a', 'scope-d'],
    allowedRecipients: [c.address],
  });
  assert.ok(isErr(allowlistBlockedRetry));
  assert.equal(allowlistBlockedRetry.error.kind, AgentMailErrorKind.RecipientForbidden);
});

test('retiredSentIds tombstones block replay across eviction and alias reassignment, fail closed at capacity, and recover via fork', async () => {
  const store = new MemoryDocStore();
  const mail = createMail(store, { maxMessages: 1, maxReceipts: 1, maxRetiredSentIds: 2 });
  const a = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'a' } }));
  const b = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'b' } }));
  const c = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'c' } }));
  must(await mail.setAlias({ alias: '@lead', address: b.address, coordinatorAuthorized: true }));

  must(await mail.send({ caller: { scope: 'team', sessionKey: 'a' }, to: '@lead', messageId: 'r1', kind: 'note', body: 'one' }));
  must(await mail.ack({ caller: { scope: 'team', sessionKey: 'b' }, cursors: [1] }));
  must(await mail.send({ caller: { scope: 'team', sessionKey: 'c' }, to: b.address, messageId: 'r-other', kind: 'note', body: 'evict-b' }));

  must(await mail.send({ caller: { scope: 'team', sessionKey: 'a' }, to: c.address, messageId: 'r2', kind: 'note', body: 'two' }));
  const senderAfterEvict = store.docs.get(mail.docNames.mailbox(a.address))?.value as unknown as MailboxDoc;
  assert.equal(senderAfterEvict.retiredSentIds.length, 1);
  assert.match(senderAfterEvict.retiredSentIds[0] ?? '', /^[0-9a-f]{24}$/);

  must(await mail.setAlias({ alias: '@lead', address: c.address, coordinatorAuthorized: true }));
  const replay = await mail.send({ caller: { scope: 'team', sessionKey: 'a' }, to: '@lead', messageId: 'r1', kind: 'note', body: 'one' });
  assert.ok(isErr(replay));
  assert.equal(replay.error.kind, AgentMailErrorKind.ReplayRetired);
  assert.equal(must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'c' } })).messages.length, 1);

  const checkRetired = await mail.discover({
    caller: { scope: 'team', sessionKey: 'a' },
    checkReceipt: { recipient: '@lead', messageId: 'r1' },
  });
  assert.ok(isErr(checkRetired));
  assert.equal(checkRetired.error.kind, AgentMailErrorKind.ReplayRetired);

  must(await mail.ack({ caller: { scope: 'team', sessionKey: 'c' }, cursors: [1] }));
  must(await mail.send({ caller: { scope: 'team', sessionKey: 'a' }, to: c.address, messageId: 'r3', kind: 'note', body: 'three' }));
  must(await mail.ack({ caller: { scope: 'team', sessionKey: 'c' }, cursors: [2] }));
  const beforeFull = [...(store.docs.get(mail.docNames.mailbox(a.address))?.value as unknown as MailboxDoc).retiredSentIds];
  assert.equal(beforeFull.length, 2);
  const fullTombstones = await mail.send({ caller: { scope: 'team', sessionKey: 'a' }, to: c.address, messageId: 'r4', kind: 'note', body: 'four' });
  assert.ok(isErr(fullTombstones));
  assert.equal(fullTombstones.error.kind, AgentMailErrorKind.MailboxFull);
  const retainedAfterFull = store.docs.get(mail.docNames.mailbox(a.address))?.value as unknown as MailboxDoc;
  assert.deepEqual(retainedAfterFull.retiredSentIds, beforeFull);

  const forked = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'a' }, fork: true }));
  assert.notEqual(forked.address, a.address);
  const afterFork = must(await mail.send({ caller: { scope: 'team', sessionKey: 'a' }, to: c.address, messageId: 'r1', kind: 'note', body: 'fresh-after-fork' }));
  assert.equal(afterFork.fromAddress, forked.address);

  const byteStore = new MemoryDocStore();
  const byteMail = createMail(byteStore, { maxMessages: 1, maxReceipts: 10, maxRetiredSentIds: 100, maxRetiredReceivedIds: 100, maxMailboxBytes: 1_024 });
  const ba = must(await byteMail.enroll({ caller: { scope: 'team', sessionKey: 'ba' } }));
  const bb = must(await byteMail.enroll({ caller: { scope: 'team', sessionKey: 'bb' } }));
  const bc = must(await byteMail.enroll({ caller: { scope: 'team', sessionKey: 'bc' } }));
  let hitByteFull = false;
  let lastTombstones: string[] = [];
  for (let i = 1; i <= 50; i += 1) {
    const target = i % 2 === 1 ? bb.address : bc.address;
    const targetKey = i % 2 === 1 ? 'bb' : 'bc';
    const res = await byteMail.send({ caller: { scope: 'team', sessionKey: 'ba' }, to: target, messageId: `b${i}`, kind: 'note', body: 'x' });
    if (isErr(res)) {
      assert.equal(res.error.kind, AgentMailErrorKind.MailboxFull);
      hitByteFull = true;
      break;
    }
    lastTombstones = [...(byteStore.docs.get(byteMail.docNames.mailbox(ba.address))?.value as unknown as MailboxDoc).retiredSentIds];
    const ackRes = await byteMail.ack({ caller: { scope: 'team', sessionKey: targetKey }, upToCursor: res.value.cursor });
    if (isErr(ackRes)) {
      assert.equal(ackRes.error.kind, AgentMailErrorKind.MailboxFull);
      hitByteFull = true;
      break;
    }
  }
  assert.equal(hitByteFull, true);
  assert.ok(lastTombstones.length >= 1);
  const afterByteFull = byteStore.docs.get(byteMail.docNames.mailbox(ba.address))?.value as unknown as MailboxDoc;
  assert.deepEqual(afterByteFull.retiredSentIds, lastTombstones);
  const byteReplay = await byteMail.send({ caller: { scope: 'team', sessionKey: 'ba' }, to: bb.address, messageId: 'b1', kind: 'note', body: 'x' });
  assert.ok(isErr(byteReplay));
  assert.equal(byteReplay.error.kind, AgentMailErrorKind.ReplayRetired);
});

test('recipient retiredReceivedIds block replay after failed finalize, compaction, and alias reassignment; finalize errors and conflict_exhausted keep unfinalized pins', async () => {
  const store = new MemoryDocStore();
  const mail = createMail(store, { maxMessages: 1, maxReceipts: 1, maxRetiredReceivedIds: 2, maxCasRetries: 1 });
  const a = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'a' } }));
  const b = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'b' } }));
  const c = must(await mail.enroll({ caller: { scope: 'team', sessionKey: 'c' } }));
  must(await mail.setAlias({ alias: '@lead', address: b.address, coordinatorAuthorized: true }));

  const origSet = store.set.bind(store);
  let failFinalizeOnce = true;
  store.set = async (name, value, version, options) => {
    if (failFinalizeOnce && name === mail.docNames.mailbox(a.address)) {
      const candidate = value as unknown as MailboxDoc;
      if (candidate.sentReceipts.some((item) => item.messageId === 'f1' && item.cursor !== undefined)) {
        failFinalizeOnce = false;
        return unknown({ why: 'timeout', after: duration(5) });
      }
    }
    return origSet(name, value, version, options);
  };

  const failedFinalize = await mail.send({ caller: { scope: 'team', sessionKey: 'a' }, to: '@lead', messageId: 'f1', kind: 'note', body: 'once' });
  assert.ok(isErr(failedFinalize));
  assert.equal(failedFinalize.error.kind, AgentMailErrorKind.BackendError);

  const aAfterFail = store.docs.get(mail.docNames.mailbox(a.address))?.value as unknown as MailboxDoc;
  const f1Pin = aAfterFail.sentReceipts.find((item) => item.messageId === 'f1');
  assert.ok(f1Pin !== undefined && f1Pin.cursor === undefined);

  must(await mail.ack({ caller: { scope: 'team', sessionKey: 'b' }, cursors: [1] }));
  must(await mail.send({ caller: { scope: 'team', sessionKey: 'c' }, to: b.address, messageId: 'ev1', kind: 'note', body: 'evict' }));
  must(await mail.ack({ caller: { scope: 'team', sessionKey: 'b' }, cursors: [2] }));

  const bAfterCompact = store.docs.get(mail.docNames.mailbox(b.address))?.value as unknown as MailboxDoc;
  assert.equal(bAfterCompact.retiredReceivedIds.length, 1);
  assert.match(bAfterCompact.retiredReceivedIds[0] ?? '', /^[0-9a-f]{24}$/);

  must(await mail.setAlias({ alias: '@lead', address: c.address, coordinatorAuthorized: true }));
  const retryAfterCompact = await mail.send({ caller: { scope: 'team', sessionKey: 'a' }, to: '@lead', messageId: 'f1', kind: 'note', body: 'once' });
  assert.ok(isErr(retryAfterCompact));
  assert.equal(retryAfterCompact.error.kind, AgentMailErrorKind.ReplayRetired);
  assert.equal(must(await mail.readInbox({ caller: { scope: 'team', sessionKey: 'c' } })).messages.length, 0);
  assert.equal((store.docs.get(mail.docNames.mailbox(b.address))?.value as unknown as MailboxDoc).messages.length, 1);

  const afterRecovery = (store.docs.get(mail.docNames.mailbox(a.address))?.value as unknown as MailboxDoc);
  assert.equal(afterRecovery.sentReceipts.length, 0);
  assert.equal(afterRecovery.retiredSentIds.length, 1);
  const next = must(await mail.send({ caller: { scope: 'team', sessionKey: 'a' }, to: '@lead', messageId: 'f2', kind: 'note', body: 'new' }));
  assert.equal(next.toAddress, c.address);
  const replay = await mail.send({ caller: { scope: 'team', sessionKey: 'a' }, to: '@lead', messageId: 'f1', kind: 'note', body: 'once' });
  assert.ok(isErr(replay) && replay.error.kind === AgentMailErrorKind.ReplayRetired);

  const staleStore = new MemoryDocStore();
  const staleMail = createMail(staleStore, { maxMessages: 1, maxReceipts: 1, maxRetiredReceivedIds: 2 });
  const sa = must(await staleMail.enroll({ caller: { scope: 'team', sessionKey: 'sa' } }));
  const sb = must(await staleMail.enroll({ caller: { scope: 'team', sessionKey: 'sb' } }));
  const sc = must(await staleMail.enroll({ caller: { scope: 'team', sessionKey: 'sc' } }));
  must(await staleMail.send({ caller: { scope: 'team', sessionKey: 'sc' }, to: sb.address, messageId: 'ev-0', kind: 'note', body: '0' }));
  must(await staleMail.ack({ caller: { scope: 'team', sessionKey: 'sb' }, cursors: [1] }));
  must(await staleMail.send({ caller: { scope: 'team', sessionKey: 'sc' }, to: sb.address, messageId: 'ev-a', kind: 'note', body: '1' }));
  must(await staleMail.ack({ caller: { scope: 'team', sessionKey: 'sb' }, upToCursor: 10 }));
  must(await staleMail.send({ caller: { scope: 'team', sessionKey: 'sc' }, to: sb.address, messageId: 'ev-b', kind: 'note', body: '2' }));
  must(await staleMail.ack({ caller: { scope: 'team', sessionKey: 'sb' }, upToCursor: 10 }));
  const sbBeforeFull = [...(staleStore.docs.get(staleMail.docNames.mailbox(sb.address))?.value as unknown as MailboxDoc).retiredReceivedIds];
  assert.equal(sbBeforeFull.length, 2);
  const sbFull = await staleMail.send({ caller: { scope: 'team', sessionKey: 'sa' }, to: sb.address, messageId: 'ev-d', kind: 'note', body: '4' });
  assert.ok(isErr(sbFull));
  assert.equal(sbFull.error.kind, AgentMailErrorKind.MailboxFull);
  assert.deepEqual((staleStore.docs.get(staleMail.docNames.mailbox(sb.address))?.value as unknown as MailboxDoc).retiredReceivedIds, sbBeforeFull);

  const conflictStore = new MemoryDocStore();
  const conflictMail = createMail(conflictStore, { maxCasRetries: 1 });
  const ca = must(await conflictMail.enroll({ caller: { scope: 'team', sessionKey: 'ca' } }));
  const cb = must(await conflictMail.enroll({ caller: { scope: 'team', sessionKey: 'cb' } }));
  const cc = must(await conflictMail.enroll({ caller: { scope: 'team', sessionKey: 'cc' } }));
  must(await conflictMail.setAlias({ alias: '@target', address: cb.address, coordinatorAuthorized: true }));
  conflictStore.failNextConflicts.set(conflictMail.docNames.mailbox(cb.address), 5);
  const exhausted = await conflictMail.send({ caller: { scope: 'team', sessionKey: 'ca' }, to: '@target', messageId: 'pin-keep', kind: 'note', body: 'stay' });
  assert.ok(isErr(exhausted));
  assert.equal(exhausted.error.kind, AgentMailErrorKind.ConflictExhausted);
  const caAfterConflict = conflictStore.docs.get(conflictMail.docNames.mailbox(ca.address))?.value as unknown as MailboxDoc;
  assert.equal(caAfterConflict.sentReceipts.some((item) => item.messageId === 'pin-keep' && item.cursor === undefined && item.toAddress === cb.address), true);
  conflictStore.failNextConflicts.delete(conflictMail.docNames.mailbox(cb.address));
  must(await conflictMail.setAlias({ alias: '@target', address: cc.address, coordinatorAuthorized: true }));
  const deliveredPinned = must(await conflictMail.send({ caller: { scope: 'team', sessionKey: 'ca' }, to: '@target', messageId: 'pin-keep', kind: 'note', body: 'stay' }));
  assert.equal(deliveredPinned.toAddress, cb.address);
  assert.equal(must(await conflictMail.readInbox({ caller: { scope: 'team', sessionKey: 'cc' } })).messages.length, 0);

  const raceStore = new MemoryDocStore();
  const raceMail = createMail(raceStore, { maxMessages: 1, maxReceipts: 1, maxRetiredReceivedIds: 4, maxCasRetries: 2 });
  const ra = must(await raceMail.enroll({ caller: { scope: 'team', sessionKey: 'ra' } }));
  const rb = must(await raceMail.enroll({ caller: { scope: 'team', sessionKey: 'rb' } }));
  const origRaceSet = raceStore.set.bind(raceStore);
  let injectedCasTombstone = false;
  raceStore.set = async (name, value, version, options) => {
    if (!injectedCasTombstone && name === raceMail.docNames.mailbox(rb.address)) {
      injectedCasTombstone = true;
      const digest = computeRetiredReceivedId(raceMail.workspace, ra.address, rb.address, 'stale-cas');
      raceStore.docs.set(name, {
        version: version + 1,
        value: {
          schemaVersion: AGENT_MAIL_SCHEMA_VERSION,
          address: rb.address,
          nextCursor: 2,
          oldestRetainedCursor: 2,
          droppedAckedCount: 1,
          messages: [],
          receipts: [],
          sentReceipts: [],
          retiredSentIds: [],
          retiredReceivedIds: [digest],
        } as unknown as HcJsonValue,
      });
      return { kind: 'conflict', detail: 'conflict: concurrent compaction' };
    }
    return origRaceSet(name, value, version, options);
  };
  const casBlocked = await raceMail.send({ caller: { scope: 'team', sessionKey: 'ra' }, to: rb.address, messageId: 'stale-cas', kind: 'note', body: 'x' });
  assert.ok(isErr(casBlocked));
  assert.equal(casBlocked.error.kind, AgentMailErrorKind.ReplayRetired);
  assert.equal((raceStore.docs.get(raceMail.docNames.mailbox(rb.address))?.value as unknown as MailboxDoc).messages.length, 0);

  const senderAfterRace = raceStore.docs.get(raceMail.docNames.mailbox(ra.address))?.value as unknown as MailboxDoc;
  assert.equal(senderAfterRace.sentReceipts.length, 0);
  assert.equal(senderAfterRace.retiredSentIds.length, 1);

  const finalizeByteStore = new MemoryDocStore();
  const finalizeByteMail = createMail(finalizeByteStore, { maxMessages: 1, maxReceipts: 1, maxRetiredSentIds: 1, maxRetiredReceivedIds: 4, maxMailboxBytes: 1_024 });
  const fa = must(await finalizeByteMail.enroll({ caller: { scope: 'team', sessionKey: 'fa' } }));
  const fb = must(await finalizeByteMail.enroll({ caller: { scope: 'team', sessionKey: 'fb' } }));
  const origFinalizeSet = finalizeByteStore.set.bind(finalizeByteStore);
  let failOnceFinalize = true;
  finalizeByteStore.set = async (name, value, version, options) => {
    if (failOnceFinalize && name === finalizeByteMail.docNames.mailbox(fa.address)) {
      const m = value as unknown as MailboxDoc;
      if (m.sentReceipts.some((item) => item.messageId === 'fb1' && item.cursor !== undefined)) {
        failOnceFinalize = false;
        return unknown({ why: 'failed', code: -32000, reason: 'io', detail: 'disk full' });
      }
    }
    return origFinalizeSet(name, value, version, options);
  };
  const ioFail = await finalizeByteMail.send({ caller: { scope: 'team', sessionKey: 'fa' }, to: fb.address, messageId: 'fb1', kind: 'note', body: 'hello' });
  assert.ok(isErr(ioFail));
  assert.equal(ioFail.error.kind, AgentMailErrorKind.BackendError);
  const faPin = (finalizeByteStore.docs.get(finalizeByteMail.docNames.mailbox(fa.address))?.value as unknown as MailboxDoc).sentReceipts[0];
  assert.ok(faPin !== undefined && faPin.cursor === undefined);
  const fbMsgs = (finalizeByteStore.docs.get(finalizeByteMail.docNames.mailbox(fb.address))?.value as unknown as MailboxDoc).messages;
  assert.equal(fbMsgs.length, 1);
  const fbRetry = must(await finalizeByteMail.send({ caller: { scope: 'team', sessionKey: 'fa' }, to: fb.address, messageId: 'fb1', kind: 'note', body: 'hello' }));
  assert.equal(fbRetry.duplicate, true);
  assert.equal(fbRetry.cursor, 1);
});
