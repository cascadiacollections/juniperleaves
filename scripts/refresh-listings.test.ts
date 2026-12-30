import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createRandom, FUZZ_RUNS, FUZZ_SEED } from './fuzz.ts';
import { parseListingsFile, type Listing, type ListingsFile } from './listings.ts';
import { decodeEntities, describeListing, shortTitle, toListing, type EtsyListing } from './refresh-listings.ts';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

const etsyListing = (overrides: Partial<EtsyListing> = {}): EtsyListing => ({
  listing_id: 1294356649,
  state: 'active',
  title: 'Milky Way Bandanas | Galaxy Dog Bandana, Space Pet Scarf',
  url: 'https://www.etsy.com/listing/1294356649/milky-way-bandanas?utm_source=openapi&utm_medium=api',
  price: { amount: 1550, divisor: 100, currency_code: 'USD' },
  images: [
    { rank: 2, url_570xN: 'https://i.etsystatic.com/second.jpg', full_width: 1000, full_height: 1000 },
    { rank: 1, url_570xN: 'https://i.etsystatic.com/first.jpg', full_width: 1500, full_height: 2000 }
  ],
  ...overrides
});

// Encodes every character Etsy might encode, choosing named, decimal, or hex
// entities at random, plus some ordinary characters numerically.
const encode = (value: string, random: ReturnType<typeof createRandom>): string =>
  Array.from(value, (char) => {
    const code = char.codePointAt(0) ?? 0;
    const named: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
    const roll = random.next();
    if (char in named || roll < 0.2) {
      if (roll < 0.4 && named[char]) {
        return named[char];
      }
      return roll < 0.7 ? `&#${code};` : `&#x${code.toString(16)};`;
    }
    return char;
  }).join('');

describe('decodeEntities', () => {
  it('decodes named, decimal, and hex entities', () => {
    assert.equal(decodeEntities('Mom &amp; Me'), 'Mom & Me');
    assert.equal(decodeEntities('&lt;b&gt; &quot;x&quot; &apos;y&apos;'), '<b> "x" \'y\'');
    assert.equal(decodeEntities('Mom &AMP; Me &LT;&QUOT;x&QUOT;&GT;'), 'Mom & Me <"x">');
    assert.equal(decodeEntities('&#39;&#x27;&#X27;&#127794;'), "'''🌲");
  });

  it('decodes once: an encoded ampersand stays literal', () => {
    assert.equal(decodeEntities('&amp;lt;'), '&lt;');
    assert.equal(decodeEntities('&#38;lt;'), '&lt;');
    assert.equal(decodeEntities('&#x26;amp;'), '&amp;');
    assert.equal(decodeEntities('&amp;#60;'), '&#60;');
  });

  it('leaves unknown and impossible entities as written', () => {
    assert.equal(decodeEntities('&nbsp; &copy; &#1114112; &#xD800; & ;'), '&nbsp; &copy; &#1114112; &#xD800; & ;');
  });

  it('fuzz: decoding an encoded title gives the title back', () => {
    const random = createRandom(FUZZ_SEED + 3);
    for (let run = 0; run < FUZZ_RUNS; run++) {
      // A lone surrogate has no numeric entity, so swap those out.
      const clean = random.string(60).replaceAll(/\p{Cs}/gu, '?');
      const encoded = encode(clean, random);
      assert.equal(decodeEntities(encoded), clean, `seed ${FUZZ_SEED + 3} run ${run}: ${JSON.stringify(encoded)}`);
    }
  });

  it('fuzz: never throws on arbitrary input', () => {
    const random = createRandom(FUZZ_SEED + 4);
    for (let run = 0; run < FUZZ_RUNS; run++) {
      const input = random.string(80);
      assert.doesNotThrow(() => decodeEntities(input), `seed ${FUZZ_SEED + 4} run ${run}: ${JSON.stringify(input)}`);
    }
  });
});

describe('shortTitle', () => {
  it('keeps the part before the first separator', () => {
    assert.equal(shortTitle('PSL Bandana | Fall Dog Bandana, Pumpkin'), 'PSL Bandana');
    assert.equal(shortTitle('Sunrise Key Fob - Wrist Lanyard'), 'Sunrise Key Fob');
    assert.equal(shortTitle('Stardust Scrunchie, Headband'), 'Stardust Scrunchie');
    assert.equal(shortTitle('Mom &amp; Me Bandanas – Matching Set'), 'Mom & Me Bandanas');
    assert.equal(shortTitle('Hand-made Bow'), 'Hand-made Bow');
  });
});

