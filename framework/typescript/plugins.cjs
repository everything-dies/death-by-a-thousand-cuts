const names = [
  "framework-typescript-plugin",
  "@everything-dies/death-by-a-thousand-cuts/typescript",
  "@everything-dies/dbatc/typescript",
  "@everything-dies/dba1000c/typescript",
];

/** @param {{ name: string }} plugin */
const isFrameworkPlugin = (plugin) => names.includes(plugin.name);

module.exports = { isFrameworkPlugin, names };
