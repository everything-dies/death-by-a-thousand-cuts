// A component folder's page in Storybook: what the folder holds, what the framework knows of each
// file (what its functions are given, and which sources the component follows because of it),
// its live stories, interactive controls, and tabbed source viewer. Story files describe the folder;
// this page requests its source text when it opens.

import {
  Controls,
  Primary,
  Source,
  Stories,
  Unstyled,
} from "@storybook/addon-docs/blocks";
import { Suspense, use, useState } from "react";
import type { CSSProperties } from "react";

import { JOBS } from "./constants.ts";
import { displayTitle, humanizeSegment, titleOf } from "./titles.ts";
import type { Folder } from "./types.ts";

export const DOC_HEADER_STYLE: CSSProperties = {
  borderBottom: "1px solid #1b1a16",
  marginBottom: "24px",
  paddingBottom: "18px",
};

export const DOC_EYEBROW_STYLE: CSSProperties = {
  color: "#ff5a00",
  fontFamily: '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace',
  fontSize: "11px",
  fontWeight: 600,
  letterSpacing: "0.08em",
  margin: "0 0 6px",
  textTransform: "uppercase",
};

export const DOC_TITLE_STYLE: CSSProperties = {
  color: "#1b1a16",
  fontFamily: '"Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif',
  fontSize: "30px",
  fontWeight: 700,
  letterSpacing: "-0.02em",
  lineHeight: 1.15,
  margin: "0 0 8px",
};

export const DOC_PATH_STYLE: CSSProperties = {
  color: "#5c574d",
  fontFamily: '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace',
  fontSize: "12px",
  margin: "0 0 14px",
};

export const DOC_SUMMARY_STYLE: CSSProperties = {
  color: "#3d3a33",
  fontFamily: '"Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif',
  fontSize: "14px",
  lineHeight: 1.5,
  margin: "0 0 12px",
};

export const READS_ROW_STYLE: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "6px",
};

export const READ_CHIP_STYLE: CSSProperties = {
  backgroundColor: "#f4efe4",
  border: "1px solid #d8d0c0",
  borderRadius: "2px",
  color: "#1b1a16",
  fontFamily: '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace',
  fontSize: "11px",
  padding: "3px 8px",
};

export const PURE_CHIP_STYLE: CSSProperties = {
  ...READ_CHIP_STYLE,
  backgroundColor: "#eaf4ec",
  borderColor: "#b8d9c0",
  color: "#176b2f",
};

export const SECTION_HEADING_STYLE: CSSProperties = {
  borderTop: "1px solid #d8d0c0",
  color: "#1b1a16",
  fontFamily: '"Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif',
  fontSize: "18px",
  fontWeight: 700,
  letterSpacing: "-0.01em",
  margin: "32px 0 12px",
  paddingTop: "18px",
};

export const TABLE_STYLE: CSSProperties = {
  borderCollapse: "collapse",
  fontFamily: '"Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif',
  fontSize: "13px",
  width: "100%",
};

export const TH_STYLE: CSSProperties = {
  borderBottom: "1px solid #1b1a16",
  color: "#5c574d",
  fontFamily: '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace',
  fontSize: "11px",
  fontWeight: 600,
  letterSpacing: "0.06em",
  padding: "8px 10px",
  textAlign: "left",
  textTransform: "uppercase",
};

export const TD_STYLE: CSSProperties = {
  borderBottom: "1px solid #e5dfd2",
  color: "#1b1a16",
  padding: "9px 10px",
  verticalAlign: "top",
};

export const LAYER_BADGE_STYLE: CSSProperties = {
  backgroundColor: "#f4efe4",
  borderRadius: "2px",
  color: "#4f4b42",
  fontFamily: '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace',
  fontSize: "11px",
  padding: "2px 6px",
  whiteSpace: "nowrap",
};

export const TAB_ROW_STYLE: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "6px",
  marginBottom: "12px",
};

export const TAB_BUTTON_STYLE: CSSProperties = {
  backgroundColor: "#f4efe4",
  border: "1px solid #d8d0c0",
  borderRadius: "2px",
  color: "#1b1a16",
  cursor: "pointer",
  fontFamily: '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace',
  fontSize: "12px",
  padding: "5px 10px",
};

export const TAB_ACTIVE_STYLE: CSSProperties = {
  ...TAB_BUTTON_STYLE,
  backgroundColor: "#1b1a16",
  borderColor: "#1b1a16",
  color: "#fbf9f4",
};

export const language = (name: string) =>
  name.endsWith(".json") ? "json" : "tsx";

export const list = (values: string[] | undefined) =>
  values?.length ? values.join(", ") : "—";

export const load = (source: Folder["sources"][number]) => source();

export const CACHE = new Map<
  Folder,
  Promise<Awaited<ReturnType<typeof load>>[]>
>();

export const read = (folder: Folder) => {
  const cached = CACHE.get(folder);

  if (cached) return cached;

  const pending = Promise.all(folder.sources.map(load));
  CACHE.set(folder, pending);

  return pending;
};

export const renderReadChip = (source: string) => (
  <span key={source} style={READ_CHIP_STYLE}>
    {source}
  </span>
);

export const renderSourceTab = (
  selected: number,
  setSelected: (index: number) => void,
  file: { layer: string; name: string },
  index: number,
) => (
  <button
    aria-pressed={selected === index}
    key={file.name}
    onClick={setSelected.bind(undefined, index)}
    style={selected === index ? TAB_ACTIVE_STYLE : TAB_BUTTON_STYLE}
    type="button"
  >
    {file.name}
  </button>
);

