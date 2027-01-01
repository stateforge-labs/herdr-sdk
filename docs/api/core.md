# `@stateforge-labs/herdr-sdk/core`: API reference

This reference is written by hand. The generated references are `methods.md` and `events.md` in this folder.

## Terminals

A terminal is a row of the herdr-core `terminal.list` and `events` payloads. `HcTerminal` is the typed form of the rows that matter to an agent view: a live terminal that reports an agent. This includes agents started through plain `hc` and agents outside an app tab.

### `HcTerminal`

| Field | Type | Source in the row |
| --- | --- | --- |
| `address` | `HcAddress` | `address` |
| `tab` | `NonEmptyText \| null` | `labels["herdr.tab"]` |
| `workspace` | `NonEmptyText \| null` | `labels["herdr.space"]` |
| `app` | `NonEmptyText` | `status.app` |
| `status` | `NonEmptyText` | `status.state`, the agent's own state (`working`, `idle`, ...) |
| `pid` | `PositiveCount \| null` | `foreground.pid` |
| `cwd` | `NonEmptyText \| null` | `foreground.cwd`, else the row's `cwd` |
| `title` | `Text \| null` | `title` (an empty title is kept as `""`) |

`HcAddress` is a branded string. The SDK does not know the consumer's own id types: a consumer that has its own pane or tab brand re-parses `terminal.address` with its own parser.

### `parseHcTerminal(row)`

Returns `ok(HcTerminal)` only when all of these hold:

- the row is an object (`not-a-row` otherwise);
- `state` is `live` (any other value gives `empty`);
- `address` is non-empty text;
- `status.app` and `status.state` are non-empty text.

Each placement field is `null` when its label is missing or invalid. Every other row gives `err({ kind: "empty" })`. A pid that is not a positive integer, a foreground that is not an object and a title that is not text are not errors: they give `null`.

### Field parsers

- `parseHcAddress(input)`: non-empty text as an `HcAddress`.
- `parseHcPlacement(labels)`: the tab and workspace of a `labels` object when both labels are non-empty.
- `parseHcReport(status)`: the app and the agent state of a `status` object.
- `parseHcForeground(row)`: the pid and cwd of a row. Never `empty`; `not-a-row` only for a non-object.

### `hcAddressOf(payload)`

The `address` of a payload as an `HcAddress`, or `null` when the payload has none.

### `hcTerminalEqual(a, b)`

`true` when all eight fields of the two terminals are equal (`===`). Use it to detect a change between two folds of the same terminal.

### `parsePositiveCount(input)`

Re-exported from the value types: an integer above zero as a `PositiveCount`, otherwise an `out-of-range`, `not-an-integer` or `not-a-number` failure.

## Terminal calls

`CoreTerminals` wraps terminal RPCs on a `CoreLink`. The optional second constructor argument overrides the client deadline in milliseconds. Reads use `HC_CALL_TIMEOUT` by default. Each method settles as an answer, a documented core refusal, or an `Unknown`.

| Method | Core method | Core params | Answer |
| --- | --- | --- | --- |
| `list({ all, labels })` | `terminal.list` | `all`, `labels` | `HcListing` |
| `get(address, { caller })` | `terminal.get` | `terminal`, `caller` | `HcFetched` |
| `read(address, { history, caller })` | `terminal.read` | `terminal`, `lines`, `caller` | `HcScreen` |
| `send(address, text, options)` | `terminal.send` | `terminal`, `text`, `if`, `wait`, `force`, `timeout`, `caller` | `HcSent` or `HcSendFailure` |
| `keys(address, keys, options)` | `terminal.keys` | `terminal`, `keys`, `caller` | `HcKeysSent` or `HcSendFailure` |
| `wait(address, options)` or `wait({ children, terminal, caller, timeout })` | `terminal.wait` | `terminal`, `children`, `caller`, `timeout`, `output` | `HcWaited` |

### `CoreTerminals`

