import { chmodSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import { preparePrivateFile, publicSourceUrl } from "../src/private-files";

test("keeps app data private without modifying shared directories or following links", () => {
  const root = mkdtempSync(join(tmpdir(), "runai-private-"));
  try {
    const file = join(root, "state", "runai.log");
    const link = join(root, "link");
    preparePrivateFile(file);
    expect(statSync(join(root, "state")).mode & 0o777).toBe(0o700);
    writeFileSync(file, "existing");
    chmodSync(file, 0o644);
    symlinkSync(file, link);
    expect(() => preparePrivateFile(link)).toThrow();
    expect(statSync(file).mode & 0o777).toBe(0o644);
    preparePrivateFile(file);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(file).size).toBe(8);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("only records the public part of a download URL", () => {
  expect(publicSourceUrl("https://user:pass@example.org/file.gguf?example=true#fragment")).toBe("https://example.org/file.gguf");
  expect(publicSourceUrl("invalid")).toBeNull();
});
