import { combineSlices } from "@reduxjs/toolkit";
import { afterEach, beforeAll } from "vitest";

import { clearPendingFailures } from "./errors.ts";
import type { Slice } from "./session.ts";

export const setupSession = (slices: Record<string, () => Promise<Slice>>) => {
  beforeAll(async () => {
    const { configure, restoreSession } = await import("./session.ts");
    const loaded = await Promise.all(
      Object.values(slices).map((load) => load()),
    );
    configure(combineSlices(...loaded));
    await restoreSession();
  });
};

if (process.env.VITEST) afterEach(clearPendingFailures);
