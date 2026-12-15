import { DocsContainer } from "@storybook/addon-docs/blocks";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { Channel } from "storybook/internal/channels";
import { DocsContext, StoryStore } from "storybook/preview-api";

import { FolderDocs } from "./docs.tsx";
import { OverviewCatalog } from "./overview.tsx";
import type { Folder, OverviewFolder } from "./types.ts";

export const importEmpty = async () => ({});

export const stop = async () => {};

export const renderEmpty = () => stop;

test("raw sources load when the folder docs mount and remain stable during that visit", async () => {
  const code = "export default () => <p>Source text</p>;";

  const load = vi.fn<Folder["sources"][number]>(() =>
    Promise.resolve({ default: code }),
  );

  const folder: Folder = {
    files: [{ layer: "render", name: "render.tsx" }],
    path: "components/example",
    reads: { all: [], byLayer: {}, names: {} },
    sources: [load],
  };

  const store = new StoryStore({ entries: {}, v: 5 }, importEmpty, {});
  const context = new DocsContext(new Channel({}), store, renderEmpty, []);
  expect(load).not.toHaveBeenCalled();

  const view = await act(async () =>
    render(
      <DocsContainer context={context}>
        <FolderDocs folder={folder} />
      </DocsContainer>,
    ),
  );

  await waitFor(() =>
    expect(view.container.querySelector("pre")?.textContent).toContain(
      "Source text",
    ),
  );
  expect(load).toHaveBeenCalledTimes(1);
  view.rerender(
    <DocsContainer context={context}>
      <FolderDocs folder={folder} />
    </DocsContainer>,
  );
  expect(load).toHaveBeenCalledTimes(1);

  const nextCode = "export default () => <p>Next source text</p>;";

  const loadNext = vi.fn<Folder["sources"][number]>(() =>
    Promise.resolve({ default: nextCode }),
  );

  const nextFolder: Folder = {
    files: [{ layer: "render", name: "render.tsx" }],
    path: "components/next",
    reads: { all: [], byLayer: {}, names: {} },
    sources: [loadNext],
  };

  await act(async () =>
    view.rerender(
      <DocsContainer context={context}>
        <FolderDocs folder={nextFolder} />
      </DocsContainer>,
    ),
  );
  await waitFor(() =>
    expect(view.container.querySelector("pre")?.textContent).toContain(
      "Next source text",
    ),
  );
  expect(loadNext).toHaveBeenCalledTimes(1);
  view.unmount();
});

test("overview catalog filters folders by group and search text and navigates via channel", async () => {
  const folders: OverviewFolder[] = [
    {
      docsId: "primitives-products-create-link--docs",
      files: 4,
      group: "Primitives",
      layers: ["render", "mocks", "style", "skin"],
      path: "components/app/routes/products/components/create-link",
      reads: ["settings/i18n/locale"],
      skins: 2,
      stories: 1,
      storyId: "primitives-products-create-link--typical",
      title: "Primitives/products/create-link",
    },
    {
      docsId: "compositions-palette--docs",
      files: 6,
      group: "Compositions",
      layers: ["render", "state", "mocks"],
      path: "components/app/components/palette",
      reads: [],
      skins: 2,
      stories: 4,
      storyId: "compositions-palette--typical",
      title: "Compositions/palette",
    },
  ];

  const channel = new Channel({});
  const emitted: unknown[] = [];

  channel.on("selectStory", (payload) => {
    emitted.push(payload);
  });

  const store = new StoryStore({ entries: {}, v: 5 }, importEmpty, {});
  const context = new DocsContext(channel, store, renderEmpty, []);

  const view = await act(async () =>
    render(
      <DocsContainer context={context}>
        <OverviewCatalog folders={folders} localeCount={2} skinCount={4} />
      </DocsContainer>,
    ),
  );

  expect(view.getByText("4 · 2")).toBeTruthy();
  expect(view.getByText("Create link")).toBeTruthy();
  expect(view.getByText("Palette")).toBeTruthy();

  fireEvent.click(view.getByRole("button", { name: "Statecharts (1)" }));
  expect(view.queryByText("Create link")).toBeNull();
  expect(view.getByText("Palette")).toBeTruthy();

  fireEvent.click(view.getByRole("button", { name: "All (2)" }));
  fireEvent.change(view.getByRole("searchbox", { name: "Filter components" }), {
    target: { value: "create-link" },
  });
  expect(view.getByText("Create link")).toBeTruthy();
  expect(view.queryByText("Palette")).toBeNull();

  fireEvent.click(view.getByRole("link", { name: "Open story →" }));
  expect(emitted).toEqual([
    {
      storyId: "primitives-products-create-link--typical",
      viewMode: "story",
    },
  ]);
  view.unmount();
});
