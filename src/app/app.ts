import { OutcomeKind } from '../core/constants.ts';
import { err, isBoolean, isFields, isNumber, isOk, isString, ok } from '../core/kernel.ts';
import type { Result } from '../core/kernel.ts';
import {
  APP_DEFAULT_NO_FOCUS_COMMANDS, APP_REQUIRED_TARGET_ARG, APP_TARGET_ID_ARGS, AppFailureKind, AppField,
  AppSubcommand, AppText, DEFAULT_DENIED_APP_COMMANDS,
} from './constants.ts';

export type AppRunner = (args: readonly string[]) => Promise<string> | string;

export interface AppFailure {
  readonly kind: AppFailureKind;
  readonly detail: string;
}

export type AppArgsResult = Result<readonly string[], AppFailure>;

export interface AppCommandArgSpec {
  readonly name: string;
  readonly required: boolean;
}

export interface AppCommandSpec {
  readonly name: string;
  readonly args: readonly AppCommandArgSpec[];
  readonly about: string;
}

export interface AppTerminalRow {
  readonly terminal: string;
  readonly pane: string;
  readonly status: string | null;
  readonly app: string | null;
  readonly name: string | null;
  readonly sub_agents: readonly unknown[];
}

export interface AppTabRow {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
  readonly settled: boolean;
  readonly terminals: readonly AppTerminalRow[];
}

export interface AppSpaceRow {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly machine: string | null;
  readonly active: boolean;
  readonly tabs: readonly AppTabRow[];
}

export interface AppLs {
  readonly kind: typeof OutcomeKind.Answer;
  readonly spaces: readonly AppSpaceRow[];
}

export interface AppStatus {
  readonly kind: typeof OutcomeKind.Answer;
  readonly zoom: number;
  readonly font_size: number;
  readonly ui_font_size: number;
  readonly space: string | null;
  readonly tab: string | null;
  readonly focused_pane: string | null;
  readonly layout: string | null;
  readonly agent: string | null;
  readonly floats: Readonly<Record<string, unknown>>;
  readonly overlays: readonly unknown[];
  readonly errors: readonly unknown[];
}

export interface AppCommands {
  readonly kind: typeof OutcomeKind.Answer;
  readonly commands: readonly AppCommandSpec[];
}

export interface AppDoAnswer {
  readonly kind: typeof OutcomeKind.Answer;
  readonly result: Readonly<Record<string, unknown>>;
}

export interface AppOutputAnswer {
  readonly kind: typeof OutcomeKind.Answer;
  readonly output: string;
}

export interface AppCheckAnswer extends AppOutputAnswer {
  readonly result: Readonly<Record<string, unknown>> | readonly unknown[] | null;
}

export interface AppVersionAnswer {
  readonly kind: typeof OutcomeKind.Answer;
  readonly version: string;
}

export type AppCommandArgs = Readonly<Record<string, unknown>>;

export interface AppSpaceNewArgs {
  readonly name?: string;
  readonly folder?: string;
  readonly tab?: string;
  readonly argv?: readonly string[];
  readonly task?: string;
  readonly machine?: string;
  readonly focus?: boolean;
}

export interface AppTabNewArgs {
  readonly name?: string;
  readonly space?: string;
  readonly folder?: string;
  readonly argv?: readonly string[];
  readonly task?: string;
  readonly mod?: string;
  readonly props?: Readonly<Record<string, unknown>>;
  readonly focus?: boolean;
}

export interface AppPaneSplitArgs {
  readonly direction: 'right' | 'down';
  readonly pane?: string;
  readonly argv?: readonly string[];
  readonly mod?: string;
  readonly props?: Readonly<Record<string, unknown>>;
}

export interface AppDoOptions {
  readonly deniedCommands?: readonly string[];
  readonly spec?: AppCommandSpec;
  readonly preserveFocusDefault?: boolean;
}

const COMMAND_PATTERN = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const ARG_KEY_PATTERN = /^[a-z][a-z0-9_]*$/;
const CONTROL_PATTERN = /[\u0000-\u001f\u007f]/;
const LEADING_DASH = '-';

function isRow(value: unknown): value is Readonly<Record<string, unknown>> {
  return isFields(value) && !Array.isArray(value);
}

function nullableString(value: unknown): value is string | null | undefined {
  return value == null || isString(value);
}

function fail(kind: AppFailureKind, detail: string): AppFailure {
  return { kind, detail };
}

export function isAppFailure<T extends { readonly kind: string }>(value: T | AppFailure): value is AppFailure {
  return Object.values(AppFailureKind).includes(value.kind as AppFailureKind);
}

