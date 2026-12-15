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

test("render-cycle observer chains existing DevTools hooks, does no work when dormant, excludes lab folders, and tears down its overlay", async () => {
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

    const products = document.createElement("section");
    products.className = "components/app/routes/products/components/results";
    products.getBoundingClientRect = rect.bind(undefined, 240, 120);
    document.body.append(products);

    const lab = document.createElement("aside");
    lab.className = "components/app/components/lab/components/panel";
    lab.getBoundingClientRect = rect.bind(undefined, 300, 400);
    document.body.append(lab);

    const productsHost: FiberNode = { stateNode: products, tag: 5 };
    const labHost: FiberNode = { stateNode: lab, tag: 5 };

    const productsComponent: FiberNode = {
      alternate: { tag: 0 },
      child: productsHost,
      flags: PERFORMED_WORK,
      tag: 0,
    };

    const labComponent: FiberNode = {
      alternate: { tag: 0 },
      child: labHost,
      flags: PERFORMED_WORK,
      tag: 0,
    };

    productsComponent.sibling = labComponent;
    const rootFiber: FiberNode = { child: productsComponent, tag: 3 };
    const fiberRoot = { current: rootFiber };

    // When dormant, commits forward to any previous hook with zero overlay or work.
    globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__?.onCommitFiberRoot?.(
      1,
      fiberRoot,
    );
    expect(previousCommit).toHaveBeenCalledOnce();
    expect(document.querySelector(`[${OVERLAY_ATTRIBUTE}]`)).toBeNull();

    const seen: RenderCommitBatch[] = [];

    const stop = observeRenderCycles((batch) => {
      seen.push(batch);
    });

    recordCommit(fiberRoot);
    await flushMicrotasks();

    expect(seen).toEqual([
      {
        folders: ["components/app/routes/products/components/results"],
        mounted: [],
      },
    ]);
    expect(document.querySelector(`[${OVERLAY_ATTRIBUTE}]`)).not.toBeNull();

    stop();
    expect(listeners.size).toBe(0);
    expect(document.querySelector(`[${OVERLAY_ATTRIBUTE}]`)).toBeNull();
    products.remove();
    lab.remove();
  } finally {
    globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = previousHook;
    state.installed = false;
  }
});
