# Juniper Leaves

[![CI](https://github.com/cascadiacollections/juniperleaves/actions/workflows/main.yml/badge.svg)](https://github.com/cascadiacollections/juniperleaves/actions/workflows/main.yml)

The Juniper Leaves storefront at [juniperleaves.com](https://juniperleaves.com/) directs customers to the [Juniper Leaves Etsy shop](https://www.etsy.com/shop/JuniperLeaves).

## Requirements

- Node.js 26
- npm 11 or newer

The repository includes `.nvmrc` for Node version managers and a dev container with the same runtime.

## Development

```sh
npm ci
npm run dev
```

Vite serves the site at [http://localhost:5173](http://localhost:5173).

## Featured listings

The four products under "Meet the latest" come from `src/listings.json`. The
build renders them into the page, into its JSON-LD, and into the sitemap's
`lastmod`. To feature different products, edit that file; nothing in
`src/index.html` needs to change.

## Validation

```sh
npm run lint
npm run format:check
npm run check
```

`lint` runs Oxlint, including type-aware rules. `format:check` runs Oxfmt. `check` type-checks the TypeScript and creates the production build in `dist/`. CI runs all three.

## Deployment

Cloudflare Pages project `juniperleaves` deploys every push to `main`. It runs `npm ci && npm run build` on Node 26 and publishes `dist`. `juniperleaves.com` and `www.juniperleaves.com` point at `juniperleaves.pages.dev`.

`.github/workflows/main.yml` lints, type-checks, and builds the same output on pull requests and on `main`. Files in `public/` are copied to the site root.
