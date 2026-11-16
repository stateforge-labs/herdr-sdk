import { err, ok } from './result.ts';
import type { Result } from './result.ts';

export const LIMITS = {
  valueMax: 80,
  nameMax: 32,
  idMax: 16,
  ownNamesPerPane: 10,
  toolMax: 20,
  exchangeMax: 16,
  versionMax: 99,
} as const;

export type Brand<Carrier, Name extends string> = Carrier & { readonly __brand: Name };

export type TokenName = Brand<string, 'TokenName'>;
export type TokenValue = Brand<string, 'TokenValue'>;
export type RequestId = Brand<string, 'RequestId'>;
export type ToolName = Brand<string, 'ToolName'>;
export type ExchangeName = Brand<string, 'ExchangeName'>;
export type ExchangeVersion = Brand<number, 'ExchangeVersion'>;
export type Owner = Brand<string, 'Owner'>;

export type IdGrammar = 'legacy-length' | 'token-safe';

export type WordShape = 'word' | 'pane-part';

export type RefusalReason = 'empty' | 'too-long' | 'bad-characters' | 'bad-grammar';

export type Refusal = { readonly reason: RefusalReason; readonly subject: string };

export const RefusalWhy = { Empty: 'empty', TooLong: 'too-long', BadCharacters: 'bad-characters', BadGrammar: 'bad-grammar' } as const;

const WORD_SHAPE = /^[A-Za-z0-9_-]+$/;

const PANE_PART_SHAPE = /^(?!refresh$)[A-Za-z0-9]+$/;

const LOWER_NAME_SHAPE = /^[a-z][a-z0-9-]*$/;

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
