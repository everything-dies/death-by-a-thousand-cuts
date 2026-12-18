import { assign, createMachine, fromPromise, setup } from "xstate";

import { modelPaths, runModelPaths } from "#framework/runtime/testing";

export const checkout = setup({
  guards: { valid: ({ context }) => context.valid },
  types: {
    context: {} as { valid: boolean },
    events: {} as
      { type: "EDIT"; valid: boolean } | { type: "RESET" } | { type: "SUBMIT" },
  },
}).createMachine({
  context: { valid: false },
  id: "checkout",
  initial: "editing",
  states: {
    done: { on: { RESET: "editing" } },
    editing: {
      on: {
        EDIT: {
          actions: assign({ valid: ({ event }) => event.valid }),
          reenter: true,
        },
        SUBMIT: { guard: "valid", target: "done" },
      },
    },
  },
});

export const flow = createMachine({
  id: "flow",
  initial: "idle",
  states: {
    failed: { on: { RETRY: "loading" } },
    idle: { on: { START: "loading" } },
    loading: {
      invoke: {
        id: "load",
        onDone: "ready",
        onError: "failed",
        src: fromPromise(async () => "ok"),
      },
    },
    ready: { on: { RESET: "idle" } },
  },
});

export const panel = createMachine({
  id: "panel",
  type: "parallel",
  states: {
    mode: {
      initial: "view",
      states: {
        edit: { on: { CANCEL: "view" } },
        view: { on: { EDIT: "edit" } },
      },
    },
    sidebar: {
      initial: "closed",
      states: {
        closed: { on: { TOGGLE: "open" } },
        open: {
          initial: "narrow",
          on: { TOGGLE: "closed" },
          states: { narrow: { on: { WIDEN: "wide" } }, wide: {} },
        },
      },
    },
  },
});

export const typesOf = (path: {
  steps: readonly { event: { type: string } }[];
}) => path.steps.map(({ event }) => event.type);

test("modelPaths finds the shortest path to every reachable state", () => {
  const paths = modelPaths(flow);

  expect(paths.slice(0, 4).map(({ key }) => key)).toEqual([
    '"idle"',
    '"loading"',
    '"ready"',
    '"failed"',
  ]);
  expect(typesOf(paths[0]!)).toEqual([]);
  expect(typesOf(paths[1]!)).toEqual(["START"]);
  expect(typesOf(paths[3]!)).toEqual(["START", "xstate.error.actor.load"]);
  expect(typesOf(paths[2]!)).toEqual(["START", "xstate.done.actor.load"]);
  expect(paths[3]?.steps[1]).toEqual({
    event: { type: "xstate.error.actor.load" },
    from: "loading",
    to: "failed",
  });
});

test("modelPaths adds one path for each transition the shortest paths skip", () => {
  const paths = modelPaths(flow);
  const edges = paths.slice(4).map((path) => typesOf(path).at(-1));

  expect(edges.sort()).toEqual(["RESET", "RETRY"]);

  const retry = paths.find((path) => typesOf(path).at(-1) === "RETRY");

  expect(retry?.stateValue).toBe("loading");
  expect(typesOf(retry!)).toEqual([
    "START",
    "xstate.error.actor.load",
    "RETRY",
  ]);
});

test("modelPaths is deterministic across runs", () => {
  const summary = (machine: Parameters<typeof modelPaths>[0]) =>
    modelPaths(machine).map(({ key, stateValue, steps }) => ({
      key,
      stateValue,
      steps,
    }));

  expect(summary(panel)).toEqual(summary(panel));
  expect(modelPaths(flow).map(typesOf)).toEqual(modelPaths(flow).map(typesOf));
});

