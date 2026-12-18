import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import vm from "node:vm";

import {
  buildPrepaintScript,
  completeModes,
  extractPrepaint,
  injectPrepaint,
  parseSkinCanvas,
  resolveSkinCanvas,
} from "./prepaint.ts";
import { rootOf } from "./fixture.ts";

export const runPrepaint = (
  scriptTag: string,
  options: { pathname: string; stored?: null | string },
) => {
  const match = /<script id="framework-prepaint">([\s\S]*?)<\/script>/u.exec(
    scriptTag,
  );

  assert.ok(match?.[1], "expected inline prepaint script");

  const appended: { id: string; textContent: string }[] = [];

  const sandbox = {
    document: {
      createElement: () => ({ id: "", textContent: "" }),
      head: {
        appendChild: (node: { id: string; textContent: string }) => {
          appended.push(node);

          return node;
        },
      },
    },
    localStorage: {
      getItem: () => options.stored ?? null,
    },
    location: { pathname: options.pathname },
  };

  vm.runInNewContext(match[1], sandbox);

  return appended[0] ?? null;
};

const skinRoot = (context: TestContext) =>
  rootOf(context, {
    "store/slices/settings/style/mode/options.ts":
      'export default ["light", "dark"] as const;',
    "components/root/render.tsx": "export default () => null;",
    "components/root/style/skins/default.ts": `
    :root:has(&) { --root-hue: 92; color-scheme: light; }
    :root:has(& a[href$="/observatory"]) { --root-hue: 232; }
    :root:has(& a[href$="/orders"]) { --root-hue: 304; }
    :root:has(& a[href$="/report"]) { --root-hue: 62; }
    :root:has(& a[href$="/stock"]) { --root-hue: 158; }
    :root:has(&[data-mode="dark"]) { color-scheme: dark; background: oklch(0.165 0.018 var(--root-hue)); }
  `,
    "components/root/style/skins/atelier.ts": `
    :root:has(&) { color-scheme: light; background: #f4f1eb; }
    :root:has(&[data-mode="dark"]) { color-scheme: dark; background: #0e0d0c; }
  `,
    "components/root/style/skins/saas.ts": `
    :root:has(&) { color-scheme: light; background: #f8fafc; }
    :root:has(&[data-mode="dark"]) { color-scheme: dark; background: #0b0f17; }
  `,
  });

export const verifyExtraction = (context: TestContext) => {
  const root = skinRoot(context);
  const config = extractPrepaint(root, "/fixture/", undefined, "--root-hue");

  assert.ok(config);
  assert.equal(config.b, "/fixture");
  assert.equal(config.d, "default");
  assert.equal(config.k, "persist:framework-session");
  assert.equal(
    extractPrepaint(root, "/", "custom-session")?.k,
    "persist:custom-session",
  );
  assert.equal(config.m, "light");
  assert.equal(config.s.default?.c, "light");
  assert.equal(config.s.default?.h, "92");
  assert.equal(config.s.default?.r?.["/observatory"], "232");
  assert.equal(config.s.default?.r?.["/orders"], "304");
  assert.equal(config.s.default?.r?.["/report"], "62");
  assert.equal(config.s.default?.r?.["/stock"], "158");
  assert.deepEqual(Object.keys(config.s).sort(), [
    "atelier",
    "default",
    "saas",
  ]);
  assert.equal(config.s.default?.m?.dark?.c, "dark");
  assert.equal(config.s.default?.m?.dark?.h, "92");
  assert.equal(config.s.default?.m?.dark?.r?.["/observatory"], "232");
  assert.equal(config.s.atelier?.bg, "#f4f1eb");
  assert.equal(config.s.atelier?.c, "light");
  assert.equal(config.s.atelier?.m?.dark?.bg, "#0e0d0c");
  assert.equal(config.s.saas?.bg, "#f8fafc");
  assert.equal(config.s.saas?.c, "light");
  assert.equal(config.s.saas?.m?.dark?.bg, "#0b0f17");
  assert.equal(config.s.saas?.m?.dark?.c, "dark");
};

