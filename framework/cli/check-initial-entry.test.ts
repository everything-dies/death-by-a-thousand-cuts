import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";

import { check, scan } from "./check-initial-entry.ts";

export const checkCalls = () => {
  for (const field of [
    "props",
    "handlers",
    "services",
    "session",
    "navigation",
  ]) {
    const code = `
      export const write = ({ ${field}: { change: update } }) => {
        update({ latency: 0 });
        return undefined;
      };
      export default () => ({ opening: { entry: write }, ready: {} });
    `;

    const findings = check(code, "/fixture/state.ts");

    assert.equal(findings.length, 1, field);
    assert.match(findings[0]?.message ?? "", /outside the flow/);
    assert.equal(findings[0]?.file, "/fixture/state.ts");
    assert.equal(findings[0]?.line, 3);
    assert.equal(findings[0]?.column, 9);
  }
};

await test("rejects injected calls in the initial entry", checkCalls);

export const checkContext = () => {
  const code = `
    export const increase = (value) => value + 1;
    export const remember = ({ context: { count }, props: { title } }) =>
      ({ count: increase(count), title, values: [count].map(increase) });
    export const write = ({ props: { change } }) => change();
    export default ({ async: { load } }) => ({
      opening: { entry: remember, invoke: { src: load }, on: { next: { actions: write, target: "ready" } } },
      ready: { entry: write },
    });
  `;

  assert.deepEqual(check(code, "/fixture/state.ts"), []);
};

await test(
  "allows context changes, prop reads, invocations and later entries",
  checkContext,
);

export const checkAliases = () => {
  const fixtures = [
    `export const write = (flow) => { const change = flow.props.change; change(); };
     const alias = write;
     export default () => ({ opening: { entry: alias } });`,
    `export const call = (operation) => operation();
     export const write = ({ props: { change } }) => call(change);
     export default () => ({ opening: { entry: write } });`,
    `export const call = ({ change: update }) => update();
     export const write = ({ props: { change } }) => call({ change });
     export default () => ({ opening: { entry: write } });`,
    `export const call = ({ props: { change } }) => change();
     export const write = (flow) => call(flow);
     export default () => ({ opening: { entry: write } });`,
    `export default ({ services: { lab: { change } } }) => {
       const write = () => change();
       return { opening: { entry: write } };
     };`,
    `export const write = ({ props: { session: { lab: { change } } } }) => change?.();
     export default () => ({ opening: { entry: write } });`,
    `export const write = (flow) => flow["props"]["navigate"]("/products");
     export default () => ({ opening: { entry: write } });`,
  ];

  for (const code of fixtures)
    assert.equal(check(code, "/fixture/state.ts").length, 1, code);
};

await test(
  "follows aliases, local helpers and captured factory injections",
  checkAliases,
);

export const checkInitialStates = () => {
  for (const states of [
    `{ active: { states: { opening: { entry: write }, ready: {} } } }`,
    `{ active: { initial: "opening", states: { ready: {}, opening: { entry: write } } } }`,
    `{ active: { type: "parallel", states: { left: {}, right: { states: { opening: { entry: write } } } } } }`,
  ]) {
    const code = `export const write = ({ props: { change } }) => change();
      export default () => (${states});`;

    assert.equal(check(code, "/fixture/state.ts").length, 1, states);
  }

  assert.deepEqual(
    check(
      `
    export const write = ({ props: { change } }) => change();
    export default () => ({ active: { initial: "ready", states: { opening: { entry: write }, ready: {} } } });
  `,
      "/fixture/state.ts",
    ),
    [],
  );
};

await test(
  "checks nested initial states, explicit initial states and parallel regions",
  checkInitialStates,
);

export const checkEventlessEntries = () => {
  const code = `
    export const write = ({ props: { change } }) => change();
    export default () => ({ opening: { always: "ready" }, ready: { entry: write } });
  `;

  const findings = check(code, "/fixture/state.ts");

  assert.equal(findings.length, 1);
  assert.match(findings[0]?.message ?? "", /outside the flow/);
};

await test(
  "rejects injected calls in an eventless initial entry",
  checkEventlessEntries,
);

export const checkEventlessChains = () => {
  const code = `
    export const write = ({ props: { change } }) => change();
    export const navigate = ({ props: { navigate } }) => navigate();
    export default () => ({
      opening: { always: "waiting" },
      waiting: { always: { actions: write, target: "ready" } },
      ready: { entry: navigate },
    });
  `;

  assert.equal(check(code, "/fixture/state.ts").length, 2);
};

await test(
  "checks entries and actions through two eventless transitions",
  checkEventlessChains,
);

export const checkEventlessGuards = () => {
  for (const transitions of [
    `[{ guard: decide, target: "ready" }, { target: "safe" }]`,
    `[{ guard: decide, target: "safe" }, { target: "ready" }]`,
    `[{ guard: decide, target: "ready" }, { target: "ready" }]`,
    `{ guard: decide, actions: write }`,
  ]) {
    const code = `
      export const decide = () => { throw new Error("Do not execute the guard."); };
      export const write = ({ props: { change } }) => change();
      export default () => ({
        opening: { always: ${transitions} },
        ready: { entry: write },
        safe: {},
      });
    `;

    const findings = check(code, "/fixture/state.ts");

    assert.equal(findings.length, 1, transitions);
    assert.match(findings[0]?.message ?? "", /outside the flow/);
  }
};

await test(
  "checks both guard outcomes without executing the guard",
  checkEventlessGuards,
);

