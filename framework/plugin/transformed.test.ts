import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { build, createServer } from "vite";

import examples, { transform } from "./examples.ts";
import { rootOf } from "./fixture.ts";
import { mark } from "./markers.ts";
import { treeOf } from "./session.ts";
import { lint, settleAll } from "./transformed.ts";
import type { Finding, Output } from "./transformed.ts";
import "./explain.test.ts";

export const readRule = ({ rule }: Finding) => rule;

await test("a hook called in a condition fails the check", async () => {
  const findings = await lint(process.cwd(), [
    {
      code: "export const useClient = ({ on }) => { if (on) { useEnvironment(); } return null; };\n",
      name: "src/clients/probe/index.ts",
    },
  ]);

  assert.deepEqual(findings.map(readRule), ["react-hooks/rules-of-hooks"]);
});

await test("an effect or ref hook in produced code fails the check, as in the source", async () => {
  const findings = await lint(process.cwd(), [
    {
      code: 'import { useRef } from "react";\nexport const useProbe = () => useRef(null);\n',
      name: "src/components/probe/render.tsx",
    },
  ]);

  assert.deepEqual(findings.map(readRule), ["framework/no-forbidden-hooks"]);
});

await test("only the generated router can import the clients ref hook alias", async () => {
  const code = 'import { useRef as useFrameworkRef } from "react";';

  const findings = await lint(process.cwd(), [
    { code, name: "src/components/root/render.tsx" },
    { code, name: "src/components/probe/render.tsx" },
    {
      code: 'import { useRef } from "react";',
      name: "src/components/root/render.tsx",
    },
  ]);

  assert.deepEqual(findings.map(readRule), [
    "framework/no-forbidden-hooks",
    "framework/no-forbidden-hooks",
  ]);
});

await test("a marker in a function React does not see as a hook fails the check once replaced", async (context) => {
  const root = rootOf(context);
  const file = path.join(root, "components/probe/helpers.ts");

  const output = mark(
    root,
    "export const describe = ({ environment: { POSTS_URL } }) => POSTS_URL;\n",
    file,
    treeOf(root),
  );

  assert.ok(output);

  const findings = await lint(process.cwd(), [
    { code: output.code, name: "src/components/probe/helpers.ts" },
  ]);

  assert.deepEqual(findings.map(readRule), ["react-hooks/rules-of-hooks"]);
});

await test("a client, as the markers transform names and memoizes it, passes", async (context) => {
  const root = rootOf(context);
  const file = path.join(root, "clients/rest/axios/index.ts");

  const output = mark(
    root,
    'import axios from "axios";\nexport default ({ environment: { POSTS_URL } }) => axios.create({ baseURL: POSTS_URL });\n',
    file,
    treeOf(root),
  );

  assert.ok(output);
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: output.code, name: "src/clients/rest/axios/index.ts" },
    ]),
    [],
  );
});

/** What the settle test's tasks did, in order. */
export const finished: string[] = [];

/** A task: "bad" fails at once, "slow" ends later, the others end now. */
export const runTask = async (id: string): Promise<Output> => {
  if (id === "bad") throw new Error("could not transform");

  if (id === "slow")
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });

  finished.push(id);

  return { code: "", name: id };
};

await test("every task runs to its end before the failures are reported, each by what it was for", async () => {
  await assert.rejects(settleAll(["good", "bad", "slow"], runTask), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.message, /1 of 3 failed:\nbad: could not transform/);

    return true;
  });
  assert.deepEqual(finished, ["good", "slow"]);
});

