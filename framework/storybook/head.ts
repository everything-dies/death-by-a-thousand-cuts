export const DOCS_ISOLATION_STYLE = `<style id="storybook-docs-isolation">
html:has(.sbdocs-wrapper) {
  color-scheme: light !important;
  background: #fbf9f4 !important;
}
.sbdocs.sbdocs-wrapper {
  background: #fbf9f4 !important;
  color: #1b1a16 !important;
}
.sbdocs .docs-story {
  background: #f6f1e6;
}
.sbdocs .docs-story [class~="components/root"] {
  min-block-size: auto !important;
  background: var(--bg, var(--paper));
  color: var(--text, var(--ink));
}
.sbdocs .docs-story [class~="components/app"] {
  min-block-size: auto !important;
}
</style>`;

export const read = (document: string) => {
  const reset = document.match(
    /<style id="document-reset">[\s\S]*?<\/style>/,
  )?.[0];

  if (!reset) throw new Error("Expected the document reset in index.html");

  return reset;
};
