// HERDR-ADR-0020
import {
  CoreText, HC_CALL_TIMEOUT, HC_DEFAULT_EXEC_SECONDS, HC_FILE_EDIT_METHOD, HC_FILE_READ_METHOD, HC_FILE_WRITE_METHOD,
  HC_MACHINE_ADD_METHOD, HC_MACHINE_CONNECT_METHOD, HC_MACHINE_EXEC_METHOD, HC_MACHINE_LIST_METHOD,
  HC_MACHINE_RENAME_METHOD, HC_MACHINE_RM_METHOD, HC_SERVER_STATUS_METHOD, HC_TEMPLATES_LIST_METHOD, HcField,
  OutcomeKind, UnknownWhy,
} from './constants.ts';
import type { HcMachineState } from './constants.ts';
import { isUnknown, unknown } from './errors.ts';
import type { HcCoreFailure, Unknown } from './errors.ts';
import { isBoolean, isFields, isNumber, isOk, isString, must, parseCount, parseText } from './kernel.ts';
import type { Count, Duration, Text } from './kernel.ts';
import type { CoreLink } from './link.ts';
import { coreFailure, removedAnswer, terminalRpcTimeout } from './terminal-rpc.ts';
import type { HcRemoved } from './terminal-rpc.ts';
import { parseHcParams } from './wire.ts';

export interface HcTemplateInfo {
  readonly name: Text;
  readonly description: Text;
  readonly command: Text;
  readonly error: string | null;
}

export interface HcTemplates {
  readonly kind: typeof OutcomeKind.Answer;
  readonly templates: readonly HcTemplateInfo[];
}

export interface HcCoreInfo {
  readonly id: Text;
  readonly name: Text;
}

export interface HcHolderInfo {
  readonly pid: Count;
  readonly instance: Text;
  readonly current: boolean;
  readonly terminals: Count;
}

export interface HcServerStatus {
  readonly kind: typeof OutcomeKind.Answer;
  readonly core: HcCoreInfo;
  readonly version: Text;
  readonly pid: Count;
  readonly uptimeMs: Count;
  readonly holder: HcHolderInfo | null;
  readonly holders: readonly HcHolderInfo[];
  readonly live: Count;
  readonly finished: Count;
  readonly installedBy: string | null;
  readonly keepsRunningAfterLogout: boolean | null;
  readonly logoutLingerUser: string | null;
}

export interface HcMachineView {
  readonly name: Text;
  readonly target: Text;
  readonly id: Text;
  readonly host: Text;
  readonly version: Text;
  readonly state: HcMachineState | Text;
  readonly session: string | null;
  readonly sinceMs: Count | null;
  readonly temporary: boolean;
  readonly via: boolean;
  readonly why: string | null;
  readonly keepsRunningAfterLogout: boolean | null;
  readonly logoutLingerUser: string | null;
}

export interface HcMachineList {
  readonly kind: typeof OutcomeKind.Answer;
  readonly machines: readonly HcMachineView[];
}

export interface HcMachineInfo {
  readonly name: Text;
  readonly target: Text;
  readonly id: Text;
  readonly host: Text;
  readonly version: Text;
  readonly session: string | null;
  readonly temporary: boolean;
  readonly via: boolean;
  readonly keepsRunningAfterLogout: boolean | null;
  readonly logoutLingerUser: string | null;
}

export interface HcMachine {
  readonly kind: typeof OutcomeKind.Answer;
  readonly machine: HcMachineInfo;
}

export interface HcMachineConnected {
  readonly kind: typeof OutcomeKind.Answer;
  readonly machine: HcMachineView;
}

export interface HcMachineAddOptions {
  readonly name?: string | null;
  readonly session?: string | null;
  readonly target?: string | null;
  readonly temporary?: boolean;
  readonly via?: string | null;
}

export interface HcExecOptions {
  readonly argv?: readonly string[];
  readonly line?: string | null;
  readonly cwd?: string | null;
  readonly env?: Readonly<Record<string, string>>;
  readonly input?: string | null;
  readonly on?: string | null;
  readonly timeout?: number | null;
}

