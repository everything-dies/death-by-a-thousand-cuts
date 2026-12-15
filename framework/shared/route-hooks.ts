import type { load } from "./router.ts";

/** React Router supplies the keys and each hook's return type. */
export type Router = Awaited<ReturnType<typeof load>>;

export type RouteValue<Hook> = Hook extends (
  ...parameters: infer Parameters
) => infer Value
  ? [] extends Parameters
    ? Value
    : never
  : never;

export type RouteHooks = {
  [
    Key in keyof Router as Key extends `use${infer Name}`
      ? Name extends Capitalize<Name>
        ? Uncapitalize<Name> extends "data" | "outlet"
          ? never
          : RouteValue<Router[Key]> extends never
            ? never
            : Uncapitalize<Name>
        : never
      : never
  ]: RouteValue<Router[Key]>;
};
