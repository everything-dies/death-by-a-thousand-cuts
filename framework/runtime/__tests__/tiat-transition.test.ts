import { createActor, createMachine } from "xstate";
import { vi } from "vitest";

test("state transitions expose only state names and event type", async () => {
  vi.resetModules();
  vi.stubGlobal("__DBATC_TIAT_BRIDGE__", true);
  const { installTiatBridge } = await import("../tiat-bridge.ts");
  const { tiatInspect } = await import("../statechart.ts");
  const dispose = installTiatBridge({ buildId: "build", routePatterns: {} });
  const events: unknown[] = [];
  const stop = window.__framework!.tiat!.subscribe(event => events.push(event));
  const machine = createMachine({ context: { secret: "private-context" }, initial: "waiting", states: { waiting: { on: { NEXT: "done" } }, done: {} } });
  const actor = createActor(machine, { inspect: event => tiatInspect("components/app", undefined, ["NEXT"], event) });
  try {
    actor.start();
    actor.send({ type: "NEXT" });
    expect(events).toContainEqual({ stepId: "unattributed", states: [{ chartId: "components/app", stateBefore: "waiting", stateAfter: "done", eventType: "NEXT" }] });
    expect(JSON.stringify(events)).not.toMatch(/private-context|private-payload|context/);
  } finally { actor.stop(); stop(); dispose(); vi.unstubAllGlobals(); }
});