Calls without options keep their defaults. Use `HcListOptions` as in `list({ labels: { project: "demo" }, all: true })` to filter at the core and include finished terminals. Pass the actual calling terminal address as `caller` when available. Malformed terminal rows from `get` produce an unreadable result. For isolated clients, `hcCoreSocketPath(env)` accepts a supplied environment and defaults to `process.env`.

- `list()`: `terminals` are the object rows as `HcPayload`, so `CoreRoster.load(listing.terminals)` takes them directly; `hiddenFinished` is the core's `hidden_finished` count, or `null`.
- `get(address)`: `terminal` is the row the core answers with.
- `read(address, options)`: `options.history` is the `Count` of history lines to read above the screen; without it the call sends `lines: 0`.

### `send`, `keys` and `wait`

- `send` pastes `text` and submits it with Enter. `if` accepts `idle` or `working`. `force` allows sending while blocked. `wait: true` includes the outcome of the resulting turn. `HcSent` has `started`, `status`, `turn` and `wait`. `started`, `status` and `wait` are nullable.
- `keys` presses named keys (`enter`, `esc`, `tab`, `up`, `ctrl+c`, ...) encoded for the program's current keyboard modes. It uses `HC_CALL_TIMEOUT` by default unless the constructor overrides the deadline. `HcKeysSent` has `turn` and nullable `status`. Recognized refusals settle as `HcSendFailure`, matching `send`.
- A recognized send refusal has its own `kind` from `HcSendFailureKind`, such as `blocked`, `status_mismatch` or `finished`, with the RPC `code` and `detail`. Transport failures, unrecognized faults and unreadable replies settle as `Unknown`. Failed RPCs on `CoreLink` expose the core's `data.kind` as `why.reason`.
- `wait(address, options)` waits for a terminal to stop working. `output` can wait for matching program output. The children form takes `children: 'all' | 'any'` and an optional `terminal`, which defaults to the caller on the core. `caller` identifies the terminal sending or waiting and lets the core associate a wait with a previous send.
- `HcWaited` has `terminal`, `ended`, `reason`, `turn`, `status`, `from`, `exitCode`, `signal` and `children`. A `message` reason has `ended: false` and, when another terminal sent it, that terminal's address in `from`. A server check-in has `reason: 'timeout'`. `HcWaitReason` lists the known reason words.
- `options.timeout` is the core check-in interval in seconds. The SDK's default client deadline includes that interval (assumed to be 180 seconds when omitted), the delivery window for sends, and an RPC allowance. Pass the second constructor argument if the core uses a longer configured interval. A client timeout settles as `Unknown` and cannot tell whether a send was delivered.

### `terminal.read` line semantics

- `lines` is the number of history lines above the screen. `0` is the visible screen only. It is not "all of the output": to get the output of a screen, read `0`, and to get more, pass the history count.
- `text` is the text read, lines joined by `\n`.
- `how` says how the text was got: `screen` (the screen only), `history`, or `stitched` (a full-screen app read by scrolling it). `HcReadHow` lists the three known values; another value passes through as text.
- `complete` is `false` when part of what was asked may be missing.
- `why` says why only the screen was read: `working`, `blocked` or `error` (`HcReadWhy`), or `null`. Another value passes through as text.

### `HcListing`, `HcFetched`, `HcScreen`, `HcReadOptions`

- `HcListing`: `{ kind: 'answer', terminals: HcPayload[], hiddenFinished: Count | null }`.
- `HcFetched`: `{ kind: 'answer', terminal: HcPayload }`.
- `HcScreen`: `{ kind: 'answer', text: Text, complete: boolean, how: Text, why: Text | null }`.
- `HcReadOptions`: `{ history?: Count }`, the history lines above the screen.

### `parseHcListing(input)`

Returns `ok(HcListing)` when the reply has a `terminals` array (`not-a-row` otherwise). A row that is not an object is dropped, and a `hidden_finished` that is not a count gives `null`.

### `parseHcScreen(input)`

Strict. Returns `ok(HcScreen)` only when `text` and `how` are text (`not-a-string` otherwise) and `complete` is a boolean (`not-a-boolean` otherwise). `why` is optional: text, or `null` for anything else.

