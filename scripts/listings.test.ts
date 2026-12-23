import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createRandom, FUZZ_RUNS, FUZZ_SEED } from './fuzz.ts';
import {
  formatUpdated,
  parseListingsFile,
  renderCards,
  renderJsonLd,
  renderSitemap,
  type Listing,
  type ListingsFile
} from './listings.ts';

const listing = (overrides: Partial<Listing> = {}): Listing => ({
  id: 1294356649,
  title: 'Milky Way Bandanas',
  url: 'https://www.etsy.com/listing/1294356649/milky-way-bandanas',
  image: 'https://i.etsystatic.com/7622985/r/il/6a5b41/4162915641/il_570xN.4162915641_s26n.jpg',
  width: 570,
  height: 570,
  alt: 'Milky Way galaxy print bandana from Juniper Leaves',
  price: '15.50',
  currency: 'USD',
  ...overrides
});

const file = (listings: unknown[], updated: unknown = '2026-11-12'): string => JSON.stringify({ updated, listings });

const unescapeHtml = (value: string): string =>
  value.replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');

const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

describe('parseListingsFile', () => {
  it('accepts the committed src/listings.json', () => {
    const raw = readFileSync(new URL('../src/listings.json', import.meta.url), 'utf8');
    const parsed = parseListingsFile(raw);
    assert.ok(parsed.listings.length > 0);
    assert.doesNotThrow(() => renderCards(parsed.listings));
  });

  it('round-trips a valid file', () => {
    const parsed = parseListingsFile(file([listing(), listing({ id: 2, price: '5.00' })]));
    assert.deepEqual(parsed, { updated: '2026-11-12', listings: [listing(), listing({ id: 2, price: '5.00' })] });
  });

  it('rejects malformed and truncated JSON', () => {
    const raw = file([listing()]);
    for (const end of [0, 1, 10, raw.length - 1]) {
      assert.throws(() => parseListingsFile(raw.slice(0, end)), SyntaxError);
    }
  });

  it('rejects the wrong top-level shape', () => {
    for (const raw of ['null', '[]', '"x"', '{}', '{"updated":"2026-11-12"}', '{"listings":[]}']) {
      assert.throws(() => parseListingsFile(raw), /listings file shape/);
    }
  });

  it('rejects a listing with a missing or mistyped field', () => {
    for (const key of Object.keys(listing())) {
      const partial: Record<string, unknown> = { ...listing() };
      delete partial[key];
      assert.throws(() => parseListingsFile(file([partial])), /listings file shape/, `missing ${key}`);
      assert.throws(
        () => parseListingsFile(file([{ ...listing(), [key]: null }])),
        /listings file shape/,
        `null ${key}`
      );
    }
  });

  // An empty list would publish a shop with no products. Failing the build
  // keeps the last good deploy on Cloudflare Pages instead.
  it('rejects zero listings', () => {
    assert.throws(() => parseListingsFile(file([])), /no listings/);
  });

  it('rejects duplicate listings', () => {
    assert.throws(() => parseListingsFile(file([listing(), listing()])), /duplicate listing 1294356649/);
  });

  it('rejects prices that would render as NaN or in the wrong format', () => {
    for (const price of [
      '',
      ' ',
      'abc',
      '$5.00',
      '5,00',
      '1,234.00',
      '-5.00',
      '5.',
      '.5',
      '5.001',
      'Infinity',
      'NaN',
      '1e3',
      '9'.repeat(310)
    ]) {
      assert.throws(() => parseListingsFile(file([listing({ price })])), /price/, JSON.stringify(price));
    }
    for (const price of ['0.01', '5', '5.0', '5.00', '15.50', '1234.99']) {
      assert.doesNotThrow(() => parseListingsFile(file([listing({ price })])), JSON.stringify(price));
    }
  });

  // Etsy has no free listings, so a zero price is a data error. It would show
  // "From $0.00" on the card and tell search engines the product is free.
  it('rejects a zero price', () => {
    for (const price of ['0', '0.0', '0.00', '00.00']) {
      assert.throws(() => parseListingsFile(file([listing({ price })])), /price must be greater than zero/, price);
    }
  });

  it('rejects currencies that are not ISO 4217 codes', () => {
    for (const currency of ['', 'usd', 'US', 'USDX', '$', 'US D']) {
      assert.throws(() => parseListingsFile(file([listing({ currency })])), /currency/, JSON.stringify(currency));
    }
  });

  it('rejects links and images that are not plain https URLs', () => {
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'http://www.etsy.com/listing/1/x',
      '//www.etsy.com/listing/1/x',
      '/listing/1/x',
      'not a url',
      // The card appends ?ref=…, which a query or fragment would break.
      'https://www.etsy.com/listing/1/x?ref=shop',
      'https://www.etsy.com/listing/1/x#reviews',
      // Whitespace and control characters are stripped by URL.canParse, but
      // leak into href/src and turn a trailing space into %20?ref=….
      'https://www.etsy.com/listing/1/x ',
      ' https://www.etsy.com/listing/1/x',
      'https://www.etsy.com/listing/1/\tx',
      'https://www.etsy.com/listing/1/x\n',
      'https://www.etsy.com/listing/1/a b'
    ]) {
      assert.throws(() => parseListingsFile(file([listing({ url })])), /url/, url);
    }
    for (const image of [
      'javascript:alert(1)',
      'http://i.etsystatic.com/a.jpg',
      '',
      'a.jpg',
      'https://i.etsystatic.com/a.jpg ',
      ' https://i.etsystatic.com/a.jpg',
      'https://i.etsystatic.com/\ta.jpg'
    ]) {
      assert.throws(() => parseListingsFile(file([listing({ image })])), /image/, image);
    }
  });

  it('rejects blank text and impossible dimensions', () => {
    assert.throws(() => parseListingsFile(file([listing({ title: '  ' })])), /title/);
    assert.throws(() => parseListingsFile(file([listing({ alt: '' })])), /alt/);
    for (const width of [0, -570, 570.5]) {
      assert.throws(() => parseListingsFile(file([listing({ width })])), /size/, String(width));
    }
    assert.throws(() => parseListingsFile(file([listing({ height: 0 })])), /size/);
    assert.throws(() => parseListingsFile(file([listing({ id: 0 })])), /listings file shape|id/);
  });

  it('rejects an updated value that is not a date', () => {
    for (const updated of ['', '2026-13-01', '12/11/2026', '2026-11-12T00:00:00Z', '<b>2026-11-12</b>']) {
      assert.throws(() => parseListingsFile(file([listing()], updated)), /updated/, updated);
    }
  });

  it('fuzz: a file it accepts always renders', () => {
    const random = createRandom(FUZZ_SEED);
    const fields: (keyof Listing)[] = ['id', 'title', 'url', 'image', 'width', 'height', 'alt', 'price', 'currency'];
    const values = [
      null,
      true,
      0,
      -1,
      1.5,
      570,
      '',
      'x',
      '5.00',
      'USD',
      'EUR',
      'https://www.etsy.com/listing/9/x',
      [],
      {}
    ];
    for (let run = 0; run < FUZZ_RUNS; run++) {
      const listings: unknown[] = Array.from({ length: random.int(4) }, (_, index) => {
        const item: Record<string, unknown> = { ...listing({ id: index + 1 }) };
        for (let edits = random.int(3); edits > 0; edits--) {
          const key = random.pick(fields);
          if (random.next() < 0.2) {
            delete item[key];
          } else {
            item[key] = random.next() < 0.5 ? random.pick(values) : random.string(40);
          }
        }
        return item;
      });
      let raw = file(listings, random.next() < 0.9 ? '2026-11-12' : random.string(12));
      if (random.next() < 0.1) {
        raw = raw.slice(0, random.int(raw.length));
      }
      let parsed: ListingsFile;
      try {
        parsed = parseListingsFile(raw);
      } catch (error) {
        assert.ok(error instanceof Error, `seed ${FUZZ_SEED} run ${run}: threw a non-Error`);
        continue;
      }
      assert.ok(parsed.listings.length > 0, `seed ${FUZZ_SEED} run ${run}: accepted an empty shop`);
      assert.doesNotThrow(() => {
        const cards = renderCards(parsed.listings);
        assert.ok(!cards.includes('NaN'), cards);
        renderJsonLd(parsed.listings);
        formatUpdated(parsed.updated);
      }, `seed ${FUZZ_SEED} run ${run}: ${raw}`);
    }
  });
});

