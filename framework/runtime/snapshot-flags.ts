import { OpenFeature } from "@openfeature/web-sdk";

import { registerSnapshotEnricher } from "./errors";
import { sanitize } from "./snapshot";
import type { Failure, FailureDetail } from "./types.ts";

/** The plugin derives the evaluated values from the consumer's flag definitions. */
export const evaluate = () => ({});

export const read = (): {
  context: ReturnType<typeof OpenFeature.getContext>;
  values: ReturnType<typeof evaluate>;
} => ({
  context: OpenFeature.getContext(),
  values: evaluate(),
});

export const include = async (previous: Failure["detail"]["snapshot"]) =>
  sanitize(Object.assign({}, await previous(), { flags: read() }));

export const capture = (detail: FailureDetail) => {
  detail.snapshot = include.bind(undefined, detail.snapshot);
};

export const connect = () => registerSnapshotEnricher(capture);
