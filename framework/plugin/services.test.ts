import { Predicate } from "effect";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { createContext } from "react-router";

import diagnostics from "#framework/shared/diagnostics.cjs";
import folders from "#framework/shared/folders.cjs";

import { enhance as enhanceAcl } from "./acl.ts";
import { topLevelNames } from "./exports.ts";
import { rootOf } from "./fixture.ts";
import { enhanceHandlers } from "./index.ts";
import { prepareRead } from "./reads.ts";
import { transform as transformRoutes } from "./route-data.ts";
import {
  enhanceOperations,
  enhanceService,
  enhanceStatechart,
  operationsOf,
  readAsyncNames,
  readWrites,
  servicesNamed,
} from "./services.ts";
import { lint } from "./transformed.ts";

export const verifyAsyncKinds = () => {
  assert.deepEqual(
    readAsyncNames(
      `
    export const profile = () => async () => null;
    export const declared = () => (): Promise<string> => read();
    export const typed = (): (() => PromiseLike<string>) => read;
    export const permissions = () => person => person.role;
    export const unclear = () => () => read();
    export const watch = () => async function* () { yield 1; };
  `,
      "/app/src/services/auth/index.ts",
    ),
    ["profile", "declared", "typed"],
  );
};

await test(
  "only async functions and explicit promise return types prove an asynchronous operation",
  verifyAsyncKinds,
);

