// HERDR-ADR-0020
// terminal.read line semantics (from `hc read --help` and the hc binary): `lines` is the count of history lines above the screen; 0 is the visible screen only, not "all". `how` is screen, history or stitched. `complete` is false when part of what was asked may be missing. `why` says why only the screen was read: working, blocked or error.
import {
  CoreText, HC_CALL_TIMEOUT, HC_DEFAULT_INTERRUPT_SECONDS, HC_GET_METHOD, HC_INTERRUPT_METHOD, HC_KEEP_METHOD,
  HC_KEYS_METHOD, HC_KILL_METHOD, HC_LABEL_METHOD, HC_LINE_SEPARATOR, HC_LIST_METHOD, HC_PUT_METHOD, HC_READ_METHOD, HC_RM_METHOD,
  HC_RPC_NOT_FOUND, HC_RUN_METHOD, HC_SEND_DELIVERY_MS, HC_SEND_METHOD, HC_WAIT_METHOD, HcField, HcReadField,
  HcTerminalField, OutcomeKind, ParseFailureKind, UnknownWhy,
} from './constants.ts';
import { isUnknown, unknown } from './errors.ts';
import type { HcCoreFailure, HcSendFailure, ParseFailure, Unknown } from './errors.ts';
import { err, isBoolean, isErr, isFields, isNumber, isOk, isString, must, ok, parseCount, parseText } from './kernel.ts';
import type { Count, Duration, Result, Text } from './kernel.ts';
import { CoreLink } from './link.ts';
import { coreFailure, interruptAnswer, keysAnswer, putAnswer, removedAnswer, runAnswer, sendAnswer, sendFailure, terminalRpcTimeout, waitAnswer } from './terminal-rpc.ts';
import type {
  HcCallerOnlyOptions, HcInterruptOptions, HcInterrupted, HcKeysOptions, HcKeysSent, HcPut, HcRan, HcRemoved, HcRunOptions,
  HcSendOptions, HcSent, HcWaitChildrenOptions, HcWaited, HcWaitOptions,
} from './terminal-rpc.ts';
import { parseHcAddress } from './terminal.ts';
import type { HcAddress } from './terminal.ts';
import { parseHcParams, parseHcPayload } from './wire.ts';
import type { HcPayload } from './wire.ts';

export interface HcListing {
  readonly kind: typeof OutcomeKind.Answer;
  readonly terminals: readonly HcPayload[];
  readonly hiddenFinished: Count | null;
}

export interface HcFetched {
  readonly kind: typeof OutcomeKind.Answer;
  readonly terminal: HcPayload;
}

export interface HcScreen {
  readonly kind: typeof OutcomeKind.Answer;
  readonly text: Text;
  readonly complete: boolean;
  readonly how: Text;
  readonly why: Text | null;
}

export interface HcListOptions {
  readonly all?: boolean;
  readonly labels?: Readonly<Record<string, string>>;
}

export interface HcReadOptions extends HcCallerOnlyOptions {
  readonly history?: Count;
}

const ZERO = must(parseCount(0));

function fieldOf(source: unknown, key: string): unknown {
  return isFields(source) ? source[key] : undefined;
}

function orNull<T>(parsed: Result<T, ParseFailure>): T | null {
  return isOk(parsed) ? parsed.value : null;
}

export function parseHcListing(input: unknown): Result<HcListing, ParseFailure> {
  const rows = fieldOf(input, HcField.Terminals);
  if (!Array.isArray(rows)) {
    return err({ kind: ParseFailureKind.NotARow });
  }
  const terminals = rows.flatMap((row): HcPayload[] => {
    const payload = parseHcPayload(row);
    return isOk(payload) ? [payload.value] : [];
  });
  return ok({ kind: OutcomeKind.Answer, terminals, hiddenFinished: orNull(parseCount(fieldOf(input, HcReadField.HiddenFinished))) });
}

export function parseHcScreen(input: unknown): Result<HcScreen, ParseFailure> {
  if (!isFields(input)) {
    return err({ kind: ParseFailureKind.NotARow });
  }
  const text = parseText(input[HcReadField.Text]);
  const how = parseText(input[HcReadField.How]);
  if (isErr(text) || isErr(how)) {
    return err({ kind: ParseFailureKind.NotAString });
  }
  const complete = input[HcReadField.Complete];
  if (!isBoolean(complete)) {
    return err({ kind: ParseFailureKind.NotABoolean });
  }
  return ok({ kind: OutcomeKind.Answer, text: text.value, complete, how: how.value, why: orNull(parseText(input[HcReadField.Why])) });
}

