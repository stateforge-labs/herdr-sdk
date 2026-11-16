import { ok, ResultKind } from './result.ts';
import type { Result } from './result.ts';
import { LIMITS, RefusalWhy, WORD_SHAPES, checkedText, refuse, requestId, tokenValue } from './primitives.ts';
import type { IdGrammar, Refusal, RequestId, TokenValue, WordShape } from './primitives.ts';

export type FieldSpec =
  | { readonly kind: 'id'; readonly grammar: IdGrammar }
  | { readonly kind: 'word'; readonly name: string; readonly optional: boolean; readonly shape?: WordShape }
  | { readonly kind: 'flag'; readonly name: string; readonly text: string }
  | { readonly kind: 'rest'; readonly name: string; readonly optional: boolean; readonly maxChars: number | null };

export type RequestFields = Readonly<Record<string, string | boolean | null>> & { readonly id: RequestId };

export const FieldKind = { Id: 'id', Word: 'word', Flag: 'flag', Rest: 'rest' } as const;

const ID_FIELD = 'id';

const SEPARATOR = ':';

const DEFAULT_SHAPE: WordShape = 'word';

const JsType = { String: 'string' } as const;

type Field = Exclude<FieldSpec, { readonly kind: 'id' }>;
type RestField = Extract<Field, { readonly kind: 'rest' }>;

interface Layout {
  readonly grammar: IdGrammar;
  readonly fields: readonly Field[];
}

interface Read {
  readonly value: string | boolean | null;
  readonly at: number;
}

const shapeOf = (shape: WordShape | undefined): RegExp => WORD_SHAPES[shape ?? DEFAULT_SHAPE];

const isText = (value: unknown): value is string => typeof value === JsType.String;

const isField = (spec: FieldSpec): spec is Field => spec.kind !== FieldKind.Id;

function layoutOf(specs: readonly FieldSpec[]): Result<Layout, Refusal> {
  const [first, ...fields] = specs;
  if (first === undefined || first.kind !== FieldKind.Id || !fields.every(isField)) {
    return refuse(RefusalWhy.BadGrammar, 'layout');
  }
  const restIsLast = fields.every((field, at) => field.kind !== FieldKind.Rest || at === fields.length - 1);
  if (!restIsLast || fields.some((field) => field.name === ID_FIELD)) {
    return refuse(RefusalWhy.BadGrammar, 'layout');
  }
  return ok({ grammar: first.grammar, fields });
}

const checkedRest = (field: RestField, text: string): Result<string, Refusal> =>
  field.maxChars !== null && text.length > field.maxChars ? refuse(RefusalWhy.TooLong, field.name) : ok(text);

type FlagField = Extract<Field, { readonly kind: 'flag' }>;

function flagPiece(field: FlagField, raised: string | boolean | null): Result<string | null, Refusal> {
  if (raised === true) {
    return ok(field.text);
  }
  return raised === false || raised === null ? ok(null) : refuse(RefusalWhy.BadGrammar, field.name);
}

function pieceOf(field: Field, value: RequestFields): Result<string | null, Refusal> {
  if (field.kind === FieldKind.Flag) {
    return flagPiece(field, value[field.name] ?? null);
  }
  const text = value[field.name] ?? null;
  if (text === null) {
    return field.optional ? ok(null) : refuse(RefusalWhy.BadGrammar, field.name);
  }
  if (!isText(text)) {
    return refuse(RefusalWhy.BadGrammar, field.name);
  }
  return field.kind === FieldKind.Word ? checkedText(field.name, text, LIMITS.valueMax, shapeOf(field.shape)) : checkedRest(field, text);
}

export function serializeValue(specs: readonly FieldSpec[], value: RequestFields): Result<TokenValue, Refusal> {
  const layout = layoutOf(specs);
  if (layout.kind === ResultKind.Err) {
    return layout;
  }
  const id = requestId(value.id, layout.value.grammar);
  if (id.kind === ResultKind.Err) {
    return id;
  }
  const segments: string[] = [id.value];
  let absentSeen = false;
  for (const field of layout.value.fields) {
    const piece = pieceOf(field, value);
    if (piece.kind === ResultKind.Err) {
      return piece;
    }
    if (piece.value === null) {
      absentSeen = true;
    } else if (absentSeen) {
      return refuse(RefusalWhy.BadGrammar, field.name);
    } else {
      segments.push(piece.value);
    }
  }
  return tokenValue(segments.join(SEPARATOR));
}

function readField(field: Field, segments: readonly string[], at: number): Result<Read, Refusal> {
  const segment = segments[at];
  if (field.kind === FieldKind.Flag) {
    const present = segment === field.text;
    return ok({ value: present, at: present ? at + 1 : at });
  }
  if (segment === undefined) {
    return field.optional ? ok({ value: null, at }) : refuse(RefusalWhy.BadGrammar, field.name);
  }
  if (field.kind === FieldKind.Word) {
    const word = checkedText(field.name, segment, LIMITS.valueMax, shapeOf(field.shape));
    return word.kind === ResultKind.Ok ? ok({ value: word.value, at: at + 1 }) : word;
  }
  const text = checkedRest(field, segments.slice(at).join(SEPARATOR));
  return text.kind === ResultKind.Ok ? ok({ value: text.value, at: segments.length }) : text;
}

export function idGrammarOf(specs: readonly FieldSpec[]): Result<IdGrammar, Refusal> {
  const layout = layoutOf(specs);
  return layout.kind === ResultKind.Err ? layout : ok(layout.value.grammar);
}

export const idTextOf = (raw: string): string => {
  const cut = raw.indexOf(SEPARATOR);
  return cut < 0 ? raw : raw.slice(0, cut);
};

export function parseValue(specs: readonly FieldSpec[], raw: string): Result<RequestFields, Refusal> {
  const layout = layoutOf(specs);
  if (layout.kind === ResultKind.Err) {
    return layout;
  }
  const idText = idTextOf(raw);
  const id = requestId(idText, layout.value.grammar);
  if (id.kind === ResultKind.Err) {
    return id;
  }
  const segments = raw.length === idText.length ? [] : raw.slice(idText.length + 1).split(SEPARATOR);
  const fields: Record<string, string | boolean | null> = {};
  let at = 0;
  for (const field of layout.value.fields) {
    const read = readField(field, segments, at);
    if (read.kind === ResultKind.Err) {
      return read;
    }
    fields[field.name] = read.value.value;
    at = read.value.at;
  }
  return at < segments.length ? refuse(RefusalWhy.BadGrammar, 'layout') : ok({ ...fields, id: id.value });
}
