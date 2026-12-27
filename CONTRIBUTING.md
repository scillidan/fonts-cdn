# Contributing

- `bucket/<font>.json` is the source of truth for each font's Scoop manifest (version, checkver, autoupdate). Original manifest filenames (e.g. `SarasaMono-SC.json`) are kept, not lowercased. Edit manifests only in `bucket/`.
- `fonts/` (`.meta.json` and fetched font files) and `css/` are generated output, as is `fonts.json`. Regenerate with `node scripts/build.mjs` after manifest changes rather than editing CSS or `fonts.json` by hand.
- CI updates `bucket/*.json` via Excavator (`.github/workflows/auto-update.yml`); per-font release tags `{font-id}@{version}` are immutable and never moved, while `@main` tracks the latest commit.
