import type { API_HashEntry } from "storybook/internal/types";

import { humanizeSegment, humanizeStoryName } from "./titles.ts";

export const render = (entry: API_HashEntry) => {
  if (entry.type === "docs")
    return entry.name === "Docs" ? "Docs" : humanizeSegment(entry.name);

  if (entry.type === "story") return humanizeStoryName(entry.name);

  if (entry.type === "root") return entry.name;

  return humanizeSegment(entry.name);
};
