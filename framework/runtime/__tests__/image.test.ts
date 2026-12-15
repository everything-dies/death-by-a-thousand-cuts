import { trackImage } from "#framework/runtime/image";

export const setImageState = (
  image: HTMLImageElement,
  complete: boolean,
  naturalWidth: number,
) => {
  Object.defineProperty(image, "complete", {
    configurable: true,
    value: complete,
  });

  Object.defineProperty(image, "naturalWidth", {
    configurable: true,
    value: naturalWidth,
  });

  return image;
};

export const createImage = (complete: boolean, naturalWidth: number) =>
  setImageState(document.createElement("img"), complete, naturalWidth);

test("already-cached images skip data-image-loading with zero flash", () => {
  const image = createImage(true, 120);
  const cleanup = trackImage(image);

  expect(image.dataset.imageLoading).toBeUndefined();
  expect(image.dataset.imageLoaded).toBeUndefined();
  expect(image.dataset.imageError).toBeUndefined();

  cleanup?.();
});

test("unloaded images mark data-image-loading and reveal after load and decode", async () => {
  const image = createImage(false, 0);
  let finishDecode = () => {};

  image.decode = () =>
    new Promise<void>((resolve) => {
      finishDecode = resolve;
    });

  const cleanup = trackImage(image);

  expect(image.dataset.imageLoading).toBe("");
  expect(image.dataset.imageLoaded).toBeUndefined();

  image.dispatchEvent(new Event("load"));
  expect(image.dataset.imageLoading).toBe("");

  finishDecode();
  await Promise.resolve();
  await Promise.resolve();

  expect(image.dataset.imageLoading).toBeUndefined();
  expect(image.dataset.imageLoaded).toBe("");
  expect(image.dataset.imageError).toBeUndefined();

  cleanup?.();
});

test("changing src on a mounted image enters loading and reveals the new frame", async () => {
  const image = createImage(true, 120);
  const cleanup = trackImage(image);

  expect(image.dataset.imageLoading).toBeUndefined();

  setImageState(image, false, 0);
  image.setAttribute("src", "https://example.invalid/next.jpg");
  await Promise.resolve();

  expect(image.dataset.imageLoading).toBe("");
  expect(image.dataset.imageLoaded).toBeUndefined();

  image.dispatchEvent(new Event("load"));
  await Promise.resolve();

  expect(image.dataset.imageLoading).toBeUndefined();
  expect(image.dataset.imageLoaded).toBe("");

  cleanup?.();
});

test("failed images clear loading and set data-image-error", () => {
  const image = createImage(false, 0);
  const cleanup = trackImage(image);

  expect(image.dataset.imageLoading).toBe("");

  image.dispatchEvent(new Event("error"));

  expect(image.dataset.imageLoading).toBeUndefined();
  expect(image.dataset.imageLoaded).toBeUndefined();
  expect(image.dataset.imageError).toBe("");

  cleanup?.();
});

test("cleanup detaches listeners and observers on unmount", async () => {
  const image = createImage(false, 0);
  const cleanup = trackImage(image);

  cleanup?.();
  image.dispatchEvent(new Event("error"));
  image.setAttribute("src", "https://example.invalid/after-unmount.jpg");
  await Promise.resolve();

  expect(image.dataset.imageError).toBeUndefined();
});
