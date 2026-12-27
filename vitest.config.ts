import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

import throttle from "./framework/plugin/throttle.ts";

export default defineConfig({
  plugins: [react(), throttle()],
  resolve: {
    alias: {
      "framework/ui": new URL("./framework/runtime/ui.ts", import.meta.url)
        .pathname,
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    maxWorkers: 3,
    testTimeout: 15_000,
    include: [
      "framework/runtime/__tests__/*.test.{ts,tsx}",
      "framework/plugin/tiat.test.ts",
      "framework/microdata/*.test.ts",
      "framework/storybook/*.test.tsx",
    ],
    setupFiles: ["framework/runtime/__tests__/setup.ts"],
  },
});