### `lastLines(text, count)`

Keeps the last `count` lines of `text` (split on `\n`) and returns `{ text, truncated }`. `truncated` is `true` when a line was dropped. `count` `0` gives empty text. A trailing newline is a final empty line, so `"a\nb\n"` with count 2 gives `"b\n"`. Use it to trim a screen to the lines a view shows.

### Failures

| `Unknown` | When |
| --- | --- |
| `timeout` | the core did not reply within the timeout |
| `unreachable` | the socket is down, dropped or closed; the link reconnects by backoff |
| `unreadable` | the reply has the wrong shape (`OddListing` or `OddScreen`), or the hello reply names another generation |
| `not-found` | `terminal.get` or `terminal.read` faults with `-32000` (`HC_RPC_NOT_FOUND`); `what` is the core's message |
| `failed` | any other fault: `code` and `detail` are the core's |

## Documents

Use `new CoreDocs(link)` to read and write versioned JSON on a `CoreLink`. Both methods accept `{ on }` to select a remote machine.

- `get(name, { on })` gives `{ kind: 'answer', value, version }`. An unwritten document has `value: null` and version 0.
- `set(name, value, version, { on })` compares the supplied version and returns `{ kind: 'answer', version }` on success or `{ kind: 'conflict', detail }` when the version has moved. Read again before retrying a conflict. Writing `null` deletes the value and retains the new version.
- Values are JSON scalars, arrays or objects up to 1 MiB in UTF-8. Versions are non-negative safe integers. Other failures settle as `Unknown`.

`CoreDocStore` is the minimal `get`/`set` interface implemented directly by `CoreDocs`, so callers and tests can inject alternate stores.

## Agent addressing and mailboxes

`CoreAgentMail` provides versioned, bounded, compare-and-set runtime addressing and mailboxes over `CoreDocStore` and optional `CoreEvents`.

### Send and receive a message

Use a disposable **test Core** for this example. Set `HC_SOCKET` to its socket first. The example writes a new workspace with two agents, sends a single message, acknowledges it and releases both addresses. Releasing an address preserves its records. The random identities below simulate two host conversations for one run.

```js
import { randomUUID } from "node:crypto"
import { CoreAgentMail, CoreDocs, CoreLink, hcCoreSocketPath, must } from "@stateforge-labs/herdr-sdk/core"

if (!process.env.HC_SOCKET) throw new Error("Select a test Core with HC_SOCKET")
const link = new CoreLink({ path: hcCoreSocketPath() })
const mail = new CoreAgentMail({ docs: new CoreDocs(link), workspace: "demo-" + randomUUID() })
const sender = { scope: "demo", sessionKey: randomUUID() }
const worker = { scope: "demo", sessionKey: randomUUID() }
try {
  must(await mail.enroll({ caller: sender, label: "Coordinator" }))
  const recipient = must(await mail.enroll({ caller: worker, label: "Reviewer" }))
  const messageId = randomUUID()
  const delivery = must(await mail.send({
    caller: sender, to: recipient.address, messageId,
    kind: "request", body: "Review the staging report."
  }))
  const page = must(await mail.readInbox({ caller: worker, since: 0, limit: 1 }))
  const item = page.messages[0]
  if (!item || item.messageId !== messageId) throw new Error("Unexpected inbox result")
  console.log(delivery.toAddress, item.kind, item.body)
  must(await mail.ack({ caller: worker, cursors: [item.cursor] }))
  must(await mail.release({ caller: worker }))
  must(await mail.release({ caller: sender }))
} finally {
  await link.close()
}
```

The example uses `must` to stop on a failure. In a long-running host, branch on `isErr(result)` and inspect `result.error.kind`. Persist one host-owned identity per conversation, scope and server across reconnects. Never accept the identity from a prompt or use a single process-wide identifier for several threads. Pass `docOptions: { on: machine }` when the documents live on a registered peer. Route any event feed to the same destination.

