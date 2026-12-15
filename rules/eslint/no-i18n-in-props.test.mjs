import { RuleTester } from "eslint";
import { describe, it } from "node:test";
import tseslint from "typescript-eslint";

import rule from "./no-i18n-in-props.mjs";

RuleTester.describe = describe;

RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser },
});

tester.run("no-i18n-in-props", rule, {
  invalid: [
    "export default ({ i18n: messages }) => ({ label: messages.title });",
    'export default ({ ["i18n"]: messages }) => ({ label: messages.title });',
    "export default (props) => ({ label: props?.i18n.title });",
    'export default (props) => ({ label: props["i18n"].title });',
    "export default () => ({ i18n: {} });",
    'import messages from "./i18n"; export default () => ({ label: messages.title });',
    'export const messages = () => import("@/components/app/i18n/index.ts");',
    "export default ({ settings: { i18n } }) => ({ label: i18n.title });",
    "export default ({ session: { i18n } }) => ({ label: i18n.title });",
    "export default ({ session: { settings: { i18n } } }) => ({ i18n });",
    "export default (props) => ({ label: props.settings.i18n.title });",
  ].map((code) => ({
    code,
    errors: [{ messageId: "renderMessages" }],
    filename: "props.ts",
  })),
  valid: [
    "export default ({ count, intl }) => ({ formatted: intl.formatNumber(count) });",
    'export const examples = { "A report": { props: { message: "An error" } } };',
    'import type { Message } from "./i18n"; export type Example = Message;',
    "export default ({ session: { settings: { i18n: { locale } } } }) => ({ locale });",
    "export default ({ session: { settings: { i18n: { locale, locale: { set } } } } }) => ({ locale, set });",
    "export default (props) => ({ locale: props.session.settings.i18n.locale });",
  ].map((code) => ({ code, filename: "props.ts" })),
});
