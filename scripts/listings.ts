// Featured Etsy listings: the shape of src/listings.json and the HTML rendered
// from it at build time. The product cards and their JSON-LD both come from
// the same data, so they can't drift apart.

export interface Listing {
  id: number;
  title: string;
  url: string;
  image: string;
  width: number;
  height: number;
  alt: string;
  /** Decimal string, e.g. "19.50". */
  price: string;
  currency: string;
}

export interface ListingsFile {
  /** ISO date (YYYY-MM-DD) the listings were last refreshed. */
  updated: string;
  listings: Listing[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isListing = (value: unknown): value is Listing =>
  isRecord(value) &&
  typeof value.id === 'number' &&
  typeof value.title === 'string' &&
  typeof value.url === 'string' &&
  typeof value.image === 'string' &&
  typeof value.width === 'number' &&
  typeof value.height === 'number' &&
  typeof value.alt === 'string' &&
  typeof value.price === 'string' &&
  typeof value.currency === 'string';

const hasWhitespaceOrControl = (value: string): boolean => {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return /\s/.test(value);
};

const isHttpsUrl = (value: string): boolean =>
  !hasWhitespaceOrControl(value) && URL.canParse(value) && new URL(value).protocol === 'https:';

const isPositiveInteger = (value: number): boolean => Number.isInteger(value) && value > 0;

const isIsoDate = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

// Values the build would otherwise publish as "From $NaN", a dead or
// script link, or a blank card. Throwing fails the build, and Cloudflare
// Pages keeps serving the last good deploy.
const checkListing = (listing: Listing): void => {
  const where = `src/listings.json listing ${listing.id}`;
  if (!isPositiveInteger(listing.id)) {
    throw new Error(`${where}: id must be a positive integer`);
  }
  if (listing.title.trim() === '' || listing.alt.trim() === '') {
    throw new Error(`${where}: title and alt must not be blank`);
  }
  // The card appends ?ref=…, so the link can't carry a query or fragment.
  if (!isHttpsUrl(listing.url) || listing.url.includes('?') || listing.url.includes('#')) {
    throw new Error(`${where}: url must be an https URL without a query or fragment`);
  }
  if (!isHttpsUrl(listing.image)) {
    throw new Error(`${where}: image must be an https URL`);
  }
  if (!isPositiveInteger(listing.width) || !isPositiveInteger(listing.height)) {
    throw new Error(`${where}: image size must be positive integers`);
  }
  if (!/^\d+(\.\d{1,2})?$/.test(listing.price)) {
    throw new Error(`${where}: price must be a decimal string like "19.50"`);
  }
  const numericPrice = Number(listing.price);
  if (!Number.isFinite(numericPrice)) {
    throw new Error(`${where}: price must be a finite number`);
  }
  // Etsy has no free listings. A zero is a data error, and the Offer JSON-LD
  // would tell search engines the product is free.
  if (numericPrice === 0) {
    throw new Error(`${where}: price must be greater than zero`);
  }
  if (!/^[A-Z]{3}$/.test(listing.currency)) {
    throw new Error(`${where}: currency must be an ISO 4217 code like "USD"`);
  }
};

// JSON.parse is `any`. Check the file instead of asserting a type onto it.
export const parseListingsFile = (raw: string): ListingsFile => {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || typeof value.updated !== 'string' || !Array.isArray(value.listings)) {
    throw new Error('src/listings.json does not match the listings file shape');
  }
  const listings = value.listings.filter(isListing);
  if (listings.length !== value.listings.length) {
    throw new Error('src/listings.json does not match the listings file shape');
  }
  if (!isIsoDate(value.updated)) {
    throw new Error('src/listings.json: updated must be a YYYY-MM-DD date');
  }
  // An empty list would publish a shop with no products.
  if (listings.length === 0) {
    throw new Error('src/listings.json has no listings');
  }
  const seen = new Set<number>();
  for (const listing of listings) {
    checkListing(listing);
    if (seen.has(listing.id)) {
      throw new Error(`src/listings.json has a duplicate listing ${listing.id}`);
    }
    seen.add(listing.id);
  }
  return { updated: value.updated, listings };
};

const escapeHtml = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const formatPrice = ({ price, currency }: Listing): string =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(Number(price));

export const formatUpdated = (isoDate: string): string =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${isoDate}T00:00:00Z`));

export const renderCards = (listings: Listing[]): string =>
  listings
    .map(
      (listing, index) => `
          <article class="product-card">
            <a href="${escapeHtml(listing.url)}?ref=shop_home_active_${index + 1}" rel="noopener noreferrer">
              <div class="product-image">
                <img src="${escapeHtml(listing.image)}" width="${listing.width}" height="${listing.height}" ${
                  // The grid sits right under the hero, so every card is above the
                  // fold on desktop: load them all eagerly and prioritise the first.
                  index === 0 ? 'fetchpriority="high" ' : ''
                }decoding="async" alt="${escapeHtml(listing.alt)}">
                <span>Shop on Etsy ↗</span>
              </div>
              <div class="product-meta">
                <h3>${escapeHtml(listing.title)}</h3>
                <p>From ${formatPrice(listing)}</p>
              </div>
            </a>
          </article>`
    )
    .join('\n');

export const renderJsonLd = (listings: Listing[]): string =>
  JSON.stringify(
    {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: 'Latest from Juniper Leaves',
      itemListElement: listings.map((listing, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        item: {
          '@type': 'Product',
          name: listing.title,
          // The image alt is the only hand-written description of each product.
          description: listing.alt,
          image: listing.image,
          url: listing.url,
          brand: {
            '@type': 'Brand',
            name: 'Juniper Leaves'
          },
          offers: {
            '@type': 'Offer',
            price: listing.price,
            priceCurrency: listing.currency,
            // Featured listings are offered on the page; none are marked unavailable.
            // Checkout still confirms live availability — this is not an inventory feed.
            availability: 'https://schema.org/InStock',
            url: listing.url
          }
        }
      }))
    },
    null,
    2
  )
    // JSON inside <script> must not be able to close the element.
    .replaceAll('<', '\\u003c');

// /privacy.html answers 308 with Location: /privacy, and /privacy returns 200.
// A sitemap location has to be that final URL.
export const renderSitemap = (siteUrl: string, lastmod: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${siteUrl}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${siteUrl}privacy</loc>
    <lastmod>2026-12-09</lastmod>
    <changefreq>yearly</changefreq>
    <priority>0.3</priority>
  </url>
</urlset>
`;
