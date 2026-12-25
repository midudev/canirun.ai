import { describe, expect, it } from "bun:test";
import { models } from "../src/data/models";
import { ALL_COMPANIES } from "../src/data/companies";
import {
  astroRedirects,
  COMPANY_ALIASES,
  MODEL_CATEGORY_PAGES,
  RETIRED_MODELS,
  staticRulesFirst,
  VRAM_PAGES,
} from "../src/lib/seo-pages";

const redirects = Object.entries(astroRedirects());

const pages = new Set([
  "/devices",
  "/models",
  ...models.map(({ id }) => `/model/${id}`),
  ...ALL_COMPANIES.map(({ slug }) => `/company/${slug}`),
  ...MODEL_CATEGORY_PAGES.map(({ slug }) => `/models/${slug}`),
  ...VRAM_PAGES.map(({ slug }) => `/vram/${slug}`),
]);

describe("redirects", () => {
  it("every target is a current page, so no redirect ends in a 404 or a second hop", () => {
    expect(redirects.filter(([, target]) => !pages.has(target))).toEqual([]);
  });

  it("no redirect hides a current page", () => {
    expect(redirects.filter(([source]) => pages.has(source))).toEqual([]);
  });

  it("retired models are no longer in the catalog", () => {
    const current = new Set(models.map(({ id }) => id));
    expect(Object.keys(RETIRED_MODELS).filter((id) => current.has(id))).toEqual([]);
  });

  it("sends /localai/company/<x> straight to the company page", () => {
    const map = astroRedirects();
    for (const { slug } of ALL_COMPANIES) {
      expect(map[`/localai/company/${slug}`]).toBe(`/company/${slug}`);
    }
    for (const [alias, target] of Object.entries(COMPANY_ALIASES)) {
      expect(map[`/localai/company/${alias}`]).toBe(target);
    }
  });

  it("keeps static rules above dynamic ones, where Cloudflare does not drop them", () => {
    expect(
      staticRulesFirst("/a /b 308\n/og/:id.png /og/:id.jpg 308\n/c /d 301\n/e/* /f 301\n/g /h 301"),
    ).toBe("/a /b 308\n/c /d 301\n/g /h 301\n/og/:id.png /og/:id.jpg 308\n/e/* /f 301\n");
  });
});
