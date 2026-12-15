// Routes are the component folders immediately below a component's `routes/` directory.
import { readdirSync } from "node:fs";
import path from "node:path";

import folders from "./folders.cjs";
import type { ScannedRoute } from "./types.ts";

export const { componentPath, findLayer, isComponentFolder, isDirectory } =
  folders;

export const { isSplitRoute } = folders;

export function scanRoutes(root: string) {
  const components: string[] = [];

  const visit = (dir: string) => {
    if (!isDirectory(dir)) return;

    for (const entry of readdirSync(dir).sort()) {
      const child = path.join(dir, entry);

      if (!isDirectory(child) || entry.startsWith(".")) continue;

      if (isComponentFolder(root, child)) components.push(child);
      visit(child);
    }
  };

  visit(path.join(root, "components"));

  const owners = components.filter(hasRoutes);

  const nested = new Set();
  const routes: ScannedRoute[] = [];

  const childrenOf = (owner: string) => {
    const dir = path.join(owner, "routes");

    if (!isDirectory(dir)) return;
    const siblings = new Set();

    for (const name of readdirSync(dir).sort()) {
      const child = path.join(dir, name);

      if (!isDirectory(child) || name.startsWith(".")) continue;

      if (!/^(?:[A-Za-z0-9_-]+|:[A-Za-z_]\w*|\*)$/.test(name))
        throw new Error(
          `${child}: route folders must be one path segment, a named parameter or *`,
        );

      if (!isComponentFolder(root, child))
        throw new Error(`${child}: each child of routes/ needs render.tsx`);

      if (name === "index" && isDirectory(path.join(child, "routes")))
        throw new Error(`${child}: an index route cannot have child routes`);
      const signature = name.startsWith(":") ? ":" : name;

      if (siblings.has(signature))
        throw new Error(`${child}: ambiguous sibling route ${name}`);
      siblings.add(signature);
      routes.push({ folder: child, name, owner });
      nested.add(child);
      childrenOf(child);
    }
  };

  for (const owner of owners) if (!nested.has(owner)) childrenOf(owner);

  return routes.map(describeRoute.bind(undefined, root));
}

export function hasRoutes(directory: string) {
  return isDirectory(path.join(directory, "routes"));
}

export function describeRoute(
  root: string,
  { folder, name, owner }: ScannedRoute,
) {
  return {
    folder: componentPath(root, folder),
    name,
    owner: componentPath(root, owner),
  };
}
