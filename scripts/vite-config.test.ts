import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { IndexHtmlTransformContext, Plugin, UserConfig } from 'vite';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isListingsPlugin = (value: unknown): value is Plugin =>
  isRecord(value) && value.name === 'juniperleaves:listings';

const loadTransformIndexHtml = async (
  listingsJson: string
): Promise<{
  transform: (html: string, ctx: IndexHtmlTransformContext) => Promise<string>;
  cleanup: () => void;
}> => {
  const dir = mkdtempSync(join(tmpdir(), 'juniperleaves-vite-'));
  try {
    mkdirSync(join(dir, 'src'));
    symlinkSync(join(REPO_ROOT, 'node_modules'), join(dir, 'node_modules'));
    symlinkSync(join(REPO_ROOT, 'scripts'), join(dir, 'scripts'));
    copyFileSync(join(REPO_ROOT, 'vite.config.ts'), join(dir, 'vite.config.ts'));
    writeFileSync(join(dir, 'src', 'listings.json'), listingsJson);

    const mod: unknown = await import(pathToFileURL(join(dir, 'vite.config.ts')).href);
    assert.ok(isRecord(mod) && isRecord(mod.default), 'vite.config.ts must default-export a UserConfig');
    const config: UserConfig = mod.default;
    const plugin = (config.plugins ?? []).find(isListingsPlugin);
    assert.ok(plugin, 'juniperleaves:listings plugin not found');
    const hook = plugin.transformIndexHtml;
    assert.equal(typeof hook, 'function', 'transformIndexHtml must be a function');

    const transform = async (html: string, ctx: IndexHtmlTransformContext): Promise<string> => {
      if (typeof hook !== 'function') {
        throw new Error('transformIndexHtml is not a function');
      }
      const result = await Reflect.apply(hook, {}, [html, ctx]);
      assert.equal(typeof result, 'string', 'transformIndexHtml must return HTML string');
      return result;
    };

    return {
      transform,
      cleanup: () => rmSync(dir, { recursive: true, force: true })
    };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
};

describe('listingsPlugin transformIndexHtml', () => {
  it('does not rewrite template placeholders inside listing text', async () => {
    const title = 'Holiday %BUILD_YEAR% & %LISTINGS_UPDATED% $& Bandana';
    const alt = 'Photo %LISTINGS_UPDATED% (%BUILD_YEAR%) from Juniper Leaves';
    const listingsJson = JSON.stringify({
      updated: '2026-11-12',
      listings: [
        {
          id: 1294356649,
          title,
          url: 'https://www.etsy.com/listing/1294356649/holiday-bandana',
          image: 'https://i.etsystatic.com/7622985/r/il/6a5b41/4162915641/il_570xN.4162915641_s26n.jpg',
          width: 570,
          height: 570,
          alt,
          price: '15.50',
          currency: 'USD'
        }
      ]
    });

    const template = [
      '<!doctype html>',
      '<html><head>',
      '<!-- csp -->',
      '<script type="application/ld+json">',
      '<!-- listings:jsonld -->',
      '</script>',
      '</head><body>',
      '<!-- listings:cards -->',
      '<p>Updated %LISTINGS_UPDATED%</p>',
      '<p>&copy; %BUILD_YEAR%</p>',
      '</body></html>'
    ].join('\n');

    const { transform, cleanup } = await loadTransformIndexHtml(listingsJson);
    try {
      const html = await transform(template, { path: '/index.html', filename: 'index.html' });
      const year = new Date().getUTCFullYear().toString();

      assert.ok(html.includes('<p>Updated November 12, 2026</p>'), 'template %LISTINGS_UPDATED% should be replaced');
      assert.ok(html.includes(`<p>&copy; ${year}</p>`), 'template %BUILD_YEAR% should be replaced');
      assert.ok(
        html.includes('<h3>Holiday %BUILD_YEAR% &amp; %LISTINGS_UPDATED% $&amp; Bandana</h3>'),
        'listing title placeholders must stay literal in rendered cards'
      );
      assert.ok(html.includes(`alt="${alt}"`), 'listing alt placeholders must stay literal in rendered cards');

      const [, jsonLd = ''] = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html) ?? [];
      const data: unknown = JSON.parse(jsonLd);
      assert.partialDeepStrictEqual(data, {
        itemListElement: [{ item: { name: title, description: alt } }]
      });
    } finally {
      cleanup();
    }
  });
});
