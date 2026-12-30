// Refreshes src/listings.json from the Etsy Open API v3.
//
// The featured products are hand-picked, so this keeps the selection and
// only touches what goes stale on its own: each listing's price, photo, and
// URL. A listing that is no longer active (sold out, expired, removed) is
// swapped for the shop's most recently updated active listing that isn't
// already featured. The "updated" date only moves when something changed.
//
// Usage: ETSY_API_KEY=keystring:shared_secret node scripts/refresh-listings.ts
// Writes a Markdown summary of the changes to $CHANGES_FILE when set.

import { readFileSync, writeFileSync } from 'node:fs';
import { isHttpsUrl, parseListingsFile, type Listing, type ListingsFile } from './listings.ts';

const SHOP_NAME = 'JuniperLeaves';
const IMAGE_WIDTH = 570;
const LISTINGS_PATH = new URL('../src/listings.json', import.meta.url);
const API_BASE = process.env.ETSY_API_BASE ?? 'https://openapi.etsy.com/v3/application';
const API_KEY = process.env.ETSY_API_KEY;

export interface EtsyImage {
  rank: number;
  url_570xN: string;
  full_width: number | null;
  full_height: number | null;
}

export interface EtsyListing {
  listing_id: number;
  state: string;
  title: string;
  url: string;
  price: { amount: number; divisor: number; currency_code: string };
  images?: EtsyImage[];
}

interface EtsyPage<T> {
  count: number;
  results: T[];
}

const etsy = async <T>(path: string): Promise<T> => {
  const response = await fetch(`${API_BASE}${path}`, { headers: { 'x-api-key': API_KEY ?? '' } });
  if (!response.ok) {
    throw new Error(`Etsy ${path} -> ${response.status} ${await response.text()}`);
  }
  // Callers choose T. This script has no runtime schema for the Etsy API, so the
  // response is asserted at this one boundary instead of at every call site.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return (await response.json()) as T;
};

// A numeric entity that names no character (above U+10FFFF, or a lone
// surrogate) is left as written instead of throwing a RangeError.
const fromCodePoint = (entity: string, code: number): string =>
  code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? entity : String.fromCodePoint(code);

const NAMED_ENTITIES: Record<string, string> = {
  quot: '"',
  QUOT: '"',
  apos: "'",
  lt: '<',
  LT: '<',
  gt: '>',
  GT: '>',
  amp: '&',
  AMP: '&'
};

// Etsy returns titles HTML-encoded ("Mom &amp; Me"). One pass, so the text an
// entity produces is never decoded again: "&#38;lt;" is "&lt;", not "<".
export const decodeEntities = (value: string): string =>
  value.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|(quot|apos|lt|gt|amp));/gi,
    (entity, decimal?: string, hex?: string, name?: string) => {
      if (decimal !== undefined) {
        return fromCodePoint(entity, Number(decimal));
      }
      if (hex !== undefined) {
        return fromCodePoint(entity, Number.parseInt(hex, 16));
      }
      return NAMED_ENTITIES[name ?? ''] ?? entity;
    }
  );

// Etsy titles are long keyword strings ("PSL Bandana | Fall Dog Bandana, ...");
// the card shows the part before the first separator.
export const shortTitle = (title: string): string => {
  const [first = title] = decodeEntities(title).split(/\s+[|–—-]\s+|,\s+/);
  return first.trim();
};

const isPositiveSafeInteger = (value: number): boolean => Number.isSafeInteger(value) && value > 0;

const computeHeight = (image: EtsyImage, fallback: number): number => {
  const safeFallback = isPositiveSafeInteger(fallback) ? fallback : IMAGE_WIDTH;
  const { full_width: width, full_height: height } = image;
  if (
    width === null ||
    height === null ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return safeFallback;
  }
  const product = IMAGE_WIDTH * height;
  const scaled = Number.isFinite(product) ? product / width : IMAGE_WIDTH * (height / width);
  const rounded = Math.round(scaled);
  return Number.isSafeInteger(rounded) ? Math.max(1, rounded) : safeFallback;
};