export interface HcExecuted {
  readonly kind: typeof OutcomeKind.Answer;
  readonly stdout: Text;
  readonly stderr: Text;
  readonly code: number | null;
  readonly signal: number | null;
  readonly truncated: boolean;
  readonly timedOut: boolean;
  readonly ms: Count;
}

export interface HcFileOptions {
  readonly cwd?: string | null;
  readonly on?: string | null;
}

export interface HcFileReadOptions extends HcFileOptions {
  readonly limit?: number | null;
  readonly offset?: number | null;
}

export interface HcFileRead {
  readonly kind: typeof OutcomeKind.Answer;
  readonly text: Text;
  readonly first: Count;
  readonly last: Count;
  readonly lines: Count;
}

export interface HcFileEdit {
  readonly old: string;
  readonly new: string;
}

export interface HcFileWritten {
  readonly kind: typeof OutcomeKind.Answer;
  readonly path: Text;
  readonly bytes: Count;
}

const NO_PARAMS = must(parseHcParams({}));

function isRow(value: unknown): value is Readonly<Record<string, unknown>> {
  return isFields(value) && !Array.isArray(value);
}

function nullableString(value: unknown): value is string | null | undefined {
  return value == null || isString(value);
}

function nullableBoolean(value: unknown): value is boolean | null | undefined {
  return value == null || isBoolean(value);
}

function nullableInteger(value: unknown): value is number | null | undefined {
  return value == null || (isNumber(value) && Number.isSafeInteger(value));
}

function parseTemplate(input: unknown): HcTemplateInfo | null {
  if (!isRow(input)) {
    return null;
  }
  const name = parseText(input[HcField.Name]);
  const description = parseText(input[HcField.Description]);
  const command = parseText(input[HcField.Command]);
  const error = input[HcField.Error];
  if (!isOk(name) || !isOk(description) || !isOk(command) || !nullableString(error)) {
    return null;
  }
  return { name: name.value, description: description.value, command: command.value, error: error ?? null };
}

function parseHolder(input: unknown): HcHolderInfo | null {
  if (!isRow(input)) {
    return null;
  }
  const pid = parseCount(input[HcField.Pid]);
  const instance = parseText(input[HcField.Instance]);
  const current = input[HcField.Current];
  const terminals = parseCount(input[HcField.Terminals]);
  if (!isOk(pid) || !isOk(instance) || !isBoolean(current) || !isOk(terminals)) {
    return null;
  }
  return { pid: pid.value, instance: instance.value, current, terminals: terminals.value };
}

function parseCoreInfo(input: unknown): HcCoreInfo | null {
  if (!isRow(input)) {
    return null;
  }
  const id = parseText(input[HcField.Id]);
  const name = parseText(input[HcField.Name]);
  return isOk(id) && isOk(name) ? { id: id.value, name: name.value } : null;
}

function parseMachine(input: unknown): HcMachineView | null {
  if (!isRow(input)) {
    return null;
  }
  const name = parseText(input[HcField.Name]);
  const target = parseText(input[HcField.Target]);
  const id = parseText(input[HcField.Id]);
  const host = parseText(input[HcField.Host]);
  const version = parseText(input[HcField.Version]);
  const state = parseText(input[HcField.State]);
  const session = input[HcField.Session];
  const rawSince = input[HcField.SinceMs];
  const since = rawSince == null ? null : parseCount(rawSince);
  const temporary = input[HcField.Temporary];
  const via = input[HcField.Via];
  const why = input[HcField.Why];
  const keeps = input[HcField.KeepsRunningAfterLogout];
  const linger = input[HcField.LogoutLingerUser];
  if (!isOk(name) || !isOk(target) || !isOk(id) || !isOk(host) || !isOk(version) || !isOk(state)
      || !nullableString(session) || (since !== null && !isOk(since))
      || !nullableBoolean(temporary) || !nullableBoolean(via) || !nullableString(why)
      || !nullableBoolean(keeps) || !nullableString(linger)) {
    return null;
  }
  return {
    name: name.value, target: target.value, id: id.value, host: host.value, version: version.value,
    state: state.value, session: session ?? null, sinceMs: since?.value ?? null,
    temporary: temporary ?? false, via: via ?? false, why: why ?? null,
    keepsRunningAfterLogout: keeps ?? null, logoutLingerUser: linger ?? null,
  };
}

