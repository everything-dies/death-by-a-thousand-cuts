import type { JsonBodyType } from "msw";
import type { ReactNode } from "react";
import type { RouteObject } from "react-router";
import type { ESTree } from "vite";

import type { storiesOptionsSchema } from "./stories.ts";

export type Folder = {
  files: { layer: string; name: string }[];
  group?: FolderGroup;
  path: string;
  reads: {
    all: string[];
    byLayer: Record<string, string[]>;
    names: Record<string, string[]>;
  };
  sources: (() => Promise<{ default: string }>)[];
  title?: string;
};

export type FolderGroup = "Compositions" | "Pages" | "Primitives";

export type NetworkOptions = {
  emptyResponse?: (target: URL) => JsonBodyType | undefined;
  passthroughHosts?: readonly string[];
};

export type OverviewBrand = Pick<
  StoriesOptionsInput,
  "brand" | "designSystem" | "localeCount" | "palette" | "skinCount"
>;

export type OverviewFolder = {
  docsId: string;
  files: number;
  group: FolderGroup;
  layers: string[];
  path: string;
  reads: string[];
  skins: number;
  stories: number;
  storyId: string;
  title: string;
};

export type OverviewFilter =
  "all" | "async" | "Compositions" | "Pages" | "Primitives" | "state";

export type StoryChannel = {
  emit: (
    event: string,
    payload: { storyId: string; viewMode: "docs" | "story" },
  ) => void;
};

export type StoriesOptionsInput = typeof storiesOptionsSchema.Type;

export type StoriesOptions = OverviewBrand &
  Required<
    Omit<
      StoriesOptionsInput,
      "brand" | "designSystem" | "localeCount" | "palette" | "skinCount"
    >
  > & {
    docs: string;
    overview: string;
  };

export type StoryFile = { file: string; layer: string; name: string };

export type StoryProperty = Extract<
  ESTree.ObjectExpression["properties"][number],
  { type: "Property" }
>;

/** Each state's dotted path names the context it adds to the chart's initial context. */
export type StateExamples<Context> = Readonly<
  Record<string, { readonly context?: Partial<Context> }>
>;

export type Entry = {
  id: string;
  tags: string[];
  title: string;
  type: string;
};

export type Element = {
  folder: string;
  parentDisplay?: string;
  position: string;
  state: Record<string, string>;
  tag: string;
  values: Record<string, string>;
};

export type Observation = {
  address: string;
  elements: Element[];
  error?: string;
};

export type Difference = {
  kind: "content" | "context" | "style";
  page: string;
  position: string;
  property: string;
  story: string;
};

export type StateStory = {
  context?: object;
  id: string;
  state: string;
};

export type Props = {
  children?: ReactNode;
  initialEntries: string[];
  routes: RouteObject[];
};
