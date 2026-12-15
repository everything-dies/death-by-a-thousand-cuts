import assert from "node:assert/strict";
import { test } from "node:test";

import { runSync, trySync } from "./effect.ts";
import type { Equal } from "./types.ts";

await test("the synchronous runner preserves the result type and error identity", () => {
  const result = runSync(trySync(() => 42));
  const inferred: Equal<typeof result, number> = true;
  const error = new Error("example");

  assert.ok(inferred);
  assert.equal(result, 42);
  assert.throws(
    () =>
      runSync(
        trySync(() => {
          throw error;
        }),
      ),
    (thrown) => thrown === error,
  );
});
