import { ok, ResultKind } from './result.ts';
import type { Result } from './result.ts';
import { LIMITS, RefusalWhy, WORD_SHAPES, checkedText, fieldText, idTextOf, nextSegment, refuse, requestId, segmentIndex, tokenValue } from './primitives.ts';
import type { CharLimit, FieldName, FieldText, FieldValue, FlagText, IdGrammar, Refusal, RequestId, SegmentIndex, TokenValue, WireText, WordShape } from './primitives.ts';
import { must } from './result.ts';

export type FieldSpec =
  | { readonly kind: 'id'; readonly grammar: IdGrammar }
  | { readonly kind: 'word'; readonly name: FieldName; readonly optional: boolean; readonly shape?: WordShape }
  | { readonly kind: 'flag'; readonly name: FieldName; readonly text: FlagText }
  | { readonly kind: 'rest'; readonly name: FieldName; readonly optional: boolean; readonly maxChars: CharLimit | null };

export type RequestFields = Readonly<Record<string, FieldValue | RequestId>> & { readonly id: RequestId };

export const FieldKind = { Id: 'id', Word: 'word', Flag: 'flag', Rest: 'rest' } as const;

const ID_FIELD = 'id';

const SEPARATOR = ':';

const DEFAULT_SHAPE: WordShape = 'word';

type Field = Exclude<FieldSpec, { readonly kind: 'id' }>;
type RestField = Extract<Field, { readonly kind: 'rest' }>;

interface Layout {
  readonly grammar: IdGrammar;
  readonly fields: readonly Field[];
}

interface Read {
  readonly value: FieldValue;
  readonly at: SegmentIndex;
}

const FIRST_SEGMENT: SegmentIndex = must(segmentIndex(0));

const shapeOf = (shape: WordShape | undefined): RegExp => WORD_SHAPES[shape ?? DEFAULT_SHAPE];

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

const checkedRest = (field: RestField, text: FieldText): Result<FieldText, Refusal> =>
  field.maxChars !== null && text.length > field.maxChars ? refuse(RefusalWhy.TooLong, field.name) : ok(text);

type FlagField = Extract<Field, { readonly kind: 'flag' }>;

function flagPiece(field: FlagField, raised: FieldValue | RequestId): Result<string | null, Refusal> {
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
  const checked = fieldText(text);
  if (checked.kind === ResultKind.Err) {
    return refuse(RefusalWhy.BadGrammar, field.name);
  }
  return field.kind === FieldKind.Word ? checkedText<FieldText>(field.name, checked.value, LIMITS.valueMax, shapeOf(field.shape)) : checkedRest(field, checked.value);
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

function readField(field: Field, segments: readonly FieldText[], at: SegmentIndex): Result<Read, Refusal> {
  const segment = segments[at];
  if (field.kind === FieldKind.Flag) {
    const flagText: string = field.text;
    const present = segment === flagText;
    return ok({ value: present, at: present ? nextSegment(at) : at });
  }
  if (segment === undefined) {
    return field.optional ? ok({ value: null, at }) : refuse(RefusalWhy.BadGrammar, field.name);
  }
  if (field.kind === FieldKind.Word) {
    const word = checkedText<FieldText>(field.name, segment, LIMITS.valueMax, shapeOf(field.shape));
    return word.kind === ResultKind.Ok ? ok({ value: word.value, at: nextSegment(at) }) : word;
  }
  const joined = fieldText(segments.slice(at).join(SEPARATOR));
  if (joined.kind === ResultKind.Err) {
    return joined;
  }
  const text = checkedRest(field, joined.value);
  return text.kind === ResultKind.Ok ? ok({ value: text.value, at: must(segmentIndex(segments.length)) }) : text;
}

export function idGrammarOf(specs: readonly FieldSpec[]): Result<IdGrammar, Refusal> {
  const layout = layoutOf(specs);
  return layout.kind === ResultKind.Err ? layout : ok(layout.value.grammar);
}

export { idTextOf };

export function parseValue(specs: readonly FieldSpec[], raw: WireText): Result<RequestFields, Refusal> {
  const layout = layoutOf(specs);
  if (layout.kind === ResultKind.Err) {
    return layout;
  }
  const idText = idTextOf(raw);
  const id = requestId(idText, layout.value.grammar);
  if (id.kind === ResultKind.Err) {
    return id;
  }
  const segments: FieldText[] = [];
  for (const part of raw.length === idText.length ? [] : raw.slice(idText.length + 1).split(SEPARATOR)) {
    const text = fieldText(part);
    if (text.kind === ResultKind.Err) {
      return refuse(RefusalWhy.BadGrammar, 'layout');
    }
    segments.push(text.value);
  }
  const fields: Record<string, FieldValue> = {};
  let at = FIRST_SEGMENT;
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
