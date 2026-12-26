import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "../../../../desktop/node_modules/@playwright/test/index.mjs";

export default defineConfig({
  workers: 3,
  fullyParallel: true,
  reporter: "list",
  outputDir: join(tmpdir(), "tn-w2-files", "results"),
  timeout: 60_000,
  expect: { timeout: 8_000 },
});
