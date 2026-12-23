import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import {
  formatUpdated,
  parseListingsFile,
  renderCards,
  renderJsonLd,
  renderSitemap,
  type ListingsFile
} from './scripts/listings.ts';

const SITE_URL = 'https://juniperleaves.com/';

// Ships as a meta tag. Cloudflare Pages can send response headers from
// public/_headers; moving the policy there is a separate change.
// Only in the build: the dev server injects inline styles for hot reload.
// GA4 hosts gtag.js calls: the loader, regional collect endpoints,
// www.google.com for the tag's geo lookup, and stats.g.doubleclick.net, which
// receives a copy of the page view for this measurement ID. public/404.html
// repeats the list because that page is not built. /gtag.js inserts the loader
// only on the production hosts. script-src does not allow 'unsafe-inline'.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com https://www.googletagmanager.com",
  "style-src 'self'",
  "img-src 'self' https://i.etsystatic.com data: https://www.googletagmanager.com https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://www.google.com https://stats.g.doubleclick.net",
  "connect-src 'self' https://cloudflareinsights.com https://www.googletagmanager.com https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://www.google.com https://stats.g.doubleclick.net",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'"
].join('; ');

const LISTINGS_PATH = fileURLToPath(new URL('./src/listings.json', import.meta.url));

const readListings = (): ListingsFile => parseListingsFile(readFileSync(LISTINGS_PATH, 'utf8'));

// Renders the featured listings, their JSON-LD, the copyright year, and the
// sitemap from src/listings.json, and adds the CSP to built pages.
const listingsPlugin = (): Plugin => ({
  name: 'juniperleaves:listings',
  configureServer(server) {
    server.watcher.add(LISTINGS_PATH);
    server.watcher.on('change', (file) => {
      if (file === LISTINGS_PATH) {
        server.ws.send({ type: 'full-reload' });
      }
    });
  },
  transformIndexHtml(html, ctx) {
    const { updated, listings } = readListings();
    const csp = ctx.server ? '' : `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">`;
    const replacements: Record<string, () => string> = {
      '<!-- csp -->': () => csp,
      '<!-- listings:cards -->': () => renderCards(listings),
      '<!-- listings:jsonld -->': () => renderJsonLd(listings),
      '%LISTINGS_UPDATED%': () => formatUpdated(updated),
      '%BUILD_YEAR%': () => new Date().getUTCFullYear().toString()
    };

    // Single pass with function replacements so listing text cannot have $&,
    // %BUILD_YEAR%, or other template placeholders expanded after insertion.
    return html.replace(
      /<!-- (?:csp|listings:cards|listings:jsonld) -->|%(?:LISTINGS_UPDATED|BUILD_YEAR)%/g,
      (token) => replacements[token]?.() ?? token
    );
  },
  generateBundle() {
    // The listings are the page's only regularly changing content, so their
    // refresh date doubles as the page's last-modified date.
    this.emitFile({
      type: 'asset',
      fileName: 'sitemap.xml',
      source: renderSitemap(SITE_URL, readListings().updated)
    });
  }
});

export default defineConfig({
  root: 'src',
  publicDir: '../public',
  plugins: [listingsPlugin()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./src/index.html', import.meta.url)),
        privacy: fileURLToPath(new URL('./src/privacy.html', import.meta.url))
      }
    }
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true
  }
});
