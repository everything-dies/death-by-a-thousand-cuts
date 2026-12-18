export const DOCS_ISOLATION_STYLE = `<style id="storybook-docs-isolation">
html:has(.sbdocs-wrapper) {
  color-scheme: light dark;
  background: Canvas;
}
.sbdocs.sbdocs-wrapper {
  background: Canvas;
  color: CanvasText;
}
.sbdocs .docs-story {
  background: color-mix(in srgb, CanvasText 3%, Canvas);
}
.sbdocs .docs-story [class~="components/root"] {
  min-block-size: auto;
}
.sbdocs .docs-story [class~="components/app"] {
  min-block-size: auto;
}
</style>`;

const RESET_PATTERN = /<style\s+id="document-reset">[\s\S]*?<\/style>/u;

/** The app document's reset stylesheet when it has one, otherwise an empty string. */
export const read = (document: string) =>
  document.match(RESET_PATTERN)?.[0] ?? "";