test("guards decide which branches exist for the supplied event payloads", () => {
  const blocked = modelPaths(checkout, { events: { EDIT: [], RESET: [] } });

  expect(blocked.map(({ stateValue }) => stateValue)).toEqual(["editing"]);

  const paths = modelPaths(checkout, {
    events: {
      EDIT: [
        { type: "EDIT", valid: true },
        { type: "EDIT", valid: false },
      ],
    },
    serializeState: ({ context, value }) =>
      `${JSON.stringify(value)}:${context.valid}`,
  });

  const done = paths.find(({ stateValue }) => stateValue === "done");

  expect(done?.steps.map(({ event }) => event)).toEqual([
    { type: "EDIT", valid: true },
    { type: "SUBMIT" },
  ]);
  expect(paths.some(({ key }) => key === '"editing":false')).toBe(true);
  expect(paths.some(({ key }) => key === '"editing":true')).toBe(true);
  expect(
    paths.flatMap(({ steps }) => steps).filter(({ to }) => to === "done"),
  ).not.toHaveLength(0);
});

test("event payload functions receive the snapshot being expanded", () => {
  const seen: unknown[] = [];

  modelPaths(checkout, {
    events: {
      EDIT: (snapshot) => {
        seen.push(snapshot.value);

        return [{ type: "EDIT", valid: true }];
      },
    },
  });

  expect(seen).toContain("editing");
});

test("nested and parallel regions are reached as object state values", () => {
  const paths = modelPaths(panel);
  const values = paths.map(({ stateValue }) => stateValue);

  expect(values).toContainEqual({ mode: "view", sidebar: "closed" });
  expect(values).toContainEqual({ mode: "edit", sidebar: "closed" });
  expect(values).toContainEqual({
    mode: "view",
    sidebar: { open: "narrow" },
  });
  expect(values).toContainEqual({
    mode: "edit",
    sidebar: { open: "wide" },
  });
  expect(new Set(values.map((value) => JSON.stringify(value))).size).toBe(6);

  const deepest = paths.find(
    ({ stateValue }) =>
      JSON.stringify(stateValue) ===
      JSON.stringify({ mode: "edit", sidebar: { open: "wide" } }),
  );

  expect(deepest?.steps).toHaveLength(3);
});

test("maxDepth stops exploring beyond the given number of steps", () => {
  const paths = modelPaths(flow, { maxDepth: 1 });

  expect(paths.every(({ steps }) => steps.length <= 1)).toBe(true);
  expect(paths.map(({ stateValue }) => stateValue)).toEqual([
    "idle",
    "loading",
  ]);
});

test("the simple strategy yields every path that never revisits a state", () => {
  const paths = modelPaths(flow, { strategy: "simple" });

  expect(paths.map(typesOf)).toEqual([
    [],
    ["START"],
    ["START", "xstate.done.actor.load"],
    ["START", "xstate.error.actor.load"],
  ]);
  expect(new Set(paths.map(({ key }) => key)).size).toBe(paths.length);
});

test("runModelPaths runs the runner over every path with step and assertState", async () => {
  const visited: string[] = [];
  const taken: string[] = [];

  const paths = await runModelPaths(
    flow,
    async ({ assertState, path, step }) => {
      visited.push(path.key);
      let state: unknown = "idle";

      await step(async ({ event, to }) => {
        await Promise.resolve();
        taken.push(event.type);
        state = to;
      });
      assertState(state as string);
    },
  );

  expect(visited).toEqual(paths.map(({ key }) => key));
  expect(taken).toContain("RETRY");
  expect(paths.map(({ key }) => key)).toEqual(
    modelPaths(flow).map(({ key }) => key),
  );
});

test("assertState accepts snapshots and equivalent state values and names the failing path", async () => {
  await runModelPaths(panel, ({ assertState, path }) => {
    assertState(path.snapshot);
    assertState(path.stateValue);
  });

  await expect(
    runModelPaths(flow, ({ assertState, path }) => {
      if (path.steps.length === 1) assertState("idle");
    }),
  ).rejects.toMatchObject({
    cause: { message: expect.stringContaining('Expected state "loading"') },
    message: expect.stringContaining("START"),
  });
});

test("runModelPaths stops at the first failing path", async () => {
  const visited: string[] = [];

  await expect(
    runModelPaths(flow, ({ path }) => {
      visited.push(path.key);

      if (path.steps.length) throw new Error("boom");
    }),
  ).rejects.toThrow("Model path failed");
  expect(visited).toHaveLength(2);
});