function parseFileWritten(input: unknown, detail: string): HcFileWritten | Unknown {
  if (isRow(input)) {
    const path = parseText(input[HcField.Path]);
    const bytes = parseCount(input[HcField.Bytes]);
    if (isOk(path) && isOk(bytes)) {
      return { kind: OutcomeKind.Answer, path: path.value, bytes: bytes.value };
    }
  }
  return unknown({ why: UnknownWhy.Unreadable, detail });
}

export function templatesAnswer(input: unknown): HcTemplates | Unknown {
  const rows = isRow(input) ? input[HcField.Templates] : undefined;
  if (Array.isArray(rows)) {
    const parsed: HcTemplateInfo[] = [];
    for (const row of rows) {
      const info = parseTemplate(row);
      if (info === null) {
        return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddTemplates });
      }
      parsed.push(info);
    }
    return { kind: OutcomeKind.Answer, templates: parsed };
  }
  return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddTemplates });
}

export function statusAnswer(input: unknown): HcServerStatus | Unknown {
  const rawHolders = isRow(input) ? input[HcField.Holders] : undefined;
  if (!isRow(input) || !Array.isArray(rawHolders)) {
    return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddStatus });
  }
  const core = parseCoreInfo(input[HcField.Core]);
  const version = parseText(input[HcField.Version]);
  const pid = parseCount(input[HcField.Pid]);
  const uptimeMs = parseCount(input[HcField.UptimeMs]);
  const rawHolder = input[HcField.Holder];
  const holder = rawHolder == null ? null : parseHolder(rawHolder);
  const live = parseCount(input[HcField.Live]);
  const finished = parseCount(input[HcField.Finished]);
  const installedBy = input[HcField.InstalledBy];
  const keeps = input[HcField.KeepsRunningAfterLogout];
  const linger = input[HcField.LogoutLingerUser];
  if (core === null || !isOk(version) || !isOk(pid) || !isOk(uptimeMs) || (rawHolder != null && holder === null)
      || !isOk(live) || !isOk(finished) || !nullableString(installedBy) || !nullableBoolean(keeps)
      || !nullableString(linger)) {
    return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddStatus });
  }
  const holders: HcHolderInfo[] = [];
  for (const row of rawHolders) {
    const parsed = parseHolder(row);
    if (parsed === null) {
      return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddStatus });
    }
    holders.push(parsed);
  }
  return {
    kind: OutcomeKind.Answer, core, version: version.value, pid: pid.value, uptimeMs: uptimeMs.value,
    holder, holders, live: live.value, finished: finished.value,
    installedBy: installedBy ?? null, keepsRunningAfterLogout: keeps ?? null, logoutLingerUser: linger ?? null,
  };
}

export function machinesAnswer(input: unknown): HcMachineList | Unknown {
  const rows = isRow(input) ? input[HcField.Machines] : undefined;
  if (Array.isArray(rows)) {
    const machines: HcMachineView[] = [];
    for (const row of rows) {
      const parsed = parseMachine(row);
      if (parsed === null) {
        return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddMachines });
      }
      machines.push(parsed);
    }
    return { kind: OutcomeKind.Answer, machines };
  }
  return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddMachines });
}

