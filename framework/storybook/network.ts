import { delay, http, HttpResponse, passthrough } from "msw";
import type { HttpResponseResolver } from "msw";

import type { RESPONSES } from "./constants.ts";
import type { NetworkOptions } from "./types.ts";
import { refuse } from "./unhandled.ts";

export const blockExternal = (
  { passthroughHosts = [] }: NetworkOptions,
  { request }: { request: Request },
) => {
  const target = new URL(request.url);

  if (target.origin === globalThis.location?.origin) return;

  return passthroughHosts.includes(target.hostname)
    ? passthrough()
    : HttpResponse.error();
};

export const emptyList = () => [];

export const respond = async (
  mode: (typeof RESPONSES)[number],
  { emptyResponse = emptyList, passthroughHosts = [] }: NetworkOptions,
  { request }: Parameters<HttpResponseResolver>[0],
) => {
  const target = new URL(request.url);

  if (
    target.origin === globalThis.location?.origin ||
    passthroughHosts.includes(target.hostname)
  )
    return;

  switch (mode) {
    case "empty": {
      const body = emptyResponse(target);

      return body === undefined ? undefined : HttpResponse.json(body);
    }

    case "error":
      return HttpResponse.json(
        { message: "Simulated service failure." },
        { status: 503 },
      );
    case "slow":
      await delay(3000);

      return;
    case "typical":
      return;
    case "unauthorized":
      return HttpResponse.json(
        { message: "Session expired." },
        { status: 401 },
      );
  }
};

export const responseHandlers = (
  mode: (typeof RESPONSES)[number],
  options: NetworkOptions = {},
) =>
  mode === "typical"
    ? []
    : [http.all("*", respond.bind(undefined, mode, options))];

export const start = async (options: NetworkOptions = {}) => {
  const { setupWorker } = await import("msw/browser");

  const worker = setupWorker(
    http.all("*", blockExternal.bind(undefined, options)),
  );

  await worker.start({
    onUnhandledFrame: refuse,
    quiet: true,
    serviceWorker: {
      url: `${import.meta.env?.BASE_URL ?? "/"}mockServiceWorker.js`,
    },
  });

  return worker;
};