function validPathArg(value: string): boolean {
  return value.length > 0 && !value.startsWith(LEADING_DASH) && !CONTROL_PATTERN.test(value);
}

function isValidJsonArg(value: unknown, seen: WeakSet<object> = new WeakSet()): boolean {
  if (value === null || isBoolean(value)) {
    return true;
  }
  if (isNumber(value)) {
    return Number.isFinite(value);
  }
  if (isString(value)) {
    return !value.includes('\0');
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return false;
    }
    seen.add(value);
    const valid = value.every((item) => isValidJsonArg(item, seen));
    seen.delete(value);
    return valid;
  }
  if (isRow(value)) {
    if (seen.has(value)) {
      return false;
    }
    seen.add(value);
    const valid = Object.entries(value).every(([k, v]) => !k.includes('\0') && isValidJsonArg(v, seen));
    seen.delete(value);
    return valid;
  }
  return false;
}

function sanitizeArgs(command: string, raw: AppCommandArgs | undefined, options: AppDoOptions): Result<Record<string, unknown>, AppFailure> {
  if (raw !== undefined && !isRow(raw)) {
    return err(fail(AppFailureKind.InvalidArgs, AppText.InvalidArgsObject));
  }
  if (options.spec !== undefined && options.spec.name !== command) {
    return err(fail(AppFailureKind.InvalidArgs, AppText.InvalidCommand(options.spec.name)));
  }
  const clean: Record<string, unknown> = {};
  const entries = raw === undefined ? [] : Object.entries(raw);
  const specArgs = options.spec === undefined ? null : new Map(options.spec.args.map((arg) => [arg.name, arg.required]));

  for (const [key, value] of entries) {
    if (!ARG_KEY_PATTERN.test(key)) {
      return err(fail(AppFailureKind.InvalidArgs, AppText.InvalidArgKey(key)));
    }
    if (value === undefined) {
      continue;
    }
    if (specArgs !== null && !specArgs.has(key)) {
      return err(fail(AppFailureKind.InvalidArgs, AppText.UnknownArg(command, key)));
    }
    if (APP_TARGET_ID_ARGS.includes(key) && value !== null && !isString(value)) {
      return err(fail(AppFailureKind.InvalidArgs, AppText.InvalidTargetId(key)));
    }
    if (!isValidJsonArg(value)) {
      return err(fail(AppFailureKind.InvalidArgs, AppText.InvalidArgValue(key)));
    }
    clean[key] = value;
  }

  const requiredTarget = Object.hasOwn(APP_REQUIRED_TARGET_ARG, command) ? APP_REQUIRED_TARGET_ARG[command] : undefined;
  if (requiredTarget !== undefined) {
    const value = clean[requiredTarget];
    if (!isString(value) || value.trim().length === 0) {
      return err(fail(AppFailureKind.InvalidArgs, AppText.MissingTargetId(command, requiredTarget)));
    }
  }

  if (options.preserveFocusDefault !== true && APP_DEFAULT_NO_FOCUS_COMMANDS.includes(command) && !Object.hasOwn(clean, AppField.Focus)) {
    clean[AppField.Focus] = false;
  }

  if (specArgs !== null) {
    for (const [name, required] of specArgs) {
      if (required && (!Object.hasOwn(clean, name) || clean[name] === null)) {
        return err(fail(AppFailureKind.InvalidArgs, AppText.MissingArg(command, name)));
      }
    }
  }

  return ok(clean);
}

export function buildAppShotArgs(file?: string): AppArgsResult {
  if (file === undefined) {
    return ok([AppSubcommand.Shot]);
  }
  return validPathArg(file) ? ok([AppSubcommand.Shot, file]) : err(fail(AppFailureKind.InvalidArgs, AppText.InvalidPath));
}

export function buildAppCheckArgs(folder: string): AppArgsResult {
  return validPathArg(folder) ? ok([AppSubcommand.Check, folder]) : err(fail(AppFailureKind.InvalidArgs, AppText.InvalidPath));
}

