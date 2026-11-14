# `@stateforge-labs/herdr-sdk/pane-tokens` and `/typing`: API reference

This reference is written by hand. The generated references are `methods.md` and `events.md` in this folder.

Two plugins on one pane talk through herdr pane tokens. `./pane-tokens` is the pure grammar of that talk: no socket, no clock. `./typing` holds the typing lease, typed lines and plugin pane requests; its effects go through ports, and `clientPaneTokens` and `clientPaneInput` bind the ports to a `PluginClient`.

Every name a consumer writes derives from its `Owner`. For the owner `tab-recap` the answer token of an exchange named `compact` is `tab-recap-compact`, the capability token is `tab-recap-x` and the lease token is `typing-tab-recap`.

## `./pane-tokens`

### Results and limits

| Export | What it is |
| --- | --- |
| `Result` | `{ kind: 'ok', value }` or `{ kind: 'err', error }` |
| `ok`, `err` | build a `Result` |
| `must` | the value of an ok `Result`; throws on err (for load-time constants) |
| `LIMITS` | `valueMax` 80, `nameMax` 32, `idMax` 16, `ownNamesPerPane` 10, `toolMax` 20, `exchangeMax` 16, `versionMax` 99 |

### Checked names

Each check returns a `Result` with a `Refusal` (`reason`: `empty`, `too-long`, `bad-characters` or `bad-grammar`; `subject`: what was checked).

| Export | Type it makes | Rule |
| --- | --- | --- |
| `owner` | `Owner` | 1 to 16 characters, lowercase letter first, then lowercase letters, digits and `-` |
| `tokenName` | `TokenName` | 1 to 32 of `A-Z a-z 0-9 _ -` |
| `tokenValue` | `TokenValue` | at most 80 characters, never truncated |
| `requestId` | `RequestId` | 1 to 16 characters; `IdGrammar` `legacy-length` refuses only `:`, `token-safe` allows `A-Z a-z 0-9 _ -` |
| `toolName` | `ToolName` | 1 to 20 of `A-Z a-z 0-9 _ -` |
| `exchangeName` | `ExchangeName` | 1 to 16 characters, lowercase letter first |
| `exchangeVersion` | `ExchangeVersion` | an integer from 1 to 99 |

`WordShape` is `word` or `pane-part` (letters and digits, never the word `refresh`).

### Exchanges

| Export | What it is |
| --- | --- |
| `Exchange` | one request and answer protocol: `owner`, `name`, `version`, `requestPrefix`, `request` (a list of `FieldSpec`), `answerStages`, `failureReasons`, `refusalReasons`, `unsupportedReasons`, `events`, `optIn`, `timing`, `truncatesAnswer` |
| `FieldSpec` | one field of a request value: the `id` first, then `word`, `flag` and `rest` fields, joined by `:` |
| `RequestFields` | the parsed fields of a request, with its `id` |
| `TokenMap`, `TokenWrite` | the tokens of a pane, and one token to write (`null` deletes) |
| `defineExchange` | identity, for type inference |
| `INTERRUPTED_REASON` | `interrupted`, the failure reason every exchange must declare |
| `Terminal`, `terminalStage` | a final answer (`failed`, `refused`, `unsupported`) and its stage text (`failed-<reason>` and so on) |
| `failureStage`, `isFailureStage` | write and recognise a `failed-` stage |
| `answerToken` | the answer token name, `<owner>-<exchange name>` |

### Registry and capability

| Export | What it is |
| --- | --- |
| `buildRegistry` | checks a set of exchanges of one owner: unique names and prefixes, no prefix inside another, `interrupted` declared, names at most 32 and answers at most 80 characters, at most 10 own names per pane. Refusals are `RegistryRefusal`; a set with no exchange or with two owners is `mixed-owners` |
| `Registry` | `owner`, `exchanges`, `ownNames` |
| `OwnerTable`, `ownerTable` | the names the owner writes and the request prefixes it reads |
| `wireNames` | every name of the registry on the wire: the capability token, `failed-`, and each request prefix, answer token and event |
| `capabilityToken` | `<owner>-x` |
| `capabilityValue`, `parseCapability`, `Capability` | the advertised exchanges and kinds version, for example `compact1,handoff1,kinds2`, and its parsed form |

### Requesting and answering

| Export | What it is |
| --- | --- |
| `request`, `withdraw` | the token writes that place or clear a request of a tool |
| `observe`, `AnswerState` | read the answer token for a request id: `not-seen`, a live stage, `failed`, `refused`, `unsupported`, `foreign-id` or `unreadable` |
| `take`, `SeenCheck`, `Taken`, `Refused`, `Taking` | read the requests of a pane: taken requests, and bad ids refused with `failed-bad-id` |
| `answer` | the token write of an answer stage |

### Lease grammar

| Export | What it is |
| --- | --- |
| `LEASE_TTL_MS` | 60000 |
| `LEASE_RETRY_MS` | 1000 |
| `leaseToken` | `typing-<owner>` |
| `leaseBlocked` | true when another `typing-*` token holds an earlier stamp, or the same stamp and a smaller name |

## `./typing`

| Export | What it is |
| --- | --- |
| `PaneId` | a herdr pane id (`pane_id`) |
| `PaneTokenStore`, `TokenFault` | the token port: `read` returns every string token of the pane, `report` merges tokens (`null` deletes); neither throws, a failure is `err` with `why` `unreachable` or `refused` |
| `PaneInput` | the input port: `sendText`, `sendKeys`; failures throw and are never retried |
| `LeaseClock` | `now()` in epoch milliseconds and `pause(ms)` |
| `createTypingLease`, `TypingLease`, `Acquired` | write the stamp, read it back, and step back when an earlier foreign stamp holds the pane; `acquire` answers `taken`, `busy` or `unavailable` |
| `LeaseEvent` | `LeaseTaken`, `LeaseBusy`, `LeaseUnavailable` (once per outage) and `LeaseReleased`, given to `onEvent` |
| `withTypingLease`, `Leased` | run work under the lease: `busy` skips it, `unavailable` runs it without the lease |
| `typedLine`, `TypedLine`, `LineRefusal` | a line of pieces without CR or LF |
| `typeLine` | send each piece, pause the enter delay, press enter |
| `pluginPaneOpen`, `PluginPaneRequest`, `PanePlacement` | the `plugin.pane.open` parameters for a split or popup pane of the owner |
| `clientPaneTokens`, `clientPaneInput` | the two ports over a `PluginClient` (`pane.get`, `pane.report_metadata`, `pane.send_text`, `pane.send_keys`) |