describe('toListing', () => {
  it('builds a listing that the build accepts', () => {
    const result = toListing(etsyListing());
    assert.deepEqual(result, {
      id: 1294356649,
      title: 'Milky Way Bandanas',
      url: 'https://www.etsy.com/listing/1294356649/milky-way-bandanas',
      image: 'https://i.etsystatic.com/first.jpg',
      width: 570,
      height: 760,
      alt: 'Milky Way Bandanas from Juniper Leaves',
      price: '15.50',
      currency: 'USD'
    });
    assert.doesNotThrow(() => parseListingsFile(JSON.stringify({ updated: '2026-12-16', listings: [result] })));
  });

  it('keeps hand-written text for a known listing', () => {
    const previous: Listing = {
      ...toListing(etsyListing()),
      title: 'Milky Way',
      alt: 'Hand-written alt',
      height: 600
    };
    const result = toListing(
      etsyListing({
        images: [{ rank: 1, url_570xN: 'https://i.etsystatic.com/x.jpg', full_width: null, full_height: null }]
      }),
      previous
    );
    assert.equal(result.title, 'Milky Way');
    assert.equal(result.alt, 'Hand-written alt');
    assert.equal(result.height, 600);
  });

  it('removes URL fragments along with tracking parameters', () => {
    const listing = etsyListing();
    const result = toListing({ ...listing, url: `${listing.url}#reviews` });
    assert.equal(result.url, toListing(listing).url);
  });

  it('rejects prices that cannot be saved as positive decimals', () => {
    for (const [amount, divisor] of [
      [1550, 0],
      [0, 100],
      [-1, 100],
      [-1550, -100],
      [1, 1000]
    ] as const) {
      assert.throws(() => toListing(etsyListing({ price: { amount, divisor, currency_code: 'USD' } })), /price/);
    }
  });

  it('formats prices from amount and divisor', () => {
    assert.equal(toListing(etsyListing({ price: { amount: 500, divisor: 100, currency_code: 'USD' } })).price, '5.00');
    assert.equal(
      toListing(etsyListing({ price: { amount: 1999, divisor: 100, currency_code: 'EUR' } })).price,
      '19.99'
    );
    assert.equal(toListing(etsyListing({ price: { amount: 500, divisor: 1, currency_code: 'JPY' } })).price, '500.00');
  });

  it('strips query parameters and fragments so the build accepts the URL', () => {
    const result = toListing(
      etsyListing({
        url: 'https://www.etsy.com/listing/1294356649/milky-way-bandanas?utm_source=openapi#reviews'
      })
    );
    assert.equal(result.url, 'https://www.etsy.com/listing/1294356649/milky-way-bandanas');
    assert.doesNotThrow(() => parseListingsFile(JSON.stringify({ updated: '2026-12-16', listings: [result] })));
  });

  it('refuses a listing without photos', () => {
    assert.throws(() => toListing(etsyListing({ images: [] })), /no images/);
    const { images: _, ...withoutImages } = etsyListing();
    assert.throws(() => toListing(withoutImages), /no images/);
  });

  it('rejects non-https or invalid listing and image URLs', () => {
    for (const url of [
      'http://www.etsy.com/listing/1294356649/milky-way-bandanas',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'not a url',
      ''
    ]) {
      assert.throws(() => toListing(etsyListing({ url })), /invalid url/, JSON.stringify(url));
    }

    for (const url_570xN of [
      'http://i.etsystatic.com/first.jpg',
      'javascript:alert(1)',
      'data:image/svg+xml,<svg/>',
      'not a url',
      ''
    ]) {
      assert.throws(
        () =>
          toListing(
            etsyListing({
              images: [{ rank: 1, url_570xN, full_width: 1000, full_height: 1000 }]
            })
          ),
        /invalid image url/,
        JSON.stringify(url_570xN)
      );
    }
  });

  it('rejects a blank title after shortening', () => {
    assert.throws(() => toListing(etsyListing({ title: '  | Galaxy Dog Bandana' })), /blank title/);
  });

  it('rejects invalid listing ids, currency codes, and blank alt text', () => {
    for (const listing_id of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 1e21]) {
      assert.throws(() => toListing(etsyListing({ listing_id })), /id/, String(listing_id));
    }

    for (const currency_code of ['', 'usd', 'US', 'USDX', 'US D']) {
      assert.throws(
        () => toListing(etsyListing({ price: { amount: 1550, divisor: 100, currency_code } })),
        /currency/,
        JSON.stringify(currency_code)
      );
    }

    for (const alt of ['', '   ']) {
      assert.throws(() => toListing(etsyListing(), { ...toListing(etsyListing()), alt }), /alt/, JSON.stringify(alt));
    }
  });

  it('guards non-positive, overflowing, and unsafe image heights', () => {
    const panoramic = toListing(
      etsyListing({
        images: [{ rank: 1, url_570xN: 'https://i.etsystatic.com/wide.jpg', full_width: 1200, full_height: 1 }]
      })
    );
    assert.equal(panoramic.height, 1);
    assert.doesNotThrow(() => parseListingsFile(JSON.stringify({ updated: '2026-12-16', listings: [panoramic] })));

    const negativeDims = toListing(
      etsyListing({
        images: [{ rank: 1, url_570xN: 'https://i.etsystatic.com/neg.jpg', full_width: -1000, full_height: 1000 }]
      })
    );
    assert.equal(negativeDims.height, 570);
    assert.doesNotThrow(() => parseListingsFile(JSON.stringify({ updated: '2026-12-16', listings: [negativeDims] })));

    const unsafeTall = toListing(
      etsyListing({
        images: [{ rank: 1, url_570xN: 'https://i.etsystatic.com/unsafe.jpg', full_width: 1e-20, full_height: 1e5 }]
      })
    );
    assert.equal(unsafeTall.height, 570);
    assert.doesNotThrow(() => parseListingsFile(JSON.stringify({ updated: '2026-12-16', listings: [unsafeTall] })));

    const badFallback = toListing(
      etsyListing({
        images: [{ rank: 1, url_570xN: 'https://i.etsystatic.com/null.jpg', full_width: null, full_height: null }]
      }),
      { ...toListing(etsyListing()), height: 1e21 }
    );
    assert.equal(badFallback.height, 570);
    assert.doesNotThrow(() => parseListingsFile(JSON.stringify({ updated: '2026-12-16', listings: [badFallback] })));
  });
});