export function lastLines(text: Text, count: Count): { readonly text: Text; readonly truncated: boolean } {
  const all = text.split(HC_LINE_SEPARATOR);
  const kept = all.slice(Math.max(0, all.length - count)).join(HC_LINE_SEPARATOR);
  return { text: must(parseText(kept)), truncated: all.length > count };
}

function missing(answer: Unknown): Unknown {
  return answer.why.why === UnknownWhy.Failed && answer.why.code === HC_RPC_NOT_FOUND
    ? unknown({ why: UnknownWhy.NotFound, what: answer.why.detail })
    : answer;
}

function terminalAnswer(value: unknown): HcFetched | Unknown {
  if (isFields(value) && !Array.isArray(value)
      && isOk(parseHcAddress(value[HcTerminalField.Address]))
      && isFields(value[HcTerminalField.Labels]) && !Array.isArray(value[HcTerminalField.Labels])
      && isOk(parseText(value[HcTerminalField.State]))) {
    const payload = parseHcPayload(value);
    if (isOk(payload)) {
      return { kind: OutcomeKind.Answer, terminal: payload.value };
    }
  }
  return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddTerminal });
}

export class CoreTerminals {
  private readonly link: CoreLink;
  private readonly timeout: Duration | undefined;

  constructor(link: CoreLink, timeout?: Duration) {
    this.link = link;
    this.timeout = timeout;
  }

