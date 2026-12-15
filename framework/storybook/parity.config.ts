import { defineConfig } from "@playwright/test";

export const configure = (path: string | undefined) =>
  path ? { launchOptions: { executablePath: path } } : {};

export default defineConfig({
  forbidOnly: true,
  projects: [
    {
      name: "chromium",
      use: { browserName: "chromium", ...configure(process.env.CHROMIUM) },
    },
    {
      name: "firefox",
      use: { browserName: "firefox", ...configure(process.env.FIREFOX) },
    },
    {
      name: "webkit",
      use: { browserName: "webkit", ...configure(process.env.WEBKIT) },
    },
  ],
  reporter: "list",
  testDir: ".",
  testMatch: "parity.spec.ts",
  timeout: 600_000,
  use: {
    colorScheme: "light",
    navigationTimeout: 15_000,
    reducedMotion: "reduce",
    viewport: { height: 900, width: 1280 },
  },
  // The workshop gets its own root: Vite refuses a second preview of one project.
  webServer: [
    {
      command:
        "npm run build && npm run preview -- --host 127.0.0.1 --port 5182",
      cwd: process.cwd(),
      timeout: 120_000,
      url: "http://127.0.0.1:5182",
    },
    {
      command:
        "npm run build-storybook -- --quiet && npx vite preview storybook-static --outDir . --host 127.0.0.1 --port 6007 --strictPort",
      cwd: process.cwd(),
      timeout: 120_000,
      url: "http://127.0.0.1:6007/iframe.html",
    },
  ],
  workers: 1,
});
