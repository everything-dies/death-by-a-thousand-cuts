import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTiatManifest, stampTiatMarkers } from "./tiat.ts";

const stamp = (code: string) => stampTiatMarkers(code, {
  folder: "components/products",
  forms: ["f"],
  handlers: ["onDelete"],
});

describe("static recorder markers", () => {
  it("marks intrinsic list roots and empty branches with string literals", () => {
    const result = stamp(`const view = <>{items.map(item => <li>{item.name}</li>)}{items.length === 0 ? <p>Empty</p> : null}{!items.length && <div>None</div>}</>`);
    assert.ok(result.code.includes('<li data-tiat-item="components/products:items">'));
    assert.ok(result.code.includes('<p data-tiat-empty="components/products:items">'));
    assert.ok(result.code.includes('<div data-tiat-empty="components/products:items">'));
    assert.deepEqual(result.lists["components/products:items"], { folder: "components/products", hasEmpty: true });
  });

  it("marks declared handlers and form fields, disambiguating repeated controls", () => {
    const result = stamp(`const view = <><button onClick={onDelete}/><button onClick={onDelete}/><input bind={f.query}/></>`);
    assert.ok(result.code.includes('data-flow-id="components/products:onDelete"'));
    assert.ok(result.code.includes('data-flow-id="components/products:onDelete:2"'));
    assert.ok(result.code.includes('data-flow-id="components/products:f.query"'));
    assert.deepEqual(result.targets["components/products:onDelete"], { folder: "components/products", kind: "action", handler: "onDelete" });
    assert.deepEqual(result.targets["components/products:f.query"], { folder: "components/products", kind: "field", form: "f", field: "query" });
  });

  it("skips custom roots, fragments, and existing attributes", () => {
    const result = stamp(`const view = <>{items.map(item => <ProductRow onClick={onDelete}/>)}{items.map(item => <><li /></>)}<button data-flow-id="existing" onClick={onDelete}/></>`);
    assert.ok(!result.code.includes("data-tiat-item"));
    assert.ok(!result.code.includes("components/products:onDelete"));
    assert.ok(result.code.includes('data-flow-id="existing"'));
    assert.deepEqual(result.targets, {});
  });
});

describe("recorder build artifacts", () => {
  it("creates stable fingerprints and declared routes from discovered markers", () => {
    const markers = stamp(`const view = <button onClick={onDelete}/>;`);
    const manifest = buildTiatManifest("build", undefined, { "components/orders": "/orders/:id" }, [markers]);
    const target = manifest.targets["components/products:onDelete"];
    assert.match(target?.fingerprint ?? "", /^[a-f0-9]{64}$/);
    assert.deepEqual({ schema: manifest.schema, app: manifest.app, buildId: manifest.buildId }, { schema: "tiat-manifest@1", app: "app", buildId: "build" });
    assert.deepEqual(manifest, buildTiatManifest("build", undefined, { "components/orders": "/orders/:id" }, [markers]));
    assert.deepEqual(manifest.routes["/orders/:id"], { folder: "components/orders" });
  });

  it("only emits a manifest and build meta when enabled", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { createFrameworkPlugin } = await import("./index.ts");
    const root = mkdtempSync(join(tmpdir(), "tiat-"));
    try {
      const disabled = createFrameworkPlugin({ root });
      const enabled = createFrameworkPlugin({ root, tiat: { buildId: "build-1", app: "shop" } });
      const disabledConfig = disabled.config({}, undefined);
      assert.equal(disabledConfig.define?.__DBATC_TIAT_BRIDGE__, "false");
      assert.deepEqual(disabled.transformIndexHtml(), []);
      const emitted: unknown[] = [];
      const context = { emitFile: (value: unknown) => { emitted.push(value); return "asset"; } };
      disabled.generateBundle.call(context as never);
      assert.equal(emitted.length, 0);
      assert.equal(enabled.config({}, undefined).define?.__DBATC_TIAT_BRIDGE__, "true");
      const tags = enabled.transformIndexHtml();
      assert.equal(tags.length, 1);
      assert.equal(tags[0]?.tag, "meta");
      assert.equal(tags[0]?.attrs?.name, "recorder-build");
      assert.equal(tags[0]?.attrs?.content, "build-1");
      enabled.generateBundle.call(context as never);
      assert.equal(emitted.length, 1);
      const asset = emitted[0] as { fileName: string; source: string };
      assert.equal(asset.fileName, "recorder-manifest.json");
      const { schema, buildId, app, targets, lists, routes } = JSON.parse(asset.source);
      assert.deepEqual({ schema, buildId, app, targets, lists, routes }, { schema: "tiat-manifest@1", buildId: "build-1", app: "shop", targets: {}, lists: {}, routes: {} });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("defaults app from the project package and generates a nonempty build ID", async () => {
    const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { createFrameworkPlugin } = await import("./index.ts");
    const cwd = mkdtempSync(join(tmpdir(), "tiat-"));
    try {
      const emit = () => {
        let source = "";
        createFrameworkPlugin({ cwd, root: cwd, tiat: { buildId: "" } }).generateBundle.call({ emitFile: (asset: { source: string }) => { source = asset.source; return "asset"; } } as never);
        return JSON.parse(source);
      };
      const fallback = emit();
      assert.equal(fallback.app, "app");
      assert.equal(typeof fallback.buildId, "string");
      writeFileSync(join(cwd, "package.json"), JSON.stringify({ name: "shop" }));
      const named = emit();
      assert.equal(named.app, "shop");
      assert.match(named.buildId, /^.+$/);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
});
