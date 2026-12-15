import type { KnipConfig } from "knip";
import path from "node:path";

import folders from "#framework/shared/folders.cjs";

export const relativize = (file: string) =>
  folders.posix(path.relative(process.cwd(), file));

export const discover = (directory: string) => [
  ...[...folders.LAYER_NAMES, "mocks", "style", "types"].flatMap(
    discoverLayer.bind(undefined, directory),
  ),
  ...folders.listSkins(directory).flatMap(discoverSkin),
  ...folders.listRenderSkins(directory).flatMap(discoverSkin),
  ...folders.listForms(directory).flatMap(discoverForm),
];

export const discoverLayer = (directory: string, name: string) => {
  const file = folders.findLayer(directory, name);

  return file ? [relativize(file)] : [];
};

export const discoverSource = (names: string[], source: { index: string }) => [
  relativize(source.index),
  ...names.flatMap(discoverLayer.bind(undefined, path.dirname(source.index))),
];

export const discoverSkin = (
  skin: ReturnType<typeof folders.listSkins>[number],
) => (skin.file ? [relativize(skin.file)] : []);

export const discoverForm = (
  form: ReturnType<typeof folders.listForms>[number],
) => [relativize(form.defaults), relativize(form.schema)];

export const createKnipConfig = ({
  root = "src",
  entry = [],
}: { root?: string; entry?: string[] } = {}): KnipConfig => {
  const directory = path.resolve(root);
  return {
    entry: [
      ...entry,
      ...folders.listComponentFolders(directory).flatMap(discover),
      ...folders
        .listClients(directory)
        .flatMap(discoverSource.bind(undefined, ["mocks"])),
      ...folders
        .listServices(directory)
        .flatMap(discoverSource.bind(undefined, ["mocks", "writes"])),
    ],
    ignoreExportsUsedInFile: true,
  };
};

export default createKnipConfig();
