---
id: HERDR-ADR-0023
title: "Pane tokens share the core brand marker"
status: accepted
date: 2026-11-29
decision-makers: owner
amends: HERDR-ADR-0003
summary: "The pane-tokens layer may import the core layer, and its brands are the core Brand, so a consumer's own brands and the SDK's are one type. The import is type-only: the pane-tokens entry bundles no core runtime."
---

# HERDR-ADR-0023: Pane tokens share the core brand marker

## Context and problem statement

`./pane-tokens` 0.5.0 declared `Brand<Carrier, Name>` with a string key `__brand`, while `./core` declares it with a unique-symbol
marker. A consumer that brands its own values from `./core` could not hand them to the pane-token grammar, and a domain-type gate
that recognises a brand only by its marker reported the pane-token brands as bare strings.

## Decision

- `tools/rules/layers.ts` lets the pane-tokens layer import the core layer: `[Layer.PaneTokens]: [Layer.PaneTokens, Layer.Core]`.
  Core still imports nothing outside itself, so the layering of HERDR-ADR-0003 holds and pane-tokens stays free of node, clock and
  process state.
- `src/pane-tokens/primitives.ts` takes `Brand` with `import type` from `src/core/kernel.ts` and re-exports it. Brands are made by
  type guards and checked constructors, never by the `brand` function, so no core runtime enters the pane-tokens entry.
- The brands of the exchange fields (`FieldName`, `RequestPrefix`, `AnswerStage`, `OptIn`, `WireText` and the rest) live beside the
  seven of 0.5.0, each with a checked constructor.

## Consequences

- Good: one brand marker across `./core` and `./pane-tokens`.
- Bad: a type-level break below 1.0. A consumer that wrote `string` into an `Exchange` field now builds it with the checked constructor. Wire bytes are unchanged and
  pinned by the vector test of the compact and handoff exchanges.
