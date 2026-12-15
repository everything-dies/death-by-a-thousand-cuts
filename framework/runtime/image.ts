import "./interim.ts";

export const finishImage = (
  node: HTMLImageElement,
  state: { generation: number },
  generation: number,
  failed: boolean,
  reveal: boolean,
) => {
  if (state.generation !== generation) return;

  delete node.dataset.imageLoading;

  if (failed) {
    delete node.dataset.imageLoaded;
    node.dataset.imageError = "";

    return;
  }

  delete node.dataset.imageError;

  if (reveal) node.dataset.imageLoaded = "";
};

export const handleImageLoad = (
  node: HTMLImageElement,
  state: { generation: number },
) => {
  if (!("imageLoading" in node.dataset)) return;

  const { generation } = state;

  if (typeof node.decode === "function")
    void node
      .decode()
      .then(finishImage.bind(undefined, node, state, generation, false, true))
      .catch(finishImage.bind(undefined, node, state, generation, false, true));
  else finishImage(node, state, generation, false, true);
};

export const handleImageError = (
  node: HTMLImageElement,
  state: { generation: number },
) => {
  if (!("imageLoading" in node.dataset)) return;

  finishImage(node, state, state.generation, true, false);
};

export const syncImage = (
  node: HTMLImageElement,
  state: { generation: number },
) => {
  state.generation += 1;

  const { generation } = state;

  if (node.complete) {
    finishImage(
      node,
      state,
      generation,
      node.naturalWidth === 0 && Boolean(node.currentSrc),
      false,
    );

    return;
  }

  node.dataset.imageLoading = "";
  delete node.dataset.imageError;
  delete node.dataset.imageLoaded;
};

export const cleanupImage = (
  node: HTMLImageElement,
  state: { generation: number },
  onLoad: () => void,
  onError: () => void,
  observer?: MutationObserver,
) => {
  state.generation += 1;
  node.removeEventListener("load", onLoad);
  node.removeEventListener("error", onError);
  observer?.disconnect();
};

export const trackImage = (node: HTMLImageElement | null) => {
  if (!node) return;

  const state = { generation: 0 };
  const onLoad = handleImageLoad.bind(undefined, node, state);
  const onError = handleImageError.bind(undefined, node, state);

  node.addEventListener("load", onLoad);
  node.addEventListener("error", onError);
  syncImage(node, state);

  const observer =
    typeof MutationObserver === "function"
      ? new MutationObserver(syncImage.bind(undefined, node, state))
      : undefined;

  observer?.observe(node, { attributeFilter: ["src", "srcset"] });

  return cleanupImage.bind(undefined, node, state, onLoad, onError, observer);
};