| What happened | Next action |
| --- | --- |
| A send timed out | Check the sender receipt. Retry only the identical message with its original ID and destination. |
| The mailbox returned `replay_retired` | Stop and reconcile the result with the recipient before starting a new intent. |
| The receiver handled a page | Acknowledge the processed cursors, then persist `nextCursor`. Reuse the previous cursor on an empty page. |
| A new thread branched from a conversation | Give it a separate binding and an empty inbox. Resume the original identity only for the original conversation. |

A stored receipt confirms delivery to the mailbox. An acknowledgment records processing by the receiver. Only the receiver can report whether its task succeeded.

### Compact document names

Core documents are capped at `CORE_DOC_MAX_NAME_LENGTH` (`32`) characters, must match `/^[a-z0-9][a-z0-9._-]*$/`, and must not resemble reserved terminal addresses (`/^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/`). Use `isValidCoreDocName(name)` to validate any Core doc name and `isCoreAgentDocName(name)` to match only internal agent addressing docs (`/^a\.[0-9a-f]{8}\.(?:dir|bnd|m\.[0-9a-f]{16})$/`). Unrelated `a.*` docs such as `a.notes` are not matched.

`agentMailDocNames(workspace)` validates the workspace slug and derives compact names under `CORE_AGENT_DOC_PREFIX` (`a.`):

- Directory: `a.<ws8>.dir` (14 chars) — public presence entries and alias pointers; stores and verifies the full `workspace` string. Never contains raw thread IDs, session keys, handles, tokens, token hashes, account IDs, or secrets.
- Bindings: `a.<ws8>.bnd` (14 chars) — private scope ownership, domain-separated `sessionKeyHash`, generation, expiry, revocation, and `forkedFrom`.
- Mailbox: `a.<ws8>.m.<id16>` (29 chars) — per-address (`ag_<id16>`, 16 lowercase hex chars) bounded mailbox with monotonic `nextCursor` (starting at `1`), `oldestRetainedCursor`, `droppedAckedCount`, `messages`, dedupe `receipts`, sender-side pinned `sentReceipts`, bounded sender replay tombstones `retiredSentIds` (24-hex-char digests of `(workspace, senderAddress, messageId)`), and bounded recipient replay tombstones `retiredReceivedIds` (24-hex-char digests of `(workspace, senderAddress, recipientAddress, messageId)`).

### Operations

All `CoreAgentMail` methods return `Promise<Result<T, AgentMailError>>` with `AgentMailErrorKind`.

