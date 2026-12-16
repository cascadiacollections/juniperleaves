# Repository Guidelines for AI Agents

## Project at a glance

- **What:** marketing page for Juniper Leaves, an Etsy shop. Every purchase happens on Etsy; this site only points there.
- **Production:** <https://juniperleaves.com> on Cloudflare Pages (project `juniperleaves`, `juniperleaves.pages.dev`). Every push to `main` builds with `npm ci && npm run build` on Node 26 and publishes `dist`.
- **Stack:** static HTML built by Vite. The only client-side JavaScript is the Cloudflare Web Analytics beacon and the Google Analytics 4 tag (`public/gtag.js`).
- **Toolchain:** Node 26 (`.nvmrc`), npm, TypeScript (only `vite.config.ts` and `scripts/` use it).

## What lives where

| Path                                     | Purpose                                                                                                                                       |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/index.html`                         | The shop page. `<!-- listings:* -->`, `<!-- csp -->`, and `%NAME%` placeholders are filled in at build time                                   |
| `src/privacy.html`                       | Privacy policy. Same build, same CSP, same analytics tags                                                                                     |
| `src/site.css`                           | All styles. Colors are custom properties on `:root`, with dark-mode overrides under `prefers-color-scheme`                                    |
| `src/listings.json`                      | The four featured Etsy listings. This is the only data the page renders                                                                       |
| `scripts/listings.ts`                    | Turns `listings.json` into product cards, JSON-LD, and the sitemap                                                                            |
| `scripts/refresh-listings.ts`            | Updates `listings.json` from the Etsy Open API v3                                                                                             |
| `scripts/*.test.ts`, `scripts/fuzz.ts`   | Unit tests and seeded fuzz loops for the listing parser, renderer, and refresh helpers                                                        |
| `vite.config.ts`                         | Build config and the plugin that fills in the placeholders and the CSP                                                                        |
| `.oxlintrc.json`                         | Oxlint config. Correctness, suspicious, and perf, with type-aware rules                                                                       |
| `.oxfmtrc.jsonc`                         | Oxfmt config. Single quotes and no trailing commas, matching the TypeScript                                                                   |
| `public/`                                | Copied unchanged to the site root: `404.html`, `gtag.js`, icons, manifest, `robots.txt`, OG image, `_headers` (Pages cache rules)             |
| `.github/workflows/main.yml`             | Lint, format check, tests, type-check, build, and check the files that must ship                                                              |
| `.github/workflows/quality.yml`          | Lighthouse CI on PRs and main; lychee link check on PRs, main, and weekly                                                                     |
| `.github/workflows/refresh-listings.yml` | Etsy refresh, manual only (Etsy declined the API app): pushes a branch and opens an issue linking to the PR (needs the `ETSY_API_KEY` secret) |

## Commands

```sh
npm ci
npm run dev               # http://localhost:5173
npm run lint              # oxlint, including type-aware rules
npm run format:check      # oxfmt --check
npm test                  # node:test unit tests and seeded fuzz loops for scripts/ (FUZZ_SEED, FUZZ_RUNS)
npm run check             # tsc + production build into dist/ (CI runs lint, format, and this)
npm run preview           # serve dist/ on :4173
ETSY_API_KEY=keystring:secret npm run refresh-listings
```

## Hard rules

1. **Keep it static.** No frameworks, no backend, and no client-side JavaScript beyond the Cloudflare Web Analytics beacon and the Google tag. A dynamic feature belongs in a Cloudflare Worker, not in this repo.
2. **Listings are data.** To change a featured product, edit `src/listings.json`, not the HTML. Titles and `alt` text are written by hand; the refresh script keeps them for listings it already knows.
3. **The CSP is in `vite.config.ts`.** A new external origin (image, script, or fetch) must go into `CONTENT_SECURITY_POLICY`. `public/404.html` has its own policy because it isn't built.
4. **Files that must ship go in `public/`** and get a line in the "Verify deployable artifacts" step of `main.yml`.
5. **Actions are pinned to commit SHAs** with a version comment. Dependabot bumps both.
6. **Commit as the GitHub noreply address.** The account blocks pushes that expose a personal email.

## Quality bars (enforced by CI)

- Lighthouse, desktop, 3 runs: performance ≥ 0.9, accessibility ≥ 0.95, best practices ≥ 0.9, SEO ≥ 0.95. The SEO bar is skipped for `404.html`, which is `noindex` on purpose.
- lychee: no broken links in the built pages or the README. Etsy answers automated requests with 403, so a 403 counts as OK.
- `tsc` passes, `npm run lint` passes, `npm run format:check` passes, `npm test` passes, and the build leaves no template placeholders in `dist/index.html`.

## Conventions

- Conventional Commits (`feat:`, `fix:`, `ci:`, `chore(listings):`); Dependabot uses `npm`, `github-actions`, and `docker` prefixes.
- One logical change per PR; CI must be green before merge.
