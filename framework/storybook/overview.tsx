// Auto-generated Workshop Overview page: live searchable directory of every discovered
// component folder, its layers, reactive dependencies, stories, and docs.

import { DocsContext, Unstyled } from "@storybook/addon-docs/blocks";
import { useContext, useState } from "react";
import type { ChangeEvent, CSSProperties, MouseEvent } from "react";

import { paletteStyle, token } from "./palette.ts";
import { displayTitle, humanizeSegment } from "./titles.ts";
import type {
  OverviewBrand,
  OverviewFilter,
  OverviewFolder,
  StoryChannel,
} from "./types.ts";

export const SELECT_STORY = "selectStory";

export const LAYER_LABELS = new Map(
  Object.entries({
    async: "async",
    error: "error",
    handlers: "handlers",
    i18n: "i18n",
    mocks: "mocks",
    placeholder: "placeholder",
    stage: "stage",
    state: "statechart",
  }),
);

export const PAGE_STYLE: CSSProperties = {
  backgroundColor: token("surface"),
  color: token("ink"),
  fontFamily: token("fontBase"),
  margin: "0 auto",
  maxWidth: "1120px",
  padding: "8px 4px 56px",
};

export const EYEBROW_STYLE: CSSProperties = {
  color: token("accent"),
  fontFamily: token("fontCode"),
  fontSize: "11px",
  fontWeight: 600,
  letterSpacing: "0.1em",
  margin: "0 0 8px",
  textTransform: "uppercase",
};

export const HEADING_STYLE: CSSProperties = {
  fontSize: "34px",
  fontWeight: 700,
  letterSpacing: "-0.025em",
  lineHeight: 1.15,
  margin: "0 0 10px",
};

export const LEAD_STYLE: CSSProperties = {
  color: token("inkMuted"),
  fontSize: "15px",
  lineHeight: 1.55,
  margin: "0 0 24px",
  maxWidth: "68ch",
};

export const STATS_GRID_STYLE: CSSProperties = {
  borderBottom: `1px solid ${token("ink")}`,
  borderTop: `1px solid ${token("ink")}`,
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
  marginBottom: "24px",
};

export const STAT_CELL_STYLE: CSSProperties = {
  borderRight: `1px solid ${token("line")}`,
  padding: "14px 16px",
};

export const STAT_VALUE_STYLE: CSSProperties = {
  fontSize: "24px",
  fontVariantNumeric: "tabular-nums",
  fontWeight: 700,
  letterSpacing: "-0.02em",
  lineHeight: 1.1,
};

export const STAT_LABEL_STYLE: CSSProperties = {
  color: token("inkMuted"),
  fontFamily: token("fontCode"),
  fontSize: "11px",
  letterSpacing: "0.06em",
  marginTop: "4px",
  textTransform: "uppercase",
};

export const GUIDE_GRID_STYLE: CSSProperties = {
  backgroundColor: token("surfaceAlt"),
  border: `1px solid ${token("line")}`,
  display: "grid",
  gap: "16px",
  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
  marginBottom: "28px",
  padding: "16px 18px",
};

export const GUIDE_TITLE_STYLE: CSSProperties = {
  fontSize: "13px",
  fontWeight: 700,
  margin: "0 0 4px",
};

export const GUIDE_TEXT_STYLE: CSSProperties = {
  color: token("inkMuted"),
  fontSize: "13px",
  lineHeight: 1.45,
  margin: 0,
};

export const CONTROLS_ROW_STYLE: CSSProperties = {
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: "12px",
  justifyContent: "space-between",
  marginBottom: "20px",
};

export const FILTER_BAR_STYLE: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "6px",
};

export const SEARCH_INPUT_STYLE: CSSProperties = {
  backgroundColor: token("raised"),
  border: `1px solid ${token("ink")}`,
  borderRadius: "2px",
  color: token("ink"),
  fontFamily: "inherit",
  fontSize: "13px",
  minWidth: "280px",
  padding: "8px 12px",
};

export const FILTER_BUTTON_STYLE: CSSProperties = {
  backgroundColor: token("surfaceAlt"),
  border: `1px solid ${token("line")}`,
  borderRadius: "2px",
  color: token("ink"),
  cursor: "pointer",
  fontFamily: token("fontCode"),
  fontSize: "12px",
  padding: "6px 10px",
};

export const FILTER_ACTIVE_STYLE: CSSProperties = {
  ...FILTER_BUTTON_STYLE,
  backgroundColor: token("ink"),
  borderColor: token("ink"),
  color: token("surface"),
};

