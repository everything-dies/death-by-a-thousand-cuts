import { Predicate } from "effect";

import type {
  DevToolsHook,
  DevToolsRenderer,
  FiberNode,
  FiberProps,
  FiberRoot,
  FiberStateNode,
  HostElement,
  RenderCommitBatch,
  RenderCycleListener,
} from "./types.ts";

export const PERFORMED_WORK = 1;

export const HOST_TAG = 5;

export const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);

export const OVERLAY_ATTRIBUTE = "data-framework-render-overlay";

export const listeners = new Map<RenderCycleListener, readonly string[]>();

export const state = { installed: false };

export const isFolderToken = (token: string) => token.startsWith("components/");

export const folderFromClass = (
  value: null | string | undefined,
): null | string => {
  if (!Predicate.isString(value) || !value.includes("components/")) return null;

  return value.split(/\s+/u).find(isFolderToken) ?? null;
};

export const isHostElement = (
  node: FiberStateNode | null | undefined,
): node is HostElement =>
  Predicate.isObject(node) &&
  "getAttribute" in node &&
  "getBoundingClientRect" in node;

export const propsClassName = (props: FiberProps | null | undefined) =>
  props ? folderFromClass(props.className) : null;

export const findOwnedHost = (
  fiber: FiberNode,
  expected: null | string = null,
): null | { element: HostElement; folder: string } => {
  const stack: FiberNode[] = [];

  for (let child = fiber.child; child; child = child.sibling) stack.push(child);

  while (stack.length) {
    const current = stack.pop();

    if (!current) continue;

    if (current.tag === HOST_TAG) {
      if (isHostElement(current.stateNode)) {
        const folder = folderFromClass(current.stateNode.getAttribute("class"));

        if (folder && (!expected || folder === expected))
          return { element: current.stateNode, folder };
      }

      continue;
    }

    if (COMPONENT_TAGS.has(current.tag)) {
      const forwarded = propsClassName(current.memoizedProps);

      if (forwarded && (!expected || forwarded === expected))
        for (let child = current.child; child; child = child.sibling)
          stack.push(child);

      continue;
    }

    for (let child = current.child; child; child = child.sibling)
      stack.push(child);
  }

  return null;
};

