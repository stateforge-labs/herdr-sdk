// Role: the branded values of ./pane-tokens share the marker of ./core: a consumer's Brand from ./core is the SDK's TokenName, a different name or a plain string is refused.
// Informs HERDR-ADR-0023 (negative type fixtures). Compiled, never run.
import { brand } from '../../../src/core.ts';
import type { Brand } from '../../../src/core.ts';
import type { FieldName, RequestPrefix, TokenName, TokenValue } from '../../../src/pane-tokens.ts';
import type { Brand as PaneTokenBrand } from '../../../src/pane-tokens.ts';

export const fromCore: TokenName = brand<string, 'TokenName'>('x-x');

export const prefixFromCore: RequestPrefix = brand<string, 'RequestPrefix'>('compact-req-');

const plain: string = 'x';
// @ts-expect-error a plain string is not a TokenName
export const fromPlain: TokenName = plain;

// @ts-expect-error a TokenValue is not a TokenName
export const otherName: TokenName = brand<string, 'TokenValue'>('v') satisfies TokenValue;

// @ts-expect-error a FieldName is not a RequestPrefix
export const crossed: RequestPrefix = brand<string, 'FieldName'>('note') satisfies FieldName;

export const sameBrand: Brand<string, 'TokenName'> = fromCore;

export const reExported: PaneTokenBrand<string, 'TokenName'> = sameBrand;
