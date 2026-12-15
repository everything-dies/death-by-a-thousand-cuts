import { Linter, RuleTester } from "eslint";
import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { describe, it, test } from "node:test";
import { createIntl } from "react-intl";
import tseslint from "typescript-eslint";

import rule from "./destructure-layer-inputs.mjs";

RuleTester.describe = describe;

RuleTester.it = it;

export const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser },
});

export const refuse = ([
  code,
  messageId,
  filename = "/app/src/components/demo/render.tsx",
]) => ({ code, errors: [{ messageId }], filename, output: null });

export const fix = ([
  code,
  output,
  filename = "/app/src/components/demo/render.tsx",
]) => ({ code, errors: [{ messageId: "destructure" }], filename, output });

tester.run("destructure-layer-inputs", rule, {
  invalid: [
    ...[
      [
        "export default (props) => props.i18n.title;",
        "export default ({ i18n: { title } }) => title;",
      ],
      [
        "export default props => props.i18n.title;",
        "export default ({ i18n: { title } }) => title;",
      ],
      [
        "export default ({ i18n }) => i18n.title;",
        "export default ({ i18n: { title } }) => title;",
      ],
      [
        "export default ({ state: { context: { selected } } }) => selected.id;",
        "export default ({ state: { context: { selected: { id } } } }) => id;",
      ],
      [
        "export default ({ state: { context: { selected } } }) => selected.revised;",
        "export default ({ state: { context: { selected: { revised } } } }) => revised;",
      ],
      [
        "export default ({ async }) => async.save;",
        "export default ({ async: { save } }) => save;",
      ],
      [
        "export default ({ locale }) => locale.code;",
        "export default ({ locale: { code } }) => code;",
      ],
      [
        "export default ({ routes }) => routes.outlet;",
        "export default ({ routes: { outlet } }) => outlet;",
      ],
      [
        "export default ({ session }) => session.user.name;",
        "export default ({ session: { user: { name } } }) => name;",
      ],
      [
        "export default (props: Props) => props.i18n.title;",
        "export default ({ i18n: { title } }: Props) => title;",
      ],
      [
        "export default ({ i18n }: Props) => i18n.title;",
        "export default ({ i18n: { title } }: Props) => title;",
      ],
      [
        "export const choose = ({ context }) => context.selected;",
        "export const choose = ({ context: { selected } }) => selected;",
        "/app/src/components/demo/state/index.ts",
      ],
      [
        "export default ({ environment }) => environment.URL;",
        "export default ({ environment: { URL } }) => URL;",
        "/app/src/clients/rest/index.ts",
      ],
      [
        "const render = ({ i18n }) => i18n.title; export default render;",
        "const render = ({ i18n: { title } }) => title; export default render;",
      ],
      [
        "export default ({ i18n: { section } }) => section.title;",
        "export default ({ i18n: { section: { title } } }) => title;",
      ],
      [
        "export default ({ i18n }) => i18n.überschrift;",
        "export default ({ i18n: { überschrift } }) => überschrift;",
      ],
      [
        "export const choose = ({ event }) => event.id;",
        "export const choose = ({ event: { id } }) => id;",
        "/app/src/components/demo/state.ts",
      ],
      [
        "export const choose = ({ context: { selected } }) => selected.id;",
        "export const choose = ({ context: { selected: { id } } }) => id;",
        "/app/src/components/demo/state/index.ts",
      ],
      [
        "export default (({ i18n }) => i18n.title) satisfies Render;",
        "export default (({ i18n: { title } }) => title) satisfies Render;",
      ],
    ].map(fix),
    ...[
      [
        "export default ({ selected, i18n }) => [selected?.id, i18n.title];",
        "destructure",
      ],
      [
        "export default ({ i18n: messages }) => messages.title + messages.title;",
        "destructure",
      ],
      [
        "export default ({ services }) => services.exchangeRates.weekly();",
        "receiver",
      ],
      ["export default ({ i18n }) => () => i18n.title;", "destructure"],
      [
        "export const inspect = ({ state }) => () => state.send({ type: 'inspect' });",
        "destructure",
        "/app/src/components/demo/handlers.ts",
      ],
      [
        "export const watch = ({ services }) => () => services.quakes.recent();",
        "receiver",
        "/app/src/services/quakes/index.ts",
      ],
      ["export default ({ intl }) => intl.formatNumber(1);", "destructure"],
      ["export default (props) => props.title + props.count;", "destructure"],
      ["export default (props) => <p>{props.i18n.title}</p>;", "destructure"],
      [
        "export default ({ routes: { views } }) => <views.Title />;",
        "destructure",
      ],
      [
        "export default ({ i18n, title }) => [i18n.title, i18n.subtitle, title];",
        "destructure",
      ],
      [
        "export default ({ i18n }) => { const title = 'local'; return [i18n.title, i18n.subtitle]; };",
        "destructure",
      ],
      [
        "export default ({ i18n }) => (title) => [i18n.title, i18n.subtitle, title];",
        "destructure",
      ],
      [
        "export default ({ context: { title }, i18n }) => [title, i18n.title, i18n.subtitle];",
        "destructure",
      ],
      [
        "export default ({ i18n: messages, title }) => [messages.title, messages.subtitle, title];",
        "destructure",
      ],
      [
        "export default ({ i18n }) => [i18n.first.name, i18n.second.name, i18n.subtitle];",
        "destructure",
      ],
      [
        "export default ({ i18n, group }) => [i18n.group, i18n.group.title, group];",
        "destructure",
      ],
      [
        "export default ({ i18n, title }) => [(i18n as Messages).title, i18n.subtitle, title];",
        "destructure",
      ],
      [
        "export default ({ i18n, i18n: { title }, intl }) => [i18n.name, title, intl.name, intl.subtitle];",
        "destructure",
      ],
      [
        "export default (props, title) => [props.i18n.title, props.i18n.subtitle, title];",
        "destructure",
      ],
      [
        "export default (input) => [input.figures.length, input.figures.map(render), input.feed.get(id)];",
        "destructure",
      ],
      [
        "export const choose = ({ props }) => props.feed.get(id);",
        "destructure",
        "/app/src/components/demo/state.ts",
      ],
      [
        "export const choose = (input) => input.props.feed.get(id);",
        "destructure",
        "/app/src/components/demo/state/index.ts",
      ],
      ["export default (input) => 1;", "destructure"],
      [
        "const inspect = ({ state }) => () => state.send({}); export { inspect };",
        "destructure",
        "/app/src/components/demo/handlers/index.ts",
      ],
      [
        "export const watch = (input) => { return () => input.clients.transport; };",
        "destructure",
        "/app/src/services/demo/index.ts",
      ],
      ["export default ({ i18n }) => i18n.format<string>();", "destructure"],
      ["export default async ({ i18n }) => i18n.title;", "destructure"],
      [
        "export default ({ i18n }, other = consume()) => i18n.title;",
        "destructure",
      ],
      [
        "export default ({ i18n, other = consume() }) => i18n.title;",
        "destructure",
      ],
      ["export default ([i18n]) => i18n.title;", "destructure"],
    ].map(refuse),
    ...[
      ["export default (props) => consume(props);", "whole"],
      [
        "export default (props, figures) => props.figures.length + figures;",
        "destructure",
      ],
      ["export default ({ className, ...rest }) => consume(rest);", "rest"],
      ["export default ({ props: { ...rest } }) => consume(rest);", "rest"],
      ["export default ({ feed: { ...rest } }) => rest.get(id);", "rest"],
      [
        "export const choose = ({ props: { feed, ...rest } }) => feed.get(id);",
        "rest",
        "/app/src/components/demo/state.ts",
      ],
      ["export default ({ i18n }) => i18n[key];", "computed"],
      ["export default ({ i18n }) => i18n['title'];", "computed"],
      ["export default ({ i18n: { [key]: title } }) => title;", "computed"],
      [
        "export default ({ clients: { directory } }) => directory.get('EUR');",
        "receiver",
      ],
      [
        "export default ({ clients: { socket } }) => socket.send('hello');",
        "receiver",
      ],
      ["export default ({ i18n }) => { i18n.title = 'changed'; };", "write"],
      ["export default ({ i18n }) => [i18n.group, i18n.group.title];", "whole"],
      ["export default ({ i18n = {} }) => i18n.title;", "destructure"],
      [
        "export default ({ i18n }) => { const messages = i18n; return () => messages.title; };",
        "alias",
      ],
      [
        "export default ({ i18n }) => { const messages = i18n; const copy = messages; return copy.title; };",
        "alias",
      ],
      [
        "export default ({ i18n }) => { const { title } = i18n; return title; };",
        "alias",
      ],
      ["export default ({ i18n }) => i18n.title.toUpperCase();", "receiver"],
      [
        "export default ({ services }) => services.rates.weekly.call(null);",
        "receiver",
      ],
      ["export default ({ i18n }) => ++i18n.count;", "write"],
      ["export default ({ i18n }) => delete i18n.title;", "write"],
      [
        "export default ({ i18n }) => ({ title: i18n.title } = source);",
        "write",
      ],
      [
        "export default ({ i18n }) => { for (i18n.title of source) {} };",
        "write",
      ],
      [
        "export default ({ i18n }) => i18n /* keep this explanation */ .title;",
        "destructure",
      ],
      [
        "export default ({ state: { feed } }) => feed.getSnapshot();",
        "receiver",
        "/app/src/components/demo/state.ts",
      ],
      [
        "export const watch = ({ clients: { transport } }) => () => transport.send();",
        "receiver",
        "/app/src/services/socket/index.ts",
      ],
      ["export default ({ i18n }) => (i18n as Messages).title;", "assertion"],
      ["export default ({ i18n }) => i18n!.title;", "assertion"],
      [
        "export default ({ i18n }) => (i18n satisfies Messages).title;",
        "assertion",
      ],
    ].map(refuse),
    {
      code: "export default ({ i18n, intl }) => [i18n.name, i18n.title, intl.name, intl.subtitle];",
      errors: [{ messageId: "destructure" }, { messageId: "destructure" }],
      output: null,
    },
  ],
  valid: [
    "export default ({ places }) => places.get(code);",
    "export default ({ feed }) => feed.get(id);",
    "export default ({ selected }) => [selected?.id, selected.id];",
    "export default ({ feed, selected }) => feed.get(selected?.id);",
    "export default ({ feed, selected }) => feed[selected?.id];",
    "export default ({ feed }) => feed.getSnapshot();",
    "export default ({ feed }: { feed: { value: number; getSnapshot(): number } }) => feed.getSnapshot();",
    "export default ({ feed }) => feed.getSnapshot`tag`;",
    "export default ({ selected }) => delete selected?.id;",
    "export const receiver = { value: 1, getSnapshot() { return this.value; } }; export default ({ feed }: { feed: typeof receiver }) => feed.getSnapshot();",
    "export default ({ figures }) => !!figures.length && figures.map(render);",
    "export default ({ figures: items, rows, moves, locations, trades }) => [items.length, rows.map(render), moves.length, locations.length, trades.map(render)];",
    "export default ({ feed }) => useSyncExternalStore(feed.subscribe, feed.getSnapshot);",
    "export default ({ feed }) => { const { get } = feed; return get(id); };",
    "export default ({ selected }) => (selected as Selection).id;",
    {
      code: "export default ({ views }) => <views.Title />;",
      filename: "/app/src/components/demo/render.tsx",
    },
    {
      code: "export const choose = ({ props: { feed } }) => feed.get(id);",
      filename: "/app/src/components/demo/state.ts",
    },
    {
      code: "export const choose = ({ props: { feed: source } }) => source.get(id);",
      filename: "/app/src/components/demo/state/index.ts",
    },
    {
      code: "export const choose = ({ props: { feed: { get } } }) => get(id);",
      filename: "/app/src/components/demo/state.ts",
    },
    "export default () => null;",
    "export default ({ i18n }) => i18n?.title;",
    "export default ({ selected }) => selected?.id;",
    "export default ({ selected }) => selected?.revised;",
    "export default ({ places }) => places?.get(code);",
    "export default ({ feed }) => feed?.get(id);",
    "export default ({ selected }) => selected?.region.toLocaleLowerCase(locale);",
    "export default ({ selected }) => selected.region?.toLocaleLowerCase(locale);",
    "export default ({ selected }) => selected.region.toLocaleLowerCase?.(locale);",
    "export default ({ selected }) => selected?.origin?.time;",
    "export default ({ selected }) => selected.origin?.time;",
    "export default ({ selected }) => selected?.[key].id;",
    "export default ({ feed }) => feed.get(id)?.revised;",
    "export default ({ feed }) => feed?.get(id).revised;",
    "export default ({ feed }) => feed.get?.(id).revised;",
    "export default ({ selected }) => { const id = selected?.id; return id; };",
    "export default ({ context: { selected } }) => selected?.id;",
    "export default ({ context }) => context.selected?.id;",
    "export default ({ routes: { data: { places } } }) => places?.get(code);",
    "export default ({ routes }) => routes.data.places?.get(code);",
    {
      code: "export const readShown = ({ context: { selected } }) => selected?.id;",
      filename: "/app/src/components/demo/state.ts",
    },
    {
      code: "export const deadline = (signal) => signal?.aborted;",
      filename: "/app/src/services/quakes/index.ts",
    },
    "export default ({ count }) => { const amount = count; return amount; };",
    "const title = 'outer'; export default ({ i18n }) => i18n.title;",
    "export default ({ i18n }) => { const title = 'local'; return i18n.title; };",
    "export default ({ i18n, title }) => i18n.title + title;",
    "export default ({ context: { title }, i18n }) => i18n.title + title;",
    "export default ({ i18n }) => (title) => i18n.title + title;",
    "export default ({ i18n }) => { const format = (title) => title; return i18n.title + format('local'); };",
    "export default ({ i18n }) => [i18n.first.name, i18n.second.name];",
    "export default ({ first, second }) => [first.name, second.name];",
    "export default ({ i18n, i18n: { title }, intl, intl: { subtitle } }) => [i18n.name, title, intl.name, subtitle];",
    "export default ({ i18n }) => i18n.default;",
    {
      code: "export const retry = ({ feed }) => () => feed.retry();",
      filename: "/app/src/components/demo/handlers.ts",
    },
    "export default ({ i18n }) => i18n.title + title;",
    "export default ({ i18n: { title } }) => title;",
    "export default ({ feed: { getSnapshot } }) => getSnapshot();",
    "export default ({ i18n }) => { const format = (i18n) => i18n.title; return format; };",
    "export const helper = (input) => input.title; export default () => null;",
    {
      code: "export const deadline = (signal?: AbortSignal) => signal?.aborted;",
      filename: "/app/src/services/quakes/index.ts",
    },
    {
      code: "export const example = { props: { feed: { getSnapshot() { return this.value; }, value: 1 } } };",
      filename: "/app/src/components/demo/props.ts",
    },
  ],
});

