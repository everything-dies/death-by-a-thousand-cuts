import { createElement, startTransition } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";

import { callbacks, report } from "../errors";
import { bootstrap, mount } from "../mount";
import { prepareRoute } from "../route";

const { render } = vi.hoisted(() => ({ render: vi.fn() }));

vi.mock("react", { spy: true });
vi.mock("react-dom/client", () => ({ createRoot: vi.fn(() => ({ render })) }));
vi.mock("../errors", { spy: true });
vi.mock("../route", () => ({ prepareRoute: vi.fn() }));

const Root = () => null;

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

test("mount waits for startup and route preparation before rendering in a transition", async () => {
  const startup = Promise.withResolvers<void>();
  const route = Promise.withResolvers<void>();
  const onBeforeMount = vi.fn(() => startup.promise);
  vi.mocked(prepareRoute).mockReturnValueOnce(route.promise);
  vi.mocked(startTransition).mockImplementationOnce((renderRoot) => {
    expect(render).not.toHaveBeenCalled();
    renderRoot();
    expect(render).toHaveBeenCalledWith(createElement(Root));
  });

  const mounted = mount(Root, { onBeforeMount });
  expect(onBeforeMount).toHaveBeenCalledOnce();
  expect(prepareRoute).not.toHaveBeenCalled();

  startup.resolve();
  await Promise.resolve();
  expect(prepareRoute).toHaveBeenCalledOnce();
  expect(createRoot).not.toHaveBeenCalled();

  const container = document.createElement("div");
  container.id = "root";
  document.body.append(container);
  route.resolve();
  await mounted;

  expect(createRoot).toHaveBeenCalledWith(container, callbacks);
  expect(startTransition).toHaveBeenCalledOnce();
});

test("mount accepts an element or an element ID", async () => {
  const container = document.createElement("main");
  container.id = "app";
  document.body.append(container);

  await mount(Root, { element: container });
  await mount(Root, { element: "app" });

  expect(createRoot).toHaveBeenCalledTimes(2);
  expect(createRoot).toHaveBeenNthCalledWith(1, container, callbacks);
  expect(createRoot).toHaveBeenNthCalledWith(2, container, callbacks);
});

test("mount rejects a missing container and bootstrap reports startup failures", async () => {
  await expect(mount(Root)).rejects.toThrow("The app requires a root element.");

  const cause = new Error("Startup stopped");
  const onBeforeMount = () => Promise.reject(cause);
  await expect(bootstrap(Root, { onBeforeMount })).resolves.toBeUndefined();
  expect(report).toHaveBeenCalledWith(cause, {
    folder: "app",
    handled: false,
    source: "startup",
    surface: "route",
  });
  expect(createRoot).not.toHaveBeenCalled();
});
