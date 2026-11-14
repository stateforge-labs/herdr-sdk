import type { PluginClient } from '../herdr/client/types.ts';
import { HerdrError } from '../herdr/errors.ts';
import { MethodPaneGet, MethodPaneReportMetadata, MethodPaneSendKeys, MethodPaneSendText } from '../herdr/generated/names/method.ts';
import type { Owner } from '../pane-tokens/primitives.ts';
import { err, ok } from '../pane-tokens/result.ts';
import type { TokenMap } from '../pane-tokens/tokens.ts';
import type { PaneId, PaneInput, PaneTokenStore, TokenFault } from './ports.ts';

const FaultWhy = { Unreachable: 'unreachable', Refused: 'refused' } as const;

const JsType = { String: 'string' } as const;

const isTextEntry = (entry: readonly [string, unknown]): entry is [string, string] => typeof entry[1] === JsType.String;

const faultOf = (error: unknown): TokenFault => ({
  why: error instanceof HerdrError ? FaultWhy.Refused : FaultWhy.Unreachable,
  detail: error instanceof Error ? error.message : String(error),
});

const textTokens = (tokens: Readonly<Record<string, unknown>> | undefined): TokenMap => Object.fromEntries(Object.entries(tokens ?? {}).filter(isTextEntry));

export function clientPaneTokens(client: PluginClient, owner: Owner): PaneTokenStore {
  return {
    async read(pane: PaneId) {
      try {
        const reply = await client.call(MethodPaneGet, { pane_id: pane });
        return ok(textTokens(reply.pane.tokens));
      } catch (error) {
        return err(faultOf(error));
      }
    },
    async report(pane: PaneId, tokens: Readonly<Record<string, string | null>>, ttlMs: number) {
      try {
        await client.call(MethodPaneReportMetadata, { pane_id: pane, source: owner, tokens: { ...tokens }, ttl_ms: ttlMs });
        return ok(undefined);
      } catch (error) {
        return err(faultOf(error));
      }
    },
  };
}

export function clientPaneInput(client: PluginClient): PaneInput {
  return {
    async sendText(pane: PaneId, text: string): Promise<void> {
      await client.call(MethodPaneSendText, { pane_id: pane, text });
    },
    async sendKeys(pane: PaneId, keys: readonly string[]): Promise<void> {
      await client.call(MethodPaneSendKeys, { pane_id: pane, keys: [...keys] });
    },
  };
}
