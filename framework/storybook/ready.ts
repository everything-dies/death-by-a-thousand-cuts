import { waitFor } from "storybook/test";

import { isBusy, whenIdle } from "#framework/runtime/activity";

export const verify = (canvas: HTMLElement) => {
  if (isBusy()) throw new Error("The story still has pending reads");

  if (canvas.querySelector('[aria-busy="true"]'))
    throw new Error("The story still shows a placeholder");
};

// A story is ready when the router and queries settle, as the end-to-end tests wait, and no
// placeholder shows. A folder that decides access shows nothing while its read is pending, so a
// placeholder alone cannot tell that the story is still loading.
export const ready = async ({
  canvasElement,
}: {
  canvasElement: HTMLElement;
}) => {
  await (window.__framework?.idle ?? whenIdle)();
  await waitFor(verify.bind(undefined, canvasElement), {
    container: canvasElement,
    timeout: 2000,
  });
};