export const GRID_STYLE: CSSProperties = {
  display: "grid",
  gap: "12px",
  gridTemplateColumns: "repeat(auto-fill, minmax(310px, 1fr))",
};

export const CARD_STYLE: CSSProperties = {
  backgroundColor: token("raised"),
  border: `1px solid ${token("line")}`,
  borderRadius: "2px",
  display: "flex",
  flexDirection: "column",
  gap: "10px",
  justifyContent: "space-between",
  padding: "14px 16px",
};

export const CARD_HEADER_STYLE: CSSProperties = {
  alignItems: "baseline",
  display: "flex",
  gap: "8px",
  justifyContent: "space-between",
};

export const CARD_TITLE_STYLE: CSSProperties = {
  fontSize: "15px",
  fontWeight: 700,
  letterSpacing: "-0.01em",
  margin: 0,
};

export const CARD_SUB_STYLE: CSSProperties = {
  color: token("inkMuted"),
  fontFamily: token("fontCode"),
  fontSize: "11px",
  margin: "2px 0 0",
  overflowWrap: "anywhere",
};

export const COUNT_TAG_STYLE: CSSProperties = {
  backgroundColor: token("surfaceAlt"),
  border: `1px solid ${token("line")}`,
  borderRadius: "2px",
  color: token("inkMuted"),
  flexShrink: 0,
  fontFamily: token("fontCode"),
  fontSize: "11px",
  padding: "2px 6px",
};

export const PILL_ROW_STYLE: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "5px",
};

export const PILL_STYLE: CSSProperties = {
  backgroundColor: token("surfaceStage"),
  borderRadius: "2px",
  color: token("inkSoft"),
  fontFamily: token("fontCode"),
  fontSize: "11px",
  padding: "2px 6px",
};

export const STATE_PILL_STYLE: CSSProperties = {
  ...PILL_STYLE,
  backgroundColor: token("accentSurface"),
  color: token("accentInk"),
};

export const CARD_FOOTER_STYLE: CSSProperties = {
  borderTop: `1px solid ${token("surfaceAlt")}`,
  display: "flex",
  gap: "12px",
  paddingTop: "10px",
};

export const PRIMARY_LINK_STYLE: CSSProperties = {
  color: token("ink"),
  fontSize: "13px",
  fontWeight: 600,
  textDecoration: "underline",
  textUnderlineOffset: "3px",
};

export const SECONDARY_LINK_STYLE: CSSProperties = {
  color: token("inkMuted"),
  fontSize: "13px",
  textDecoration: "underline",
  textUnderlineOffset: "3px",
};

export const EMPTY_STYLE: CSSProperties = {
  backgroundColor: token("surfaceAlt"),
  border: `1px solid ${token("line")}`,
  color: token("inkMuted"),
  fontSize: "14px",
  padding: "24px",
  textAlign: "center",
};

export const countStories = (total: number, folder: OverviewFolder) =>
  total + folder.stories;

export const hasLayer = (layer: string, folder: OverviewFolder) =>
  folder.layers.includes(layer);

export const inGroup = (
  group: OverviewFolder["group"],
  folder: OverviewFolder,
) => folder.group === group;

export const matchesFilter = (
  filter: OverviewFilter,
  query: string,
  folder: OverviewFolder,
) => {
  if (filter === "Pages" && folder.group !== "Pages") return false;

  if (filter === "Compositions" && folder.group !== "Compositions")
    return false;

  if (filter === "Primitives" && folder.group !== "Primitives") return false;

  if (filter === "state" && !folder.layers.includes("state")) return false;

  if (filter === "async" && !folder.layers.includes("async")) return false;

  const needle = query.trim().toLowerCase();

  if (!needle) return true;

  const haystack = [
    displayTitle(folder.title),
    folder.path,
    ...folder.layers,
    ...folder.reads,
  ]
    .join(" ")
    .toLowerCase();

  return haystack.includes(needle);
};

export const visibleLayer = (layer: string) => LAYER_LABELS.has(layer);

export const renderLayerPill = (layer: string) => (
  <span key={layer} style={layer === "state" ? STATE_PILL_STYLE : PILL_STYLE}>
    {LAYER_LABELS.get(layer) ?? layer}
  </span>
);

export const handleSearchChange = (
  setQuery: (value: string) => void,
  event: ChangeEvent<HTMLInputElement>,
) => {
  setQuery(event.target.value);
};

