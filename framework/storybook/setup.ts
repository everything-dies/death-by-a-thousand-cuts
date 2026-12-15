import { afterEach, beforeEach } from "vitest";

import { observe, verify } from "./errors.ts";

export { observe, verify };

if (
  import.meta.env?.MODE === "test" ||
  (typeof process !== "undefined" && process.env.VITEST)
) {
  beforeEach(observe);
  afterEach(verify);
}