export const verifyOperationKeys = (context: TestContext) => {
  const root = rootOf(context, {
    "components/first/async.ts":
      "export default ({ services: { auth: { profile } } }) => profile();",
    "components/first/render.tsx": "export default () => null;",
    "services/auth/index.ts":
      "export const profile = () => async () => null; export const permissions = () => person => person;",
    "services/auth/writes.ts":
      'import { profile, signOut } from "./index"; export default () => [{ operation: signOut, reads: [{ operation: profile, reset: true }] }];',
  });

  const file = path.join(root, "services/auth/index.ts");
  const service = { index: file, segments: ["auth"] };

  const options = {
    root,
    runtime: path.join(root, "runtime/index.ts"),
    services: [service],
  };

  const read = prepareRead({
    ...options,
    className: "components/first",
    code: readFileSync(path.join(root, "components/first/async.ts"), "utf8"),
    file: path.join(root, "components/first/async.ts"),
  }).code;

  const acl = enhanceAcl(
    "export default ({ acl: { allowed } }) => allowed;",
    path.join(root, "components/other/acl.ts"),
    options.runtime,
    [service],
    root,
  ).code;

  const enhanced = enhanceService({
    ...options,
    code: readFileSync(file, "utf8"),
    file,
    service,
  }).code;

  assert.match(
    read,
    /frameworkReadOperation.bind\(undefined, \["framework","read","operation","services\/auth\/index.ts","profile"\]/,
  );
  assert.doesNotMatch(read, /"permissions": frameworkReadOperation/);
  assert.match(
    acl,
    /queryKey: \[\.\.\.\["framework","read","operation","services\/auth\/index.ts","profile"\], \[\]\]/,
  );
  assert.match(acl, /select: permissions/);
  assert.doesNotMatch(acl, /components\/first|useAccessRead/);
  assert.match(
    enhanced,
    /\[profile, \["components\/first"\], \["framework","read","operation","services\/auth\/index.ts","profile"\]\]/,
  );
};

await test(
  "reads, ACL and writes use the same operation key without an ACL folder dependency",
  verifyOperationKeys,
);

export const verifyNamespaceClash = (context: TestContext) => {
  const root = rootOf(context, {
    "components/owner/async.ts":
      "export default async ({ services: { billing: { invoices } } }) => invoices();",
    "components/owner/render.tsx": "export default () => null;",
    "components/owner/services/billing/invoices/index.ts":
      "export const list = (): (() => Promise<number>) => Promise.resolve.bind(Promise, 2);",
    "services/billing/index.ts":
      "export const invoices = (): (() => Promise<number>) => Promise.resolve.bind(Promise, 1);",
  });

  const issues = folders
    .listServices(root)
    .flatMap(collectServiceIssues.bind(undefined, root));

  assert.ok(issues.some(isServiceConflict));
};

export const collectServiceIssues = (
  root: string,
  { index }: { index: string },
) => diagnostics.read(index, readFileSync(index, "utf8"), root);

export const isServiceConflict = ({ source }: { source?: string }) =>
  source === "framework/service-conflict";

await test(
  "a local child service cannot replace an ancestor service operation",
  verifyNamespaceClash,
);

export const services = [
  { index: "/app/src/services/rates/index.ts", segments: ["rates"] },
  { index: "/app/src/services/trades/index.ts", segments: ["trades"] },
];

/** The services a layer's default export reaches through its injection. */
export const namedByLayer = (code: string) =>
  servicesNamed(
    code,
    "/app/src/components/folder/async.ts",
    services,
    "default",
  );

/** The services a service file's exports reach through their injection. */
export const namedByService = (code: string) =>
  servicesNamed(code, "/app/src/services/rates/index.ts", services, "every");

await test("a key named services in a returned object reaches no service", () => {
  assert.deepEqual(
    namedByLayer("export default async () => ({ services: 2 });"),
    [],
  );
});

await test("a read through the whole injection and a destructured one reach the same single service", () => {
  assert.deepEqual(
    namedByLayer("export default (input) => input.services.rates.weekly();"),
    ["rates"],
  );
  assert.deepEqual(
    namedByLayer("export default ({ services: { rates } }) => rates.weekly();"),
    ["rates"],
  );
});

await test("a rest binding of services compiles, and reaches every service", () => {
  assert.deepEqual(
    namedByLayer(
      "export default ({ services: { rates, ...rest } }) => rest.trades.watch(rates);",
    ),
    ["rates", "trades"],
  );
});

await test("a name that only shadows services reaches nothing", () => {
  assert.deepEqual(
    namedByLayer(`
      export const pick = (services) => services.trades;
      export default ({ services }) => {
        const inner = (services) => services.trades;

        return [inner, services.rates.weekly()];
      };
    `),
    ["rates"],
  );
});

await test("a layer whose injection escapes reaches every service", () => {
  assert.deepEqual(namedByLayer("export default (input) => helper(input);"), [
    "rates",
    "trades",
  ]);
  assert.deepEqual(
    namedByLayer("export default ({ services }) => helper(services);"),
    ["rates", "trades"],
  );
});

await test("a service file's helper export does not count as an operation reaching every service", () => {
  assert.deepEqual(
    namedByService(`
      export const deadline = (signal) => signal ?? AbortSignal.timeout(1000);
      export const recent = ({ clients, services }) => () => services.trades.list(clients);
    `),
    ["trades"],
  );
});

export const verifyEscapingInjection = () => {
  assert.deepEqual(
    namedByService("export const read = (input) => () => helper(input);"),
    ["rates", "trades"],
  );
};

await test(
  "an operation whose injection escapes reaches every service",
  verifyEscapingInjection,
);

export const verifyClients = () => {
  const service = services[0];
  assert.ok(service);

  for (const [code, readsClients] of [
    ["export const list = () => () => [];", false],
    ["export default ({ services }) => () => services.trades.list();", false],
    ["export const list = ({ clients: { rest } }) => () => rest.get();", true],
    ["export const list = input => () => input.clients.rest.get();", true],
    ["export default input => () => helper(input);", true],
  ] as const) {
    const output: string = enhanceService({
      code,
      file: service.index,
      runtime: "/framework/runtime/index.ts",
      service,
      services,
    }).code;

    assert.equal(
      output.includes("useFrameworkContext(FrameworkClients)"),
      readsClients,
      code,
    );
    assert.equal(output.includes("clients.ts"), readsClients, code);
    assert.equal(
      output.includes("clients: frameworkClients"),
      readsClients,
      code,
    );
  }
};

await test(
  "only services whose injection reaches clients read their context",
  verifyClients,
);

export const verifyNested = () => {
  assert.deepEqual(
    namedByLayer(
      "export default ({ services: { rates: { weekly } } }) => () => weekly();",
    ),
    ["rates"],
  );
  assert.deepEqual(
    namedByService(
      "export const watch = ({ services: { trades: { list: read } } }) => () => read();",
    ),
    ["trades"],
  );
};

await test(
  "deep operation bindings keep their service demand through closures",
  verifyNested,
);

export const read = () => ({});

export const run = (callable: () => object) => callable();

export const evaluate = (code: string, expression: string) => {
  const service = {
    index: "/app/src/services/rates/index.ts",
    segments: ["rates"],
  };

  const output = enhanceService({
    code,
    file: service.index,
    runtime: "/app/src/runtime/index.ts",
    service,
    services: [service],
  });

  const executable = output.code
    .replaceAll(/^import .*$/gm, "")
    .replaceAll(/export default [^;]*;/g, "")
    .replaceAll("export ", "");

  const result: unknown = runInNewContext(executable + "\n" + expression, {
    createFrameworkServiceContext: createContext,
    FrameworkClients: {},
    useFrameworkContext: read,
    useFrameworkMemo: run,
  });

  assert.ok(
    Predicate.isNumber(result) ||
      Predicate.isBoolean(result) ||
      Array.isArray(result),
  );

  return result;
};

export const verifyOwn = () => {
  const result = evaluate(
    "export const weekly = () => () => 7; export default ({ services: { rates: { weekly } } }) => function () { return weekly() * (this?.factor ?? 1); };",
    "const value = useRatesService(); [value(), value.weekly(), value.call({ factor: 2 })];",
  );

  assert.ok(Array.isArray(result));
  assert.deepEqual(Array.from(result), [7, 7, 14]);
};

await test(
  "a default service can destructure its own operation before either is called",
  verifyOwn,
);

export const verifyDefault = () => {
  assert.equal(
    evaluate(
      "export default () => ({ amount: 7 });",
      "Object.keys(useRatesService()).length;",
    ),
    0,
  );
  assert.equal(
    evaluate(
      "export default () => { const operation = () => operation; return operation; };",
      "const value = useRatesService(); value() === value;",
    ),
    true,
  );
};

await test(
  "defaults expose only callable operations and preserve function identity",
  verifyDefault,
);

export const verifyForwarding = () => {
  const result = evaluate(
    `
      const calls = [];
      export const deadline = () => { throw new Error("A helper received the injection"); };
      export const TIMEOUT = 100;
      export const options = { timeout: TIMEOUT };
      export const format = (value) => String(value);
      export const weekly = (injection) => {
        calls.push(injection);

        return function (first, second) { return this.factor * (first + second); };
      };
    `,
    `
      const value = useRatesService();
      const operation = value.weekly;
      const before = Object.getOwnPropertyDescriptor(value, "weekly");
      const initialCalls = calls.length;
      Object.freeze(value);
      const first = operation.call({ factor: 2 }, 3, 4);
      const second = operation.call({ factor: 3 }, 3, 4);
      const after = Object.getOwnPropertyDescriptor(value, "weekly");
      [initialCalls, first, second, calls.length, calls[0] === calls[1],
        operation === value.weekly, Object.keys(value).join() === 'weekly',
        before.get === undefined, before.value === after.value, before.enumerable];
    `,
  );

  assert.ok(Array.isArray(result));
  assert.deepEqual(Array.from(result), [
    0,
    14,
    21,
    2,
    true,
    true,
    true,
    true,
    true,
    true,
  ]);
};

await test(
  "named operations forward each call without initializing helpers or replacing properties",
  verifyForwarding,
);

export const verifyCallingSelf = () => {
  assert.equal(
    evaluate(
      `
        export const weekly = () => (amount) => amount * 7;
        export const watch = ({ services: { rates } }) => (amount) => rates.weekly(amount);
      `,
      "useRatesService().watch(3);",
    ),
    21,
  );
};

await test(
  "a named operation reaches its own service at call time",
  verifyCallingSelf,
);

export const verifyAsync = async (context: TestContext) => {
  const root = rootOf(context, {
    "components/panel/async.ts":
      "export default async () => []; export const detail = ({ services: { rates } }) => rates.weekly; export const remove = ({ services: { trades } }) => trades.list;",
    "components/panel/render.tsx": "export default () => null;",
  });

  const file = path.join(root, "components/panel/state.ts");

  const code =
    "export default ({ async: { detail }, props }) => ({ waiting: { invoke: { src: detail, input: props } } });";

  const operations = operationsOf(code, file, "default");

  assert.deepEqual(operations?.names, ["detail"]);

  const state = enhanceStatechart({
    className: "panel",
    code,
    file,
    runtime: path.join(root, "runtime/index.ts"),
    services: [],
  }).code;

  assert.match(
    state,
    /const frameworkAsync_detail = useAsync_detail\(false, "panel"\);/,
  );
  assert.match(state, /async: frameworkAsync/);
  assert.match(state, /invoke: followFrameworkRead\(frameworkQuery\)/);
  assert.match(state, /query: frameworkQuery/);
  assert.doesNotMatch(state, /useAsync_remove/);

  const handlers = enhanceHandlers(
    "export const choose = ({ async: { detail } }) => (value) => detail(value);",
    path.join(root, "components/panel/handlers.ts"),
  ).code;

  assert.match(handlers, /export const createHandlers = useCreateHandlers/);
  assert.match(handlers, /async: \{ "detail": frameworkAsync_choose_detail \}/);
  assert.doesNotMatch(
    enhanceHandlers(
      "export const choose = ({ className }) => () => className;",
      file,
    ).code,
    /useAsync_/,
  );

  const combinedSource =
    "export const choose = ({ async: { detail }, routes: { data } }) => () => detail(data);";

  const handlerFile = path.join(root, "components/panel/handlers.ts");

  const routed = transformRoutes(
    { root, runtime: path.join(root, "runtime/index.ts") },
    combinedSource,
    handlerFile,
  );

  assert.ok(routed);

  const combined = enhanceHandlers(
    routed.code,
    handlerFile,
    combinedSource,
  ).code;

  assert.match(
    combined,
    /const frameworkAsync_choose_detail = useAsync_detail\(inline_choose\);/,
  );
  assert.throws(
    operationsOf.bind(
      undefined,
      "export default ({ async: { default: read } }) => read;",
      file,
      "default",
    ),
    /routes.data/,
  );
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: state, name: "src/components/panel/state.ts" },
      { code: handlers, name: "src/components/panel/handlers.ts" },
      { code: combined, name: "src/components/panel/handlers.ts" },
    ]),
    [],
  );
};

