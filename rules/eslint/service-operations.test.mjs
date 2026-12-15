import { RuleTester } from "eslint";
import { describe, it } from "node:test";
import tseslint from "typescript-eslint";

import serviceOperations from "./service-operations.mjs";

RuleTester.describe = describe;

RuleTester.it = it;

export const createInvalidService = (code) => ({
  code,
  errors: [{ messageId: "operationOnly" }],
  filename: "src/services/accounts/index.ts",
});

export const createValidService = (code) => ({
  code,
  filename: "src/services/accounts/index.ts",
});

new RuleTester({ languageOptions: { parser: tseslint.parser } }).run(
  "service-operations",
  serviceOperations,
  {
    invalid: [
      "export const TIMEOUT = 100;",
      "export const options = { timeout: 100 };",
      "export const format = (value: string) => value.toUpperCase();",
      "export const deadline = (signal?: AbortSignal) => signal;",
      "export const load = async () => () => 1;",
      "export const load = () => { return 1; };",
      "export const load = () => Math.random() ? () => 1 : undefined;",
      "export const { load } = operations;",
      "export let load = () => () => 1;",
      "export function load() { return () => 1; }",
      "export default () => ({ ready: true });",
      "export default async () => 1;",
      'export { load } from "./helpers";',
      'export * from "./helpers";',
      "const load = () => () => 1; export { load };",
      "export type Account = { id: string };",
      "export interface Account { id: string }",
      "export declare const load: () => () => number;",
    ].map(createInvalidService),
    valid: [
      "export const load = ({ clients: { rest: { get } } }) => () => get('/accounts');",
      "export const save = ({ clients: { rest: { post } } }) => async (value: string) => post(value);",
      "export const load = () => function (value: number) { return value; };",
      "export const load = () => { return () => 1; };",
      "export const load = () => { const invoke = () => 1; return invoke; };",
      "export const load = () => Math.random() ? () => 1 : () => 2;",
      "export const load = () => () => 1, save = () => () => 2;",
      "export default ({ clients: { rest: { get } } }) => () => get('/accounts');",
      'import { read } from "./helpers/read"; export const load = () => () => read();',
    ].map(createValidService),
  },
);
