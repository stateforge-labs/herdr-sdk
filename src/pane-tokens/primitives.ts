import type { Brand } from '../core/kernel.ts';
import { err, must, ok } from './result.ts';
import type { Result } from './result.ts';

export type { Brand };

export const LIMITS = {
  valueMax: 80,
  nameMax: 32,
  idMax: 16,
  ownNamesPerPane: 10,
  toolMax: 20,
  exchangeMax: 16,
  versionMax: 99,
} as const;

export type TokenName = Brand<string, 'TokenName'>;
export type TokenValue = Brand<string, 'TokenValue'>;
export type RequestId = Brand<string, 'RequestId'>;
export type ToolName = Brand<string, 'ToolName'>;
export type ExchangeName = Brand<string, 'ExchangeName'>;
export type ExchangeVersion = Brand<number, 'ExchangeVersion'>;
export type Owner = Brand<string, 'Owner'>;
export type Word = Brand<string, 'Word'>;
export type FieldName = Brand<string, 'FieldName'>;
export type FlagText = Brand<string, 'FlagText'>;
export type CharLimit = Brand<number, 'CharLimit'>;
export type IdText = Brand<string, 'IdText'>;
export type WireText = Brand<string, 'WireText'>;
export type FieldText = Brand<string, 'FieldText'>;
export type FlagValue = boolean;
export type FieldValue = FieldText | FlagValue | null;
export type SegmentIndex = Brand<number, 'SegmentIndex'>;
export type RequestPrefix = Brand<string, 'RequestPrefix'>;
export type AnswerStage = Brand<string, 'AnswerStage'>;
export type EventName = Brand<string, 'EventName'>;
export type OptIn = Brand<string, 'OptIn'>;
export type TimingName = Brand<string, 'TimingName'>;
export type TimingMs = Brand<number, 'TimingMs'>;
export type RefusalDetail = Brand<string, 'RefusalDetail'>;
export type CharCount = Brand<number, 'CharCount'>;
export type OfferedName = Brand<string, 'OfferedName'>;
export type OfferedVersion = Brand<number, 'OfferedVersion'>;

export type IdGrammar = 'legacy-length' | 'token-safe';

export type WordShape = 'word' | 'pane-part';

export type RefusalReason = 'empty' | 'too-long' | 'bad-characters' | 'bad-grammar';

export type Refusal = { readonly reason: RefusalReason; readonly subject: string };

export const RefusalWhy = { Empty: 'empty', TooLong: 'too-long', BadCharacters: 'bad-characters', BadGrammar: 'bad-grammar' } as const;

const WORD_SHAPE = /^[A-Za-z0-9_-]+$/;

const PANE_PART_SHAPE = /^(?!refresh$)[A-Za-z0-9]+$/;

const LOWER_NAME_SHAPE = /^[a-z][a-z0-9-]*$/;

const OPT_IN_SHAPE = /^[A-Z][A-Z0-9_]*$/;

const ID_SEPARATOR = ':';

const JsType = { String: 'string', Number: 'number' } as const;

export const WORD_SHAPES: Readonly<Record<WordShape, RegExp>> = { word: WORD_SHAPE, 'pane-part': PANE_PART_SHAPE };

const REQUEST_ID_SHAPE: Readonly<Record<IdGrammar, RegExp>> = {
  'legacy-length': /^[^:]+$/,
  'token-safe': WORD_SHAPE,
};

export const refuse = (reason: RefusalReason, subject: string): Result<never, Refusal> => err({ reason, subject });

const shaped = <T extends string>(raw: string, shape: RegExp): raw is T => shape.test(raw);

const fitsValue = (raw: string): raw is TokenValue => raw.length <= LIMITS.valueMax;

const inVersionRange = (n: number): n is ExchangeVersion => Number.isInteger(n) && n >= 1 && n <= LIMITS.versionMax;

export function checkedText<T extends string>(subject: string, raw: string, max: number, shape: RegExp): Result<T, Refusal> {
  if (raw.length === 0) {
    return refuse(RefusalWhy.Empty, subject);
  }
  if (raw.length > max) {
    return refuse(RefusalWhy.TooLong, subject);
  }
  if (!shaped<T>(raw, shape)) {
    return refuse(RefusalWhy.BadCharacters, subject);
  }
  return ok(raw);
}

export const owner = (raw: string): Result<Owner, Refusal> => checkedText<Owner>('Owner', raw, LIMITS.exchangeMax, LOWER_NAME_SHAPE);

export const tokenName = (raw: string): Result<TokenName, Refusal> => checkedText<TokenName>('TokenName', raw, LIMITS.nameMax, WORD_SHAPE);

export const tokenValue = (raw: string): Result<TokenValue, Refusal> =>
  fitsValue(raw) ? ok(raw) : refuse(RefusalWhy.TooLong, 'TokenValue');

export const requestId = (raw: string, grammar: IdGrammar): Result<RequestId, Refusal> =>
  checkedText<RequestId>('RequestId', raw, LIMITS.idMax, REQUEST_ID_SHAPE[grammar]);