export const verifyExamples = () => {
  const root = path.resolve("src");
  const file = path.join(root, "components/probe/props.ts");

  for (const imports of [
    'import fixture from "./fixtures";',
    'import { fixture } from "./fixtures";',
    'import * as fixture from "./fixtures";',
  ]) {
    const output = transform(
      root,
      `${imports} export const examples = { First: fixture };`,
      file,
    );

    assert.ok(output);
    assert.doesNotMatch(output.code ?? "", /examples|fixtures|fixture/);
    assert.ok(output.map);
  }

  const shared = transform(
    root,
    'import { fixture, sample } from "./fixtures"; export const examples = { First: sample, Second: fixture }; export default () => fixture;',
    file,
  );

  assert.ok(shared?.code);
  assert.match(shared.code, /import \{ fixture \} from/);
  assert.match(shared.code, /export default \(\) => fixture/);
  assert.doesNotMatch(shared.code, /examples|sample/);

  const helpers = transform(
    root,
    'import { fixture } from "./fixtures"; import "./side-effect"; export const read = () => fixture(); export const examples = { First: read() }, label = "kept"; export default (fixture: string) => fixture + label;',
    file,
  );

  assert.ok(helpers?.code);
  assert.doesNotMatch(helpers.code, /examples|fixtures|read/);
  assert.match(helpers.code, /import "\.\/side-effect"/);
  assert.match(helpers.code, /export const label = "kept"/);
  assert.match(
    helpers.code,
    /export default \(fixture: string\) => fixture \+ label/,
  );

  const retained = transform(
    root,
    'import { fixture } from "./fixtures"; export const read = () => fixture(); export const examples = { First: read() }; export default () => read();',
    file,
  );

  assert.ok(retained?.code);
  assert.match(retained.code, /import \{ fixture \} from/);
  assert.match(retained.code, /export const read/);
  assert.doesNotMatch(retained.code, /examples/);

  const typed = transform(
    root,
    'export const examples = {}; export default () => <string>"kept";',
    file,
  );

  assert.ok(typed?.code);
  assert.match(typed.code, /<string>\s*"kept"/);

  for (const other of [
    path.join(root, "components/probe/render.tsx"),
    path.join(root, "components/probe/props.ts?raw"),
    path.join(root, "clients/probe/props.ts"),
    path.resolve("other/components/probe/props.ts"),
  ])
    assert.equal(transform(root, "export const examples = {};", other), null);
};

await test(
  "app props lose examples and their exclusive dependencies, while shared bindings survive",
  verifyExamples,
);

export const verifyContexts = async (context: TestContext) => {
  const root = realpathSync(rootOf(context));
  const directory = path.join(root, "components/probe");
  mkdirSync(path.join(directory, "props"), { recursive: true });
  writeFileSync(
    path.join(directory, "fixtures.ts"),
    'console.log("EXCLUSIVE_FIXTURE_MODULE"); export const read = () => "EXCLUSIVE_SAMPLE_FEED";',
  );

  for (const layer of ["props.ts", "props/index.ts"]) {
    const file = path.join(directory, layer);
    const source = `import { read } from "${path.join(directory, "fixtures.ts")}"; export default () => "RUNTIME_PROPS"; export const examples = { First: read() };`;
    writeFileSync(file, source);

    for (const consumer of [null, "framework:stories", "vitest:config"]) {
      const keep = Boolean(consumer);

      const options = {
        build: {
          rolldownOptions: {
            input: file,
            preserveEntrySignatures: "strict" as const,
          },
          write: false,
        },
        configFile: false as const,
        logLevel: "silent" as const,
        mode: "custom",
        plugins: [
          examples({ root }),
          ...(consumer ? [{ name: consumer }] : []),
        ],
        root,
        server: { watch: null, ws: false as const },
      };

      const server = await createServer(options);

      try {
        const output = await server.transformRequest(file);
        assert.ok(output);
        assert.equal(output.code.includes("examples"), keep);
        assert.equal(output.code.includes("fixtures.ts"), keep);
        assert.match(output.code, /RUNTIME_PROPS/);
      } finally {
        await server.close();
      }

      const built = await build(options);
      assert.ok("output" in built);

      for (const output of built.output) {
        if (output.type !== "chunk") continue;

        assert.equal(output.code.includes("EXCLUSIVE_FIXTURE_MODULE"), keep);
        assert.equal(output.code.includes("EXCLUSIVE_SAMPLE_FEED"), keep);
        assert.match(output.code, /RUNTIME_PROPS/);
      }
    }
  }
};

await test(
  "Vite serves and builds both props forms without fixtures, while Storybook and unit tests preserve examples",
  verifyContexts,
);
