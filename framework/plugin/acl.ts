import MagicString from "magic-string";
import path from "node:path";

import diagnostics from "#framework/shared/diagnostics.cjs";
import folders from "#framework/shared/folders.cjs";

import { reserve, topLevelNames } from "./exports.ts";
import { describe as describeFlags, evaluate } from "./flags.ts";
import { declareMock, identify } from "./interim.ts";
import {
  defaultExportOf,
  hookOf,
  operationKey,
  preparationOf,
  serviceNamed,
} from "./services.ts";
import type { Service } from "./types.ts";

/** Keep the permission rule pure and provide its decision through React context. */
export const enhance = (
  code: string,
  file: string,
  runtime: string,
  services: readonly Service[],
  root = path.resolve("src"),
) => {
  const exported = diagnostics.requireCallable(
    code,
    file,
    "acl",
    defaultExportOf(code, file),
  );

  const flags = describeFlags(
    root,
    code,
    file,
    exported.declaration,
    "Access",
    runtime,
  );

  const auth = serviceNamed(services, file, "auth");

  const mocks = folders.findLayer(path.dirname(auth.index), "mocks");
  const names = topLevelNames(code, file);
  const source = reserve(names, "decideAccess");
  const provider = reserve(names, "ProvideAccess");
  const errorProvider = reserve(names, "ProvideErrorAccess");
  const useAuth = reserve(names, "useAccessAuth");
  const useQuery = reserve(names, "useAccessQuery");
  const useErrorQuery = reserve(names, "useErrorAccessQuery");
  const select = reserve(names, "selectErrorAccess");
  const create = reserve(names, "createAccessElement");
  const context = reserve(names, "AccessContext");
  const allowed = reserve(names, "ACCESS_ALLOWED");
  const refused = reserve(names, "ACCESS_REFUSED");
  const load = reserve(names, "loadAccess");
  const interim = reserve(names, "ProvideInterimAccess");
  const prepare = reserve(names, "prepareAccess");

  const mockPermissions = {
    file: mocks ?? "",
    operation: "permissions",
    service: "auth",
    variation: "typical",
  };

  const edits = new MagicString(code);
  edits.overwrite(
    exported.start,
    exported.declaration.start,
    `const ${source} = `,
  );
  edits.appendLeft(exported.end, code[exported.end - 1] === ";" ? "" : ";");
  edits.append(`
export default ${source};
import { createElement as ${create} } from "react";
import { useSuspenseQueries as ${useQuery}, useQuery as ${useErrorQuery} } from "@tanstack/react-query";
import { ${hookOf(auth)} as ${useAuth} } from ${JSON.stringify(auth.index)};
import { ${preparationOf(auth)} as prepareAccessAuth } from ${JSON.stringify(auth.index)};
import { read as readAccess } from ${JSON.stringify(path.join(path.dirname(runtime), "loader.ts"))};
${flags.keys.length ? 'import { OpenFeature as accessOpenFeature } from "@openfeature/web-sdk";' : ""}
import { Acl as ${context}, ALLOWED as ${allowed}, REFUSED as ${refused}, load as ${load} } from ${JSON.stringify(path.join(path.dirname(runtime), "acl.ts"))};
${flags.imports.join("\n")}
export async function ${prepare}({ context, signal }) {
  const { permissions, profile } = prepareAccessAuth(context);
  const options = { queryKey: [...${JSON.stringify(operationKey(root, auth, "profile"))}, []], queryFn: ${load}.bind(undefined, profile), retry: false, staleTime: 1000, refetchOnMount: false };
  const data = permissions(await readAccess(options, signal));
  ${flags.keys.length ? `const accessFlagClient = accessOpenFeature.getClient();\n  const flags = { ${flags.selected.map(evaluate.bind(undefined, "accessFlagClient")).join(", ")} };` : ""}
  return ${source}({ ${flags.keys.length ? "flags, " : ""}acl: data });
}
export { ${prepare} as "framework:access" };
export function ${provider}({ children }) {
  ${flags.keys.length ? `const flags = ${flags.value};` : ""}
  const { permissions, profile } = ${useAuth}();
  const options = { queryKey: [...${JSON.stringify(operationKey(root, auth, "profile"))}, []], queryFn: ${load}.bind(undefined, profile), select: permissions, retry: false, staleTime: 1000, refetchOnMount: false };
  const [{ data }] = ${useQuery}({ queries: [options] });
  const allowed = ${source}({ ${flags.keys.length ? "flags, " : ""}acl: data });
  return ${create}(${context}, { value: allowed ? ${allowed} : ${refused} }, children);
}
export { ${provider} as "framework:acl" };
export function ${select}(permissions, ${flags.keys.length ? "flags, " : ""}data) {
  return ${source}({ ${flags.keys.length ? "flags, " : ""}acl: permissions(data) });
}
// An unsubscribed read preserves the retry request when its error layer unmounts.
export function ${errorProvider}({ children }) {
  ${flags.keys.length ? `const flags = ${flags.value};` : ""}
  const { permissions, profile } = ${useAuth}();
  const options = { queryKey: [...${JSON.stringify(operationKey(root, auth, "profile"))}, []], queryFn: ${load}.bind(undefined, profile), select: ${select}.bind(undefined, permissions${flags.keys.length ? ", flags" : ""}), enabled: false, subscribed: false, retry: false, staleTime: 1000, refetchOnMount: false };
  const { data, isSuccess } = ${useErrorQuery}(options);
  return ${create}(${context}, { value: isSuccess && data ? ${allowed} : ${refused} }, children);
}
export { ${errorProvider} as "framework:error-acl" };
${mocks ? declareMock(mockPermissions) : ""}
export function ${interim}({ children }) {
  ${flags.keys.length ? `const flags = ${flags.value};` : ""}
  ${
    mocks
      ? `const allowed = ${source}({ ${flags.keys.length ? "flags, " : ""}acl: ${identify(mockPermissions)}Operation() });
return ${create}(${context}, { value: allowed ? ${allowed} : ${refused} }, children);`
      : `throw Error("Interim access needs auth.permissions mocks");`
  }
}
export { ${interim} as "framework:interim-acl" };
`);

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
};