export const selectStory = (
  channel: StoryChannel | undefined,
  storyId: string,
  viewMode: "docs" | "story",
  event: MouseEvent<HTMLAnchorElement>,
) => {
  if (
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    event.button !== 0 ||
    !channel
  )
    return;

  event.preventDefault();
  channel.emit(SELECT_STORY, { storyId, viewMode });
};

export const renderFilterButton = (
  active: OverviewFilter,
  setFilter: (next: OverviewFilter) => void,
  item: { count: number; id: OverviewFilter; label: string },
) => (
  <button
    aria-pressed={active === item.id}
    key={item.id}
    onClick={setFilter.bind(undefined, item.id)}
    style={active === item.id ? FILTER_ACTIVE_STYLE : FILTER_BUTTON_STYLE}
    type="button"
  >
    {item.label} ({item.count})
  </button>
);

export const renderFolderCard = (
  channel: StoryChannel | undefined,
  folder: OverviewFolder,
) => {
  const leaf = humanizeSegment(folder.title.split("/").at(-1));
  const layers = folder.layers.filter(visibleLayer);

  const pills =
    folder.skins > 0
      ? [...layers, `${folder.skins} ${folder.skins === 1 ? "skin" : "skins"}`]
      : layers;

  return (
    <article key={folder.path} style={CARD_STYLE}>
      <div>
        <div style={CARD_HEADER_STYLE}>
          <h3 style={CARD_TITLE_STYLE}>{leaf}</h3>
          <span style={COUNT_TAG_STYLE}>
            {folder.stories} {folder.stories === 1 ? "story" : "stories"}
          </span>
        </div>
        <p style={CARD_SUB_STYLE}>{displayTitle(folder.title)}</p>
        <p style={CARD_SUB_STYLE}>{folder.path}</p>
      </div>
      {!!pills.length && (
        <div style={PILL_ROW_STYLE}>{pills.map(renderLayerPill)}</div>
      )}
      <div style={CARD_FOOTER_STYLE}>
        <a
          href={`?path=/story/${encodeURIComponent(folder.storyId)}`}
          onClick={selectStory.bind(
            undefined,
            channel,
            folder.storyId,
            "story",
          )}
          style={PRIMARY_LINK_STYLE}
          target="_top"
        >
          Open story →
        </a>
        <a
          href={`?path=/docs/${encodeURIComponent(folder.docsId)}`}
          onClick={selectStory.bind(undefined, channel, folder.docsId, "docs")}
          style={SECONDARY_LINK_STYLE}
          target="_top"
        >
          Docs &amp; source
        </a>
      </div>
    </article>
  );
};

export const CREDIT_BAR_STYLE: CSSProperties = {
  borderTop: `1px solid ${token("line")}`,
  color: token("inkMuted"),
  fontSize: "12px",
  lineHeight: 1.5,
  marginTop: "36px",
  paddingTop: "16px",
};

export const CREDIT_LINK_STYLE: CSSProperties = {
  color: token("ink"),
  fontWeight: 600,
  textDecoration: "underline",
};

