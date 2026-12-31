// HERDR-ADR-0020
import { CoreText, HC_CALL_TIMEOUT, HC_DEFAULT_WAIT_SECONDS, HcField, HcSendFailureKind, MAX_TIMER_MS, MILLISECONDS_PER_SECOND, OutcomeKind, UnknownWhy } from './constants.ts';
import type { HcSendCondition, HcWaitChildren, HcWaitReason } from './constants.ts';
import { unknown } from './errors.ts';
import type { HcSendFailure, Unknown } from './errors.ts';
import { duration, isBoolean, isFields, isNumber, isOk, isString, parseCount, parseText } from './kernel.ts';
import type { Count, Duration, Text } from './kernel.ts';
import { parseHcAddress } from './terminal.ts';
import type { HcAddress } from './terminal.ts';

interface HcCallerOptions {
  readonly caller?: HcAddress;
  readonly timeout?: number;
}

export interface HcSendOptions extends HcCallerOptions {
  readonly if?: HcSendCondition;
  readonly wait?: boolean;
  readonly force?: boolean;
}

export interface HcKeysOptions {
  readonly caller?: HcAddress;
}

export interface HcWaitOptions extends HcCallerOptions {
  readonly output?: string;
}

export interface HcWaitChildrenOptions extends HcWaitOptions {
  readonly children: HcWaitChildren;
  readonly terminal?: HcAddress;
}

export interface HcWaitResult {
  readonly terminal: HcAddress;
  readonly ended: boolean;
  readonly reason: HcWaitReason | Text;
  readonly turn: Count;
  readonly status: string | null;
  readonly from: HcAddress | null;
  readonly exitCode: number | null;
  readonly signal: number | null;
  readonly children: readonly HcWaitResult[];
}

export interface HcWaited extends HcWaitResult {
  readonly kind: typeof OutcomeKind.Answer;
}

export interface HcSent {
  readonly kind: typeof OutcomeKind.Answer;
  readonly started: boolean | null;
  readonly status: string | null;
  readonly turn: Count;
  readonly wait: HcWaitResult | null;
}

export interface HcKeysSent {
  readonly kind: typeof OutcomeKind.Answer;
  readonly status: string | null;
  readonly turn: Count;
}

export function terminalRpcTimeout(seconds: number | undefined, wait: boolean, deliveryMs: number, override: Duration | undefined): Duration | Unknown {
  const ms = (seconds ?? HC_DEFAULT_WAIT_SECONDS) * MILLISECONDS_PER_SECOND;
  const deadline = HC_CALL_TIMEOUT + deliveryMs + (wait ? ms : 0);
  if (!Number.isFinite(ms) || ms < 0 || (override ?? deadline) > MAX_TIMER_MS) {
    return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.InvalidWaitTimeout });
  }
  return override ?? duration(deadline);
}

const sendKinds: readonly string[] = Object.values(HcSendFailureKind);

function isSendKind(value: string): value is HcSendFailureKind {
  return sendKinds.includes(value);
}

export function sendFailure(answer: Unknown): HcSendFailure | Unknown {
  const fault = answer.why;
  return fault.why === UnknownWhy.Failed && fault.reason !== undefined && isSendKind(fault.reason)
    ? { kind: fault.reason, code: fault.code, detail: fault.detail }
    : answer;
}

function nullableText(value: unknown): value is string | null | undefined {
  return value == null || isString(value);
}

function nullableInteger(value: unknown): value is number | null | undefined {
  return value == null || (isNumber(value) && Number.isSafeInteger(value));
}

function parseWait(input: unknown): HcWaitResult | null {
  if (!isFields(input) || Array.isArray(input)) {
    return null;
  }
  const {
    [HcField.Ended]: ended, [HcField.Children]: children,
    [HcField.Status]: status, [HcField.From]: from, [HcField.ExitCode]: exitCode, [HcField.Signal]: signal,
  } = input;
  const terminal = parseHcAddress(input[HcField.Terminal]);
  const turn = parseCount(input[HcField.Turn]);
  const reason = parseText(input[HcField.Reason]);
  const sender = from == null ? null : parseHcAddress(from);
  if (!isOk(terminal) || !isOk(turn) || !isBoolean(ended) || !isOk(reason) || !Array.isArray(children)
      || !nullableText(status) || !nullableInteger(exitCode) || !nullableInteger(signal)
      || (sender !== null && !isOk(sender))) {
    return null;
  }
  const parsedChildren: HcWaitResult[] = [];
  for (const child of children) {
    const parsed = parseWait(child);
    if (parsed === null) {
      return null;
    }
    parsedChildren.push(parsed);
  }
  return {
    terminal: terminal.value, turn: turn.value, ended,
    reason: reason.value,
    status: status ?? null, from: sender?.value ?? null, exitCode: exitCode ?? null, signal: signal ?? null,
    children: parsedChildren,
  };
}

export function waitAnswer(input: unknown): HcWaited | Unknown {
  const waited = parseWait(input);
  return waited === null ? unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddWait }) : { kind: OutcomeKind.Answer, ...waited };
}

export function sendAnswer(input: unknown): HcSent | Unknown {
  if (isFields(input) && !Array.isArray(input)) {
    const { [HcField.Started]: started, [HcField.Status]: status, [HcField.Wait]: wait } = input;
    const turn = parseCount(input[HcField.Turn]);
    const waited = wait == null ? null : parseWait(wait);
    if (isOk(turn) && (started == null || isBoolean(started)) && nullableText(status) && (wait == null || waited !== null)) {
      return { kind: OutcomeKind.Answer, turn: turn.value, started: started ?? null, status: status ?? null, wait: waited };
    }
  }
  return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddSend });
}

export function keysAnswer(input: unknown): HcKeysSent | Unknown {
  if (isFields(input) && !Array.isArray(input)) {
    const status = input[HcField.Status];
    const turn = parseCount(input[HcField.Turn]);
    if (isOk(turn) && nullableText(status)) {
      return { kind: OutcomeKind.Answer, turn: turn.value, status: status ?? null };
    }
  }
  return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddKeys });
}