export function buildAppDoArgs(command: string, args?: AppCommandArgs, options: AppDoOptions = {}): AppArgsResult {
  if (!COMMAND_PATTERN.test(command)) {
    return err(fail(AppFailureKind.InvalidCommand, AppText.InvalidCommand(command)));
  }
  const denied = options.deniedCommands ?? DEFAULT_DENIED_APP_COMMANDS;
  if (denied.includes(command)) {
    return err(fail(AppFailureKind.DeniedCommand, AppText.DeniedCommand(command)));
  }
  const clean = sanitizeArgs(command, args, options);
  if (!isOk(clean)) {
    return clean;
  }
  const keys = Object.keys(clean.value);
  if (keys.length === 0) {
    return ok([AppSubcommand.Do, command]);
  }
  let encoded: string;
  try {
    encoded = JSON.stringify(clean.value);
  } catch {
    return err(fail(AppFailureKind.InvalidArgs, AppText.InvalidArgsObject));
  }
  return ok([AppSubcommand.Do, command, encoded]);
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function parseTerminalRow(input: unknown): AppTerminalRow | null {
  if (!isRow(input)) {
    return null;
  }
  const terminal = input[AppField.Terminal];
  const pane = input[AppField.Pane];
  const status = input[AppField.Status];
  const app = input[AppField.App];
  const name = input[AppField.Name];
  const subAgents = input[AppField.SubAgents];
  if (!isString(terminal) || !isString(pane) || !nullableString(status) || !nullableString(app)
      || !nullableString(name) || !Array.isArray(subAgents)) {
    return null;
  }
  return { terminal, pane, status: status ?? null, app: app ?? null, name: name ?? null, sub_agents: subAgents };
}

function parseTabRow(input: unknown): AppTabRow | null {
  if (!isRow(input)) {
    return null;
  }
  const id = input[AppField.Id];
  const name = input[AppField.Name];
  const active = input[AppField.Active];
  const settled = input[AppField.Settled];
  const rawTerminals = input[AppField.Terminals];
  if (!isString(id) || !isString(name) || !isBoolean(active) || !isBoolean(settled) || !Array.isArray(rawTerminals)) {
    return null;
  }
  const terminals: AppTerminalRow[] = [];
  for (const row of rawTerminals) {
    const parsed = parseTerminalRow(row);
    if (parsed === null) {
      return null;
    }
    terminals.push(parsed);
  }
  return { id, name, active, settled, terminals };
}

function parseSpaceRow(input: unknown): AppSpaceRow | null {
  if (!isRow(input)) {
    return null;
  }
  const id = input[AppField.Id];
  const name = input[AppField.Name];
  const folder = input[AppField.Folder];
  const machine = input[AppField.Machine];
  const active = input[AppField.Active];
  const rawTabs = input[AppField.Tabs];
  if (!isString(id) || !isString(name) || !isString(folder) || !nullableString(machine) || !isBoolean(active) || !Array.isArray(rawTabs)) {
    return null;
  }
  const tabs: AppTabRow[] = [];
  for (const row of rawTabs) {
    const parsed = parseTabRow(row);
    if (parsed === null) {
      return null;
    }
    tabs.push(parsed);
  }
  return { id, name, folder, machine: machine ?? null, active, tabs };
}

export function parseAppLs(raw: string): AppLs | AppFailure {
  const parsed = parseJson(raw);
  const rawSpaces = isRow(parsed) ? parsed[AppField.Spaces] : undefined;
  if (!Array.isArray(rawSpaces)) {
    return fail(AppFailureKind.Unreadable, AppText.OddLs);
  }
  const spaces: AppSpaceRow[] = [];
  for (const row of rawSpaces) {
    const space = parseSpaceRow(row);
    if (space === null) {
      return fail(AppFailureKind.Unreadable, AppText.OddLs);
    }
    spaces.push(space);
  }
  return { kind: OutcomeKind.Answer, spaces };
}

export function parseAppStatus(raw: string): AppStatus | AppFailure {
  const parsed = parseJson(raw);
  if (!isRow(parsed)) {
    return fail(AppFailureKind.Unreadable, AppText.OddStatus);
  }
  const zoom = parsed[AppField.Zoom];
  const fontSize = parsed[AppField.FontSize];
  const uiFontSize = parsed[AppField.UiFontSize];
  const space = parsed[AppField.Space];
  const tab = parsed[AppField.Tab];
  const focusedPane = parsed[AppField.FocusedPane];
  const layout = parsed[AppField.Layout];
  const agent = parsed[AppField.Agent];
  const floats = parsed[AppField.Floats];
  const overlays = parsed[AppField.Overlays];
  const errors = parsed[AppField.Errors];
  if (!isNumber(zoom) || !isNumber(fontSize) || !isNumber(uiFontSize)
      || !nullableString(space) || !nullableString(tab) || !nullableString(focusedPane)
      || !nullableString(layout) || !nullableString(agent)
      || !isRow(floats) || !Array.isArray(overlays) || !Array.isArray(errors)) {
    return fail(AppFailureKind.Unreadable, AppText.OddStatus);
  }
  return {
    kind: OutcomeKind.Answer, zoom, font_size: fontSize, ui_font_size: uiFontSize,
    space: space ?? null, tab: tab ?? null, focused_pane: focusedPane ?? null,
    layout: layout ?? null, agent: agent ?? null, floats, overlays, errors,
  };
}

export function parseAppCommands(raw: string): AppCommands | AppFailure {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed)) {
    return fail(AppFailureKind.Unreadable, AppText.OddCommands);
  }
  const commands: AppCommandSpec[] = [];
  for (const row of parsed) {
    if (!isRow(row)) {
      return fail(AppFailureKind.Unreadable, AppText.OddCommands);
    }
    const name = row[AppField.Name];
    const rawArgs = row[AppField.Args];
    const about = row[AppField.About];
    if (!isString(name) || !Array.isArray(rawArgs) || !isString(about)) {
      return fail(AppFailureKind.Unreadable, AppText.OddCommands);
    }
    const args: AppCommandArgSpec[] = [];
    for (const arg of rawArgs) {
      if (!isRow(arg)) {
        return fail(AppFailureKind.Unreadable, AppText.OddCommands);
      }
      const argName = arg[AppField.Name];
      const required = arg[AppField.Required];
      if (!isString(argName) || !isBoolean(required)) {
        return fail(AppFailureKind.Unreadable, AppText.OddCommands);
      }
      args.push({ name: argName, required });
    }
    commands.push({ name, args, about });
  }
  return { kind: OutcomeKind.Answer, commands };
}

