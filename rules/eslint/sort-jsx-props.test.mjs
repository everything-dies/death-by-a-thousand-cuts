import { RuleTester } from "eslint";
import { describe, it } from "node:test";
import tseslint from "typescript-eslint";

import rule from "./sort-jsx-props.mjs";

RuleTester.describe = describe;

RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser },
});

tester.run("sort-jsx-props", rule, {
  invalid: [
    {
      code: '<View disabled title="Report" className={className} name={name} />',
      errors: [{ messageId: "order" }],
      filename: "render.tsx",
      output:
        '<View className={className} name={name} title="Report" disabled />',
    },
    {
      code: "<View disabled name={name} size={value} active className={className} />",
      errors: [{ messageId: "order" }],
      filename: "render.tsx",
      output:
        "<View className={className} name={name} size={value} active disabled />",
    },
    {
      code: '<View z={z} a={a} state={ready ? active : idle} title="Report" id={id} />',
      errors: [{ messageId: "order" }, { messageId: "order" }],
      filename: "render.tsx",
      output:
        '<View a={a} z={z} state={ready ? active : idle} id={id} title="Report" />',
    },
    {
      code: '<View tabIndex={-1} style={{ color: "red" }} entries={["report"]} title={title} />',
      errors: [{ messageId: "order" }],
      filename: "render.tsx",
      output:
        '<View title={title} entries={["report"]} style={{ color: "red" }} tabIndex={-1} />',
    },
    {
      code: '<View z={z} a={a} {...options} id="id" name={name} />',
      errors: [{ messageId: "order" }, { messageId: "order" }],
      filename: "render.tsx",
      output: '<View a={a} z={z} {...options} name={name} id="id" />',
    },
  ],
  valid: [
    '<View className={className} title={title} id="id" router={props.router} />',
    'let label = "before"; <View change={(label = "after")} label={label} />;',
    "<View change={updateLabel()} label={label} />",
    "<View config={defaults.config} label={label} />",
    "<View choice={ready && value} label={label} />",
    "<View z={z} {...options} a={a} />",
    "<View z={z} /* intended for z */ a={a} />",
    '<View a={a} a="later" />',
  ].map((code) => ({ code, filename: "render.tsx" })),
});
