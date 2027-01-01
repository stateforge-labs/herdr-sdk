# Changelog

All notable changes to `@stateforge-labs/herdr-sdk`. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow semver, below 1.0.0 a minor may break.

## Unreleased

## 0.9.0 - 2027-01-01

### Added

- The main entry exports `resolveSocketPath` and `SocketPathOptions` for TUI discovery before connecting.
- `./core` supports server-side `all` and `labels` filters on `CoreTerminals.list`, optional `caller` on `get` and `read`, and an explicit environment for `hcCoreSocketPath`.
- `./core`: `CoreDocStore` (implemented directly by `CoreDocs`) and `CoreAgentMail` for versioned, bounded, compare-and-set runtime agent addressing and mailboxes over Core documents and optional `CoreEvents`, using trusted host `sessionKey`/`bindingHandle` metadata (no `bindingToken` login path or `tokenHash`), compact `a.` doc names (`<= 32` chars), bounded `retiredSentIds` replay tombstones (`replay_retired` on retired retries, `mailbox_full` before dropping tombstones, `enroll({ fork: true })` recovery), `CORE_AGENT_DOC_PREFIX`, `CORE_DOC_MAX_NAME_LENGTH`, `isValidCoreDocName`, `isCoreAgentDocName`, `agentMailDocNames`, `AgentMailStatus`, `MailState`, and `AgentMailErrorKind`.

### Fixed

- `CoreTerminals.get` rejects malformed terminal replies using the same validation as `keep` and `label`.

## 0.8.1 - 2026-12-31

### Fixed

- `./core`: validate `terminal.kill`, `terminal.keep`, and `terminal.label` replies and guard JSON argument validation against cyclic references.
- `./app`: require `options.spec.name` to match the invoked command in `buildAppDoArgs`.

## 0.8.0 - 2026-12-31

### Added

- `./core`: typed `herdr-core` `0.1.23` RPC coverage for `terminal.run`, `terminal.kill`, `terminal.rm`, `terminal.keep`, `terminal.label`, `terminal.interrupt`, `terminal.put` on `CoreTerminals`, plus `CoreTemplates` (`templates.list`), `CoreServer` (`server.status`), `CoreMachines` (`machine.list`, `machine.exec`, `machine.add`, `machine.connect`, `machine.rename`, `machine.rm`), and `CoreFiles` (`file.read`, `file.write`, `file.edit`). Added `HcCoreFailureKind`, `HcCoreFailure`, and `coreFailure`.
- `./app`: pure zero-spawn `herdr-app` CLI wrapper (`AppClient`, `buildAppDoArgs`, `buildAppShotArgs`, `buildAppCheckArgs`, `parseAppLs`, `parseAppStatus`, `parseAppCommands`, `parseAppDoReply`, `parseAppCheck`) over an injected `AppRunner` port, with JSON-object encoding, target-ID type checks, required target guards, default `focus: false` for `space.new`/`tab.new`, and `DEFAULT_DENIED_APP_COMMANDS`.

## 0.7.0 - 2026-12-14

### Added

- `./core`: typed terminal send and wait, including send refusals, child waits and message senders. `CoreDocs` provides versioned JSON reads and compare-and-set writes with a distinct conflict result. `CoreEvents` accepts typed terminal, label, child and document filters.
- `herdr-drift --core`: compare the packaged OpenRPC schema with the installed hc, including method parameter, result and error changes.

### Fixed

- `./core`: `CoreRoster` includes live agents started through plain `hc` or outside app tabs. `HcTerminal.tab` and `.workspace` each allow `null` when the corresponding label is missing or invalid.

## 0.6.0 - 2026-11-29

### Changed