export const shortFolderLabel = (folder: string) =>
  folder
    .replace(/^components\/app\/routes\//u, "")
    .replace(/^components\/app\/components\//u, "")
    .replace(/^components\//u, "")
    .replaceAll("/components/", "/")
    .replaceAll("/routes/", "/");

export const ensureOverlay = () => {
  if (typeof document === "undefined" || !document.body) return null;

  const existing = document.body.querySelector<HTMLDivElement>(
    `[${OVERLAY_ATTRIBUTE}]`,
  );

  if (existing) return existing;

  const layer = document.createElement("div");
  layer.setAttribute(OVERLAY_ATTRIBUTE, "");
  layer.setAttribute("aria-hidden", "true");
  layer.style.position = "fixed";
  layer.style.inset = "0";
  layer.style.pointerEvents = "none";
  layer.style.zIndex = "9999";
  layer.style.overflow = "hidden";
  document.body.append(layer);

  return layer;
};

export const removeOverlay = () => {
  if (typeof document === "undefined" || !document.body) return;

  document.body.querySelector(`[${OVERLAY_ATTRIBUTE}]`)?.remove();
};

export const removeNode = (node: HTMLElement) => {
  node.remove();
};

export const highlightElement = (
  layer: HTMLDivElement,
  folder: string,
  element: HostElement,
) => {
  const rect = element.getBoundingClientRect();

  if (rect.width < 2 || rect.height < 2) return;

  const box = document.createElement("div");
  box.style.position = "fixed";
  box.style.left = `${rect.left}px`;
  box.style.top = `${rect.top}px`;
  box.style.width = `${rect.width}px`;
  box.style.height = `${rect.height}px`;
  box.style.border = "1.5px solid Highlight";
  box.style.background = "color-mix(in srgb, Highlight 6%, transparent)";
  box.style.boxSizing = "border-box";
  box.style.pointerEvents = "none";

  const tag = document.createElement("span");
  tag.textContent = shortFolderLabel(folder);
  tag.style.position = "absolute";
  tag.style.top = "0";
  tag.style.left = "0";
  tag.style.padding = "1px 5px";
  tag.style.background = "Highlight";
  tag.style.color = "HighlightText";
  tag.style.font = "600 10px / 14px ui-monospace, monospace";
  tag.style.whiteSpace = "nowrap";
  tag.style.maxWidth = "100%";
  tag.style.overflow = "hidden";
  tag.style.textOverflow = "ellipsis";
  box.append(tag);
  layer.append(box);

  const reduced =
    Predicate.isFunction(globalThis.matchMedia) &&
    globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const duration = reduced ? 240 : 680;

  if (typeof Element !== "undefined" && "animate" in Element.prototype) {
    const animation = box.animate(
      [{ opacity: 0.96 }, { offset: 0.35, opacity: 0.72 }, { opacity: 0 }],
      {
        duration,
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        fill: "forwards",
      },
    );

    animation.onfinish = removeNode.bind(undefined, box);
    animation.oncancel = removeNode.bind(undefined, box);
  } else {
    setTimeout(removeNode.bind(undefined, box), duration);
  }
};

const includesFolder = (prefixes: readonly string[], folder: string) =>
  !prefixes.some(
    (prefix) => folder === prefix || folder.startsWith(`${prefix}/`),
  );

export const dispatchBatch = (batch: RenderCommitBatch) => {
  for (const [listener, prefixes] of listeners) {
    const includes = includesFolder.bind(undefined, prefixes);
    const folders = batch.folders.filter(includes);
    if (folders.length)
      listener({ folders, mounted: batch.mounted.filter(includes) });
  }
};

export const walkCommit = (
  parent: FiberNode,
  folders: Map<string, HostElement>,
  mounted: Set<string>,
) => {
  if (parent.alternate && parent.child === parent.alternate.child) return;

  for (let node = parent.child; node; node = node.sibling) {
    const isMount = node.alternate === null || node.alternate === undefined;

    const worked =
      isMount || ((node.flags ?? 0) & PERFORMED_WORK) === PERFORMED_WORK;

    if (COMPONENT_TAGS.has(node.tag) && worked) {
      const owned = findOwnedHost(node);

      if (owned) {
        if (!folders.has(owned.folder))
          folders.set(owned.folder, owned.element);

        if (isMount) mounted.add(owned.folder);
      }
    }

    walkCommit(node, folders, mounted);
  }
};

export const recordCommit = (root: FiberRoot) => {
  if (!listeners.size || !root?.current) return;

  const folders = new Map<string, HostElement>();
  const mounted = new Set<string>();
  walkCommit(root.current, folders, mounted);

  const filters = [...listeners.values()];
  for (const folder of folders.keys()) {
    if (filters.some((prefixes) => includesFolder(prefixes, folder))) continue;
    folders.delete(folder);
    mounted.delete(folder);
  }

  if (!folders.size) return;

  const layer = ensureOverlay();

  if (layer)
    for (const [folder, element] of folders)
      highlightElement(layer, folder, element);

  queueMicrotask(
    dispatchBatch.bind(undefined, {
      folders: [...folders.keys()],
      mounted: [...mounted],
    }),
  );
};

export const noop = () => undefined;

export const injectRenderer = (
  renderers: Map<number, DevToolsRenderer>,
  renderer: DevToolsRenderer,
) => {
  const id = renderers.size + 1;
  renderers.set(id, renderer);

  return id;
};

export const handleCommit = (
  previous: DevToolsHook["onCommitFiberRoot"],
  rendererId: number,
  root: FiberRoot,
  priorityLevel?: number,
) => {
  if (Predicate.isFunction(previous)) previous(rendererId, root, priorityLevel);

  if (listeners.size) recordCommit(root);
};

export const installRenderObserver = () => {
  if (state.installed) return;

  state.installed = true;
  const existing = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;

  if (existing && Predicate.isObject(existing)) {
    const previous = existing.onCommitFiberRoot?.bind(existing);
    existing.onCommitFiberRoot = handleCommit.bind(undefined, previous);

    return;
  }

  const renderers = new Map<number, DevToolsRenderer>();

  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    checkDCE: noop,
    inject: injectRenderer.bind(undefined, renderers),
    isDisabled: false,
    onCommitFiberRoot: handleCommit.bind(undefined, undefined),
    onCommitFiberUnmount: noop,
    onPostCommitFiberRoot: noop,
    onScheduleFiberRoot: noop,
    renderers,
    setStrictMode: noop,
    supportsFiber: true,
  };
};

export const stopObserving = (listener: RenderCycleListener) => {
  listeners.delete(listener);

  if (!listeners.size) removeOverlay();
};

export const isObservingRenderCycles = () => listeners.size > 0;

export const observeRenderCycles = (
  listener: RenderCycleListener,
  { ignorePrefixes = [] }: { ignorePrefixes?: readonly string[] } = {},
) => {
  installRenderObserver();
  listeners.set(listener, ignorePrefixes);

  return stopObserving.bind(undefined, listener);
};