interface RefreshRunResult {
  listings: ListingsFile;
  requests: string[];
  stdout: string;
  stderr: string;
  exitCode: number;
}

const runRefresh = async (
  initialListings: ListingsFile,
  handler: (url: URL, req: IncomingMessage, res: ServerResponse) => void
): Promise<RefreshRunResult> => {
  const dir = mkdtempSync(join(tmpdir(), 'juniperleaves-refresh-'));
  const requests: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    requests.push(`${url.pathname}${url.search}`);
    handler(url, req, res);
  });

  try {
    mkdirSync(join(dir, 'src'));
    mkdirSync(join(dir, 'scripts'));
    copyFileSync(join(REPO_ROOT, 'scripts', 'listings.ts'), join(dir, 'scripts', 'listings.ts'));
    copyFileSync(join(REPO_ROOT, 'scripts', 'refresh-listings.ts'), join(dir, 'scripts', 'refresh-listings.ts'));
    const listingsPath = join(dir, 'src', 'listings.json');
    writeFileSync(listingsPath, `${JSON.stringify(initialListings, null, 2)}\n`);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object', 'mock server must bind to a TCP port');

    let stdout = '';
    let stderr = '';
    let exitCode = 0;
    try {
      const result = await execFileAsync(process.execPath, [join(dir, 'scripts', 'refresh-listings.ts')], {
        env: {
          ...process.env,
          ETSY_API_KEY: 'test:secret',
          ETSY_API_BASE: `http://127.0.0.1:${address.port}`
        }
      });
      stdout = result.stdout;
      stderr = result.stderr;
    } catch (error) {
      assert.ok(error instanceof Error && 'code' in error && typeof error.code === 'number', 'expected exit error');
      exitCode = error.code;
      stdout = 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : '';
      stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '';
    }

    const listings = parseListingsFile(readFileSync(listingsPath, 'utf8'));
    return { listings, requests, stdout, stderr, exitCode };
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    rmSync(dir, { recursive: true, force: true });
  }
};

const sendJson = (res: ServerResponse, body: unknown, status = 200): void => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const initialFile = (): ListingsFile => ({
  updated: '2026-11-12',
  listings: [toListing(etsyListing())]
});

it('reports corrected image dimensions when the photo URL stays the same', () => {
  const after = toListing(etsyListing());
  const before = { ...after, height: 570 };
  assert.equal(describeListing(before, after).length, 1);
});

