import { err, ok } from '../pane-tokens/result.ts';
import type { Result } from '../pane-tokens/result.ts';
import type { LeaseClock, PaneId, PaneInput } from './ports.ts';

export type TypedLine = { readonly pieces: readonly string[] };

export type LineRefusal = { readonly reason: 'line-break' };

const LINE_BREAK = /[\r\n]/u;

const ENTER_KEY = 'enter';

const LINE_BREAK_REFUSAL: LineRefusal = { reason: 'line-break' };

export function typedLine(...pieces: readonly string[]): Result<TypedLine, LineRefusal> {
  return pieces.some((piece) => LINE_BREAK.test(piece)) ? err(LINE_BREAK_REFUSAL) : ok({ pieces: [...pieces] });
}

export async function typeLine(input: PaneInput, clock: LeaseClock, pane: PaneId, line: TypedLine, enterDelayMs: number): Promise<void> {
  for (const piece of line.pieces) {
    await input.sendText(pane, piece);
  }
  await clock.pause(enterDelayMs);
  await input.sendKeys(pane, [ENTER_KEY]);
}
