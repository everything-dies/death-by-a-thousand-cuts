import { RuleTester } from "eslint";
import { describe, it } from "node:test";
import tseslint from "typescript-eslint";

import typesInTypesFile from "./types-in-types-file.mjs";

RuleTester.describe = describe;

RuleTester.it = it;

new RuleTester({ languageOptions: { parser: tseslint.parser } }).run(
  "types-in-types-file",
  typesInTypesFile,
  {
    invalid: [
      {
        code: "export type Events = { open: object };",
        errors: [{ messageId: "typesFile" }],
        filename: "src/components/panel/state.ts",
      },
      {
        code: "export interface Props { label: string }",
        errors: [{ messageId: "typesFile" }],
        filename: "src/components/panel/helpers/label.ts",
      },
      {
        code: "export enum Status { Ready }",
        errors: [{ messageId: "typesFile" }],
        filename: "src/services/accounts/status.ts",
      },
      {
        code: "export const read = () => { type Value = string; return ''; };",
        errors: [{ messageId: "typesFile" }],
        filename: "src/services/accounts/read.ts",
      },
      {
        code: "type Value = string; interface Record {} enum Status { Ready }",
        errors: [
          { messageId: "typesFile" },
          { messageId: "typesFile" },
          { messageId: "typesFile" },
        ],
        filename: "src/components/panel/types.tsx",
      },
    ],
    valid: [
      {
        code: "export type Value = string; export interface Record {} export enum Status { Ready }",
        filename: "src/components/panel/types.ts",
      },
      {
        code: "export type Value = string; export interface Record {} export enum Status { Ready }",
        filename: String.raw`C:\project\src\components\panel\types.ts`,
      },
      {
        code: "declare type Value = string; interface Record {} declare enum Status { Ready }",
        filename: "src/environment.d.ts",
      },
      {
        code: 'import type { Value } from "./types"; export type { Value };',
        filename: "src/components/panel/index.ts",
      },
      {
        code: "export const value = 1;",
        filename: "src/components/panel/helpers/value.ts",
      },
    ],
  },
);
