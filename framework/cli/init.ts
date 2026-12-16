import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";

const defaultPackage = "@everything-dies/dbatc";
const packages = ["death-by-a-thousand-cuts", "dbatc", "dba1000c"];
const templateFiles = [
  "package.json",
  "tsconfig.json",
  "vite.config.ts",
  "index.html",
  "src/main.tsx",
  "src/components/root/render.tsx",
  "src/components/app/state.ts",
  "src/components/app/props.ts",
  "src/components/app/handlers.ts",
  "src/components/app/style.ts",
  "src/components/app/render.tsx",
  "src/components/app/state.test.ts",
] as const;
const help = `Usage: dbatc init <dir> [--force] [--name <name>] [--package <package>]

Scaffold a minimal counter app.

  --force              Write scaffold files into a non-empty directory
  --name <name>        Set the npm package name (defaults to the directory name)
  --package <package>  Choose dbatc (default), dba1000c, or death-by-a-thousand-cuts
  -h, --help           Show this help
`;

export const readTemplate = (root: string) => {
  const { version }: { version: string } = JSON.parse(
    readFileSync(
      path.join(root, "packages/death-by-a-thousand-cuts/package.json"),
      "utf8",
    ),
  );
  const files = Object.fromEntries(
    templateFiles.map((file) => [
      file,
      readFileSync(path.join(root, "examples/minimal", file), "utf8"),
    ]),
  ) as Record<(typeof templateFiles)[number], string>;
  return { files, version };
};

const template = (): ReturnType<typeof readTemplate> =>
  import.meta.filename.endsWith(".ts")
    ? readTemplate(path.resolve(import.meta.dirname, "../.."))
    : JSON.parse(
        readFileSync(new URL("./init-template.json", import.meta.url), "utf8"),
      );

const reserved = (name: string) =>
  name === "node_modules" || name === "favicon.ico" || isBuiltin(name);

const nameFrom = (directory: string) => {
  const name =
    path
      .basename(directory)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^[._-]+/, "")
      .slice(0, 214)
      .replace(/[._-]+$/, "") || "dbatc-app";
  return reserved(name) ? `${name}-app` : name;
};

const checkDestination = (directory: string, file: string) => {
  for (
    let folder = path.dirname(file);
    folder !== directory;
    folder = path.dirname(folder)
  ) {
    const entry = lstatSync(folder, { throwIfNoEntry: false });
    if (entry && !entry.isDirectory())
      throw Error(`Cannot write scaffold files inside "${folder}".`);
  }
  const entry = lstatSync(file, { throwIfNoEntry: false });
  if (entry && (!entry.isFile() || entry.nlink > 1))
    throw Error(`Cannot overwrite "${file}".`);
};

export const run = (args: string[], cwd = process.cwd()) => {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      args,
      options: {
        force: { type: "boolean" },
        help: { short: "h", type: "boolean" },
        name: { type: "string" },
        package: { type: "string" },
      },
    });
    if (values.help) return { code: 0, output: help.trimEnd() };
    const [target] = positionals;
    if (!target || positionals.length !== 1)
      return { code: 1, output: help.trimEnd() };

    const directory = path.resolve(cwd, target);
    const name = values.name ?? nameFrom(directory);
    if (
      !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) ||
      name.trim() !== name ||
      name.length > 214 ||
      reserved(name)
    )
      throw Error(`Invalid npm package name "${name}".`);

    const selected = (values.package ?? defaultPackage).replace(
      /^@everything-dies\//,
      "",
    );
    if (!packages.includes(selected))
      throw Error(
        `Unknown package "${values.package}". Choose ${packages.join(", ")}.`,
      );
    const dependency = `@everything-dies/${selected}`;

    const { files, version } = template();
    const manifest: { name: string; dependencies: Record<string, string> } =
      JSON.parse(files["package.json"]);
    delete manifest.dependencies[defaultPackage];
    manifest.dependencies = { [dependency]: version, ...manifest.dependencies };
    manifest.name = name;
    files["package.json"] = `${JSON.stringify(manifest, null, 2)}\n`;
    for (const file of ["tsconfig.json", "vite.config.ts"] as const)
      files[file] = files[file].replaceAll(defaultPackage, dependency);

    mkdirSync(directory, { recursive: true });
    if (!values.force && readdirSync(directory).length)
      throw Error(`"${directory}" is not empty. Pass --force to continue.`);
    const entries = Object.entries(files);
    if (values.force)
      for (const [file] of entries)
        checkDestination(directory, path.join(directory, file));

    for (const [file, contents] of entries) {
      const target = path.join(directory, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, contents, { flag: values.force ? "w" : "wx" });
    }

    return { code: 0, output: `Created ${name} in ${directory}.` };
  } catch (error) {
    return {
      code: 1,
      output: error instanceof Error ? error.message : String(error),
    };
  }
};

if (import.meta.main) {
  const { code, output } = run(process.argv.slice(2));
  (code ? process.stderr : process.stdout).write(`${output}\n`);
  process.exitCode = code;
}
