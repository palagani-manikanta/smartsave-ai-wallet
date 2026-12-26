import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Tests share one database, so run files one after another.
    fileParallelism: false,
    env: { NODE_ENV: "test" },
  },
});