describe('refresh-listings shop lookup', () => {
  it('matches the exact shop name when Etsy search returns partial matches first', async () => {
    const wrongListing = etsyListing({
      listing_id: 999001,
      title: 'Wrong Shop Item | Other Seller',
      url: 'https://www.etsy.com/listing/999001/wrong-shop-item'
    });
    const expectedListing = etsyListing({
      listing_id: 2000001,
      title: 'Evergreen Bandana | Pacific Northwest Dog Scarf',
      url: 'https://www.etsy.com/listing/2000001/evergreen-bandana'
    });

    const result = await runRefresh(initialFile(), (url, _req, res) => {
      if (url.pathname === '/listings/batch') {
        const ids = (url.searchParams.get('listing_ids') ?? '').split(',').map(Number);
        const results = ids.flatMap((id) => {
          if (id === 1294356649) {
            return [etsyListing({ state: 'sold_out' })];
          }
          if (id === 999001) {
            return [wrongListing];
          }
          if (id === 2000001) {
            return [expectedListing];
          }
          return [];
        });
        sendJson(res, { count: results.length, results });
        return;
      }
      if (url.pathname === '/shops') {
        sendJson(res, {
          count: 2,
          results: [
            { shop_id: 999, shop_name: 'JuniperLeavesCo' },
            { shop_id: 7622985, shop_name: 'juniperleaves' }
          ]
        });
        return;
      }
      if (url.pathname === '/shops/999/listings/active') {
        sendJson(res, { count: 1, results: [wrongListing] });
        return;
      }
      if (url.pathname === '/shops/7622985/listings/active') {
        sendJson(res, { count: 1, results: [expectedListing] });
        return;
      }
      sendJson(res, { error: 'not found' }, 404);
    });

    assert.equal(result.exitCode, 0, result.stderr);
    assert.ok(
      !result.requests.some((request) => request.startsWith('/shops/999/')),
      `must not query a partial-match shop: ${JSON.stringify(result.requests)}`
    );
    assert.equal(result.listings.listings[0]?.id, 2000001);
  });

  it('fails instead of using a partial-match shop when exact shop name is absent', async () => {
    const wrongListing = etsyListing({
      listing_id: 999001,
      title: 'Wrong Shop Item | Other Seller',
      url: 'https://www.etsy.com/listing/999001/wrong-shop-item'
    });

    const result = await runRefresh(initialFile(), (url, _req, res) => {
      if (url.pathname === '/listings/batch') {
        const ids = (url.searchParams.get('listing_ids') ?? '').split(',').map(Number);
        const results = ids.flatMap((id) => {
          if (id === 1294356649) {
            return [etsyListing({ state: 'sold_out' })];
          }
          if (id === 999001) {
            return [wrongListing];
          }
          return [];
        });
        sendJson(res, { count: results.length, results });
        return;
      }
      if (url.pathname === '/shops') {
        sendJson(res, {
          count: 1,
          results: [{ shop_id: 999, shop_name: 'JuniperLeavesCo' }]
        });
        return;
      }
      if (url.pathname === '/shops/999/listings/active') {
        sendJson(res, { count: 1, results: [wrongListing] });
        return;
      }
      sendJson(res, { error: 'not found' }, 404);
    });

    assert.notEqual(result.exitCode, 0, 'must fail when exact shop name is not found');
    assert.match(result.stderr, /Shop JuniperLeaves not found/);
    assert.equal(result.listings.listings[0]?.id, 1294356649);
  });
});

