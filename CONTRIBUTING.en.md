# Contributing to pollen

[ภาษาไทย](CONTRIBUTING.md) · English

## Branches

| Branch | Purpose | Merges into |
|---|---|---|
| `main` | Released code | Takes `develop` only |
| `develop` | Reviewed work waiting for a release | Takes work branches through PRs |
| `feat/<issue>-<slug>` | New features | `develop` |
| `fix/<issue>-<slug>` | Bug fixes | `develop` |
| `chore/<issue>-<slug>` | Repo upkeep, dependencies, docs | `develop` |

Example: `feat/12-route-preview`. `<issue>` is the GitHub issue number; `<slug>` is lowercase English joined with `-`.

Steps:

1. Open an issue first (Bug and Task templates are provided).
2. Branch from the latest `develop`: `git switch -c feat/12-route-preview origin/develop`
3. Write commits as [Conventional Commits](https://www.conventionalcommits.org/), e.g. `feat(web): ...`, `fix(cache): ...`
4. Open a PR into `develop` with `Closes #12` in the body. GitHub closes the issue when the work reaches `main`.
5. When a release is ready, open a PR from `develop` into `main`.

Changes reach `main` and `develop` only through PRs: no direct pushes, no force-pushes, no deleting them. This is a team agreement, not enforced by GitHub, because branch protection isn't available for private repos on the free plan. Delete work branches after they merge.

## Local gate

There is no CI on GitHub. The gate runs on your machine.

- `bash scripts/check.sh setup` sets `core.hooksPath=.githooks`, so every `git push` runs `bash scripts/check.sh test` first and stops the push if it fails.
- In a real hurry, skip it with `git push --no-verify`, then run the gate yourself and tick the result in the PR before asking for review.
- For work that touches speed or file size, also run `bash scripts/check.sh bench` and attach the result.

## Test browser

The smoke test, bench and compare scripts pick a browser in this order:

1. `POLLEN_BROWSER`, if set
2. The first of Google Chrome, Microsoft Edge, Brave, Chromium, Vivaldi found on the machine
3. Playwright's Chromium (`cd apps/web && npx playwright-core install chromium`)

`POLLEN_BROWSER` accepts three kinds of value:

| Value | Result |
|---|---|
| `chrome`, `msedge` | Playwright channel |
| `chromium`, `firefox`, `webkit` | Browser installed by Playwright (`npx playwright-core install firefox`) |
| Path to an executable | That Chromium-family browser |

Playwright can't drive real Safari; use `webkit` instead. Bench results from different browsers can't be compared directly, so every result file records the browser in `environment.browser`.

## Dependencies

- Patch and minor updates go in an ordinary `chore/` PR (`npm update` in `apps/web`, `cargo update` at the root), and the gate must pass.
- Each major upgrade gets its own issue, because each one can break the build in its own way.
- `maplibre-gl`, `pmtiles` and crates pinned with `=` move only for a reason, written in the PR.

## Language

Thai is the main language for user-facing text and docs. When you change `README.md`, `CONTRIBUTING.md` or `docs/brand.md`, update the `.en.md` file next to it in the same PR.

## License

Code is [MIT](LICENSE). Map data comes from OpenStreetMap under [ODbL](https://opendatacommons.org/licenses/odbl/1-0/), and the map must always show © OpenStreetMap.
