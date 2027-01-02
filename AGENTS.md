# AGENTS.md

Shared instructions for coding agents working in this repository across Claude Code, Codex, OpenCode, and Antigravity.

## Reference docs

- Package overview and usage: [README.md](README.md)
- Setup, checks, and dependency policy: [CONTRIBUTING.md](CONTRIBUTING.md)
- Agent integration skill: [skills/herdr-sdk/SKILL.md](skills/herdr-sdk/SKILL.md)

## Runtime configuration and toggles

- **Centralize environment variable names.** Define runtime environment names in `src/constants.ts` and read them only at explicit boundary modules (such as `src/herdr/wire/socket-path.ts`).
- **Distinguish protocol compatibility from temporary toggles.** `ProtocolPolicy`, server-capability gating, and schema/name validation helpers are wire-contract logic, not temporary feature switches.
- **Preserve the zero-runtime-dependency contract.** Keep this SDK self-contained and free of external feature-flag SDKs or remote flag-evaluation services.
- **Require explicit ownership and removal for temporary toggles.** Any temporary rollout or experiment toggle must document its owner, default state, review date, and removal condition, and must be removed once settled without making unannounced breaking changes to the public API.
