import type { Owner } from '../pane-tokens/primitives.ts';
import type { PaneId } from './ports.ts';

export type PanePlacement =
  | { readonly kind: 'split'; readonly direction: 'right' | 'down'; readonly targetPane: PaneId }
  | { readonly kind: 'popup'; readonly width: string; readonly height: string };

export type PluginPaneRequest = {
  readonly owner: Owner;
  readonly entrypoint: string;
  readonly placement: PanePlacement;
  readonly focus: boolean;
  readonly env: Readonly<Record<string, string>>;
};

const PlacementKind = { Split: 'split', Popup: 'popup' } as const;

function placementFields(placement: PanePlacement): Readonly<Record<string, unknown>> {
  if (placement.kind === PlacementKind.Split) {
    return { placement: PlacementKind.Split, direction: placement.direction, target_pane_id: placement.targetPane };
  }
  return { placement: PlacementKind.Popup, width: placement.width, height: placement.height };
}

export function pluginPaneOpen(request: PluginPaneRequest): Readonly<Record<string, unknown>> {
  return {
    plugin_id: request.owner,
    entrypoint: request.entrypoint,
    ...placementFields(request.placement),
    focus: request.focus,
    env: { ...request.env },
  };
}
