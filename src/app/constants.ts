export const APP_BINARY = 'herdr-app';

export const AppSubcommand = {
  Ls: 'ls',
  Status: 'status',
  Commands: 'commands',
  Shot: 'shot',
  Check: 'check',
  Do: 'do',
  Version: '--version',
} as const;
export type AppSubcommand = (typeof AppSubcommand)[keyof typeof AppSubcommand];

export const AppCommandName = {
  SpaceNew: 'space.new',
  SpaceClose: 'space.close',
  TabNew: 'tab.new',
  TabClose: 'tab.close',
  PaneSplit: 'pane.split',
  PaneClose: 'pane.close',
  TerminalKill: 'terminal.kill',
  TerminalSendKey: 'terminal.send_key',
  AppQuit: 'app.quit',
  AppRestart: 'app.restart',
  AppReset: 'app.reset',
  AppUpdate: 'app.update',
  AppDownloadUpdate: 'app.download_update',
  AppUpdateCore: 'app.update_core',
  AppHide: 'app.hide',
  AppHideOthers: 'app.hide_others',
  AppShowAll: 'app.show_all',
  WindowClose: 'window.close',
} as const;

export const DEFAULT_DENIED_APP_COMMANDS: readonly string[] = [
  AppCommandName.AppQuit,
  AppCommandName.AppRestart,
  AppCommandName.AppReset,
  AppCommandName.AppUpdate,
  AppCommandName.AppDownloadUpdate,
  AppCommandName.AppUpdateCore,
  AppCommandName.AppHide,
  AppCommandName.AppHideOthers,
  AppCommandName.AppShowAll,
  AppCommandName.WindowClose,
];

export const APP_TARGET_ID_ARGS: readonly string[] = ['id', 'pane', 'space', 'target', 'terminal'];

export const APP_REQUIRED_TARGET_ARG: Readonly<Record<string, string>> = {
  [AppCommandName.SpaceClose]: 'id',
  [AppCommandName.TabClose]: 'id',
  [AppCommandName.PaneClose]: 'pane',
  [AppCommandName.TerminalKill]: 'terminal',
  [AppCommandName.TerminalSendKey]: 'terminal',
};

export const APP_DEFAULT_NO_FOCUS_COMMANDS: readonly string[] = [
  AppCommandName.SpaceNew,
  AppCommandName.TabNew,
];

export const AppField = {
  Spaces: 'spaces',
  Tabs: 'tabs',
  Terminals: 'terminals',
  SubAgents: 'sub_agents',
  Id: 'id',
  Name: 'name',
  Folder: 'folder',
  Machine: 'machine',
  Active: 'active',
  Settled: 'settled',
  Terminal: 'terminal',
  Pane: 'pane',
  Status: 'status',
  App: 'app',
  Zoom: 'zoom',
  FontSize: 'font_size',
  UiFontSize: 'ui_font_size',
  Space: 'space',
  Tab: 'tab',
  FocusedPane: 'focused_pane',
  Layout: 'layout',
  Agent: 'agent',
  Floats: 'floats',
  Overlays: 'overlays',
  Errors: 'errors',
  Args: 'args',
  Required: 'required',
  About: 'about',
  Error: 'error',
  Focus: 'focus',
} as const;

export const AppFailureKind = {
  InvalidCommand: 'invalid-command',
  InvalidArgs: 'invalid-args',
  DeniedCommand: 'denied-command',
  RunnerFailed: 'runner-failed',
  Unreadable: 'unreadable',
  CommandError: 'command-error',
} as const;
export type AppFailureKind = (typeof AppFailureKind)[keyof typeof AppFailureKind];

export const AppText = {
  InvalidCommand: (command: string): string => `invalid herdr-app command: ${command}`,
  DeniedCommand: (command: string): string => `denied herdr-app command: ${command}`,
  InvalidPath: 'path must be non-empty, must not start with "-", and must not contain control characters',
  InvalidArgsObject: 'command args must be a plain JSON object',
  InvalidArgKey: (key: string): string => `invalid argument name: ${key}`,
  InvalidArgValue: (key: string): string => `invalid argument value for ${key}`,
  UnknownArg: (command: string, key: string): string => `unknown argument ${key} for ${command}`,
  MissingArg: (command: string, key: string): string => `missing required argument ${key} for ${command}`,
  InvalidTargetId: (key: string): string => `target argument ${key} must be a string or null`,
  MissingTargetId: (command: string, key: string): string => `command ${command} requires non-empty string target argument ${key}`,
  OddLs: 'herdr-app ls answered with an unexpected shape',
  OddStatus: 'herdr-app status answered with an unexpected shape',
  OddCommands: 'herdr-app commands answered with an unexpected shape',
  OddDo: 'herdr-app do answered with an unexpected shape',
  OddVersion: 'herdr-app --version returned empty output',
  RunnerFailed: (detail: string): string => `herdr-app runner failed: ${detail}`,
} as const;
