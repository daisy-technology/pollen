# Contributing to pollen

English · [ภาษาไทย](CONTRIBUTING.th.md)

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
5. When a release is ready, open a PR from `develop` into `main` titled `release: <short summary>`. The PR title becomes the commit title on `main`.
6. Always merge with `bash scripts/merge-pr.sh <PR number>` (see the next section).

Changes reach `main` and `develop` only through PRs: no direct pushes, no force-pushes, no deleting them. GitHub enforces this with branch protection. No approval count is required, so a lone maintainer isn't blocked. Delete work branches after they merge.

## How to merge

| PR | Method | Result |
|---|---|---|
| Work branch → `develop` | Rebase merge | The work's commits land on `develop` one by one, history stays linear, and the work branch is deleted |
| `develop` → `main` | Squash merge | One release is one commit on `main` |

Merge commits are turned off for the repo, leaving squash and rebase. GitHub can't set the method per branch here (that needs rulesets, which the free plan doesn't include), so `scripts/merge-pr.sh` picks the method from the target branch and refuses a PR into `main` that doesn't come from `develop`. Try it first with `--dry-run`.

After a squash into `main`, `develop` and `main` have different histories. Left alone, the next release PR would drag old commits along and conflict. So the script moves `develop` to `main` right away (the one force-push allowed on `develop`), and only when both branches have identical files, so no work is lost. Branch protection blocks force-pushes for everyone, admins included, so the script lifts that block on `develop` for this one push and restores it right after, even if the push fails. Changing protection needs admin rights, so a release into `main` must be run by an admin; the script checks this before it squashes.

While a release PR is open, don't merge anything into `develop`. If it happens anyway, the script stops without touching `develop`; move the extra work onto `main` yourself:

```bash
git fetch origin
release_head=$(gh pr view <release PR number> --json headRefOid -q .headRefOid)
git switch develop && git reset --hard origin/develop
git rebase --onto origin/main "$release_head"
git push --force-with-lease origin develop
```

## Showcase site

The page at <https://daisy-technology.github.io/pollen/> lives in `site/`: `index.html` in English, `th/index.html` in Thai, one stylesheet, one script and the images, no build step. Edit both pages together. The live map it embeds is the real app: the script builds `apps/web` and ships it with `data/world.pmtiles`, `data/thailand.pmtiles`, `data/region.pmtiles` and the glyphs and sprites under `demo/` (about 120 MB in all; GitHub refuses any single file over 100 MB). Change it through a normal PR, then publish from an up-to-date `develop` or `main`:

```bash
bash scripts/publish-site.sh --dry-run
bash scripts/publish-site.sh
```

The script copies `site/` into a fresh commit on the `gh-pages` branch and force-pushes it, so `gh-pages` never builds up history. It refuses to run while `site/` has uncommitted changes.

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

Contributor-facing docs are English first: `README.md`, `CONTRIBUTING.md` and `docs/brand.md`, each with a Thai `.th.md` copy next to it. Change both in the same PR. The app's interface, map labels and the plans and measurements under `docs/` stay in Thai. Issues, PRs and commit messages can be in English or Thai.

## License

Code is [MIT](LICENSE). Map data comes from OpenStreetMap under [ODbL](https://opendatacommons.org/licenses/odbl/1-0/), and the map must always show © OpenStreetMap.
