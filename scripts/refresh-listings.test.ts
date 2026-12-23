import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRandom, FUZZ_RUNS, FUZZ_SEED } from './fuzz.ts';
import { parseListingsFile, type Listing } from './listings.ts';
import { decodeEntities, shortTitle, toListing, type EtsyListing } from './refresh-listings.ts';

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

  it('skips leading separators instead of returning an empty title', () => {
    assert.equal(shortTitle(', Fall Dog Bandana'), 'Fall Dog Bandana');
    assert.equal(shortTitle(' | Fall Dog Bandana | Pet Scarf'), 'Fall Dog Bandana');
    assert.equal(shortTitle(' - Sunrise Key Fob'), 'Sunrise Key Fob');
    assert.equal(shortTitle(' - '), '-');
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

  it('produces a valid listing for leading-separator titles and extreme or non-positive image dimensions', () => {
    const leadingSep = toListing(etsyListing({ title: ' | Milky Way Bandanas' }));
    assert.equal(leadingSep.title, 'Milky Way Bandanas');
    assert.doesNotThrow(() => parseListingsFile(JSON.stringify({ updated: '2026-12-16', listings: [leadingSep] })));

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
  });
});
