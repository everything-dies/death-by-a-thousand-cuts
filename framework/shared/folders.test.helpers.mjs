import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";

import { problems } from "./folders.cjs";

const root = realpathSync(
  mkdtempSync(path.join(os.tmpdir(), "framework-folders-")),
);

const write = (relative, text) => {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const about = (prefix) =>
  problems(root).filter((problem) => problem.file.startsWith(prefix));

before(() => {
  write(
    "components/clean/render.tsx",
    "export default ({ items }) => <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>;\n",
  );
  write(
    "components/named/render.tsx",
    "const View = () => <div />;\nexport default View;\n",
  );
  write(
    "components/alias/render.tsx",
    "import { Up, Down } from 'icons';\nexport default ({ open }) => {\n  const Icon = open ? Up : Down;\n  return <Icon />;\n};\n",
  );
  write(
    "components/second/render.tsx",
    "const Row = () => <tr />;\nexport default () => (\n  <table>\n    <Row />\n  </table>\n);\n",
  );
  write(
    "components/nested/render.tsx",
    "export default () => {\n  const Row = () => <tr />;\n  return <Row />;\n};\n",
  );
  write(
    "components/helper/render.tsx",
    "const cell = (value) => <td>{value}</td>;\nexport default () => <tr>{cell(1)}</tr>;\n",
  );
  write("components/cells.tsx", "export const Cell = () => <td />;\n");
  write(
    "components/folder/render/index.tsx",
    "export default () => <div />;\n",
  );
  write(
    "services/demo/index.tsx",
    "export const list = () => () => Promise.resolve(<div />);\n",
  );
  write("services/demo/types.ts", "export type Item = { id: string };\n");
});

after(() => rmSync(root, { force: true, recursive: true }));

export { about, root, write };
