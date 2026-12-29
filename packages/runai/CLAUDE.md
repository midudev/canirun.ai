---
description: Use Bun for package management in runai.
globs: "*.ts, *.tsx, *.html, *.css, *.js, *.jsx, package.json"
alwaysApply: false
---

Use Bun for dependency installation and package scripts in this package.

- Use `bun install` from the workspace root.
- Use `bun run --filter @canirun/runai <script>` when invoking runai scripts from the root.
- Keep `bun.lock` at the workspace root as the only lockfile. Do not add npm, pnpm or Yarn lockfiles.
- Avoid `npm`, `pnpm`, `yarn` and `npx` for package management.

## APIs

The CLI still targets the Bun runtime in implementation code. Keep runtime APIs such as
`Bun.spawn` or `bun:sqlite` unless the task is explicitly to migrate runai off Bun.

## Testing

Use `bun run test` or `bun run --filter @canirun/runai test` to run tests.

```ts#index.test.ts
import { expect, test } from "bun:test";

test("hello world", () => {
  expect(1).toBe(1);
});
```
