// Seeded random input for the fuzz loops in the tests. A failure message
// carries the seed, and FUZZ_SEED=<seed> replays that run exactly.
// FUZZ_RUNS raises the iteration count for a longer local soak.

export const FUZZ_SEED = Number(process.env.FUZZ_SEED ?? 20_261_216);
export const FUZZ_RUNS = Number(process.env.FUZZ_RUNS ?? 2000);

export interface Random {
  /** Uniform in [0, 1). */
  next: () => number;
  int: (max: number) => number;
  pick: <T>(items: readonly T[]) => T;
  string: (maxLength: number) => string;
}

// Characters and fragments that have broken HTML, XML, and JSON-in-script
// handling elsewhere: markup, entities, CDATA, replacement patterns, quotes,
// line separators, astral characters, and lone surrogates.
const FRAGMENTS = [
  '<',
  '>',
  '&',
  '"',
  "'",
  '`',
  '/',
  '\\',
  '=',
  ' ',
  '\n',
  '\t',
  ' ',
  ' ',
  '\u0000',
  '\uD800',
  '\uDFFF',
  '🌲',
  'é',
  '|',
  ',',
  ' - ',
  ' | ',
  ', ',
  ' – ',
  '&amp;',
  '&lt;',
  '&gt;',
  '&quot;',
  '&apos;',
  '&#39;',
  '&#38;',
  '&#x26;',
  '&#60;',
  '&#x3C;',
  '&#1114112;',
  '&#xD800;',
  '&nbsp;',
  '<![CDATA[',
  ']]>',
  '<script>',
  '</script>',
  '</SCRIPT >',
  '<!--',
  '-->',
  '<img src=x onerror=alert(1)>',
  '" onmouseover="alert(1)',
  'javascript:',
  '$&',
  "$'",
  '$`',
  '$1',
  '%BUILD_YEAR%',
  '<!-- listings:cards -->',
  'Milky Way',
  'Bandana'
];

export const createRandom = (seed: number): Random => {
  // mulberry32
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (max: number): number => Math.floor(next() * max);
  const pick = <T>(items: readonly T[]): T => {
    const item = items[int(items.length)];
    if (item === undefined) {
      throw new Error('pick from an empty list');
    }
    return item;
  };
  const string = (maxLength: number): string => {
    let out = '';
    const length = int(maxLength + 1);
    while (out.length < length) {
      out += next() < 0.5 ? pick(FRAGMENTS) : String.fromCharCode(0x20 + int(0x5f));
    }
    return out;
  };
  return { next, int, pick, string };
};
