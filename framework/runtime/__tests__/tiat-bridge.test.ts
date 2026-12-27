import { createMemoryRouter } from "react-router";
import { queries } from "../queries.ts";
import { installTiatBridge, withTiatStep, type TiatEvent } from "../tiat-bridge.ts";

afterEach(() => { queries.clear(); delete window.__framework?.tiat; });

test("the bridge only exposes declared route and operation metadata", async () => {
  expect(window.__framework?.tiat).toBeUndefined();
  const router = createMemoryRouter([{ id: "orders", path: "/orders/:id" }], { initialEntries: ["/orders/98412?secret=hidden"] });
  const dispose = installTiatBridge({ buildId: "build", routePatterns: { orders: "/orders/:id" }, staticFolders: ["components/orders"], staticSources: ["services/orders.load"], router });
  const bridge = window.__framework!.tiat!;
  const events: TiatEvent[] = [];
  const unsubscribe = bridge.subscribe(event => events.push(event));
  try {
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(bridge.snapshot()).toEqual({ version: "dbatc@1", buildId: "build", routePattern: "/orders/:id" });
    expect(Object.isFrozen(bridge.snapshot())).toBe(true);
    await queries.fetchQuery({ queryKey: ["private", "98412"], meta: { frameworkFolder: "components/orders", frameworkSource: "services/orders.load" }, queryFn: async () => ({ statusCode: 200, payload: "private-payload" }) });
    await queries.getMutationCache().build(queries, { mutationKey: ["secret-mutation", "98412"], meta: { frameworkFolder: "components/orders", frameworkSource: "services/orders.customer98412" }, mutationFn: async () => { throw Object.assign(new Error("private-error"), { statusCode: 403 }); } }).execute(undefined).catch(() => undefined);
    expect(events.some(event => event.ops?.[0]?.opId === "components/orders:services/orders.load" && event.ops[0].status === 200)).toBe(true);
    expect(events.some(event => event.ops?.[0]?.opId === "unknown" && event.ops[0].status === 403)).toBe(true);
    expect(events.every(event => event.stepId === "unattributed" && Object.isFrozen(event))).toBe(true);
    const serialized = JSON.stringify(events);
    for (const secret of ["98412", "secret-mutation", "private-payload", "private-error", "example.test", "?secret"]) expect(serialized).not.toContain(secret);
    withTiatStep("checkout:submit", () => { void queries.fetchQuery({ queryKey: ["step-query"], queryFn: async () => null }); });
    expect(events.some(event => event.stepId === "checkout:submit")).toBe(true);
    await router.navigate("/orders/123");
    expect(events.some(event => event.signals?.includes("navigation") && event.routePattern === "/orders/:id")).toBe(true);
    expect(JSON.stringify(events)).not.toContain("/orders/123");
    unsubscribe();
  } finally { dispose(); router.dispose(); }
  expect(window.__framework?.tiat).toBeUndefined();
});