export const toListing = (etsyListing: EtsyListing, previous?: Listing): Listing => {
  if (!isPositiveSafeInteger(etsyListing.listing_id)) {
    throw new Error(`Listing ${etsyListing.listing_id} has an invalid id`);
  }

  const [image] = (etsyListing.images ?? []).toSorted((a, b) => a.rank - b.rank);
  if (!image) {
    throw new Error(`Listing ${etsyListing.listing_id} has no images`);
  }
  if (!isHttpsUrl(image.url_570xN)) {
    throw new Error(`Listing ${etsyListing.listing_id} has an invalid image url`);
  }

  if (!isHttpsUrl(etsyListing.url)) {
    throw new Error(`Listing ${etsyListing.listing_id} has an invalid url`);
  }
  const url = new URL(etsyListing.url);
  url.search = '';
  url.hash = '';
  const { amount, divisor, currency_code } = etsyListing.price;
  if (!/^[A-Z]{3}$/.test(currency_code)) {
    throw new Error(`Listing ${etsyListing.listing_id} has an invalid currency`);
  }
  if (!Number.isFinite(amount) || !Number.isFinite(divisor) || amount <= 0 || divisor <= 0) {
    throw new Error(`Listing ${etsyListing.listing_id} has an invalid price`);
  }
  const price = (amount / divisor).toFixed(2);
  if (!/^\d+\.\d{2}$/.test(price) || price === '0.00') {
    throw new Error(`Listing ${etsyListing.listing_id} has an invalid price`);
  }
  const title = previous?.title ?? shortTitle(etsyListing.title);
  if (title.trim() === '') {
    throw new Error(`Listing ${etsyListing.listing_id} has a blank title`);
  }
  const alt = previous?.alt ?? `${title} from Juniper Leaves`;
  if (alt.trim() === '') {
    throw new Error(`Listing ${etsyListing.listing_id} has a blank alt`);
  }

  return {
    id: etsyListing.listing_id,
    title,
    url: url.toString(),
    image: image.url_570xN,
    width: IMAGE_WIDTH,
    height: computeHeight(image, previous?.height ?? IMAGE_WIDTH),
    // Titles and alt text are curated by hand; keep them for known listings.
    alt,
    price,
    currency: currency_code
  };
};

const fetchWithImages = async (ids: number[]): Promise<Map<number, EtsyListing>> => {
  if (ids.length === 0) {
    return new Map();
  }
  const page = await etsy<EtsyPage<EtsyListing>>(`/listings/batch?listing_ids=${ids.join(',')}&includes=Images`);
  return new Map(page.results.map((listing) => [listing.listing_id, listing]));
};

export const describeListing = (before: Listing, after: Listing): string[] => {
  if (before.id !== after.id) {
    return [`- Replaced **${before.title}** (no longer active) with **${after.title}** — ${after.url}`];
  }
  const changes: string[] = [];
  if (before.price !== after.price || before.currency !== after.currency) {
    changes.push(`price ${before.price} → ${after.price} ${after.currency}`);
  }
  if (before.image !== after.image) {
    changes.push('new photo');
  } else if (before.width !== after.width || before.height !== after.height) {
    changes.push('updated image dimensions');
  }
  if (before.url !== after.url) {
    changes.push(`URL → ${after.url}`);
  }
  return changes.length > 0 ? [`- **${after.title}**: ${changes.join(', ')}`] : [];
};

const main = async (): Promise<void> => {
  if (!API_KEY) {
    throw new Error('ETSY_API_KEY is not set');
  }

  const file = parseListingsFile(readFileSync(LISTINGS_PATH, 'utf8'));
  const current = await fetchWithImages(file.listings.map((listing) => listing.id));
  const isActive = (listing: EtsyListing | undefined): listing is EtsyListing => listing?.state === 'active';

  const staleSlots = file.listings.filter((listing) => !isActive(current.get(listing.id))).length;
  let replacements: EtsyListing[] = [];

  if (staleSlots > 0) {
    const shops = await etsy<EtsyPage<{ shop_id: number; shop_name?: string }>>(`/shops?shop_name=${SHOP_NAME}`);
    const shopId = shops.results.find((shop) => shop.shop_name?.toLowerCase() === SHOP_NAME.toLowerCase())?.shop_id;
    if (!shopId) {
      throw new Error(`Shop ${SHOP_NAME} not found`);
    }

    const featured = new Set(file.listings.map((listing) => listing.id));
    const active = await etsy<EtsyPage<EtsyListing>>(
      `/shops/${shopId}/listings/active?limit=25&sort_on=updated&sort_order=desc`
    );
    const candidateIds: number[] = [];
    for (const listing of active.results) {
      if (!featured.has(listing.listing_id)) {
        featured.add(listing.listing_id);
        candidateIds.push(listing.listing_id);
      }
    }
    const withImages = await fetchWithImages(candidateIds);
    replacements = candidateIds
      .flatMap((id) => withImages.get(id) ?? [])
      .filter((listing) => isActive(listing) && (listing.images?.length ?? 0) > 0)
      .slice(0, staleSlots);
  }

  const listings = file.listings.map((previous) => {
    const etsyListing = current.get(previous.id);
    if (isActive(etsyListing)) {
      return toListing(etsyListing, previous);
    }
    const replacement = replacements.shift();
    if (!replacement) {
      console.warn(`No active replacement for ${previous.title}; keeping it.`);
      return previous;
    }
    return toListing(replacement);
  });

  const summary = file.listings.flatMap((before, index) => describeListing(before, listings[index] ?? before));

  if (summary.length === 0) {
    console.log('Listings are up to date.');
    return;
  }

  const updated: ListingsFile = { updated: new Date().toISOString().slice(0, 10), listings };
  writeFileSync(LISTINGS_PATH, `${JSON.stringify(updated, null, 2)}\n`);
  const report = summary.join('\n');
  console.log(report);
  if (process.env.CHANGES_FILE) {
    writeFileSync(process.env.CHANGES_FILE, `${report}\n`);
  }
};

// The tests import the helpers above without running the refresh.
if (import.meta.main) {
  await main();
}
