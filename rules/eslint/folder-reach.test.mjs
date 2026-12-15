import { ESLint } from "eslint";
import { deepStrictEqual, strictEqual } from "node:assert";
import { access } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const app = "src/components/app/";
const products = `${app}routes/products/`;
const edit = `${products}routes/:id/routes/edit/`;
const stock = `${app}routes/stock/`;
const regions = `${app}routes/orders/components/regions/`;
const eslint = new ESLint({ cwd: root });
const rule = "boundaries/dependencies";

const cases = [
  {
    from: `${edit}props.ts`,
    name: "rule 1 allows own helpers",
    to: `${edit}helpers/defaults.ts`,
  },
  {
    from: `${edit}props.ts`,
    name: "rule 1 allows own forms",
    to: `${edit}forms/product/index.ts`,
  },
  {
    from: `${products}props.ts`,
    name: "rule 1 allows own messages",
    to: `${products}i18n.ts`,
  },
  {
    from: `${products}props.ts`,
    name: "rule 1 allows children",
    to: `${products}components/results/types.ts`,
  },
  {
    from: `${products}props.ts`,
    name: "rule 1 allows descendants",
    to: `${edit}forms/product/index.ts`,
  },
  {
    from: `${edit}props.ts`,
    name: "rule 2 allows ancestor helpers",
    to: `${products}helpers/values.ts`,
  },
  {
    from: `${edit}props.ts`,
    name: "rule 2 allows ancestor constants",
    to: `${products}constants.ts`,
  },
  {
    from: `${stock}components/figure/types.ts`,
    name: "rule 2 allows parent types",
    to: `${stock}types.ts`,
  },
  {
    from: `${edit}components/category/types.ts`,
    name: "rule 2 allows parent helpers",
    to: `${edit}helpers/defaults.ts`,
  },
  {
    from: `${stock}components/figure/types.ts`,
    name: "rule 3 refuses parent props",
    refused: true,
    to: `${stock}props.ts`,
  },
  {
    from: `${edit}props.ts`,
    name: "rule 3 refuses ancestor messages",
    refused: true,
    to: `${products}i18n.ts`,
  },
  {
    from: `${edit}components/category/types.ts`,
    name: "rule 3 refuses parent forms",
    refused: true,
    to: `${edit}forms/product/index.ts`,
  },
  {
    from: `${regions}components/tile/style.ts`,
    name: "rule 3 refuses parent style folders",
    refused: true,
    to: `${regions}style/skins/default/index.ts`,
  },
  {
    from: `${products}components/results/types.ts`,
    name: "rule 4 refuses siblings",
    refused: true,
    to: `${products}components/product-row/props.ts`,
  },
  {
    from: `${edit}props.ts`,
    name: "rule 4 refuses uncles",
    refused: true,
    to: `${products}components/results/types.ts`,
  },
  {
    from: `${products}components/results/types.ts`,
    name: "rule 4 refuses nephews",
    refused: true,
    to: `${edit}props.ts`,
  },
  {
    from: `${edit}props.ts`,
    name: "rule 4 refuses cousins",
    refused: true,
    to: `${stock}components/figure/types.ts`,
  },
  {
    from: `${edit}state.test.ts`,
    name: "tests can wire unrelated folders",
    to: `${stock}props.ts`,
  },
];

export const isBoundary = ({ ruleId }) => ruleId === rule;

export const read = ({ severity }) => severity;

export const check = async ({ from, refused = false, to }, kind, alias) => {
  const filePath = resolve(root, from);
  const target = resolve(root, to);

  await Promise.all([access(filePath), access(target)]);

  const source = alias
    ? to.replace(/^src\//u, "@/")
    : `./${relative(dirname(filePath), target).replaceAll("\\", "/")}`;

  const [result] = await eslint.lintText(
    `import ${kind}* as target from ${JSON.stringify(source)};`,
    { filePath },
  );

  strictEqual(result.fatalErrorCount, 0);
  deepStrictEqual(
    result.messages.filter(isBoundary).map(read),
    refused ? [2] : [],
    `${from} -> ${to}`,
  );
};

for (const example of cases)
  for (const kind of ["", "type "])
    for (const alias of [false, true])
      test(
        `${example.name}, ${kind || "value "}${alias ? "alias" : "relative"} import`,
        check.bind(undefined, example, kind, alias),
      );
