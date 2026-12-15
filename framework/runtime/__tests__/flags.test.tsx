import { useBooleanFlagDetails } from "@openfeature/react-sdk";
import { InMemoryProvider, OpenFeature } from "@openfeature/web-sdk";
import type { EvaluationContext } from "@openfeature/web-sdk";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { memo, Profiler } from "react";
import type { ProfilerOnRenderCallback } from "react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useNavigate,
} from "react-router";
import type { NavigateFunction } from "react-router";

import FlagProvider from "#framework/runtime/flag-provider.tsx";
import { useBooleanFlagValue } from "#framework/runtime/flags";

export const commits = vi.fn<ProfilerOnRenderCallback>();

export const targetAdmins = (context: EvaluationContext) =>
  context.role === "admin" ? "on" : "off";

export const provider = new InMemoryProvider({
  feature: {
    contextEvaluator: targetAdmins,
    defaultVariant: "off",
    disabled: false,
    variants: { off: false, on: true },
  },
});

export const serve = async (mode: "admins" | "everyone" | "nobody") => {
  await provider.putConfiguration({
    feature: {
      contextEvaluator: mode === "admins" ? targetAdmins : undefined,
      defaultVariant: mode === "everyone" ? "on" : "off",
      disabled: false,
      variants: { off: false, on: true },
    },
  });
};

export const RenderReader = () => {
  const enabled = useBooleanFlagValue("feature", false);

  return (
    <Profiler id="reader" onRender={commits}>
      <li>
        {Boolean(enabled) && <button type="button">Feature action</button>}
      </li>
    </Profiler>
  );
};

export const Reader = memo(RenderReader);

export const Details = () => {
  const { reason } = useBooleanFlagDetails("feature", false);

  return <output aria-label="Flag reason">{reason}</output>;
};

export const open = (navigate: NavigateFunction) => {
  void navigate("/details");
};

export const Parent = () => {
  const navigate = useNavigate();
  const onOpen = open.bind(undefined, navigate);

  return (
    <>
      <button onClick={onOpen} type="button">
        Open dialog
      </button>
      <ul aria-label="Items">
        <Reader />
      </ul>
      <Details />
      <Outlet />
    </>
  );
};

export const show = async () => {
  await OpenFeature.setProviderAndWait(provider);
  await serve("admins");
  await OpenFeature.setContext({ role: "user", targetingKey: "3" });

  const router = createMemoryRouter([
    {
      children: [
        {
          children: [
            {
              element: <dialog open>Details</dialog>,
              path: "details",
            },
          ],
          element: <Parent />,
          path: "/",
        },
      ],
      element: (
        <FlagProvider>
          <Outlet />
        </FlagProvider>
      ),
    },
  ]);

  render(<RouterProvider router={router} />);
  await screen.findByRole("list", { name: "Items" });
  await act(async () => undefined);
  commits.mockClear();

  return router;
};

export const reset = async () => {
  cleanup();
  await serve("admins");
};

afterEach(reset);

test("a flag configuration change that keeps the same boolean value commits no reader", async () => {
  const router = await show();

  try {
    expect(screen.getByLabelText("Flag reason").textContent).toBe(
      "TARGETING_MATCH",
    );
    await act(async () => serve("nobody"));
    expect(screen.getByLabelText("Flag reason").textContent).toBe("STATIC");
    expect(commits).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Feature action" })).toBeNull();
    await act(async () => serve("everyone"));
    expect(commits).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Feature action" })).toBeTruthy();
  } finally {
    router.dispose();
  }
});

test("navigating to a child route under FlagProvider commits no memoized flag reader", async () => {
  const router = await show();

  try {
    fireEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    await screen.findByRole("dialog");
    expect(commits).not.toHaveBeenCalled();
  } finally {
    router.dispose();
  }
});
