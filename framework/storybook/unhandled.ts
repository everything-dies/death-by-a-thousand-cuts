import { Schema } from "effect";
import { isCommonAssetRequest } from "msw";
import type { StartOptions } from "msw/browser";

export const decode = Schema.decodeUnknownSync(
  Schema.Struct({ request: Schema.instanceOf(Request) }),
);

export const refuse: Exclude<
  StartOptions["onUnhandledFrame"],
  string | undefined
> = ({ defaults, frame }) => {
  if (frame.protocol !== "http") {
    defaults.error();
    throw new Error("No story handler for a socket connection");
  }

  const { request } = decode(frame.data);

  if (isCommonAssetRequest(request)) return;

  defaults.error();
  throw new Error(`No story handler for ${request.method} ${request.url}`);
};