export const toolName = (raw: string): Result<ToolName, Refusal> => checkedText<ToolName>('ToolName', raw, LIMITS.toolMax, WORD_SHAPE);

export const exchangeName = (raw: string): Result<ExchangeName, Refusal> =>
  checkedText<ExchangeName>('ExchangeName', raw, LIMITS.exchangeMax, LOWER_NAME_SHAPE);

export const exchangeVersion = (n: number): Result<ExchangeVersion, Refusal> =>
  inVersionRange(n) ? ok(n) : refuse(RefusalWhy.BadGrammar, 'ExchangeVersion');

const isText = <T extends string>(raw: unknown): raw is T => typeof raw === JsType.String;

const isNumber = (raw: unknown): raw is number => typeof raw === JsType.Number;

const isWholeNumber = <T extends number>(raw: unknown, min: number, max: number): raw is T =>
  isNumber(raw) && Number.isInteger(raw) && raw >= min && raw <= max;

const isAnyNumber = <T extends number>(raw: unknown): raw is T => isNumber(raw) && !Number.isNaN(raw);

const isIdText = (raw: string): raw is IdText => !raw.includes(ID_SEPARATOR);

export const fieldName = (raw: string): Result<FieldName, Refusal> => checkedText<FieldName>('FieldName', raw, LIMITS.nameMax, WORD_SHAPE);

export const flagText = (raw: string): Result<FlagText, Refusal> => checkedText<FlagText>('FlagText', raw, LIMITS.nameMax, WORD_SHAPE);

export const charLimit = (raw: number): Result<CharLimit, Refusal> =>
  isWholeNumber<CharLimit>(raw, 1, LIMITS.valueMax) ? ok(raw) : refuse(RefusalWhy.BadGrammar, 'CharLimit');

export const wireText = (raw: unknown): Result<WireText, Refusal> => (isText<WireText>(raw) ? ok(raw) : refuse(RefusalWhy.BadGrammar, 'WireText'));

export const fieldText = (raw: unknown): Result<FieldText, Refusal> => (isText<FieldText>(raw) ? ok(raw) : refuse(RefusalWhy.BadGrammar, 'FieldText'));

export const idText = (raw: string): Result<IdText, Refusal> => (isIdText(raw) ? ok(raw) : refuse(RefusalWhy.BadCharacters, 'IdText'));

export const requestPrefix = (raw: string): Result<RequestPrefix, Refusal> =>
  checkedText<RequestPrefix>('RequestPrefix', raw, LIMITS.nameMax, WORD_SHAPE);

export const answerStage = (raw: string): Result<AnswerStage, Refusal> => checkedText<AnswerStage>('AnswerStage', raw, LIMITS.valueMax, WORD_SHAPE);

export const eventName = (raw: string): Result<EventName, Refusal> => checkedText<EventName>('EventName', raw, LIMITS.nameMax, WORD_SHAPE);

export const optIn = (raw: string): Result<OptIn, Refusal> => checkedText<OptIn>('OptIn', raw, LIMITS.nameMax, OPT_IN_SHAPE);

export const timingName = (raw: string): Result<TimingName, Refusal> => checkedText<TimingName>('TimingName', raw, LIMITS.nameMax, WORD_SHAPE);

export const timingMs = (raw: number): Result<TimingMs, Refusal> =>
  isWholeNumber<TimingMs>(raw, 0, Number.MAX_SAFE_INTEGER) ? ok(raw) : refuse(RefusalWhy.BadGrammar, 'TimingMs');

export const refusalDetail = (raw: unknown): Result<RefusalDetail, Refusal> =>
  isText<RefusalDetail>(raw) ? ok(raw) : refuse(RefusalWhy.BadGrammar, 'RefusalDetail');

export const charCount = (raw: number): Result<CharCount, Refusal> =>
  isWholeNumber<CharCount>(raw, 0, Number.MAX_SAFE_INTEGER) ? ok(raw) : refuse(RefusalWhy.BadGrammar, 'CharCount');

export const offeredName = (raw: unknown): Result<OfferedName, Refusal> =>
  isText<OfferedName>(raw) ? ok(raw) : refuse(RefusalWhy.BadGrammar, 'OfferedName');

export const offeredVersion = (raw: unknown): Result<OfferedVersion, Refusal> =>
  isAnyNumber<OfferedVersion>(raw) ? ok(raw) : refuse(RefusalWhy.BadGrammar, 'OfferedVersion');

export const segmentIndex = (raw: number): Result<SegmentIndex, Refusal> =>
  isWholeNumber<SegmentIndex>(raw, 0, Number.MAX_SAFE_INTEGER) ? ok(raw) : refuse(RefusalWhy.BadGrammar, 'SegmentIndex');

export const detailOf = (raw: unknown): RefusalDetail => must(refusalDetail(String(raw)));

export const idTextOf = (raw: string): IdText => {
  const cut = raw.indexOf(ID_SEPARATOR);
  return must(idText(cut < 0 ? raw : raw.slice(0, cut)));
};

export const nextSegment = (at: SegmentIndex): SegmentIndex => must(segmentIndex(at + 1));
