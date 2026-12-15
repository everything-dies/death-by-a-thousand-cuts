import { createMemoryRouter } from "react-router";

import {
  gateRouter,
  isSearchOnlyNoop,
  sameEntries,
  unwrapRouter,
} from "#framework/runtime/route";

export const Page = () => null;

export const recordLocation = (
  delivered: string[],
  state: { location: { pathname: string; search: string } },
) => {
  delivered.push(`${state.location.pathname}${state.location.search}`);
};

test("sameEntries treats omitted and undefined entries as equal", () => {
  expect(sameEntries({ a: undefined }, {})).toBe(true);
  expect(sameEntries({}, { a: undefined })).toBe(true);
  expect(sameEntries({ a: 1 }, { a: 1 })).toBe(true);
  expect(sameEntries({ a: 1 }, { a: 2 })).toBe(false);
});

test("gateRouter suppresses search-only notifications for routes that do not read search", async () => {
  const raw = createMemoryRouter(
    [
      {
        Component: Page,
        id: "components/app/routes/report",
        path: "/report",
      },
      {
        Component: Page,
        id: "components/app/routes/products",
        path: "/products",
      },
    ],
    { initialEntries: ["/report?source=baseline"] },
  );

  const searchRoutes = new Set(["components/app/routes/products"]);
  const gated = gateRouter(raw, searchRoutes);
  const delivered: string[] = [];

  const stop = gated.subscribe(recordLocation.bind(undefined, delivered));

  expect(unwrapRouter(gated)).toBe(raw);
  expect(unwrapRouter(raw)).toBe(raw);

  const previous = raw.state;
  await raw.navigate("/report");
  expect(isSearchOnlyNoop(previous, raw.state, searchRoutes)).toBe(true);
  expect(delivered).toEqual([]);
  expect(gated.state.location.search).toBe("?source=baseline");

  await raw.navigate("/products?q=lamp");
  expect(delivered).toEqual(["/products?q=lamp"]);
  expect(gated.state.location.search).toBe("?q=lamp");

  await raw.navigate("/products?q=chair");
  expect(delivered).toEqual(["/products?q=lamp", "/products?q=chair"]);

  stop();
  raw.dispose();
});
