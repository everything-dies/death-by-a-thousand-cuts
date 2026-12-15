import cloudflare from "@cloudflare/oxlint-config";
import { ESLint } from "eslint";
import reactHooks from "eslint-plugin-react-hooks";
import { strictEqual } from "node:assert";
import { test } from "node:test";

import configuration from "../../oxlint.config.ts";

export const check = async () => {
  const eslint = new ESLint();

  for (const filename of [
    "framework/runtime/testing.ts",
    "framework/plugin/session.test.ts",
  ]) {
    const { rules } = await eslint.calculateConfigForFile(filename);

    strictEqual(rules["@typescript-eslint/no-explicit-any"][0], 2);
    strictEqual(rules["@typescript-eslint/no-empty-object-type"], undefined);

    for (const rule of Object.keys(
      reactHooks.configs["recommended-latest"].rules,
    )) {
      const port = rule.replace("react-hooks/", "react/");

      strictEqual(rules[rule][0], 2);

      if (port in cloudflare.rules)
        strictEqual(configuration.rules[port], "off");
    }
  }

  strictEqual(configuration.rules["typescript/no-explicit-any"], "off");
  strictEqual(
    configuration.rules["@typescript-eslint/no-empty-object-type"],
    "error",
  );

  for (const rule of Object.keys(cloudflare.rules)) {
    if (!rule.startsWith("quality/")) continue;

    strictEqual(configuration.rules[rule], "error");
    strictEqual(
      configuration.rules[rule.replace("quality/", "anti-slop/")],
      undefined,
    );
  }
};

test("lint rules have one owner without weakening errors", check);