- `enroll({ caller, label?, ttlMs?, fork? })`: explicit opt-in enrollment, resume, or fork. Requires trusted host metadata in `CallerIdentity` (`scope` plus non-empty, trimmed, control-char-free `sessionKey` or `bindingHandle`; optional `bindingToken` login has been removed and runtime `bindingToken` fields are rejected with `invalid_input`, while address-only callers fail with `binding_required`). Values are hashed with domain-separated SHA-256 (or HMAC-SHA256 when a non-empty, trimmed, control-char-free `hashSecret` is configured; empty or malformed `hashSecret` values fail closed in the constructor). Never emits a reusable secret. Resume recovers the same address after verifying scope ownership and retains pending mail. `fork: true` detaches the old address from `bySessionKey` (leaving old mail isolated) and binds a fresh `ag_<id16>` at `generation: 1` with an empty mailbox and fresh replay history.
- `renew({ caller, ttlMs?, label? })` / `release({ caller, revoke? })`: renew an active lease or expire/revoke presence (`AgentMailStatus`: `active` or `expired`). Expiration removes presence and direct delivery rights while retaining pending mail for authorized resume. `revoke: true` sets `revokedAtMs` permanently (`binding_revoked`).
- `discover({ caller?, allowedScopes?, allowedAddresses?, allowedAliases?, allowedRecipients?, includeExpired?, checkReceipt? })`: reads the public directory and filters entries/aliases. Filtering by `allowedScopes` requires a verified active `caller` (`binding_required`, `unauthorized`, `binding_expired`, or `binding_revoked` otherwise); unscoped `discover()` (no `allowedScopes`, `caller`, or `checkReceipt`) remains available for trusted SDK/coordinator callers. With a verified active `caller`, also includes the caller's `pendingCount` and supports sender-scoped `checkReceipt` (enforcing `allowedScopes`/`allowedRecipients`, returning `replay_retired` if the sender has retired that `messageId`, and otherwise returning only safe `ReceiptLookupResult` fields with live state `'stored' | 'acknowledged' | 'answered'`, never `body`, `payloadHash`, or private binding fields).
- `setAlias({ alias, address, generation?, coordinatorAuthorized })` / `removeAlias({ alias, coordinatorAuthorized })`: coordinator-only alias pointer management (`coordinatorAuthorized: true`, else `coordinator_required`). Accepts `@alias` or `alias`; repointing moves only the pointer and leaves old mailboxes isolated.
- `send({ caller, to, messageId, kind, body, replyTo?, allowedScopes?, allowedRecipients? })`: derives sender solely from the verified caller (never caller-supplied `from`), checks sender-side pinned `sentReceipts` and then `retiredSentIds` before resolving `@alias` so retries never reroute or redeliver after alias reassignment (`replay_retired` when retired), pins `(toAddress, toGeneration)` before writing the recipient mailbox, enforces recipient-side `retiredReceivedIds` inside the recipient mailbox CAS and unfinalized retry branch, enforces active non-expired recipient binding and scope (`allowedScopes` defaults to `[sender.scope]`), enforces retry policy before comparing target/payloadHash to avoid leaking `idempotency_conflict`, removes newly created unfinalized pins only on definitive pre-write failures (`mailbox_full`, `idempotency_conflict`, `replay_retired`, policy/validation errors — never `conflict_exhausted`, `backend_error`, or existing unfinalized pins), returns `finalizeSentReceipt` errors honestly without discarding, re-sending, or unpinning, never redelivers evicted finalized sends, enforces `(fromAddress, messageId)` idempotency (`duplicate: true` or `idempotency_conflict`), and marks a matching `replyTo` message strictly scoped to `fromAddress === recipient.address` in the sender's mailbox as `answered`.
- `readInbox({ caller, since?, limit?, unreadOnly? })` / `waitForInbox(input)`: verifies caller ownership and reads `cursor > (since ?? 0)`. Returned `nextCursor` is the last returned message's cursor (or `since ?? 0` on an empty page), never the internal next-write counter. `waitForInbox` watches `[mailboxDocName]` through an optional `CoreEventsFactory` (re-reading on `snapshot`, `missed`, and matching `doc` events) with `AbortSignal`, `timeoutMs`, and automatic polling fallback when events are unavailable or end early. Its deadline keeps Node alive until the wait settles. Aborting clears the built-in timer.
- `ack({ caller, cursors?, scopedMessages?, messageIds?, upToCursor? })`: monotonic CAS update (`MailState`: `stored` -> `acknowledged`; never downgrades `answered` -> `acknowledged`), updating both message and receipt state so state survives acked-message eviction. Bare `messageIds` matching multiple messages fail with `ambiguous_message_id` (use `cursors` or `scopedMessages`). Returned `nextCursor` is the highest issued cursor (`Math.max(0, nextWriteCursor - 1)`).

### Bounds and mixed versions

Defaults are `16 KiB` per body, `200` messages, `500` receipts, `4096` retired sender replay tombstones (`maxRetiredSentIds`), `4096` retired recipient replay tombstones (`maxRetiredReceivedIds`), `512 KiB` per mailbox/directory/bindings doc (strictly under the `1 MiB` Core limit), `1h` default TTL (`24h` max), and `8` CAS retries. Overflow evicts only `acknowledged` or `answered` messages (incrementing `droppedAckedCount` and updating `oldestRetainedCursor`). Whenever a finalized `sentReceipt` (`cursor !== undefined`) is evicted by `maxReceipts` or `maxMailboxBytes`, its 24-hex-char digest is atomically recorded in `retiredSentIds` in the same CAS write; whenever an incoming `ReceiptRecord` is evicted, its 24-hex-char digest is atomically recorded in `retiredReceivedIds` in the same CAS write. Unfinalized pins (`cursor === undefined`), `retiredSentIds`, and `retiredReceivedIds` are never evicted; if `stored` messages, unfinalized pins, or either tombstone set exceed their cap or `maxMailboxBytes`, sends fail explicitly with `mailbox_full` before losing replay protection. Call `enroll({ caller, fork: true })` to rotate to a fresh opaque address with an empty mailbox and new replay history when a sender's tombstone capacity is full. Receipts for retained `stored` messages are never evicted.