export const verifyExecution = (context: TestContext) => {
  const root = skinRoot(context);
  const config = extractPrepaint(root, "/fixture/", undefined, "--root-hue");

  assert.ok(config);
  const script = buildPrepaintScript(config);

  const observatoryLight = runPrepaint(script, {
    pathname: "/fixture/observatory",
  });

  assert.equal(observatoryLight?.id, "framework-prepaint-style");
  assert.match(observatoryLight?.textContent ?? "", /@layer reset\{:root\{/);
  assert.match(observatoryLight?.textContent ?? "", /--root-hue:232/);
  assert.match(observatoryLight?.textContent ?? "", /color-scheme:light/);

  const observatoryDark = runPrepaint(script, {
    pathname: "/fixture/observatory/",
    stored: JSON.stringify({
      "settings/style/mode": JSON.stringify("dark"),
    }),
  });

  assert.match(observatoryDark?.textContent ?? "", /--root-hue:232/);
  assert.match(observatoryDark?.textContent ?? "", /color-scheme:dark/);
  assert.match(
    observatoryDark?.textContent ?? "",
    /background:oklch\(0\.165 0\.018 var\(--root-hue\)\)/,
  );

  const nestedOrder = runPrepaint(script, {
    pathname: "/fixture/orders/42",
    stored: "{not valid json",
  });

  assert.match(nestedOrder?.textContent ?? "", /--root-hue:304/);
  assert.match(nestedOrder?.textContent ?? "", /color-scheme:light/);

  const atelier = runPrepaint(script, {
    pathname: "/fixture/observatory",
    stored: JSON.stringify({
      "settings/style/skin": JSON.stringify("atelier"),
    }),
  });

  assert.match(atelier?.textContent ?? "", /background:#f4f1eb/);
  assert.doesNotMatch(atelier?.textContent ?? "", /--root-hue:/);

  const atelierDark = runPrepaint(script, {
    pathname: "/fixture/observatory",
    stored: JSON.stringify({
      "settings/style/mode": JSON.stringify("dark"),
      "settings/style/skin": JSON.stringify("atelier"),
    }),
  });

  assert.equal(
    atelierDark?.textContent,
    "@layer reset{:root{color-scheme:dark;background:#0e0d0c}}",
  );

  const unknownMode = runPrepaint(script, {
    pathname: "/",
    stored: JSON.stringify({
      "settings/style/mode": JSON.stringify("constructor"),
      "settings/style/skin": JSON.stringify("atelier"),
    }),
  });

  assert.equal(unknownMode?.textContent, atelier?.textContent);

  const malformedSkin = runPrepaint(script, {
    pathname: "/fixture/observatory",
    stored: JSON.stringify({
      "settings/style/mode": JSON.stringify("dark"),
      "settings/style/skin": "{not valid json",
    }),
  });

  assert.equal(malformedSkin?.textContent, observatoryDark?.textContent);
};

export const verifyNamedModes = () => {
  const skins = new Map([
    [
      "paper",
      parseSkinCanvas(
        `
      :root:has(&) { --root-hue: 12; color-scheme: light; }
      :root:has(& a[href$="/report"]) { --root-hue: 62; }
      :root:has(&[data-mode="evening"]) { color-scheme: dark; }
      :root:has(&[data-mode="evening"] a[href$="/report/weekly"]) { --root-hue: 233; }
    `,
        "--root-hue",
      ),
    ],
    [
      "linen",
      parseSkinCanvas(`
      import base from "@/components/root/style/skins/paper";
      :root:has(&) { background: white; }
      :root:has(&[data-mode="evening"]) { background: black; }
    `),
    ],
  ]);

  const canvas = resolveSkinCanvas("linen", skins);

  assert.deepEqual(canvas, {
    bg: "white",
    c: "light",
    h: "12",
    m: { evening: { bg: "black", c: "dark", r: { "/report/weekly": "233" } } },
    r: { "/report": "62" },
  });

  const script = buildPrepaintScript({
    b: "",
    d: "linen",
    k: "persist:example",
    m: "evening",
    p: "--root-hue",
    s: { linen: completeModes(canvas) },
  });

  assert.equal(
    runPrepaint(script, { pathname: "/report/weekly/totals" })?.textContent,
    "@layer reset{:root{--root-hue:233;color-scheme:dark;background:black}}",
  );
};

export const verifyInjection = () => {
  const html =
    '<html><head><style id="consumer-reset">:root{}</style></head></html>';

  const script = '<script id="framework-prepaint"></script>';
  const anchored = injectPrepaint(html, script, "consumer-reset");

  assert.match(
    anchored,
    /<style id="consumer-reset">:root\{\}<\/style>\n {4}<script id="framework-prepaint"><\/script>/,
  );
  assert.equal(injectPrepaint(anchored, script, "consumer-reset"), anchored);
  assert.equal(injectPrepaint(html, script, "missing"), html);

  const plain = injectPrepaint("<html><head></head></html>", script);

  assert.equal(
    plain,
    '<html><head>    <script id="framework-prepaint"></script>\n  </head></html>',
  );
  assert.equal(injectPrepaint(plain, script), plain);
  assert.equal(injectPrepaint("<html></html>", script), "<html></html>");
};

await test(
  "prepaint extracts route hues and mode canvas rules from all root skins",
  verifyExtraction,
);

await test(
  "prepaint writes a layered reset rule matching route, stored skin, and stored mode",
  verifyExecution,
);

await test(
  "prepaint supports custom skin and mode names and mode-specific route hues",
  verifyNamedModes,
);

await test(
  "prepaint injects once after the configured anchor or before </head>",
  verifyInjection,
);

await test("prepaint ignores hue declarations without a configured hue property", (context) => {
  const root = skinRoot(context);
  const config = extractPrepaint(root, "/fixture/");

  assert.ok(config);
  assert.equal(config.p, undefined);
  assert.equal(config.s.default?.h, undefined);

  const script = buildPrepaintScript(config);
  const style = runPrepaint(script, { pathname: "/fixture/observatory" });

  assert.doesNotMatch(style?.textContent ?? "", /--root-hue/);
  assert.match(style?.textContent ?? "", /color-scheme:light/);
});