describe('refresh-listings replacement selection', () => {
  it('skips replacement candidates that have no images and picks the next active listing', async () => {
    const noImageCandidate = etsyListing({
      listing_id: 2000001,
      title: 'Draft Photo Bandana | Dog Scarf',
      url: 'https://www.etsy.com/listing/2000001/draft-photo-bandana',
      images: []
    });
    const validCandidate = etsyListing({
      listing_id: 2000002,
      title: 'Evergreen Bandana | Pacific Northwest Dog Scarf',
      url: 'https://www.etsy.com/listing/2000002/evergreen-bandana'
    });

    const result = await runRefresh(initialFile(), (url, _req, res) => {
      if (url.pathname === '/listings/batch') {
        const ids = (url.searchParams.get('listing_ids') ?? '').split(',').map(Number);
        const results = ids.flatMap((id) => {
          if (id === 1294356649) {
            return [etsyListing({ state: 'sold_out' })];
          }
          if (id === 2000001) {
            return [noImageCandidate];
          }
          if (id === 2000002) {
            return [validCandidate];
          }
          return [];
        });
        sendJson(res, { count: results.length, results });
        return;
      }
      if (url.pathname === '/shops') {
        sendJson(res, { count: 1, results: [{ shop_id: 7622985, shop_name: 'JuniperLeaves' }] });
        return;
      }
      if (url.pathname === '/shops/7622985/listings/active') {
        sendJson(res, { count: 2, results: [noImageCandidate, validCandidate] });
        return;
      }
      sendJson(res, { error: 'not found' }, 404);
    });

    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.listings.listings[0]?.id, 2000002);
  });

  it('skips replacement candidates that are no longer active in the batch response', async () => {
    const staleCandidate = etsyListing({
      listing_id: 2000001,
      state: 'sold_out',
      title: 'Just Sold Bandana | Dog Scarf',
      url: 'https://www.etsy.com/listing/2000001/just-sold-bandana'
    });
    const activeCandidate = etsyListing({
      listing_id: 2000002,
      state: 'active',
      title: 'Evergreen Bandana | Pacific Northwest Dog Scarf',
      url: 'https://www.etsy.com/listing/2000002/evergreen-bandana'
    });

    const result = await runRefresh(initialFile(), (url, _req, res) => {
      if (url.pathname === '/listings/batch') {
        const ids = (url.searchParams.get('listing_ids') ?? '').split(',').map(Number);
        const results = ids.flatMap((id) => {
          if (id === 1294356649) {
            return [etsyListing({ state: 'sold_out' })];
          }
          if (id === 2000001) {
            return [staleCandidate];
          }
          if (id === 2000002) {
            return [activeCandidate];
          }
          return [];
        });
        sendJson(res, { count: results.length, results });
        return;
      }
      if (url.pathname === '/shops') {
        sendJson(res, { count: 1, results: [{ shop_id: 7622985, shop_name: 'JuniperLeaves' }] });
        return;
      }
      if (url.pathname === '/shops/7622985/listings/active') {
        sendJson(res, { count: 2, results: [{ ...staleCandidate, state: 'active' }, activeCandidate] });
        return;
      }
      sendJson(res, { error: 'not found' }, 404);
    });

    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.listings.listings[0]?.id, 2000002);
  });

  it('deduplicates replacement candidate IDs across multiple stale slots', async () => {
    const twoStale: ListingsFile = {
      updated: '2026-11-12',
      listings: [
        toListing(etsyListing({ listing_id: 1294356649 })),
        toListing(
          etsyListing({
            listing_id: 1294354821,
            title: 'Stardust Scrunchie',
            url: 'https://www.etsy.com/listing/1294354821/stardust-scrunchie'
          })
        )
      ]
    };
    const firstCandidate = etsyListing({
      listing_id: 2000001,
      title: 'Evergreen Bandana | Dog Scarf',
      url: 'https://www.etsy.com/listing/2000001/evergreen-bandana'
    });
    const secondCandidate = etsyListing({
      listing_id: 2000002,
      title: 'Sunrise Key Fob | Wrist Lanyard',
      url: 'https://www.etsy.com/listing/2000002/sunrise-key-fob'
    });

    const result = await runRefresh(twoStale, (url, _req, res) => {
      if (url.pathname === '/listings/batch') {
        const ids = (url.searchParams.get('listing_ids') ?? '').split(',').map(Number);
        const results = ids.flatMap((id) => {
          if (id === 1294356649 || id === 1294354821) {
            return [etsyListing({ listing_id: id, state: 'sold_out' })];
          }
          if (id === 2000001) {
            return [firstCandidate];
          }
          if (id === 2000002) {
            return [secondCandidate];
          }
          return [];
        });
        sendJson(res, { count: results.length, results });
        return;
      }
      if (url.pathname === '/shops') {
        sendJson(res, { count: 1, results: [{ shop_id: 7622985, shop_name: 'JuniperLeaves' }] });
        return;
      }
      if (url.pathname === '/shops/7622985/listings/active') {
        sendJson(res, { count: 3, results: [firstCandidate, firstCandidate, secondCandidate] });
        return;
      }
      sendJson(res, { error: 'not found' }, 404);
    });

    assert.equal(result.exitCode, 0, result.stderr);
    assert.deepEqual(
      result.listings.listings.map((item) => item.id),
      [2000001, 2000002]
    );
  });
});
