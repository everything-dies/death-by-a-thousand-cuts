import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { TRACKER, transformImages } from "./images.ts";

export const root = path.resolve("/project/src");
export const runtime = path.resolve("/project/framework/runtime/index.ts");

await test("wires trackImage onto JSX <img> elements without a ref", () => {
  const result = transformImages(
    root,
    runtime,
    'export default ({ src }) => <img alt="" src={src} />;\n',
    path.join(root, "components/card/render.tsx"),
  );

  assert.ok(result);
  assert.ok(
    result.code.includes(
      `import { trackImage as ${TRACKER} } from ${JSON.stringify(path.join(path.dirname(runtime), "image.ts"))}`,
    ),
  );
  assert.ok(result.code.includes(`<img ref={${TRACKER}} alt=""`));
});

await test("wires trackImage onto createElement('img', props) calls", () => {
  const result = transformImages(
    root,
    runtime,
    'import { createElement } from "react";\nexport const render = (src) => createElement("img", { alt: "", src });\n',
    path.join(root, "components/card/helpers/pictures.ts"),
  );

  assert.ok(result);
  assert.match(
    result.code,
    new RegExp(
      `createElement\\("img", \\{ ref: ${TRACKER}, alt: "", src \\}\\)`,
    ),
  );
});

await test("leaves <img> elements with an explicit ref untouched", () => {
  const result = transformImages(
    root,
    runtime,
    'export default ({ imageRef, src }) => <img alt="" ref={imageRef} src={src} />;\n',
    path.join(root, "components/card/render.tsx"),
  );

  assert.equal(result, null);
});

await test("skips test files and files outside root", () => {
  assert.equal(
    transformImages(
      root,
      runtime,
      'export const view = () => <img alt="" src="/a.png" />;\n',
      path.join(root, "components/card/render.test.tsx"),
    ),
    null,
  );

  assert.equal(
    transformImages(
      root,
      runtime,
      'export const view = () => <img alt="" src="/a.png" />;\n',
      path.resolve("/project/framework/runtime/probe.tsx"),
    ),
    null,
  );
});
