// @vitest-environment node
import { enhanceHandlers } from "#framework/plugin/index.ts";

test("a handlers file gains, where it is, the function its render calls with the current render props", () => {
  const source = `
export const save = ({ services, form }) => () => services.products.save(form.payload());
export const cancel = ({ state }) => () => state.send({ type: 'cancel' });
export type Props = { title: string };
`;

  const { code } = enhanceHandlers(
    source,
    "/src/components/editor/handlers.ts",
  );

  expect(code.startsWith(source)).toBe(true);
  expect(code).toContain(
    "export function useCreateHandlers(given, shownFailures = [])",
  );
  expect(code).toContain(
    'useFrameworkHandler(save(injected_save), false, inline_save, undefined, "save")',
  );
  expect(code).toContain('"cancel": handler_cancel');
  expect(code).toContain('"save": pending_save');
  expect(code).toContain('"save": failed_save');
  expect(code).toContain('shownFailures.includes("save")');
  expect(code).toContain("useHandler as useFrameworkHandler");
  expect(code).not.toContain("useCallback");
  expect(code).not.toContain("useMemo");
});

test("only named constants become event handlers; defaults, types and export lists are ignored", () => {
  const { code } = enhanceHandlers(
    `export default () => ({});
export type State = { open: boolean };
export const open = () => () => {};
const shut = () => () => {};
export { shut as close };`,
    "/src/components/dialog/handlers.ts",
  );

  expect(code).toContain(
    'useFrameworkHandler(open(injected_open), false, inline_open, undefined, "open")',
  );
  expect(code).not.toContain('"close": shut(given)');
  expect(code).not.toContain('"default"');
  expect(code).not.toContain('"State"');
});

test("a handler named as the framework's own is refused by name", () => {
  expect(() =>
    enhanceHandlers(
      `export const given = () => () => {};`,
      "/src/components/dialog/handlers.ts",
    ),
  ).toThrow(/given is the framework's name/);
});

import { handles } from "#framework/plugin/services.ts";

test("XState recovery owns only operations whose invocations all handle refusal", () => {
  expect(
    handles(
      'export default ({ async: { save: persist } }) => ({ saving: { invoke: { src: persist, onError: "failed" } } });',
      "state.ts",
      "save",
    ),
  ).toBe(true);
  expect(
    handles(
      "export default ({ async: { save } }) => ({ saving: { invoke: { src: save } } });",
      "state.ts",
      "save",
    ),
  ).toBe(false);
  expect(
    handles(
      'export default ({ async: { save } }) => ({ first: { invoke: { src: save, onError: "failed" } }, second: { invoke: { src: save } } });',
      "state.ts",
      "save",
    ),
  ).toBe(false);
});