describe('renderCards', () => {
  it('renders one card per listing, in order, with ref positions', () => {
    const html = renderCards([listing({ id: 1, title: 'One' }), listing({ id: 2, title: 'Two' })]);
    assert.equal(count(html, 'class="product-card"'), 2);
    assert.ok(html.indexOf('<h3>One</h3>') < html.indexOf('<h3>Two</h3>'));
    assert.match(html, /milky-way-bandanas\?ref=shop_home_active_1"/);
    assert.match(html, /milky-way-bandanas\?ref=shop_home_active_2"/);
    assert.equal(count(html, 'fetchpriority="high"'), 1);
  });

  it('renders nothing for no listings', () => {
    assert.equal(renderCards([]), '');
  });

  it('formats prices', () => {
    assert.match(renderCards([listing({ price: '5.00' })]), /From \$5\.00</);
    assert.match(renderCards([listing({ price: '15.5' })]), /From \$15\.50</);
    assert.match(renderCards([listing({ price: '1234.99' })]), /From \$1,234\.99</);
    assert.match(renderCards([listing({ price: '5.00', currency: 'EUR' })]), /From €5\.00</);
    assert.match(renderCards([listing({ price: '5.00', currency: 'GBP' })]), /From £5\.00</);
    assert.match(renderCards([listing({ price: '500', currency: 'JPY' })]), /From ¥500</);
  });

  it('escapes markup in titles, alt text, and URLs', () => {
    const html = renderCards([
      listing({
        title: '<img src=x onerror=alert(1)> Mom & Me',
        alt: '" onmouseover="alert(1)',
        url: 'https://www.etsy.com/listing/1/"><script>alert(1)</script>'
      })
    ]);
    assert.ok(!html.includes('<img src=x'));
    assert.ok(!html.includes('<script>'));
    assert.ok(!html.includes('" onmouseover'));
    assert.match(html, /<h3>&lt;img src=x onerror=alert\(1\)&gt; Mom &amp; Me<\/h3>/);
  });

  it('keeps entities, CDATA, and very long titles as literal text', () => {
    const title = `Mom &amp; Me <![CDATA[ ]]> ${'Bandana '.repeat(500)}`;
    const html = renderCards([listing({ title })]);
    const [, h3 = ''] = /<h3>([\s\S]*?)<\/h3>/.exec(html) ?? [];
    assert.equal(unescapeHtml(h3), title);
  });

  it('fuzz: listing text never adds markup or breaks out of an attribute', () => {
    const random = createRandom(FUZZ_SEED + 1);
    const plain = renderCards([listing({ title: 'x', alt: 'x' })]);
    for (let run = 0; run < FUZZ_RUNS; run++) {
      const title = random.string(80);
      const alt = random.string(80);
      const url = `https://www.etsy.com/listing/1/${random.string(20)}`;
      const html = renderCards([listing({ title, alt, url })]);
      const context = `seed ${FUZZ_SEED + 1} run ${run}: ${JSON.stringify({ title, alt, url })}`;
      // Data only ever reaches the page as text: the structural characters
      // match a card rendered from plain text.
      assert.equal(count(html, '<'), count(plain, '<'), context);
      assert.equal(count(html, '>'), count(plain, '>'), context);
      assert.equal(count(html, '"'), count(plain, '"'), context);
      const [, h3 = ''] = /<h3>([\s\S]*?)<\/h3>/.exec(html) ?? [];
      assert.equal(unescapeHtml(h3), title, context);
      const [, altAttr = ''] = / alt="([^"]*)">/.exec(html) ?? [];
      assert.equal(unescapeHtml(altAttr), alt, context);
    }
  });
});

