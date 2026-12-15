import {
  installRenderObserver,
  listeners,
  observeRenderCycles,
  OVERLAY_ATTRIBUTE,
  PERFORMED_WORK,
  recordCommit,
  state,
} from "#framework/runtime/render-cycles";
import type {
  FiberNode,
  FiberRoot,
  RenderCommitBatch,
} from "#framework/runtime/types";

export const flushMicrotasks = () =>
  new Promise<void>((resolve) => {
    queueMicrotask(resolve);
  });

export const rect = (width: number, height: number): DOMRect => ({
  bottom: height,
  height,
  left: 10,
  right: 10 + width,
  toJSON: () => ({}),
  top: 20,
  width,
  x: 10,
  y: 20,
});

test("render-cycle observer chains existing DevTools hooks, does no work when dormant, filters configured prefixes per listener, and tears down its overlay", async () => {
  const previousHook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;

  const previousCommit =
    vi.fn<
      (rendererId: number, root: FiberRoot, priorityLevel?: number) => void
    >();

  state.installed = false;
  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    onCommitFiberRoot: previousCommit,
    supportsFiber: true,
  };

  try {
    installRenderObserver();

    const items = document.createElement("section");
    items.className = "components/app/routes/items/components/results";
    items.getBoundingClientRect = rect.bind(undefined, 240, 120);
    document.body.append(items);

    const sandbox = document.createElement("aside");
    sandbox.className = "components/app/components/sandbox/components/panel";
    sandbox.getBoundingClientRect = rect.bind(undefined, 300, 400);
    document.body.append(sandbox);

    const itemsHost: FiberNode = { stateNode: items, tag: 5 };
    const sandboxHost: FiberNode = { stateNode: sandbox, tag: 5 };

    const itemsComponent: FiberNode = {
      alternate: { tag: 0 },
      child: itemsHost,
      flags: PERFORMED_WORK,
      tag: 0,
    };

    const sandboxComponent: FiberNode = {
      alternate: { tag: 0 },
      child: sandboxHost,
      flags: PERFORMED_WORK,
      tag: 0,
    };

    itemsComponent.sibling = sandboxComponent;
    const rootFiber: FiberNode = { child: itemsComponent, tag: 3 };
    const fiberRoot = { current: rootFiber };

    // When dormant, commits forward to any previous hook with zero overlay or work.
    globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__?.onCommitFiberRoot?.(
      1,
      fiberRoot,
    );
    expect(previousCommit).toHaveBeenCalledOnce();
    expect(document.querySelector(`[${OVERLAY_ATTRIBUTE}]`)).toBeNull();

    const seen: RenderCommitBatch[] = [];

    const stop = observeRenderCycles(
      (batch) => {
        seen.push(batch);
      },
      { ignorePrefixes: ["components/app/components/sandbox"] },
    );

    recordCommit(fiberRoot);
    await flushMicrotasks();

    expect(seen).toEqual([
      {
        folders: ["components/app/routes/items/components/results"],
        mounted: [],
      },
    ]);
    expect(document.querySelector(`[${OVERLAY_ATTRIBUTE}]`)).not.toBeNull();

    const unfiltered: RenderCommitBatch[] = [];
    const stopUnfiltered = observeRenderCycles((batch) => {
      unfiltered.push(batch);
    });
    recordCommit(fiberRoot);
    await flushMicrotasks();

    expect(unfiltered).toEqual([
      { folders: [items.className, sandbox.className], mounted: [] },
    ]);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual({ folders: [items.className], mounted: [] });
    stopUnfiltered();
    stop();
    expect(listeners.size).toBe(0);
    expect(document.querySelector(`[${OVERLAY_ATTRIBUTE}]`)).toBeNull();
    items.remove();
    sandbox.remove();
  } finally {
    globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = previousHook;
    state.installed = false;
  }
});