  async list(options: HcListOptions = {}): Promise<HcListing | Unknown> {
    const params = must(parseHcParams({
      [HcField.All]: options.all,
      [HcField.Labels]: options.labels,
    }));
    const answer = await this.link.call(HC_LIST_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    if (isUnknown(answer)) {
      return answer;
    }
    const listing = parseHcListing(answer.value);
    return isOk(listing) ? listing.value : unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddListing });
  }

  async get(address: HcAddress, options: HcCallerOnlyOptions = {}): Promise<HcFetched | Unknown> {
    const params = must(parseHcParams({ [HcField.Terminal]: address, [HcField.Caller]: options.caller }));
    const answer = await this.link.call(HC_GET_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    if (isUnknown(answer)) {
      return missing(answer);
    }
    return terminalAnswer(answer.value);
  }

  async read(address: HcAddress, options: HcReadOptions = {}): Promise<HcScreen | Unknown> {
    const params = must(parseHcParams({
      [HcReadField.Terminal]: address,
      [HcReadField.Lines]: options.history ?? ZERO,
      [HcField.Caller]: options.caller,
    }));
    const answer = await this.link.call(HC_READ_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    if (isUnknown(answer)) {
      return missing(answer);
    }
    const screen = parseHcScreen(answer.value);
    return isOk(screen) ? screen.value : unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddScreen });
  }

  async send(address: HcAddress, text: string, options: HcSendOptions = {}): Promise<HcSent | HcSendFailure | Unknown> {
    const timeout = terminalRpcTimeout(options.timeout, options.wait === true, HC_SEND_DELIVERY_MS, this.timeout);
    if (!isNumber(timeout)) {
      return timeout;
    }
    const params = must(parseHcParams({
      [HcField.Terminal]: address, [HcField.Text]: text, [HcField.If]: options.if,
      [HcField.Wait]: options.wait, [HcField.Force]: options.force, [HcField.Timeout]: options.timeout,
      [HcField.Caller]: options.caller,
    }));
    const answer = await this.link.call(HC_SEND_METHOD, params, timeout);
    return isUnknown(answer) ? sendFailure(answer) : sendAnswer(answer.value);
  }

  async keys(address: HcAddress, keys: readonly string[], options: HcKeysOptions = {}): Promise<HcKeysSent | HcSendFailure | Unknown> {
    const params = must(parseHcParams({
      [HcField.Terminal]: address, [HcField.Keys]: keys, [HcField.Caller]: options.caller,
    }));
    const answer = await this.link.call(HC_KEYS_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    return isUnknown(answer) ? sendFailure(answer) : keysAnswer(answer.value);
  }

  wait(address: HcAddress, options?: HcWaitOptions): Promise<HcWaited | Unknown>;
  wait(options: HcWaitChildrenOptions): Promise<HcWaited | Unknown>;
  async wait(target: HcAddress | HcWaitChildrenOptions, options: HcWaitOptions = {}): Promise<HcWaited | Unknown> {
    const request = isString(target) ? { ...options, terminal: target, children: undefined } : target;
    const timeout = terminalRpcTimeout(request.timeout, true, 0, this.timeout);
    if (!isNumber(timeout)) {
      return timeout;
    }
    const params = must(parseHcParams({
      [HcField.Terminal]: request.terminal, [HcField.Children]: request.children,
      [HcField.Caller]: request.caller, [HcField.Output]: request.output, [HcField.Timeout]: request.timeout,
    }));
    const answer = await this.link.call(HC_WAIT_METHOD, params, timeout);
    return isUnknown(answer) ? answer : waitAnswer(answer.value);
  }

  async run(options: HcRunOptions = {}): Promise<HcRan | HcCoreFailure | Unknown> {
    const timeout = terminalRpcTimeout(options.timeout ?? undefined, options.wait === true, 0, this.timeout);
    if (!isNumber(timeout)) {
      return timeout;
    }
    const params = must(parseHcParams({
      [HcField.Argv]: options.argv, [HcField.Line]: options.line, [HcField.Caller]: options.caller,
      [HcField.Cwd]: options.cwd, [HcField.DieWithParent]: options.dieWithParent, [HcField.Display]: options.display,
      [HcField.Env]: options.env, [HcField.Keep]: options.keep, [HcField.Labels]: options.labels,
      [HcField.Name]: options.name, [HcField.NoNotify]: options.noNotify, [HcField.NoParent]: options.noParent,
      [HcField.On]: options.on, [HcField.OutliveParent]: options.outliveParent, [HcField.Parent]: options.parent,
      [HcField.Rm]: options.rm, [HcField.Size]: options.size, [HcField.Timeout]: options.timeout,
      [HcField.Wait]: options.wait,
    }));
    const answer = await this.link.call(HC_RUN_METHOD, params, timeout);
    return isUnknown(answer) ? coreFailure(answer) : runAnswer(answer.value);
  }

  async kill(address: HcAddress, options: HcCallerOnlyOptions = {}): Promise<HcFetched | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({ [HcField.Terminal]: address, [HcField.Caller]: options.caller }));
    const answer = await this.link.call(HC_KILL_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    return isUnknown(answer) ? coreFailure(answer) : terminalAnswer(answer.value);
  }

  async rm(address: HcAddress, options: HcCallerOnlyOptions = {}): Promise<HcRemoved | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({ [HcField.Terminal]: address, [HcField.Caller]: options.caller }));
    const answer = await this.link.call(HC_RM_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    return isUnknown(answer) ? coreFailure(answer) : removedAnswer(answer.value);
  }

  async keep(address: HcAddress, keep: boolean): Promise<HcFetched | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({ [HcField.Terminal]: address, [HcField.Keep]: keep }));
    const answer = await this.link.call(HC_KEEP_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    return isUnknown(answer) ? coreFailure(answer) : terminalAnswer(answer.value);
  }

  async label(address: HcAddress, labels: Readonly<Record<string, string>>): Promise<HcFetched | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({ [HcField.Terminal]: address, [HcField.Labels]: labels }));
    const answer = await this.link.call(HC_LABEL_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    return isUnknown(answer) ? coreFailure(answer) : terminalAnswer(answer.value);
  }

  async interrupt(address: HcAddress, options: HcInterruptOptions = {}): Promise<HcInterrupted | HcCoreFailure | Unknown> {
    const timeout = terminalRpcTimeout(options.timeout ?? HC_DEFAULT_INTERRUPT_SECONDS, true, 0, this.timeout);
    if (!isNumber(timeout)) {
      return timeout;
    }
    const params = must(parseHcParams({ [HcField.Terminal]: address, [HcField.Timeout]: options.timeout }));
    const answer = await this.link.call(HC_INTERRUPT_METHOD, params, timeout);
    return isUnknown(answer) ? coreFailure(answer) : interruptAnswer(answer.value);
  }

  async put(address: HcAddress, name: string, data: string): Promise<HcPut | HcCoreFailure | Unknown> {
    const params = must(parseHcParams({ [HcField.Terminal]: address, [HcField.Name]: name, [HcField.Data]: data }));
    const answer = await this.link.call(HC_PUT_METHOD, params, this.timeout ?? HC_CALL_TIMEOUT);
    return isUnknown(answer) ? coreFailure(answer) : putAnswer(answer.value);
  }
}