describe('renderJsonLd', () => {
  it('describes each listing as a product offer', () => {
    const data: unknown = JSON.parse(renderJsonLd([listing()]));
    assert.partialDeepStrictEqual(data, {
      '@type': 'ItemList',
      itemListElement: [
        {
          position: 1,
          item: { '@type': 'Product', name: 'Milky Way Bandanas', offers: { price: '15.50', priceCurrency: 'USD' } }
        }
      ]
    });
  });

  it('fuzz: cannot close its script element and parses back to the same text', () => {
    const random = createRandom(FUZZ_SEED + 2);
    for (let run = 0; run < FUZZ_RUNS; run++) {
      const title = random.string(80);
      const alt = random.string(80);
      const json = renderJsonLd([listing({ title, alt })]);
      const context = `seed ${FUZZ_SEED + 2} run ${run}: ${JSON.stringify({ title, alt })}`;
      assert.ok(!json.includes('<'), context);
      const data: unknown = JSON.parse(json);
      assert.partialDeepStrictEqual(data, { itemListElement: [{ item: { name: title, description: alt } }] }, context);
    }
  });
});

describe('formatUpdated and renderSitemap', () => {
  it('formats the refresh date in UTC', () => {
    assert.equal(formatUpdated('2026-11-12'), 'November 12, 2026');
    assert.equal(formatUpdated('2026-01-01'), 'January 1, 2026');
  });

  it('lists the home page and the privacy canonical', () => {
    const xml = renderSitemap('https://juniperleaves.com/', '2026-11-12');
    assert.match(xml, /<loc>https:\/\/juniperleaves\.com\/<\/loc>\s*<lastmod>2026-11-12<\/lastmod>/);
    assert.match(xml, /<loc>https:\/\/juniperleaves\.com\/privacy<\/loc>/);
  });
});
