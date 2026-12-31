# `@stateforge-labs/herdr-sdk/app`: API reference

Pure, zero-spawn typed adapter for the documented `herdr-app` CLI (`ls`, `status`, `commands`, `shot`, `check`, `do`, `--version`) over an injected `AppRunner` port (`(args: readonly string[]) => Promise<string> | string`).

## Client

`new AppClient(runner, { deniedCommands? })` exposes:

- `ls()`: parses `herdr-app ls` into `AppLs` (`{ kind: 'answer', spaces }`).
- `status()`: parses `herdr-app status` into `AppStatus`.
- `commands()`: parses `herdr-app commands` into `AppCommands`.
- `shot(file?)`: builds validated args for `herdr-app shot [file]`.
- `check(folder)`: builds validated args for `herdr-app check <folder>` and returns `AppCheckAnswer`.
- `version()`: returns `{ kind: 'answer', version }`.
- `do(command, args?, options?)`: encodes args as a single JSON object argument, enforces `DEFAULT_DENIED_APP_COMMANDS`, validates `APP_TARGET_ID_ARGS` are string or null, requires non-empty string targets listed in `APP_REQUIRED_TARGET_ARG`, defaults `focus: false` for `APP_DEFAULT_NO_FOCUS_COMMANDS` (`space.new`, `tab.new`) unless `preserveFocusDefault: true`, and optionally validates against an `AppCommandSpec`.

## Builders, parsers and constants

- Builders: `buildAppDoArgs`, `buildAppShotArgs`, `buildAppCheckArgs`.
- Parsers: `parseAppLs`, `parseAppStatus`, `parseAppCommands`, `parseAppDoReply`, `parseAppCheck`.
- Failure guard: `isAppFailure` and `AppFailureKind` (`invalid-command`, `invalid-args`, `denied-command`, `runner-failed`, `unreadable`, `command-error`).
- Constants: `APP_BINARY`, `AppSubcommand`, `AppCommandName`, `DEFAULT_DENIED_APP_COMMANDS`, `APP_TARGET_ID_ARGS`, `APP_REQUIRED_TARGET_ARG`, `APP_DEFAULT_NO_FOCUS_COMMANDS`, `AppField`, `AppText`.

## Denied by default

`DEFAULT_DENIED_APP_COMMANDS`: `app.quit`, `app.restart`, `app.reset`, `app.update`, `app.download_update`, `app.update_core`, `app.hide`, `app.hide_others`, `app.show_all`, `window.close`.
