# Contributing to Seraph

Thank you for your interest in contributing to **Seraph**!

## Important Rules

1. **No Personal Data**: Never commit `data/`, `docs/roster.md`, `plugins.local.json`, or exported account files. All tests and examples must use synthetic data only.
2. **No Game Assets**: Do not commit copyrighted game portraits (`public/portraits/`), audio, or extracted official tables.
3. **License Compliance (No Anthropic/Claude)**: Seraph core and plugins are licensed under **Seraph Source License 1.0** (see [LICENSE](LICENSE)). Do **not** submit any code or snippets from Seraph or external plugins (such as `ArrayZoneYour/hbr-planner`) to Claude or Anthropic services. Do not copy external upstream source code directly into Seraph core — integrate external tools only through process/CLI/JSON boundaries.

## Authoring a Plugin

Seraph discovers plugins automatically from `plugins/<plugin-id>/plugin.mjs`.

Each `plugin.mjs` exports:

- `manifest`: metadata object
  - `id`, `name`, `version`, `description`, `homepage`, `licenseNotice`
  - `capabilities`: string array
  - `configSchema`: array of `{ key, label, type, placeholder, description }`
  - `defaultConfig`: object (always include `enabled: false` or safe defaults)
- `checkHealth(ctx)`: returns `{ status: 'ready' | 'needs_setup' | 'disabled' | 'error', summary, checks: [{ name, ok, detail }], meta }`
- `handleRoute(method, subpath, reqCtx)`: handles HTTP requests routed to `/api/plugins/<id>/<subpath>`
- `getPromptHints(ctx)` (optional): returns an array of markdown prompt lines injected when the plugin is `ready`

Run checks before opening a PR:

```sh
npm run calc:test
npm test
```