function parseMachineInfo(input: unknown): HcMachineInfo | null {
  if (!isRow(input)) {
    return null;
  }
  const name = parseText(input[HcField.Name]);
  const target = parseText(input[HcField.Target]);
  const id = parseText(input[HcField.Id]);
  const host = parseText(input[HcField.Host]);
  const version = parseText(input[HcField.Version]);
  const session = input[HcField.Session];
  const temporary = input[HcField.Temporary];
  const via = input[HcField.Via];
  const keeps = input[HcField.KeepsRunningAfterLogout];
  const linger = input[HcField.LogoutLingerUser];
  if (!isOk(name) || !isOk(target) || !isOk(id) || !isOk(host) || !isOk(version)
      || !nullableString(session) || !nullableBoolean(temporary) || !nullableBoolean(via)
      || !nullableBoolean(keeps) || !nullableString(linger)) {
    return null;
  }
  return {
    name: name.value, target: target.value, id: id.value, host: host.value, version: version.value,
    session: session ?? null, temporary: temporary ?? false, via: via ?? false,
    keepsRunningAfterLogout: keeps ?? null, logoutLingerUser: linger ?? null,
  };
}

export function machineAnswer(input: unknown): HcMachine | Unknown {
  const machine = parseMachineInfo(input);
  return machine === null
    ? unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddMachine })
    : { kind: OutcomeKind.Answer, machine };
}

export function machineViewAnswer(input: unknown): HcMachineConnected | Unknown {
  const machine = parseMachine(input);
  return machine === null
    ? unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddMachine })
    : { kind: OutcomeKind.Answer, machine };
}

export function execAnswer(input: unknown): HcExecuted | Unknown {
  if (isRow(input)) {
    const stdout = parseText(input[HcField.Stdout]);
    const stderr = parseText(input[HcField.Stderr]);
    const code = input[HcField.Code];
    const signal = input[HcField.Signal];
    const truncated = input[HcField.Truncated];
    const timedOut = input[HcField.TimedOut];
    const ms = parseCount(input[HcField.Ms]);
    if (isOk(stdout) && isOk(stderr) && nullableInteger(code) && nullableInteger(signal)
        && isBoolean(truncated) && isBoolean(timedOut) && isOk(ms)) {
      return {
        kind: OutcomeKind.Answer, stdout: stdout.value, stderr: stderr.value,
        code: code ?? null, signal: signal ?? null, truncated, timedOut, ms: ms.value,
      };
    }
  }
  return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddExec });
}

export function fileReadAnswer(input: unknown): HcFileRead | Unknown {
  if (isRow(input)) {
    const text = parseText(input[HcField.Text]);
    const first = parseCount(input[HcField.First]);
    const last = parseCount(input[HcField.Last]);
    const lines = parseCount(input[HcField.Lines]);
    if (isOk(text) && isOk(first) && isOk(last) && isOk(lines)) {
      return { kind: OutcomeKind.Answer, text: text.value, first: first.value, last: last.value, lines: lines.value };
    }
  }
  return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddFileRead });
}

export class CoreTemplates {
  private readonly link: CoreLink;
  private readonly timeout: Duration;

  constructor(link: CoreLink, timeout: Duration = HC_CALL_TIMEOUT) {
    this.link = link;
    this.timeout = timeout;
  }

  async list(): Promise<HcTemplates | Unknown> {
    const answer = await this.link.call(HC_TEMPLATES_LIST_METHOD, NO_PARAMS, this.timeout);
    return isUnknown(answer) ? answer : templatesAnswer(answer.value);
  }
}

export class CoreServer {
  private readonly link: CoreLink;
  private readonly timeout: Duration;

  constructor(link: CoreLink, timeout: Duration = HC_CALL_TIMEOUT) {
    this.link = link;
    this.timeout = timeout;
  }

  async status(): Promise<HcServerStatus | Unknown> {
    const answer = await this.link.call(HC_SERVER_STATUS_METHOD, NO_PARAMS, this.timeout);
    return isUnknown(answer) ? answer : statusAnswer(answer.value);
  }
}

export class CoreMachines {
  private readonly link: CoreLink;
  private readonly timeout: Duration | undefined;

  constructor(link: CoreLink, timeout?: Duration) {
    this.link = link;
    this.timeout = timeout;
  }