export const ignore = () => undefined;

export const configuration = [
  {
    languageOptions: { parser: tseslint.parser },
    plugins: { framework: { rules: { destructure: rule } } },
    rules: { "framework/destructure": "error" },
  },
];

export const rewrite = (source) =>
  new Linter().verifyAndFix(source, configuration);

export const execute = async (source, input) => {
  const module = await import(
    `data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(source))}`
  );

  return module.default(input);
};

export const verifyGuards = async () => {
  for (const source of [
    'export default ({ state: { context } }) => context.ready ? context.detail.title : "idle";',
    'export default ({ state: { context } }) => { if (!context.ready) return "idle"; return context.detail.title; };',
    'export default ({ state: { context } }) => (context.ready && context.detail.title) || "idle";',
    'export default ({ state: { context } }: { state: { context: { ready: false } | { ready: true; detail: { title: string } } } }) => context.ready ? context.detail.title : "idle";',
  ]) {
    const result = rewrite(source);

    assert.equal(result.fixed, false);
    assert.equal(result.messages[0].messageId, "destructure");
    assert.equal(result.output, source);
    assert.equal(
      await execute(result.output, { state: { context: { ready: false } } }),
      "idle",
    );
    assert.equal(
      await execute(result.output, {
        state: { context: { detail: { title: "ready" }, ready: true } },
      }),
      "ready",
    );
  }
};