await test(
  "state and handlers ask for named async operations only when they destructure async",
  verifyAsync,
);

export const verifyReadBindings = () => {
  const output = prepareRead({
    className: "components/probe",
    code: "const { frameworkMarkFailure, useFrameworkRates, sourceRead, sourceRead_ } = values; export default ({ services: { rates } }) => rates.weekly();",
    file: "/app/src/components/probe/async.ts",
    runtime: "/framework/runtime/index.ts",
    services,
  });

  const names = topLevelNames(
    output.code,
    "/app/src/components/probe/async.ts",
  );

  assert.equal(names.length, new Set(names).size);
  assert.match(output.code, /const sourceRead__ =/);
  assert.doesNotMatch(output.code, /activity\.ts|frameworkHold/);
  assert.match(output.code, /markFailure as frameworkMarkFailure_/);
  assert.match(output.code, /useRatesService as useFrameworkRates_/);
  assert.match(output.code, /frameworkRates = useFrameworkRates_\(\)/);

  const reading = prepareRead({
    className: "components/reading",
    code: "export default ({ services: { read } }) => read();",
    file: "/app/src/components/reading/async.ts",
    runtime: "/framework/runtime/index.ts",
    services: [
      { index: "/app/src/services/read/index.ts", segments: ["read"] },
    ],
  });

  assert.match(reading.code, /read as frameworkRead_/);
  assert.match(reading.code, /const frameworkRead = useFrameworkRead\(\)/);
  assert.match(reading.code, /return frameworkRead_\(/);
};

await test(
  "read helpers avoid destructured bindings and service hook aliases",
  verifyReadBindings,
);

export const verifyAddressMarkers = async () => {
  const options = {
    className: "components/app/routes/:name/components/child",
    code: "export default ({ params: { name: person }, search: { days = '7' } }) => Promise.resolve([person, days]);",
    file: "/app/src/components/app/routes/:name/components/child/async.ts",
    runtime: "/framework/runtime/index.ts",
    services: [],
  };

  const output = prepareRead(options).code;
  assert.match(output, /useParams as useFrameworkParams/);
  assert.match(output, /useSearchParams as useFrameworkSearchParams/);
  assert.match(output, /"name": frameworkParams\["name"\]/);
  assert.match(
    output,
    /"days": frameworkSearchParams.get\("days"\) \?\? undefined/,
  );
  assert.doesNotMatch(output, /getAll|Object.fromEntries/);

  for (const [pattern, message] of [
    ["params: { missing }", /params.missing has no :missing/],
    ["params: { future }", /params.future has no :future/],
    ["params", /destructure params by name/],
    ["search", /destructure search by name/],
    ["search: { ...rest }", /without rest or computed keys/],
    ["search: { [field]: value }", /without rest or computed keys/],
  ] as const)
    assert.throws(
      prepareRead.bind(undefined, {
        ...options,
        code: `export default ({ ${pattern} }) => Promise.resolve();`,
      }),
      message,
    );

  const plain = prepareRead({
    ...options,
    code: "export default () => Promise.resolve();",
  }).code;

  assert.doesNotMatch(plain, /react-router/);
  assert.match(
    plain,
    /queryKey: \["framework", "read", "components\/app\/routes\/:name\/components\/child"\]/,
  );
  assert.match(plain, /frameworkRead\(frameworkReadOptions.queryKey,/);
  assert.deepEqual(
    await lint(process.cwd(), [
      {
        code: output,
        name: "src/components/app/routes/:name/components/child/async.ts",
      },
    ]),
    [],
  );
};

await test(
  "read address markers use router hooks and refuse undeclared parameter names",
  verifyAddressMarkers,
);

export const verifyReadOptions = () => {
  const output = prepareRead({
    className: "components/streaming",
    code: "export const stream = { reducer: retain }; export const query = { select: present }; export default () => watch();",
    file: "/app/src/components/streaming/async.ts",
    runtime: "/framework/runtime/index.ts",
    services: [],
  }).code;

  assert.match(
    output,
    /frameworkRead\(.*loadRead\.bind\(undefined, injection\), stream, query, true\)/,
  );

  const chart = enhanceStatechart({
    className: "components/streaming",
    code: "export const view = { select }; export default () => ({ following: {} });",
    file: "/app/src/components/streaming/state.ts",
    runtime: "/framework/runtime/index.ts",
    services: [],
  }).code;

  assert.match(chart, /view: view/);
  assert.doesNotMatch(
    chart,
    /followFrameworkRead|frameworkQuery|invoke:|query:/,
  );

  const operations = enhanceOperations(
    "export const stream = {}; export const query = {}; export const detail = () => read;",
    "/app/src/components/streaming/async.ts",
    [],
  ).code;

  assert.match(operations, /useAsync_detail/);
  assert.doesNotMatch(operations, /useAsync_query|useAsync_stream/);
};

await test(
  "read reducers, query selectors and flow views reach their library options",
  verifyReadOptions,
);

export const verifyWrites = (context: TestContext) => {
  const root = rootOf(context, {
    "components/catalogue/async.ts":
      "export default ({ services: { products: { search } } }) => search();",
    "components/catalogue/render.tsx": "export default () => null;",
    "components/detail/async.ts":
      "export default (input) => input.services.products.get(1);",
    "components/detail/render.tsx": "export default () => null;",
    "services/products/index.ts":
      "export const search = () => async () => []; export const get = () => async () => ({}); export const setStock = () => async () => ({});",
    "services/products/writes.ts":
      'import { search, setStock as change } from "./index"; export const writes = () => [{ operation: change, reads: [{ operation: search, update: replace }] }];',
  });

  const file = path.join(root, "services/products/index.ts");
  const service = { index: file, segments: ["products"] };
  assert.deepEqual(readWrites(file), {
    name: "writes",
    writes: [{ index: 0, operation: "setStock" }],
  });

  const { code } = enhanceService({
    code: readFileSync(file, "utf8"),
    file,
    runtime: path.join(root, "runtime/index.ts"),
    service,
    services: [service],
  });

  assert.match(code, /import \{ writes as frameworkWrites \}/);
  assert.match(
    code,
    /useFrameworkWrite\(frameworkMade\["setStock"\], frameworkWrites\(\)\[0\], frameworkLocations, frameworkInline, frameworkFolder, "services\/products\.setStock"\)/,
  );
  assert.match(
    code,
    /\[search, \["components\/catalogue"\], \["framework","read","operation","services\/products\/index.ts","search"\]\]/,
  );
  assert.match(
    code,
    /\[get, \["components\/detail"\], \["framework","read","operation","services\/products\/index.ts","get"\]\]/,
  );
  assert.doesNotMatch(code, /virtual:|useEffect|useRef/);
};

await test(
  "writes resolve imported operation aliases and compile their read folders",
  verifyWrites,
);

export const verifyNestedConsumers = (context: TestContext) => {
  const root = rootOf(context, {
    "components/probe/async.ts":
      "export default async ({ services: { billing: { invoices: { list } } } }) => list(); export const refresh = ({ services: { billing: { invoices: { list } } } }) => () => list();",
    "components/probe/handlers.ts":
      "export const refresh = ({ async: { refresh } }) => () => refresh();",
    "components/probe/render.tsx":
      "export default ({ routes: { data }, handlers: { refresh } }) => <button onClick={refresh}>{data}</button>;",
    "services/billing/invoices/index.ts":
      "export const list = () => () => Promise.resolve([9]);",
    "services/billing/unused/index.ts":
      "export const list = () => () => Promise.resolve([]);",
  });

  const discovered = [
    {
      index: path.join(root, "services/billing/invoices/index.ts"),
      segments: ["billing", "invoices"],
    },
    {
      index: path.join(root, "services/billing/unused/index.ts"),
      segments: ["billing", "unused"],
    },
  ];

  const file = path.join(root, "components/probe/async.ts");

  const code = readFileSync(file, "utf8");

  const options = {
    code,
    file,
    runtime: "/framework/runtime/index.ts",
    services: discovered,
  };

  const read = prepareRead({ ...options, className: "components/probe" }).code;

  const operations = enhanceOperations(
    code,
    file,
    discovered,
    options.runtime,
  ).code;

  for (const output of [read, operations]) {
    assert.match(output, /useBillingInvoicesService/);
    assert.match(
      output,
      /"billing": \{ "invoices": frameworkBilling\$invoices \}/,
    );
    assert.doesNotMatch(output, /useBillingUnusedService|useBillingService/);
  }

  assert.match(
    read,
    /frameworkBilling\$invoices = useFrameworkBilling\$invoices\(\)/,
  );
  assert.match(
    operations,
    /frameworkBilling\$invoices = useAsync_refresh_billing\$invoices\(frameworkInline, frameworkFolder\)/,
  );
  assert.deepEqual(servicesNamed(code, file, discovered), ["billing.invoices"]);
  assert.deepEqual(
    servicesNamed(
      "export default ({ services: { billing } }) => consume(billing);",
      file,
      discovered,
    ),
    ["billing.invoices", "billing.unused"],
  );
  assert.throws(
    prepareRead.bind(undefined, {
      ...options,
      className: "components/probe",
      code: "export default ({ services: { missing } }) => consume(missing);",
    }),
    /services.missing is not a service folder/,
  );
};

await test(
  "grouping folders inject nested hooks into reads and handler operations",
  verifyNestedConsumers,
);

export const scopeHooks = (code: string) => {
  const hook = code.match(/export function (use\w+Service)/)?.[1];

  const executable = code
    .replaceAll(
      /^import \{ (use\w+Service) as ([\w$]+) \} from .*$/gm,
      "const $2 = $1;",
    )
    .replaceAll(/^import .*$/gm, "")
    .replaceAll(/export default [^;]*;/g, "")
    .replaceAll("export ", "");

  return `{ ${executable}\nglobalThis.${hook} = ${hook}; }`;
};

export const executeHooks = (codes: string[], expression: string) => {
  const result: unknown = runInNewContext(
    `${codes.map(scopeHooks).join("\n")}\n${expression}`,
    { createFrameworkServiceContext: createContext, useFrameworkMemo: run },
  );

  assert.ok(Predicate.isNumber(result));

  return result;
};

export const verifyNestedDependencies = () => {
  const invoices = {
    index: "/app/src/services/billing/invoices/index.ts",
    segments: ["billing", "invoices"],
  };

  const billing = {
    index: "/app/src/services/billing/index.ts",
    segments: ["billing"],
  };

  const report = {
    index: "/app/src/services/report/index.ts",
    segments: ["report"],
  };

  const discovered = [billing, invoices, report];

  const nested = enhanceService({
    code: "export const list = () => () => 9;",
    file: invoices.index,
    runtime: "/framework/runtime/index.ts",
    service: invoices,
    services: discovered,
  }).code;

  const parent = enhanceService({
    code: "export default () => function () { return this?.factor ?? 5; }; export const total = ({ services: { billing: { invoices: { list } } } }) => () => list() + 1;",
    file: billing.index,
    runtime: "/framework/runtime/index.ts",
    service: billing,
    services: discovered,
  }).code;

  const consumer = enhanceService({
    code: "export const read = ({ services: { billing: { total, invoices: { list } } } }) => () => total() + list(); export const call = ({ services: { billing } }) => function () { return billing.call(this) + billing.total() + billing.invoices.list(); };",
    file: report.index,
    runtime: "/framework/runtime/index.ts",
    service: report,
    services: discovered,
  }).code;

  assert.match(
    parent,
    /useBillingInvoicesService as useFrameworkBilling\$invoices/,
  );
  assert.doesNotMatch(parent, /import \{ useBillingService/);
  assert.equal(
    executeHooks([nested, parent, consumer], "useReportService().read();"),
    19,
  );
  assert.equal(
    executeHooks(
      [nested, parent, consumer],
      "useReportService().call.call({ factor: 7 });",
    ),
    26,
  );

  const independent = enhanceService({
    code: "export const total = () => () => 10;",
    file: billing.index,
    runtime: "/framework/runtime/index.ts",
    service: billing,
    services: discovered,
  }).code;

  const child = enhanceService({
    code: "export const list = () => () => 9; export const total = ({ services: { billing: { total, invoices: { list } } } }) => () => total() + list();",
    file: invoices.index,
    runtime: "/framework/runtime/index.ts",
    service: invoices,
    services: discovered,
  }).code;

  assert.equal(
    executeHooks([independent, child], "useBillingInvoicesService().total();"),
    19,
  );
};

await test(
  "a service reads a nested hook beside its parent service",
  verifyNestedDependencies,
);

export const verifyLocalWrites = (context: TestContext) => {
  const root = rootOf(context, {
    "components/report/async.ts":
      "export default ({ services: { billing: { invoices: { list } } } }) => list();",
    "components/report/components/child/async.ts":
      "export default ({ services: { billing: { invoices: { list } } } }) => list();",
    "components/report/components/child/render.tsx":
      "export default () => null;",
    "components/report/render.tsx": "export default () => null;",
    "components/report/services/billing/invoices/index.ts":
      "export const list = () => () => Promise.resolve([]); export const save = () => () => Promise.resolve();",
    "components/report/services/billing/invoices/writes.ts":
      'import { list, save } from "./index"; export default () => [{ operation: save, reads: [{ operation: list }] }];',
    "components/sibling/async.ts":
      "export default ({ services: { billing: { invoices: { list } } } }) => list();",
    "components/sibling/render.tsx": "export default () => null;",
    "components/sibling/services/billing/invoices/index.ts":
      "export const list = () => () => Promise.resolve([]);",
  });

  const file = path.join(
    root,
    "components/report/services/billing/invoices/index.ts",
  );

  const service = { index: file, segments: ["billing", "invoices"] };

  const output = enhanceService({
    code: readFileSync(file, "utf8"),
    file,
    root,
    runtime: path.join(root, "runtime/index.ts"),
    service,
    services: [service],
  }).code;

  assert.match(output, /useFrameworkWrite\(frameworkMade\["save"\]/);
  assert.match(
    output,
    /\[list, \["components\/report","components\/report\/components\/child"\]\]/,
  );
  assert.doesNotMatch(output, /components\/sibling/);
};

await test(
  "local nested writes compile owner and descendant read locations",
  verifyLocalWrites,
);