If a recipient has already compacted a delivery whose sender receipt was interrupted, a retry replaces its pending pin with a retired sender ID in one atomic write. This frees receipt capacity and preserves replay protection. Overlapping sends with the same ID share a pinned destination. Once another attempt can deliver, a full mailbox observed by the first writer cannot release that pin. After an interruption, look up the receipt and reuse the exact original request if needed.

### Design rationale

- `CoreAgentMail` delegates sender identity strictly to trusted host metadata (`sessionKey` or `bindingHandle`) instead of reusable caller tokens so model-visible arguments and tool outputs never carry persistent credentials.
- Sender-side `sentReceipts` plus compact `retiredSentIds` tombstones ensure alias reassignment, partial delivery timeouts, or receipt compaction never silently reroute or redeliver a previously submitted `messageId`.
- `readInbox` returns the last returned message's cursor (preserving `since` on empty pages) and `ack` returns the highest issued cursor so callers never skip messages that arrive concurrently between reads.
- `ack` rejects ambiguous bare `messageIds` matching multiple senders and directs callers to per-inbox `cursors` or `scopedMessages`.

Unknown or higher `schemaVersion` values fail with `incompatible_schema` without overwriting. Unsupported `doc.get`/`doc.set` RPC faults (`-32601`, `method_not_found`, `incompatible`, `needs_update`) fail with `unsupported_backend`.

### Trust boundary

Plain Core documents serve a cooperating trusted team boundary. A writer with unrestricted Core document access can bypass application-level mailbox checks; treat all agent message bodies as untrusted data.

## Lifecycle, templates, server, machines and files

Additional `CoreTerminals` methods return `HcCoreFailure` (with `kind` from `HcCoreFailureKind`) or `Unknown` on failure:

- `run(options)`: `terminal.run` -> `HcRan` (`terminal`, `wait`, `output`).
- `kill(address, { caller })`: `terminal.kill` -> `HcFetched`.
- `rm(address, { caller })`: `terminal.rm` -> `HcRemoved` (`removed`).
- `keep(address, keep)`: `terminal.keep` -> `HcFetched`.
- `label(address, labels)`: `terminal.label` -> `HcFetched`.
- `interrupt(address, { timeout })`: `terminal.interrupt` -> `HcInterrupted` (`outcome`, `key`).
- `put(address, name, data)`: `terminal.put` -> `HcPut` (`path`, `bytes`).

Additional classes wrapping `CoreLink`:

- `CoreTemplates`: `list()` (`templates.list` -> `HcTemplates`).
- `CoreServer`: `status()` (`server.status` -> `HcServerStatus`).
- `CoreMachines`: `list()` (`machine.list` -> `HcMachineList`), `exec(options)` (`machine.exec` -> `HcExecuted`), `add(options)` (`machine.add` -> `HcMachine`), `connect(machine)` (`machine.connect` -> `HcMachineConnected`), `rename(machine, newName)` (`machine.rename` -> `HcMachine`), `rm(machine)` (`machine.rm` -> `HcRemoved`).
- `CoreFiles`: `read(path, options)` (`file.read` -> `HcFileRead`), `write(path, data, options)` (`file.write` -> `HcFileWritten`), `edit(path, edits, options)` (`file.edit` -> `HcFileWritten`).

`coreFailure(answer)` maps recognized `HcCoreFailureKind` faults to `HcCoreFailure` and leaves other failures as `Unknown`.

## Subscription filters

