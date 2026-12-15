import { expect, test, vi } from "vitest";
import { createActor, waitFor } from "xstate";

import { queries } from "#framework/runtime/queries";
import {
  bindEvents,
  build,
  follow,
  present,
  save,
  selectFlags,
} from "#framework/runtime/statechart";
import type { Args, Fail, Snapshot } from "#framework/runtime/statechart";

/** Two levels whose states share a name: `waiting`, where each starts, is under `first` and under `second`. */
export const describeStates = () => ({
  first: { on: { next: "second" }, states: { waiting: {} } },
  second: { states: { waiting: { on: { finish: "done" } }, done: {} } },
});

export function verify() {
  const chart = {
    id: "saving",
    persist: true,
    services: {},
    states: describeStates,
    version: "1",
  };

  sessionStorage.clear();
  const { key, machine } = build(chart, {});
  const actor = createActor(machine, { input: {} });
  const fail = vi.fn<Fail>();
  const writing = vi.spyOn(Storage.prototype, "setItem");

  actor.subscribe(save.bind(undefined, key, machine, fail));

  try {
    actor.start();
    expect(writing).toHaveBeenCalledTimes(1);
    actor.send({ type: "ignored" });
    expect(writing).toHaveBeenCalledTimes(1);
    actor.send({ type: "next" });
    expect(writing).toHaveBeenCalledTimes(2);
    actor.stop();

    const restored = build(chart, {});

    const returning = createActor(restored.machine, {
      input: {},
      snapshot: restored.snapshot,
    });

    returning.subscribe(
      save.bind(undefined, restored.key, restored.machine, fail),
    );
    returning.start();
    expect(returning.getSnapshot().value).toEqual({ second: "waiting" });
    returning.stop();
    expect(writing).toHaveBeenCalledTimes(2);
    expect(fail).not.toHaveBeenCalled();
  } finally {
    actor.stop();
    writing.mockRestore();
    sessionStorage.clear();
  }
}

test(
  "a saved flow writes only when its persisted snapshot differs from the tab's storage",
  verify,
);

// A flag is true in any state of that name, at whichever path, and
// comes from the tag XState gives each state.
test("each state name is a flag read from XState's tags, wherever the state is", () => {
  const { flags, machine } = build(
    { id: "flags", services: {}, states: describeStates, version: "1" },
    {},
  );

  const actor = createActor(machine, { input: {} }).start();

  expect(flags).toEqual(["first", "waiting", "second", "done"]);
  expect(
    present(
      actor.getSnapshot().context,
      actor,
      selectFlags(flags, actor.getSnapshot()),
    ),
  ).toMatchObject({
    done: false,
    first: true,
    second: false,
    waiting: true,
  });

  actor.send({ type: "next" });

  expect(
    present(
      actor.getSnapshot().context,
      actor,
      selectFlags(flags, actor.getSnapshot()),
    ),
  ).toMatchObject({
    done: false,
    first: false,
    second: true,
    waiting: true,
  });

  actor.send({ type: "finish" });

  expect(
    present(
      actor.getSnapshot().context,
      actor,
      selectFlags(flags, actor.getSnapshot()),
    ),
  ).toMatchObject({
    done: true,
    second: true,
    waiting: false,
  });
});

/** An operation that answers that the server holds a newer count. */
export const submit = () => Promise.resolve("conflict");

/** What the guarded flow remembers and what its props are. */
export type Guarded = Args<object, { allowed: boolean }>;

/** Whether the operation answered that the batch was saved. */
export const isSaved = ({ event: { output } }: Guarded) => output === "saved";

/** Whether the operation answered with a conflict. */
export const isConflict = ({ event: { output } }: Guarded) =>
  output === "conflict";

/** Whether the props allow a save: a check in a list gets the props too. */
export const isAllowed = ({ props: { allowed } }: Guarded) => allowed;

/** A save whose answer picks one of three guarded transitions, and an event with two. */
export const describeGuardedStates = () => ({
  editing: {
    on: {
      save: [{ guard: isAllowed, target: "saving" }, { target: "refused" }],
    },
  },
  saving: {
    invoke: {
      onDone: [
        { guard: isSaved, target: "saved" },
        { guard: isConflict, target: "conflict" },
        { target: "failed" },
      ],
      src: submit,
    },
  },
  saved: {},
  conflict: {},
  failed: {},
  refused: {},
});

/** Whether the flow left its save. */
export const isSettled = (snapshot: Snapshot) =>
  !snapshot.matches("editing") && !snapshot.matches("saving");

/** Sends one save, and answers the state the flow settles in. */
export async function settle(allowed: boolean) {
  const { machine } = build(
    {
      id: "guarded",
      services: {},
      states: describeGuardedStates,
      version: "1",
    },
    { allowed },
  );

  const actor = createActor(machine, { input: { allowed } }).start();

  try {
    actor.send({ type: "save" });

    const { value } = await waitFor(actor, isSettled, { timeout: 1000 });

    return value;
  } finally {
    actor.stop();
  }
}

