// HERDR-ADR-0020
import { Buffer } from 'node:buffer';
import { CoreText, HC_CALL_TIMEOUT, HC_DOC_GET_METHOD, HC_DOC_MAX_BYTES, HC_DOC_SET_METHOD, HcDocConflictKind, HcField, OutcomeKind, UnknownWhy } from './constants.ts';
import { isUnknown, unknown } from './errors.ts';
import type { HcDocConflict, Unknown } from './errors.ts';
import { isBoolean, isFields, isNumber, isOk, isString, must, parseCount } from './kernel.ts';
import type { Count, Duration } from './kernel.ts';
import type { CoreLink } from './link.ts';
import { parseHcParams } from './wire.ts';

export type HcJsonValue = null | boolean | string | number | readonly HcJsonValue[] | { readonly [key: string]: HcJsonValue };

export interface HcDocOptions {
  readonly on?: string;
}

export interface HcDocVersion {
  readonly kind: typeof OutcomeKind.Answer;
  readonly version: Count;
}

export interface HcDocument extends HcDocVersion {
  readonly value: HcJsonValue;
}

function isJsonScalar(value: unknown): value is null | boolean | string | number {
  return value === null || isBoolean(value) || isString(value) || (isNumber(value) && Number.isFinite(value));
}

function isJsonValue(value: unknown): value is HcJsonValue {
  if (isJsonScalar(value)) {
    return true;
  }
  return isFields(value) && Object.values(value).every(isJsonValue);
}

function prepareValue(value: HcJsonValue): { readonly value: HcJsonValue } | null {
  try {
    const encoded = JSON.stringify(value, (_key, field: unknown) => {
      if (!isJsonScalar(field) && !isFields(field)) {
        throw new TypeError(CoreText.InvalidDoc);
      }
      return field;
    });
    if (Buffer.byteLength(encoded) <= HC_DOC_MAX_BYTES) {
      const parsed: unknown = JSON.parse(encoded);
      if (isJsonValue(parsed)) {
        return { value: parsed };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export interface CoreDocStore {
  get(name: string, options?: HcDocOptions): Promise<HcDocument | Unknown>;
  set(name: string, value: HcJsonValue, version: number, options?: HcDocOptions): Promise<HcDocVersion | HcDocConflict | Unknown>;
}

export class CoreDocs implements CoreDocStore {
  private readonly link: CoreLink;
  private readonly timeout: Duration;

  constructor(link: CoreLink, timeout: Duration = HC_CALL_TIMEOUT) {
    this.link = link;
    this.timeout = timeout;
  }

  async get(name: string, options: HcDocOptions = {}): Promise<HcDocument | Unknown> {
    const params = must(parseHcParams({ [HcField.Name]: name, [HcField.On]: options.on }));
    const answer = await this.link.call(HC_DOC_GET_METHOD, params, this.timeout);
    if (isUnknown(answer)) {
      return answer;
    }
    const payload: unknown = answer.value;
    if (isFields(payload)) {
      const version = parseCount(payload[HcField.Version]);
      const value = payload[HcField.Value];
      if (isOk(version) && isJsonValue(value)) {
        return { kind: OutcomeKind.Answer, version: version.value, value };
      }
    }
    return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddDoc });
  }

  async set(name: string, value: HcJsonValue, version: number, options: HcDocOptions = {}): Promise<HcDocVersion | HcDocConflict | Unknown> {
    const current = parseCount(version);
    const snapshot = prepareValue(value);
    if (!isOk(current) || snapshot === null) {
      return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.InvalidDoc });
    }
    const params = must(parseHcParams({ [HcField.Name]: name, [HcField.On]: options.on, [HcField.Value]: snapshot.value, [HcField.Version]: current.value }));
    const answer = await this.link.call(HC_DOC_SET_METHOD, params, this.timeout);
    if (isUnknown(answer)) {
      const fault = answer.why;
      return fault.why === UnknownWhy.Failed && fault.reason === HcDocConflictKind
        ? { kind: HcDocConflictKind, detail: fault.detail }
        : answer;
    }
    const payload: unknown = answer.value;
    if (isFields(payload)) {
      const next = parseCount(payload[HcField.Version]);
      if (isOk(next)) {
        return { kind: OutcomeKind.Answer, version: next.value };
      }
    }
    return unknown({ why: UnknownWhy.Unreadable, detail: CoreText.OddDoc });
  }
}