  async list(): Promise<HcMachineList | Unknown> {
    const answer = await this.link.call(HC_MACHINE_LIST_METHOD, NO_PARAMS, this.timeout ?? HC_CALL_TIMEOUT);
    return isUnknown(answer) ? answer : machinesAnswer(answer.value);
  }

  async add(options: HcMachineAddOptions = {}): Promise<HcMachine | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({
      [HcField.Name]: options.name, [HcField.Session]: options.session, [HcField.Target]: options.target,
      [HcField.Temporary]: options.temporary, [HcField.Via]: options.via,
    }));
    const answer = await this.link.call(HC_MACHINE_ADD_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    return isUnknown(answer) ? coreFailure(answer) : machineAnswer(answer.value);
  }

  async connect(machine: string): Promise<HcMachineConnected | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({ [HcField.Machine]: machine }));
    const answer = await this.link.call(HC_MACHINE_CONNECT_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    return isUnknown(answer) ? coreFailure(answer) : machineViewAnswer(answer.value);
  }

  async rename(machine: string, newName: string): Promise<HcMachine | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({ [HcField.Machine]: machine, [HcField.NewName]: newName }));
    const answer = await this.link.call(HC_MACHINE_RENAME_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    return isUnknown(answer) ? coreFailure(answer) : machineAnswer(answer.value);
  }

  async rm(machine: string): Promise<HcRemoved | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({ [HcField.Machine]: machine }));
    const answer = await this.link.call(HC_MACHINE_RM_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    return isUnknown(answer) ? coreFailure(answer) : removedAnswer(answer.value);
  }

  async exec(options: HcExecOptions = {}): Promise<HcExecuted | HcCoreFailure | Unknown> {
    const timeout = terminalRpcTimeout(options.timeout ?? HC_DEFAULT_EXEC_SECONDS, true, 0, this.timeout);
    if (!isNumber(timeout)) {
      return timeout;
    }
    const params = must(parseHcParams({
      [HcField.Argv]: options.argv, [HcField.Line]: options.line, [HcField.Cwd]: options.cwd,
      [HcField.Env]: options.env, [HcField.Input]: options.input, [HcField.On]: options.on,
      [HcField.Timeout]: options.timeout,
    }));
    const answer = await this.link.call(HC_MACHINE_EXEC_METHOD, params, timeout);
    return isUnknown(answer) ? coreFailure(answer) : execAnswer(answer.value);
  }
}

export class CoreFiles {
  private readonly link: CoreLink;
  private readonly timeout: Duration;

  constructor(link: CoreLink, timeout: Duration = HC_CALL_TIMEOUT) {
    this.link = link;
    this.timeout = timeout;
  }

  async read(path: string, options: HcFileReadOptions = {}): Promise<HcFileRead | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({
      [HcField.Path]: path, [HcField.Cwd]: options.cwd, [HcField.On]: options.on,
      [HcField.Limit]: options.limit, [HcField.Offset]: options.offset,
    }));
    const answer = await this.link.call(HC_FILE_READ_METHOD, params, this.timeout);
    return isUnknown(answer) ? coreFailure(answer) : fileReadAnswer(answer.value);
  }

  async write(path: string, data: string, options: HcFileOptions = {}): Promise<HcFileWritten | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({
      [HcField.Path]: path, [HcField.Data]: data, [HcField.Cwd]: options.cwd, [HcField.On]: options.on,
    }));
    const answer = await this.link.call(HC_FILE_WRITE_METHOD, params, this.timeout);
    return isUnknown(answer) ? coreFailure(answer) : parseFileWritten(answer.value, CoreText.OddFileWrite);
  }

  async edit(path: string, edits: readonly HcFileEdit[], options: HcFileOptions = {}): Promise<HcFileWritten | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({
      [HcField.Path]: path, [HcField.Edits]: edits, [HcField.Cwd]: options.cwd, [HcField.On]: options.on,
    }));
    const answer = await this.link.call(HC_FILE_EDIT_METHOD, params, this.timeout);
    return isUnknown(answer) ? coreFailure(answer) : parseFileWritten(answer.value, CoreText.OddFileEdit);
  }
}
