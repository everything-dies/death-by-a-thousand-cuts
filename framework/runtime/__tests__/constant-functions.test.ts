// @vitest-environment node
import { transformComponentIdentity } from "#framework/plugin/index.ts";

test("inline callbacks stay ordinary React props on the named render component", () => {
  const source = `
export default ({ onOpen, rows, selected }) => (
  <List items={rows} onPress={() => onOpen(rows[0])}>
    {(row) => <Row selected={selected === row.id} onSelect={() => onOpen(row)} />}
  </List>
);`;

  const result = transformComponentIdentity(
    source,
    "/src/components/list/render.tsx",
    "components/list",
  );

  expect(result?.code).toContain("const Framework_components_list_render_ =");
  expect(result?.code).toContain("onPress={() => onOpen(rows[0])}");
  expect(result?.code).toContain("{(row) => <Row");
});
