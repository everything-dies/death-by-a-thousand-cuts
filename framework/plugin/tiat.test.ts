import { describe, expect, it } from "vitest";
import { buildTiatManifest, stampTiatMarkers } from "./tiat.ts";

const stamp = (code: string) => stampTiatMarkers(code, {
  folder: "components/products",
  forms: ["f"],
  handlers: ["onDelete"],
});

describe("static recorder markers", () => {
  it("marks intrinsic list roots and empty branches with string literals", () => {
    const result = stamp(`const view = <>{items.map(item => <li>{item.name}</li>)}{items.length === 0 ? <p>Empty</p> : null}{!items.length && <div>None</div>}</>`);
    expect(result.code).toContain('<li data-tiat-item="components/products:items">');
    expect(result.code).toContain('<p data-tiat-empty="components/products:items">');
    expect(result.code).toContain('<div data-tiat-empty="components/products:items">');
    expect(result.lists["components/products:items"]).toEqual({ folder: "components/products", hasEmpty: true });
  });

  it("marks declared handlers and form fields, disambiguating repeated controls", () => {
    const result = stamp(`const view = <><button onClick={onDelete}/><button onClick={onDelete}/><input bind={f.query}/></>`);
    expect(result.code).toContain('data-flow-id="components/products:onDelete"');
    expect(result.code).toContain('data-flow-id="components/products:onDelete:2"');
    expect(result.code).toContain('data-flow-id="components/products:f.query"');
  });

  it("skips custom roots, fragments, and existing attributes", () => {
    const result = stamp(`const view = <>{items.map(item => <ProductRow onClick={onDelete}/>)}{items.map(item => <><li /></>)}<button data-flow-id="existing" onClick={onDelete}/></>`);
    expect(result.code).not.toContain("data-tiat-item");
    expect(result.code).not.toContain("components/products:onDelete");
    expect(result.code).toContain('data-flow-id="existing"');
    expect(result.targets).toEqual({});
  });
});

describe("recorder build artifacts", () => {
  it("creates stable fingerprints and declared routes from discovered markers", () => {
    const markers = stamp(`const view = <button onClick={onDelete}/>;`);
    const manifest = buildTiatManifest("build", undefined, { "components/orders": "/orders/:id" }, [markers]);
    const target = manifest.targets["components/products:onDelete"];
    expect(target?.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(manifest).toEqual(buildTiatManifest("build", undefined, { "components/orders": "/orders/:id" }, [markers]));
    expect(manifest.routes["/orders/:id"]).toEqual({ folder: "components/orders" });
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
      expect(disabledConfig.define?.__DBATC_TIAT_BRIDGE__).toBe("false");
      expect(disabled.transformIndexHtml()).toEqual([]);
      const emitted: unknown[] = [];
      const context = { emitFile: (value: unknown) => { emitted.push(value); return "asset"; } };
      disabled.generateBundle.call(context as never);
      expect(emitted).toEqual([]);
      expect(enabled.config({}, undefined).define?.__DBATC_TIAT_BRIDGE__).toBe("true");
      expect(enabled.transformIndexHtml()).toMatchObject([{ tag: "meta", attrs: { name: "recorder-build", content: "build-1" } }]);
      enabled.generateBundle.call(context as never);
      expect(emitted).toHaveLength(1);
      const asset = emitted[0] as { fileName: string; source: string };
      expect(asset.fileName).toBe("recorder-manifest.json");
      expect(JSON.parse(asset.source)).toMatchObject({ version: "tiat-manifest@1", buildId: "build-1", app: "shop", targets: {}, lists: {}, routes: {} });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