Pass `terminal`, `labels`, `childrenOf` and `docs` to `new CoreEvents({ path, ... })`. Labels require every named key and value to match. Document filters take exact names or prefixes ending in `*`. A document-only subscription gets an empty terminal snapshot. Pass a terminal as well to receive both its events and document changes. Typed options override corresponding keys in the existing raw `filter`.

## Constants

- `HcLabel`: `Tab` is `herdr.tab`, `Workspace` is `herdr.space`.
- `HcTerminalField`: the field names of a terminal row (`address`, `labels`, `state`, `status`, `app`, `foreground`, `pid`, `cwd`, `title`). `State` is used both for the row's live state and for the agent's state in `status`, as the wire does.
- `HcTerminalState`: `Live` (`live`) and `Finished` (`finished`), the values of a row's `state`.
- `HcReadField`: the fields of a `terminal.read` reply and its params (`terminal`, `lines`, `text`, `complete`, `how`, `why`) and the `hidden_finished` of `terminal.list`.
- `HcReadHow`: `Screen`, `History` and `Stitched`, the values of `how`. `HcReadWhy`: `Working`, `Blocked` and `Error`, the values of `why`.
- `HC_RPC_NOT_FOUND`: `-32000`, the JSON-RPC code of a row the core does not hold.

## What a terminal row looks like

The `event:created` data recorded from a real herdr-core (`src/core/test-kit/frames.ts`, masked) has these fields: `address`, `argv`, `cols`, `created_ms`, `cwd`, `exit_code`, `finished_ms`, `identity`, `keep`, `labels`, `name`, `notify`, `parent`, `pid`, `reason`, `reported`, `rm`, `rows`, `screen`, `signal`, `state`, `status`, `status_ms`, `template`, `title`, `turn`. A terminal with no agent has `labels: {}` and `status: null`, so it is not an `HcTerminal`. An agent terminal reports `status.app` and `status.state`. Placement labels are present when the terminal belongs to an app tab or workspace.

## The roster

`CoreRoster` folds the core feed (`events.feed` from `CoreEvents`) into a table of `HcTerminal`. Each fold returns a `RosterStep` with the typed deltas it caused, so a view redraws only what changed.

```ts
const roster = new CoreRoster();
for await (const feed of events.feed) {
  const step = roster.fold(feed);
  for (const delta of step.deltas) {
    // delta.kind is RosterChange.Added, Changed or Removed
  }
}
```

The roster needs no timer and does not dedupe on `seq`: each snapshot and missed feed replaces the rows it holds, and each event patches or adds one row.

### `CoreRoster`

| Member | Meaning |
| --- | --- |
| `fold(feed)` | Applies one `HcCoreFeed` (snapshot, event, heartbeat or missed) and returns a `RosterStep`. |
| `terminals` | The table, a `ReadonlyMap<HcAddress, HcTerminal>` of the agent terminals. |
| `get(address)` | The `HcTerminal` at an address, or `null`. |
| `addresses()` | Every live terminal address, shells included. A shell is not in `terminals`. |
| `revision` | A `Count` that rises on each snapshot, missed or event, and not on a heartbeat. |
| `seq` | The `seq` of the last snapshot, missed or event, or `null` before the first. A heartbeat does not move it. |
| `load(rows)` | Seeds or replaces the table from rows without bumping `revision`, and returns the deltas. |
| `loadIfCurrent(since, rows)` | Calls `load` only while `revision` is still `since`, else returns `null`. Use it to apply a read that raced a feed. |

A heartbeat fold returns no deltas. A snapshot or missed fold diffs the whole table: removed first, then changed, then added, each in table order. The first fold that seeds the table has `initial: true`.

### `RosterStep`

| Field | Type | Meaning |
| --- | --- | --- |
| `revision` | `Count` | The roster revision after this fold. |
| `seq` | `Count \| null` | The feed's `seq` after this fold. |
| `initial` | `boolean` | True on the fold that seeds an empty roster. |
| `deltas` | `readonly RosterDelta[]` | What the fold changed, in the order above. |
| `unknownType` | `NonEmptyText \| null` | The event type when it is not an `HcEventType`, so a newer core can be noticed; the row is not changed. |

### `RosterDelta`