export function parseAppDoReply(raw: string): AppDoAnswer | AppFailure {
  const parsed = parseJson(raw);
  if (!isRow(parsed)) {
    return fail(AppFailureKind.Unreadable, AppText.OddDo);
  }
  const error = parsed[AppField.Error];
  if (isString(error)) {
    return fail(AppFailureKind.CommandError, error);
  }
  return { kind: OutcomeKind.Answer, result: parsed };
}

export function parseAppCheck(raw: string): AppCheckAnswer {
  const output = raw.trim();
  const parsed = parseJson(output);
  const result = isRow(parsed) || Array.isArray(parsed) ? parsed : null;
  return { kind: OutcomeKind.Answer, output, result };
}

export class AppClient {
  private readonly runner: AppRunner;
  private readonly deniedCommands: readonly string[];

  constructor(runner: AppRunner, options: { readonly deniedCommands?: readonly string[] } = {}) {
    this.runner = runner;
    this.deniedCommands = options.deniedCommands ?? DEFAULT_DENIED_APP_COMMANDS;
  }

  private async run(args: readonly string[]): Promise<Result<string, AppFailure>> {
    try {
      return ok(await this.runner(args));
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      return err(fail(AppFailureKind.RunnerFailed, AppText.RunnerFailed(detail)));
    }
  }

  async ls(): Promise<AppLs | AppFailure> {
    const out = await this.run([AppSubcommand.Ls]);
    return isOk(out) ? parseAppLs(out.value) : out.error;
  }

  async status(): Promise<AppStatus | AppFailure> {
    const out = await this.run([AppSubcommand.Status]);
    return isOk(out) ? parseAppStatus(out.value) : out.error;
  }

  async commands(): Promise<AppCommands | AppFailure> {
    const out = await this.run([AppSubcommand.Commands]);
    return isOk(out) ? parseAppCommands(out.value) : out.error;
  }

  async shot(file?: string): Promise<AppOutputAnswer | AppFailure> {
    const args = buildAppShotArgs(file);
    if (!isOk(args)) {
      return args.error;
    }
    const out = await this.run(args.value);
    return isOk(out) ? { kind: OutcomeKind.Answer, output: out.value.trim() } : out.error;
  }

  async check(folder: string): Promise<AppCheckAnswer | AppFailure> {
    const args = buildAppCheckArgs(folder);
    if (!isOk(args)) {
      return args.error;
    }
    const out = await this.run(args.value);
    return isOk(out) ? parseAppCheck(out.value) : out.error;
  }

  async version(): Promise<AppVersionAnswer | AppFailure> {
    const out = await this.run([AppSubcommand.Version]);
    if (!isOk(out)) {
      return out.error;
    }
    const version = out.value.trim();
    return version.length > 0 ? { kind: OutcomeKind.Answer, version } : fail(AppFailureKind.Unreadable, AppText.OddVersion);
  }

  async do(command: string, args?: AppCommandArgs, options: AppDoOptions = {}): Promise<AppDoAnswer | AppFailure> {
    const built = buildAppDoArgs(command, args, { ...options, deniedCommands: options.deniedCommands ?? this.deniedCommands });
    if (!isOk(built)) {
      return built.error;
    }
    const out = await this.run(built.value);
    return isOk(out) ? parseAppDoReply(out.value) : out.error;
  }
}
