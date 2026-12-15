const assert = require("node:assert/strict");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { scanRoutes } = require("./routes.ts");

test("route folders become nested React Router declarations with opaque dynamic segments", () => {
  const root = mkdtempSync(path.join(tmpdir(), "framework-routes-"));

  const write = (file) => {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, "export default () => null;");
  };

  try {
    write("components/app/render.tsx");
    write("components/app/routes/*/render.tsx");
    write("components/app/routes/index/render.tsx");
    write("components/app/routes/products/render.tsx");
    write("components/app/routes/products/routes/create/render.tsx");
    write("components/app/routes/products/routes/:id/render.tsx");
    write("components/app/routes/products/routes/:id/routes/edit/render.tsx");
    write("components/app/routes/orders/render.tsx");

    const routes = scanRoutes(root);
    assert.deepEqual(
      routes
        .map(({ name }) => name)
        .sort((a, b) => (a < b ? -1 : Number(a > b))),
      ["*", ":id", "create", "edit", "index", "orders", "products"].sort(),
    );
    assert.equal(
      routes.find(({ name }) => name === ":id").owner,
      "components/app/routes/products",
    );
    assert.equal(
      routes.find(({ name }) => name === "edit").owner,
      "components/app/routes/products/routes/:id",
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("routes require component folders and reject ambiguous dynamic siblings", () => {
  const root = mkdtempSync(path.join(tmpdir(), "framework-routes-"));

  const write = (file) => {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, "export default () => null;");
  };

  try {
    write("components/app/render.tsx");
    mkdirSync(path.join(root, "components/app/routes/unfinished"), {
      recursive: true,
    });
    assert.throws(() => scanRoutes(root), /needs render\.tsx/);
    rmSync(path.join(root, "components/app/routes/unfinished"), {
      recursive: true,
    });
    write("components/app/routes/:id/render.tsx");
    write("components/app/routes/:slug/render.tsx");
    assert.throws(() => scanRoutes(root), /ambiguous sibling route/);
    rmSync(path.join(root, "components/app/routes/:slug"), {
      force: true,
      recursive: true,
    });
    write("components/app/routes/index/render.tsx");
    write("components/app/routes/index/routes/child/render.tsx");
    assert.throws(
      () => scanRoutes(root),
      /index route cannot have child routes/,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