- `./pane-tokens`: the brands (`TokenName`, `Owner` and the rest) use the `./core` brand marker, so a consumer's `Brand` from `./core` and the pane-token brands are one type (HERDR-ADR-0023). This is a type-level break below 1.0: 0.5.0 keyed its brands with `__brand`. Wire bytes are unchanged.
- `./pane-tokens`: the text fields of an `Exchange` and of a `FieldSpec` carry brands (`RequestPrefix`, `AnswerStage`, `EventName`, `OptIn`, `Timing`, `FieldName`, `FlagText`, `CharLimit`), `RequestFields` values are `FieldValue`, `RegistryRefusal.detail` is a `RefusalDetail`, `Refused.rawId` and a foreign-id answer carry an `IdText`, and `parseCapability` reads any value whole and keeps the names and versions its grammar matches as `OfferedName` and `OfferedVersion`. Build each with its checked constructor.
- `failureStage` and `terminalStage` return the literal template types `FailureStage` and `TerminalStage`; `isFailureStage` takes `unknown`.

### Added

- `./pane-tokens`: the checked constructors of the new brands (`fieldName`, `flagText`, `charLimit`, `wireText`, `fieldText`, `idText`, `idTextOf`, `requestPrefix`, `answerStage`, `eventName`, `optIn`, `timingName`, `timingMs`, `refusalDetail`, `charCount`, `segmentIndex`, `offeredName`, `offeredVersion`) and `Brand`, `Word`, `FlagValue`, `FieldValue` and `Timing`.
- `./pane-tokens`: the typed twins `takeRequests` (a map of `WireText`, a `SeenProbe` answering `seen` or `fresh`), `answerWrite` (a `WireText` stage), `capabilityValueTyped` (a `SettingCheck` answering `on` or `off`, with `SettingState` and `SeenState`), `TokenSnapshot`, `AnswerSplit`, `ExchangeEntry`, and the owner-keyed `answerPrefix`, with `FAILURE_PREFIX`, `REFUSED_PREFIX`, `UNSUPPORTED_PREFIX` and `ANSWER_SEPARATOR`, and `parseRequest`, `serializeRequest`, `answerValue`, `badIdValue`, `terminalsOf` and `idGrammarOf`.

## 0.5.0 - 2026-11-16

### Added

- `./pane-tokens`: the pure pane-token grammar, keyed by an `Owner`: checked names (`owner`, `tokenName`, `tokenValue`, `requestId`, `toolName`, `exchangeName`, `exchangeVersion`), exchanges (`defineExchange`, `answerToken`, `terminalStage`), the registry (`buildRegistry`, `ownerTable`, `wireNames`), the capability token (`capabilityToken`, `capabilityValue`, `parseCapability`), requesting and answering (`request`, `withdraw`, `observe`, `take`, `answer`) and the lease grammar (`leaseToken`, `leaseBlocked`, `LEASE_TTL_MS`, `LEASE_RETRY_MS`). Hand-written reference in `docs/api/pane-tokens.md`.
- `./typing`: `createTypingLease` and `withTypingLease` over the `PaneTokenStore` and `LeaseClock` ports, `typedLine` and `typeLine` over `PaneInput`, `pluginPaneOpen`, and `clientPaneTokens` and `clientPaneInput`, which bind the ports to a `PluginClient`.

### Changed

- Dependency gate: our own `@stateforge-labs` packages are exempt from the 14-day release age; their exact pins are still required. `tools/scripts/check-pins.ts` and `renovate.json` follow.

## 0.4.0 - 2026-11-08

### Added