await test(
  "guarded reads retain their control flow and union type",
  verifyGuards,
);

export const readScale = () => 7;

export const readWeekly = function () {
  return this.scale();
};

export const verifyServices = async () => {
  const source = "export default ({ services }) => services.rates.weekly();";
  const result = rewrite(source);

  assert.equal(result.fixed, false);
  assert.equal(result.messages[0].messageId, "receiver");
  assert.equal(
    await execute(result.output, {
      services: { rates: { scale: readScale, weekly: readWeekly } },
    }),
    7,
  );
};

await test("service calls retain their receiver", verifyServices);

export const record = (reads) => reads.push("title");

export const verifyReads = async () => {
  for (const [source, count, fixed] of [
    ["export default ({ i18n }) => i18n.title;", 1, true],
    ["export default ({ i18n }) => [i18n.title, i18n.title];", 2, false],
    ["export default ({ i18n }) => () => i18n.title;", 0, false],
  ]) {
    const reads = [];

    const i18n = Object.defineProperty({}, "title", {
      get: record.bind(undefined, reads),
    });

    const result = rewrite(source);

    assert.equal(result.fixed, fixed);
    await execute(result.output, { i18n });
    assert.equal(reads.length, count);
  }
};

await test(
  "fixes preserve immediate, repeated and deferred reads",
  verifyReads,
);

export const verifyReceivers = () => {
  const intl = createIntl({ locale: "en-US", messages: {} });
  const { formatNumber, formatTime } = intl;

  assert.equal(formatNumber(1234), intl.formatNumber(1234));
  assert.equal(formatTime(0), intl.formatTime(0));
};

await test("intl formatters keep working without receivers", verifyReceivers);
