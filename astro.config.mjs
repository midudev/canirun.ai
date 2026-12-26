// @ts-check
import { contentDates, modelDates } from './scripts/content-dates.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { defineConfig, fontProviders } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';
import cloudflare from '@astrojs/cloudflare';
import { astroRedirects, staticRulesFirst } from './src/lib/seo-pages.ts';

const dates = contentDates('packages/models/src/index.ts', 'src/pages', 'src/lib/hardware.ts', 'src/lib/locales.ts');
const perModel = modelDates();

/** Google Fonts latin — enough for the English UI without latin-ext/CJK. */
const LATIN_UNICODE_RANGE = [
  'U+0000-00FF',
  'U+0131',
  'U+0152-0153',
  'U+02BB-02BC',
  'U+02C6',
  'U+02DA',
  'U+02DC',
  'U+0304',
  'U+0308',
  'U+0329',
  'U+2000-206F',
  'U+20AC',
  'U+2122',
  'U+2191',
  'U+2193',
  'U+2212',
  'U+2215',
  'U+FEFF',
  'U+FFFD',
];

// https://astro.build/config
export default defineConfig({
  site: 'https://canirun.ai',
  adapter: cloudflare({
    prerenderEnvironment: 'node',
    // Everything is prerendered: optimize images at build time, no runtime Images binding.
    imageService: 'compile',
  }),
  // No Astro sessions are used; avoid provisioning a KV namespace for them.
  session: false,
  fonts: [
    {
      provider: fontProviders.local(),
      name: 'Geist Sans',
      cssVariable: '--font-geist-sans',
      display: 'swap',
      fallbacks: ['ui-sans-serif', 'system-ui', 'sans-serif'],
      unicodeRange: LATIN_UNICODE_RANGE,
      options: {
        variants: [
          {
            weight: '400 900',
            style: 'normal',
            src: ['./src/assets/fonts/geist-latin.woff2'],
          },
        ],
      },
    },
    {
      provider: fontProviders.local(),
      name: 'Geist Mono',
      cssVariable: '--font-geist-mono',
      display: 'swap',
      fallbacks: ['ui-monospace', 'monospace'],
      unicodeRange: LATIN_UNICODE_RANGE,
      options: {
        variants: [
          {
            weight: '400 900',
            style: 'normal',
            src: ['./src/assets/fonts/geist-mono-latin.woff2'],
          },
        ],
      },
    },
    {
      provider: fontProviders.local(),
      name: 'Geist Pixel',
      cssVariable: '--font-geist-pixel',
      display: 'swap',
      fallbacks: ['ui-monospace', 'monospace'],
      unicodeRange: LATIN_UNICODE_RANGE,
      options: {
        variants: [
          { weight: 500, style: 'normal', src: ['./src/assets/fonts/GeistPixel-Square.woff2'] },
        ],
      },
    },
  ],
  integrations: [
    {
      // Runs after the adapter, which appends `redirects` below public/_redirects.
      name: 'static-redirects-first',
      hooks: {
        'astro:build:done': async ({ dir }) => {
          const file = new URL('_redirects', dir);
          await writeFile(file, staticRulesFirst(await readFile(file, 'utf8')));
        },
      },
    },
    sitemap({
      filter: (page) =>
        !page.includes('/api/') &&
        !page.includes('/og/') &&
        !page.endsWith('/404') &&
        !page.endsWith('/404/'),
      serialize(item) {
        const normalizedUrl =
          item.url.length > 'https://canirun.ai/'.length && item.url.endsWith('/')
            ? item.url.slice(0, -1)
            : item.url;
        const path = new URL(normalizedUrl).pathname;
        const english = path.replace(/^\/(ko|ja|zh|tr)(?=\/|$)/, '') || '/';
        const source = english === '/' ? 'index' : english.slice(1).replace(/^(model|device)\/.+$/, '$1/[id]').replace(/^models\/.+$/, 'models/[category]');
        const lastmod = [
          dates.get(path === english ? `src/pages/${source}.astro` : 'src/pages/[lang]/[...path].astro'),
          english.startsWith('/model/') && perModel.get(english.slice(7)),
          path !== english && dates.get('src/lib/locales.ts'),
          /^\/(models|devices?|company|vram|releases)(\/|$)|^\/$/.test(english) && dates.get('packages/models/src/index.ts'),
          english.startsWith('/device') && dates.get('src/lib/hardware.ts'),
        ].filter(Boolean).sort().at(-1);
        if (typeof lastmod === 'string') item.lastmod = lastmod;
        if (normalizedUrl === 'https://canirun.ai/') {
          return { ...item, url: normalizedUrl, priority: 1.0, changefreq: 'daily' };
        }
        if (
          normalizedUrl === 'https://canirun.ai/models' ||
          normalizedUrl === 'https://canirun.ai/releases' ||
          normalizedUrl.includes('/models/') ||
          normalizedUrl.includes('/vram/')
        ) {
          return { ...item, url: normalizedUrl, priority: 0.9, changefreq: 'weekly' };
        }
        if (
          normalizedUrl === 'https://canirun.ai/devices' ||
          normalizedUrl.includes('/device/') ||
          normalizedUrl.includes('/company/')
        ) {
          return { ...item, url: normalizedUrl, priority: 0.8, changefreq: 'weekly' };
        }
        if (
          normalizedUrl.includes('/model/') ||
          normalizedUrl === 'https://canirun.ai/compare' ||
          normalizedUrl === 'https://canirun.ai/tier' ||
          normalizedUrl === 'https://canirun.ai/playground' ||
          normalizedUrl === 'https://canirun.ai/runai'
        ) {
          return { ...item, url: normalizedUrl, priority: 0.7, changefreq: 'weekly' };
        }
        if (
          normalizedUrl === 'https://canirun.ai/docs' ||
          normalizedUrl === 'https://canirun.ai/why' ||
          normalizedUrl.includes('/license/')
        ) {
          return { ...item, url: normalizedUrl, priority: 0.6, changefreq: 'monthly' };
        }
        return { ...item, url: normalizedUrl, priority: 0.3, changefreq: 'monthly' };
      },
    }),
  ],
  redirects: astroRedirects(),
  vite: {
    plugins: [tailwindcss()],
    worker: {
      format: 'es'
    }
  }
});
