import { startFlow } from "framework/testing";
import { expect, test } from "vitest";

import prepare from "./props";
import states, { context } from "./state";

test("the counter stops at its goal and can start over", () => {
  const props = prepare();
  const actor = startFlow(
    { context, id: "counter", services: {}, states, version: "1" },
    props,
  );

  try {
    expect(actor.getSnapshot().value).toBe("counting");
    for (let count = 1; count <= props.goal; count++) {
      actor.send({ type: "increment" });
      expect(actor.getSnapshot().context).toEqual({ count });
    }
    expect(actor.getSnapshot().value).toBe("complete");
    actor.send({ type: "increment" });
    expect(actor.getSnapshot().context).toEqual({ count: props.goal });
    actor.send({ type: "reset" });
    expect(actor.getSnapshot().value).toBe("counting");
    expect(actor.getSnapshot().context).toEqual({ count: 0 });
  } finally {
    actor.stop();
  }
});