// Codex's reconciliation trial, 2026-12-03: a list of guarded transitions, as XState takes it,
// lost its targets in preparation, and the flow stayed in `saving`.
test("a list of guarded transitions takes the first whose check passes, in an event and an invocation", async () => {
  expect(await settle(true)).toBe("conflict");
  expect(await settle(false)).toBe("refused");
});

export const describeReady = () => ({ ready: {} });

export function verifyNoRead() {
  const queryKey = ["framework", "read", "without-read"];

  const { machine } = build(
    { id: "without-read", services: {}, states: describeReady, version: "1" },
    {},
  );

  const actor = createActor(machine, { input: {} }).start();

  try {
    expect(actor.getSnapshot().value).toBe("ready");
    expect(actor.getSnapshot().children).toEqual({});
    expect(
      queries.getQueryCache().find({ exact: true, queryKey }),
    ).toBeUndefined();
  } finally {
    actor.stop();
  }

  expect(
    queries.getQueryCache().find({ exact: true, queryKey }),
  ).toBeUndefined();
}

test(
  "a chart without a read creates no query while running or after stopping",
  verifyNoRead,
);

export function verifySnapshot() {
  const operation = vi.fn<() => Promise<string>>().mockResolvedValue("answer");

  const initialize = vi
    .fn<() => { count: number; message: string }>()
    .mockReturnValue({ count: 1, message: "Initial" });

  const states = () => ({
    following: {
      states: {
        waiting: {},
        reading: {
          always: "waiting",
          invoke: { onDone: "waiting", src: operation },
          on: { finish: "waiting" },
        },
      },
    },
  });

  const chart = {
    context: initialize,
    id: "resolved",
    invoke: follow({ queryKey: ["resolved"] }),
    persist: true,
    services: {},
    states,
    version: "1",
  };

  for (const example of [undefined, { message: "Example" }]) {
    const { machine, snapshot } = build(
      {
        ...chart,
        snapshot: {
          context: example,
          status: "done",
          value: { following: "reading" },
        },
      },
      {},
    );

    const actor = createActor(machine, { input: {}, snapshot }).start();

    try {
      expect(actor.getSnapshot().value).toEqual({ following: "reading" });
      expect(actor.getSnapshot().context).toEqual({
        count: 1,
        message: example?.message ?? "Initial",
      });
      actor.send({ type: "finish" });
      expect(actor.getSnapshot().value).toEqual({ following: "reading" });
      expect(actor.getSnapshot().children).toEqual({});
      expect(operation).not.toHaveBeenCalled();
      expect(
        queries.getQueryCache().find({ exact: true, queryKey: ["resolved"] }),
      ).toBeUndefined();
    } finally {
      actor.stop();
    }
  }
}

test(
  "resolved snapshots retain example or initial context without invocations or transitions",
  verifySnapshot,
);

export const checkLiveAccess = ({
  acl: { allowed },
  flags: { enabled },
  props: { limit },
}: Args<
  object,
  { acl: { allowed: boolean }; limit: number },
  { enabled: boolean }
>) => allowed && enabled && limit > 10;

export const describeLiveStates = () => ({
  idle: { on: { go: { guard: checkLiveAccess, target: "done" } } },
  done: {},
});

export function verifyLiveInputs() {
  const props = { acl: { allowed: false }, limit: 5 };
  const flags = { enabled: false };

  const built = build(
    {
      flags,
      id: "live-inputs",
      services: {},
      states: describeLiveStates,
      version: "1",
    },
    props,
  );

  const actor = createActor(built.machine, { input: props }).start();

  try {
    actor.send({ type: "go" });
    expect(actor.getSnapshot().value).toBe("idle");

    built.latest.props = { acl: { allowed: true }, limit: 20 };
    actor.send({ type: "go" });
    expect(actor.getSnapshot().value).toBe("idle");

    built.latest.flags = { enabled: true };
    actor.send({ type: "go" });
    expect(actor.getSnapshot().value).toBe("done");
  } finally {
    actor.stop();
  }
}

test(
  "guards read updated acl, flags, and props without recreating the actor",
  verifyLiveInputs,
);

export function verifyBoundEvents() {
  const built = build(
    { id: "bound-events", services: {}, states: describeStates, version: "1" },
    {},
  );

  const actor = createActor(built.machine, { input: {} }).start();

  try {
    expect(built.events).toEqual(["next", "finish"]);
    const events = bindEvents(built.events, actor);

    const view = present(
      actor.getSnapshot().context,
      actor,
      selectFlags(built.flags, actor.getSnapshot()),
      events,
    );

    view.events.next?.();
    expect(actor.getSnapshot().value).toEqual({ second: "waiting" });
    view.events.finish?.();
    expect(actor.getSnapshot().value).toEqual({ second: "done" });
  } finally {
    actor.stop();
  }
}

test(
  "bound state.events dispatch zero-payload transitions directly",
  verifyBoundEvents,
);
