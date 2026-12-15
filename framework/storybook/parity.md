# Story and page parity

`npm run parity` builds the production app and workshop, then compares them in Chromium, Firefox, and WebKit.
Set `FRAMEWORK_STORIES_CONFIG` to the consumer’s stories configuration module before running the check.
Use `npm run parity -- --project chromium` for one engine.
The check supports the existing `CHROMIUM`, `FIREFOX`, and `WEBKIT` executable variables.
It uses Vite preview on ports 5182 and 6007.

Each engine writes `parity.json` in its Playwright test output directory and attaches it to the result.
The report lists each source folder, its page and canonical story, and every changed property with both values.
Page observations also contain all measured values and navigation errors.
Style differences, missing canonical stories, and navigation errors fail the check.
A story that omits its folder also fails when the folder appears on a page.
Folders absent from all default pages receive the status `not on a page`.

The check visits discovered routes with default data, without interactions, authentication, or query overrides.
Dynamic parameters use fixture key `1` by default.
A component's `mocks.ts` can export `addresses` to choose an address for a story variation.
Pages use their production data sources. Stories use their existing workshop handlers.
Both use a 1280 by 900 viewport and the light color scheme.
The check waits for the framework's idle signal and loaded fonts.
It compares the first root with the exact folder class and its rendered descendants, including hidden elements.
The check stops at other component folder classes, so each folder owns its observations.
Each element receives its position in that root's element tree, such as `0.1.0`.
The comparison reports mismatched tags and positions as content differences.
Matching elements with different ARIA state or `data-*` attributes report a content difference.
Matching elements in the same state report changed computed properties.
Root margins and equivalent blockified root displays are context differences.
Display comparison uses the page parent's flex or grid layout and the CSS Display Level 3 blockification rules.
Content and context differences remain in the report without failing the check.
Repeated instances use the first root group. The render source supplies the ordered root outline, including fragments with repeated element names.
Components without a DOM root or folder class retain the status `not on a page`.

No ancestor scopes are added to stories. Stages supply meaningful markup, such as Stock Figure's `dl`.
The check measures DOM elements, including markup returned by library primitives.
Children without a folder class cannot form a measurement boundary.

Run browser checks with `npm run parity`.