export function OverviewCatalog({
  brand = "Component Workshop",
  designSystem,
  folders,
  localeCount = 0,
  palette,
  skinCount = 0,
}: OverviewBrand & { folders: OverviewFolder[] }) {
  const docsContext = useContext(DocsContext);
  const [filter, setFilter] = useState<OverviewFilter>("all");
  const [query, setQuery] = useState("");

  const totalStories = folders.reduce(countStories, 0);

  const primitivesCount = folders.filter(
    inGroup.bind(undefined, "Primitives"),
  ).length;

  const compositionsCount = folders.filter(
    inGroup.bind(undefined, "Compositions"),
  ).length;

  const pagesCount = folders.filter(inGroup.bind(undefined, "Pages")).length;
  const stateCount = folders.filter(hasLayer.bind(undefined, "state")).length;
  const asyncCount = folders.filter(hasLayer.bind(undefined, "async")).length;

  const filters: { count: number; id: OverviewFilter; label: string }[] = [
    { count: folders.length, id: "all", label: "All" },
    ...(primitivesCount
      ? [
          {
            count: primitivesCount,
            id: "Primitives" as const,
            label: "Primitives",
          },
        ]
      : []),
    ...(compositionsCount
      ? [
          {
            count: compositionsCount,
            id: "Compositions" as const,
            label: "Compositions",
          },
        ]
      : []),
    ...(pagesCount
      ? [{ count: pagesCount, id: "Pages" as const, label: "Pages" }]
      : []),
    ...(stateCount
      ? [{ count: stateCount, id: "state" as const, label: "Statecharts" }]
      : []),
    ...(asyncCount
      ? [{ count: asyncCount, id: "async" as const, label: "Async" }]
      : []),
  ];

  const visible = folders.filter(matchesFilter.bind(undefined, filter, query));

  return (
    <Unstyled>
      <div style={{ ...PAGE_STYLE, ...paletteStyle(palette) }}>
        <p style={EYEBROW_STYLE}>{brand}</p>
        <h1 style={HEADING_STYLE}>Browse every component, live</h1>
        <p style={LEAD_STYLE}>
          Every folder under <code>src/components</code> is scanned, rendered
          with its own mocks and statechart states, and documented
          automatically. The catalogue follows a three-tier{" "}
          <strong>Primitives → Compositions → Pages</strong> taxonomy so
          designers and engineers share one map from atomic building blocks to
          full routes.
        </p>

        <div style={STATS_GRID_STYLE}>
          <div style={STAT_CELL_STYLE}>
            <div style={STAT_VALUE_STYLE}>{primitivesCount}</div>
            <div style={STAT_LABEL_STYLE}>Primitives</div>
          </div>
          <div style={STAT_CELL_STYLE}>
            <div style={STAT_VALUE_STYLE}>{compositionsCount}</div>
            <div style={STAT_LABEL_STYLE}>Compositions</div>
          </div>
          <div style={STAT_CELL_STYLE}>
            <div style={STAT_VALUE_STYLE}>{pagesCount}</div>
            <div style={STAT_LABEL_STYLE}>Pages</div>
          </div>
          <div style={STAT_CELL_STYLE}>
            <div style={STAT_VALUE_STYLE}>{totalStories}</div>
            <div style={STAT_LABEL_STYLE}>Auto-generated stories</div>
          </div>
          <div style={{ ...STAT_CELL_STYLE, borderRight: "none" }}>
            <div style={STAT_VALUE_STYLE}>
              {skinCount} · {localeCount}
            </div>
            <div style={STAT_LABEL_STYLE}>Skins · Locales</div>
          </div>
        </div>

        <div style={GUIDE_GRID_STYLE}>
          <div>
            <p style={GUIDE_TITLE_STYLE}>Primitives</p>
            <p style={GUIDE_TEXT_STYLE}>
              Irreducible, single-purpose UI building blocks with no nested{" "}
              <code>components/</code>, such as buttons, inputs, badges, rows,
              and alerts.
            </p>
          </div>
          <div>
            <p style={GUIDE_TITLE_STYLE}>Compositions</p>
            <p style={GUIDE_TEXT_STYLE}>
              Multi-primitive interactive patterns and shell assemblies such as
              forms, dialogs, sidebars, toolbars, and navigation chrome.
            </p>
          </div>
          <div>
            <p style={GUIDE_TITLE_STYLE}>Pages &amp; live toolbar</p>
            <p style={GUIDE_TEXT_STYLE}>
              Full route screens wired to the data router. Switch{" "}
              <strong>Skin</strong> and <strong>Language</strong> from the top
              toolbar, or open <strong>Controls</strong> and{" "}
              <strong>Accessibility</strong> below any story.
            </p>
          </div>
        </div>

        <div style={CONTROLS_ROW_STYLE}>
          {!!filters.length && (
            <nav aria-label="Filter component catalog" style={FILTER_BAR_STYLE}>
              {filters.map(
                renderFilterButton.bind(undefined, filter, setFilter),
              )}
            </nav>
          )}
          <input
            aria-label="Filter components"
            onChange={handleSearchChange.bind(undefined, setQuery)}
            placeholder="Search name, path, or layer…"
            style={SEARCH_INPUT_STYLE}
            type="search"
            value={query}
          />
        </div>

        {visible.length ? (
          <div style={GRID_STYLE}>
            {visible.map(renderFolderCard.bind(undefined, docsContext.channel))}
          </div>
        ) : (
          <div style={EMPTY_STYLE}>
            No component folders match <code>{query}</code>.
          </div>
        )}

        {designSystem && (
          <footer style={CREDIT_BAR_STYLE}>
            <a
              href={designSystem.url}
              rel="noreferrer"
              style={CREDIT_LINK_STYLE}
              target="_blank"
            >
              {designSystem.name}
            </a>{" "}
            mirrors the Primitives → Compositions → Pages taxonomy, adapted from{" "}
            <a
              href={designSystem.sourceUrl}
              rel="noreferrer"
              style={CREDIT_LINK_STYLE}
              target="_blank"
            >
              {designSystem.sourceName}
            </a>
            .
          </footer>
        )}
      </div>
    </Unstyled>
  );
}