- `./core`: `HcTerminal` and `parseHcTerminal`, the typed row of a live terminal that reports an agent under a labelled tab, with its field parsers (`parseHcAddress`, `parseHcPlacement`, `parseHcReport`, `parseHcForeground`), `hcAddressOf` and `hcTerminalEqual`; `parsePositiveCount` is re-exported. Hand-written reference in `docs/api/core.md`.
- `./core`: `CoreTerminals` makes the herdr-core reads typed (`list`, `get`, `read`) and settles each as an answer or an `Unknown`; `parseHcListing`, `parseHcScreen` and `lastLines` check the replies and trim a screen. The `lines` parameter of `terminal.read` is the history above the screen, and 0 is the visible screen only. `HcReadField`, `HcReadHow`, `HcReadWhy` and `HC_RPC_NOT_FOUND` describe the reply. Hand-written reference in `docs/api/core.md`.
- `./core`: `CoreRoster` folds the core feed (snapshot, events, missed) into a table of `HcTerminal` with typed added/changed/removed deltas and a revision; `HcEventType`, `HcPatchField`, `RosterChange` and `isHcEventType` describe the event vocabulary.
- `./core` exports `Brand`, `brand`, `ok`, `err`, `isFields` so a consumer's branded values share the SDK's brand marker.
- Main entry exports `UnsupportedWatchError`, `SubscriptionEventKind` and `ErrorCode` (`agent_blocked`, `agent_not_found`, `agent_prompt_stalled`).
- `watch()`: `Watch.update(subscriptions)` changes the subscription set (re-subscribes and yields a new `Live`); `WatchOptions.idleMs` resubscribes after that long without a frame. Reference in `docs/api/client.md`.
- `connectPlugin()` (main entry): the `connect()` surface plus `plugin.pane.open`, `plugin.pane.focus` and `plugin.pane.close`, for plugin authors. `PluginClient` and `ConnectPlugin` are its types. Reference in `docs/api/client.md`.

### Changed

- `plugin.pane.open`, `plugin.pane.focus` and `plugin.pane.close` return typed results (`plugin_pane_opened`, `plugin_pane_focused`, `plugin_pane_closed`) instead of `unknown`.

### Fixed

- `connect*()` honours `HERDR_SOCKET_PATH`, the variable herdr sets for plugins (before `HERDR_SOCKET`, which is kept). An empty variable counts as unset.
- Skill: the `./effect` row lists what the entry ships; `connectAdmin()` is 98 of the 102 methods (the four connection-scoped ones are on `hold()`).

## 0.3.1 - 2026-11-08

### Added

- Community health files: `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` and `SUPPORT.md`, and GitHub issue forms for bugs and feature requests.
- The README now has requirements, a table of contents, support, contributing and security sections, expected output for the first example, and a reference for `herdr-drift` and `herdr-skill` with their exit codes.
- `renovate.json` for the project's GitLab, with a 14-day release age.

### Changed

- The README describes only the published package. The repository layout, the drift workflow and the measured size table moved to `CONTRIBUTING.md`.
- `CHANGELOG.md` ships in the package. The package declares `main` and `types` fallbacks for tools that do not read `exports`.
- `NOTICE.md` and the README no longer cite a commit of an unpublished intermediate port.

## 0.3.0 - 2026-11-08

First release on the public npm registry.

### Added

- `@stateforge-labs/herdr-sdk/core`: a client of the herdr-core (`hc`) socket. `CoreLink` (calls with per-call timeouts, hello and
  generation check, reconnect with capped backoff), `CoreEvents` (the `events.subscribe` feed: snapshot, events, heartbeat watchdog,
  `missed` with a fresh snapshot), the wire parsers and `hcCoreSocketPath()`. Failures are `Unknown` values, never thrown.
- `@stateforge-labs/herdr-sdk/core/test-kit`: `FakeHcCore` scripted from recorded frames, `setupTest(t)` and `openWorld()`.
- `UnsupportedWatchError` (a `TypeError`) for a per-pane type `watchPaneSet` cannot follow yet.

### Changed

- The package is published as `@stateforge-labs/herdr-sdk` (earlier versions were private).
- Every error of the server client and its tools comes from one module; their names and messages are unchanged.
- The source tree is organised by product (`src/herdr/`, `src/core/`); the published subpaths are unchanged.

## 0.2.0 and 0.1.0

Private releases.

[Unreleased]: https://github.com/stateforge-labs/herdr-sdk/compare/v0.9.0...HEAD
[0.9.0]: https://github.com/stateforge-labs/herdr-sdk/compare/v0.8.1...v0.9.0
[0.8.1]: https://github.com/stateforge-labs/herdr-sdk/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/stateforge-labs/herdr-sdk/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/stateforge-labs/herdr-sdk/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/stateforge-labs/herdr-sdk/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/stateforge-labs/herdr-sdk/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/stateforge-labs/herdr-sdk/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/stateforge-labs/herdr-sdk/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/stateforge-labs/herdr-sdk/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/stateforge-labs/herdr-sdk/tree/v0.2.0