export const checkSafeEventlessPaths = () => {
  const code = `
    export const remember = ({ context: { count } }) => ({ count: count + 1 });
    export const write = ({ props: { change } }) => change();
    export default () => ({
      active: {
        states: {
          loading: { always: { actions: remember, target: "editing" }, entry: remember },
          editing: { on: { save: "saving" } },
          saving: { entry: write },
        },
      },
    });
  `;

  assert.deepEqual(check(code, "/fixture/state.ts"), []);
};

await test(
  "allows an eventless editing path without side effects",
  checkSafeEventlessPaths,
);

export const checkEventlessSelection = () => {
  for (const states of [
    `{ opening: { always: ["safe", { target: "unsafe" }] }, safe: {}, unsafe: { entry: write } }`,
    `{ active: { always: "unsafe", states: { opening: { always: "#safe" } } }, safe: { id: "safe" }, unsafe: { entry: write } }`,
  ]) {
    const code = `
      export const write = ({ props: { change } }) => change();
      export default () => (${states});
    `;

    assert.deepEqual(check(code, "/fixture/state.ts"), [], states);
  }
};

await test(
  "uses XState's first matching transition and descendant priority",
  checkEventlessSelection,
);

export const checkEventlessTargets = () => {
  for (const states of [
    `{ opening: { always: "ready" }, ready: { states: { first: { entry: write } } } }`,
    `{ opening: { always: "active.ready" }, active: { states: { first: {}, ready: { entry: write } } } }`,
    `{ active: { always: "ready", states: { opening: {} } }, ready: { entry: write } }`,
    `{ opening: { always: "#destination" }, ready: { entry: write, id: "destination" } }`,
    `{ active: { type: "parallel", states: { left: { states: { opening: { always: "ready" }, ready: { entry: write } } }, right: {} } } }`,
  ]) {
    const code = `
      export const write = ({ props: { change } }) => change();
      export default () => (${states});
    `;

    const findings = check(code, "/fixture/state.ts");

    assert.equal(findings.length, 1, states);
    assert.match(findings[0]?.message ?? "", /outside the flow/);
  }
};

await test(
  "resolves nested targets, ancestor transitions, state identifiers and parallel regions",
  checkEventlessTargets,
);

export const checkEventlessCycles = () => {
  const code = `
    export default () => ({ opening: { always: "ready" }, ready: { always: "opening" } });
  `;

  const findings = check(code, "/fixture/state.ts");

  assert.equal(findings.length, 1);
  assert.match(findings[0]?.message ?? "", /Infinite loop detected/);
};

await test("reports eventless cycles without hanging", checkEventlessCycles);

export const checkUnknowns = () => {
  for (const code of [
    `import write from "./helper"; export default () => ({ opening: { entry: write } });`,
    `export default ({ props: { change } }) => ({ opening: { entry: change } });`,
    `export default () => ({ ...states });`,
    `export default () => ({ opening: { ...state } });`,
    `export default () => ({ active: { initial: unknown, states: { ready: {} } } });`,
    `export default () => ({ active: { initial: "missing", states: { ready: {} } } });`,
    `export default () => ({ opening: { always: unknown } });`,
    `export default () => ({ opening: { always: { ...transition } } });`,
    `export default () => ({ opening: { always: { target: unknown } } });`,
    `export default () => ({ opening: { always: "missing" } });`,
  ])
    assert.equal(check(code, "/fixture/state.ts").length, 1, code);
};

await test(
  "reports configurations and entries that cannot be inspected",
  checkUnknowns,
);

export const checkEscapes = () => {
  const code = `
    import { apply } from "./helper";
    export const write = ({ props: { change } }) => apply(change);
    export default () => ({ opening: { entry: write } });
  `;

  assert.match(
    check(code, "/fixture/state.ts")[0]?.message ?? "",
    /unresolved call/,
  );
};

await test(
  "rejects injected values passed to unresolved helpers",
  checkEscapes,
);

export const checkRecursion = () => {
  assert.deepEqual(
    check(
      `
    export const write = ({ props: { change } }) => change();
    export const repeat = (count) => count > 0 ? repeat(count - 1) : 0;
    export default () => {
      const write = ({ context: { count } }) => ({ count: repeat(count) });
      return { opening: { entry: write } };
    };
  `,
      "/fixture/state.ts",
    ),
    [],
  );
};

await test(
  "terminates recursive helper analysis and respects shadowed names",
  checkRecursion,
);

export const checkCommand = (context: TestContext) => {
  const project = mkdtempSync(path.join(tmpdir(), "initial-entry-"));
  context.after(
    rmSync.bind(undefined, project, { force: true, recursive: true }),
  );
  const root = path.join(project, "src");
  const unsafe = path.join(root, "components/unsafe");
  const safe = path.join(root, "components/safe");
  mkdirSync(path.join(safe, "state"), { recursive: true });
  mkdirSync(unsafe, { recursive: true });

  for (const folder of [unsafe, safe])
    writeFileSync(
      path.join(folder, "render.tsx"),
      "export default () => null;",
    );

  writeFileSync(
    path.join(unsafe, "state.ts"),
    `
    export const write = ({ props: { change } }) => change({ latency: 0 });
    export default () => ({ opening: { entry: write } });
  `,
  );
  writeFileSync(
    path.join(safe, "state/index.ts"),
    `
    export const remember = ({ context: { count } }) => ({ count: count + 1 });
    export default () => ({ opening: { entry: remember } });
  `,
  );

  assert.equal(scan(root).length, 1);

  const result = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, "check-initial-entry.ts")],
    {
      cwd: project,
      encoding: "utf8",
    },
  );

  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /src\/components\/unsafe\/state.ts:2:\d+: Initial entry/,
  );
  assert.match(result.stdout, /1 findings/);

  rmSync(path.join(unsafe, "state.ts"));
  assert.deepEqual(scan(root), []);
};

await test(
  "scans flat and folder layers and fails the command for an external write",
  checkCommand,
);
