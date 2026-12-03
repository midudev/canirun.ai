import { describe, expect, test } from "vitest";
import { renderMarkdown } from "../src/lib/playground";

describe("renderMarkdown links", () => {
  test("renders http, https and mailto links", () => {
    expect(renderMarkdown("[site](https://canirun.ai)")).toContain('<a href="https://canirun.ai"');
    expect(renderMarkdown("[plain](http://example.com)")).toContain('<a href="http://example.com"');
    expect(renderMarkdown("[mail](mailto:hi@example.com)")).toContain('<a href="mailto:hi@example.com"');
  });

  test("leaves other schemes as plain text", () => {
    for (const url of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,hi", "vbscript:x"]) {
      const html = renderMarkdown(`[docs](${url})`);
      expect(html).not.toContain("<a ");
      expect(html).toContain("[docs]");
    }
  });
});
