# Contributing

## Layout and source of truth

- `bucket/<Font-Name>.json` is the source of truth for each font's Scoop manifest (`version`, `checkver`, `autoupdate`, `hash`). Edit manifests only in `bucket/`; the manifest `version` field is authoritative.
- Original manifest filenames (e.g. `SarasaMono-SC.json`) are kept as-is. Manifest filenames map to `font-id` by matching letters/digits case-insensitively (ignoring `-`/`_`), e.g. `SarasaMono-SC.json` -> `sarasa-mono-sc` and `fonts/sarasa-mono-sc/`. For new fonts, name the manifest to match its `font-id` (e.g. `bucket/my-font.json` -> `my-font`).
- `fonts/` (fetched `.ttf`/`.otf` binaries and generated `.woff2`, `.meta.json`) and `css/` plus `fonts.json` are generated output. Do not edit CSS or `fonts.json` by hand; run `node scripts/build.mjs` after manifest or `.meta.json` changes.

## Release contract (jsDelivr)

- `https://cdn.jsdelivr.net/gh/<user>/<repo>@main/...` tracks the latest commit on `main` (CSS and `fonts.json` are committed back to `main`).
- `https://cdn.jsdelivr.net/gh/<user>/<repo>@{font-id}@{version}/...` is an immutable per-font tag built as an orphan commit containing that font's `.woff2`, license/source files and CSS. Existing tags are never moved, deleted, or force-pushed; no single `latest` tag is introduced or moved.

## Workflows and local checks

- `.github/workflows/auto-update.yml`: Excavator (`ScoopInstaller/GithubActions@main`) updates `bucket/*.json` on schedule/manual dispatch, then `rebuild` fetches changed versions via Scoop, runs `process.mjs` + `build.mjs`, commits generated files to `main`, and pushes new immutable `{font-id}@{version}` tags. Runs on `windows-latest` because Scoop installation and woff2 conversion require Windows.
- `.github/workflows/cdn.yml`: manual release for specific font IDs (`workflow_dispatch`), using the same `scripts/fetch-fonts.mjs` -> `build.mjs` -> `release.mjs` pipeline.
- `.github/workflows/hash.yml`: Scoop hash-fix handler for issues (`opened` or `verify` label), scoped to `bucket/` by ScoopInstaller/GithubActions.
- `.github/workflows/check-updates.yml`: optional manual issue-based version check (`scripts/check-updates.mjs`); disabled on schedule by default since Excavator updates manifests automatically.

Useful local checks (none of these push or install via Scoop):

```sh
node scripts/build.mjs
node scripts/fetch-fonts.mjs --changed --dry-run
node scripts/release.mjs --dry-run
node scripts/check-updates.mjs --dry-run
```
