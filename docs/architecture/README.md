# Architecture of @stateforge-labs/herdr-sdk (C4, LikeC4)

The [LikeC4](https://likec4.dev) model, plan and lane contracts describe the original TUI client design. Read each decision's status separately. For shipped exports, start with the [entry point table](../../README.md#entry-points) and the API references.

| Runtime boundary | Current reference |
| --- | --- |
| TUI socket calls and subscriptions | [Client](../api/client.md) and [events](../api/events.md) |
| App CLI runner and manifest | [App](../api/app.md) |
| Core socket, terminal roster, documents and mailboxes | [Core](../api/core.md) |
| TUI plugins handing off input | [Pane tokens and typing](../api/pane-tokens.md) |

The term “core client” in the original diagrams means the Promise client for the TUI. The separate `/core` entry point talks to the `hc` daemon.

| Document | What |
|---|---|
| [plan.md](plan.md) | the plan: summary and decisions, layers, coverage, test kit, drift, migration, phases with size table, portability inventory (appendix A) |
| [../../README.md](../../README.md) | developer guide to the shipped API |
| [contracts.md](contracts.md) | locked contract files, lane ownership and lane graph for the parallel build (HERDR-ADR-0017) |
| [../decisions/](../decisions/README.md) | decision index with current status per record |
| [c4/](c4/) | the LikeC4 model |

## How to read it

1. Start with the README usage snippets: they are the API the design must serve.
2. Read the plan summary, then section 3 (layers); appendix A lists what is ported from atalaya-bridge and the hub.
3. Each plan section links its ADR; each ADR cites the plan section and the evidence files.
4. Open the C4 views: Context -> Containers -> Components.

## Layout

```
c4/
  specification.c4   kinds, colours with the legend, tags
  model.c4           consumers, herdr, the library, its entry points and components
  views.c4           1 · Context, 2 · Containers, 3 · Components (core client, Effect client)
```

## Views

- `1 · Context / @stateforge-labs/herdr-sdk` (`index`): consumers (voice-hub, atalaya-bridge, scripts) and herdr.
- `2 · Containers / @stateforge-labs/herdr-sdk` (`entries`): entry points core, read-only, admin, model (deferred), effect, schema, test-kit, drift tooling and generator.
- `3 · Components / Core client` (`coreComponents`): generated, wire, client layers, subscribe, watch and held connections.
- `3 · Components / Effect client` (`effectComponents`): Herdr service, layers, tagged errors, Stream subscribe, watchPaneSet.

Validate: `cd docs/architecture/c4 && npx -y likec4@1.60.0 validate .`

One server serves one folder, so the voice engine's model is the separate `likec4` server.