export const TAXONOMY_BADGE_STYLE: CSSProperties = {
  backgroundColor: "#1b1a16",
  borderRadius: "2px",
  color: "#fbf9f4",
  display: "inline-block",
  fontFamily: '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace',
  fontSize: "10px",
  fontWeight: 600,
  letterSpacing: "0.08em",
  marginRight: "8px",
  padding: "2px 6px",
  textTransform: "uppercase",
  verticalAlign: "middle",
};

export const ANATOMY_DETAILS_STYLE: CSSProperties = {
  borderTop: "1px solid #d8d0c0",
  marginTop: "32px",
  paddingTop: "16px",
};

export const ANATOMY_SUMMARY_STYLE: CSSProperties = {
  color: "#1b1a16",
  cursor: "pointer",
  fontFamily: '"Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif',
  fontSize: "16px",
  fontWeight: 700,
  letterSpacing: "-0.01em",
  listStylePosition: "outside",
  marginBottom: "14px",
};

export const TAXONOMY_LABEL = new Map([
  ["Compositions", "Composition"],
  ["Pages", "Page"],
  ["Primitives", "Primitive"],
]);

export function FolderDocs({ folder }: { folder: Folder }) {
  const sources = read(folder);
  const [selected, setSelected] = useState(0);

  const title = folder.title ?? titleOf(folder.path);
  const heading = humanizeSegment(title.split("/").at(-1)) ?? folder.path;
  const group = folder.group ?? title.split("/")[0];
  const badge = group ? TAXONOMY_LABEL.get(group) : undefined;
  const tabs = folder.files.length > 1 ? folder.files : [];

  return (
    <>
      <Unstyled>
        <header style={DOC_HEADER_STYLE}>
          <p style={DOC_EYEBROW_STYLE}>{displayTitle(title)}</p>
          <h1 style={DOC_TITLE_STYLE}>
            {badge && <span style={TAXONOMY_BADGE_STYLE}>{badge}</span>}
            {heading}
          </h1>
        </header>
      </Unstyled>

      <Primary />
      <Controls />
      <Stories includePrimary={false} title="States & variations" />

      <Unstyled>
        <details style={ANATOMY_DETAILS_STYLE}>
          <summary style={ANATOMY_SUMMARY_STYLE}>
            Implementation &amp; framework anatomy ({folder.files.length}{" "}
            {folder.files.length === 1 ? "file" : "files"})
          </summary>
          <p style={DOC_PATH_STYLE}>
            <code>src/{folder.path}</code>
          </p>
          <p style={DOC_SUMMARY_STYLE}>
            {folder.reads.all.length
              ? "Follows only the reactive sources listed below; changes anywhere else render nothing here."
              : "Follows no framework source directly."}
          </p>
          {folder.reads.all.length ? (
            <div style={READS_ROW_STYLE}>
              {folder.reads.all.map(renderReadChip)}
            </div>
          ) : (
            <div style={READS_ROW_STYLE}>
              <span style={PURE_CHIP_STYLE}>Pure — no reactive reads</span>
            </div>
          )}

          <h2 style={SECTION_HEADING_STYLE}>Folder anatomy</h2>
          <table style={TABLE_STYLE}>
            <thead>
              <tr>
                <th style={TH_STYLE}>File</th>
                <th style={TH_STYLE}>Layer</th>
                <th style={TH_STYLE}>Job</th>
                <th style={TH_STYLE}>Given</th>
                <th style={TH_STYLE}>Follows</th>
              </tr>
            </thead>
            {!!folder.files.length && (
              <tbody>
                {folder.files.map(renderFile.bind(undefined, folder))}
              </tbody>
            )}
          </table>

          <h2 style={SECTION_HEADING_STYLE}>Sources</h2>
          {!!tabs.length && (
            <nav aria-label="Source files" style={TAB_ROW_STYLE}>
              {tabs.map(renderSourceTab.bind(undefined, selected, setSelected))}
              <button
                aria-pressed={selected === -1}
                onClick={setSelected.bind(undefined, -1)}
                style={selected === -1 ? TAB_ACTIVE_STYLE : TAB_BUTTON_STYLE}
                type="button"
              >
                All files
              </button>
            </nav>
          )}
          <Suspense fallback={<p>Loading sources…</p>}>
            <ReadSources
              files={folder.files}
              selected={selected}
              sources={sources}
            />
          </Suspense>
        </details>
      </Unstyled>
    </>
  );
}

export function renderFile(
  folder: Folder,
  file: { layer: string; name: string },
) {
  return (
    <tr key={file.name}>
      <td style={TD_STYLE}>
        <code>{file.name}</code>
      </td>
      <td style={TD_STYLE}>
        <span style={LAYER_BADGE_STYLE}>{file.layer}</span>
      </td>
      <td style={TD_STYLE}>{JOBS.get(file.layer)}</td>
      <td style={TD_STYLE}>{list(folder.reads.names[file.layer])}</td>
      <td style={TD_STYLE}>{list(folder.reads.byLayer[file.layer])}</td>
    </tr>
  );
}

export function ReadSources({
  files,
  selected,
  sources,
}: {
  files: Folder["files"];
  selected: number;
  sources: ReturnType<typeof read>;
}) {
  const loaded = use(sources);

  if (selected >= 0) {
    const file = files[selected] ?? files[0];

    return file ? renderSource(loaded, file, selected) : null;
  }

  return files.length ? (
    <>{files.map(renderSource.bind(undefined, loaded))}</>
  ) : null;
}

export function renderSource(
  sources: Awaited<ReturnType<typeof read>>,
  file: { layer: string; name: string },
  index: number,
) {
  return (
    <section key={file.name}>
      <h3>
        <code>{file.name}</code>
      </h3>
      <Source code={sources[index]?.default} language={language(file.name)} />
    </section>
  );
}