A union of three shapes, discriminated by `kind`:

- `{ kind: 'added', terminal }` for a terminal that joined the table.
- `{ kind: 'changed', terminal, before }` for a terminal whose `HcTerminal` value changed; `before` is the value it replaced.
- `{ kind: 'removed', terminal }` for a terminal that left the table, with its last value.

### `HcEventType`

The core's terminal event types: `Created`, `Restarted`, `Removed`, `Foreground`, `Labels`, `Title`, `Status`, `Keep`, `Size`, `Finished`, `Lost`, `Turn` and `Doc`, as their wire strings (`created`, `restarted`, ...). `isHcEventType(input)` narrows an unknown string to one of them.

### How each event type changes a row

| Event type | Effect on the row | Delta |
| --- | --- | --- |
| `created` | Adds the row from the event data. | `added` |
| `restarted` | Replaces the row with the event data. | `changed` |
| `removed` | Deletes the row. | `removed` |
| `foreground` | Sets `foreground` to the event data (`cwd`, `pid`, ...). | `changed` |
| `labels` | Sets `labels`, which can move the terminal to another tab or workspace. | `changed` |
| `title` | Sets `title`. | `changed` |
| `status` | Sets `status`, `reported` and `records`. A `status` of `null` makes the terminal not an `HcTerminal`. | `changed`, or `removed` |
| `keep` | Sets `keep`. | `changed` only if the terminal value changed |
| `size` | Sets `cols` and `rows`. | `changed` only if the terminal value changed |
| `finished` | Sets `exit_code`, `finished_ms`, `reason`, `signal`, `state` to `finished`, and clears `foreground`. | `removed` |
| `lost` | The same patch as `finished`. | `removed` |
| `turn` | No row change. | none |
| `doc` | No row change. | none |

An event for an address the table never held changes nothing. The `terminal` of an event is used as its address; when it is `null`, the event data's `address` is used.

### `HcPatchField`

The field names a patch writes into a row: `Foreground`, `Labels`, `Title`, `Status`, `Reported`, `Records`, `Keep`, `Cols`, `Rows`, `ExitCode`, `FinishedMs`, `Reason`, `Signal` and `State`, as their wire names.

### `RosterChange`

The three delta kinds: `Added` (`added`), `Changed` (`changed`) and `Removed` (`removed`).

## Branded values

`Brand<Carrier, Name>` is the one brand marker of the SDK. A consumer names its own values with it and never declares a marker of its own:

```ts
import { brand, err, isOk, ok } from '@stateforge-labs/herdr-sdk/core';
import type { Brand, HcAddress, ParseFailure, Result } from '@stateforge-labs/herdr-sdk/core';

type PaneId = Brand<string, 'PaneId'>;

function parsePane(text: string, failure: ParseFailure): Result<PaneId, ParseFailure> {
  return text.length > 0 ? ok(brand<string, 'PaneId'>(text)) : err(failure);
}
```

A `PaneId` is not an `HcAddress`, and an `HcAddress` is not a `PaneId`, because the names differ. A plain `string` is neither. Because every consumer imports the same `Brand`, a value branded by a consumer and a value branded by the SDK are the same type family and can pass through one shared helper.

### `Brand<Carrier, Name>`

The type of a branded value: `Carrier` with a marker that carries `Name`. Import it from `@stateforge-labs/herdr-sdk/core`. Never redeclare the marker (`declare const marker: unique symbol`) in consumer code: a second marker makes a second, incompatible type.

### `brand<Carrier, Name>(value)`

An identity cast. Call it only inside a parser that has checked the value. Calling it on an unchecked value gives the type without the check.

### `ok(value)`, `err(error)`

Build a `Result`: `ok(v)` is `{ kind: 'ok', value: v }` and `err(e)` is `{ kind: 'err', error: e }`. Narrow with `isOk` and `isErr`. There is no behavior beyond the shape.

### `isFields(input)`

Narrows an `unknown` to `Fields` (a non-null object). `Fields` is `Readonly<Record<string, unknown>>`, the type of a wire object before it is parsed.
