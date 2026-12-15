import type { ErrorInfo } from "react";
import { lazy, Suspense } from "react";

import { report } from "./errors";
import { Isolate } from "./isolate";
import { queries } from "./queries";
import type { ShortcutProps as Props } from "./types.ts";

// idle() waits for the shortcuts, so tests press keys only after the library registers them.
export const importShortcuts = () => import("./shortcuts");

export const load = () =>
  queries.fetchQuery({
    queryFn: importShortcuts,
    queryKey: ["framework", "load", "shortcuts"],
    retry: false,
    staleTime: Infinity,
  });

export const Registration = lazy(load);

export const reportShortcutError = (
  folder: string,
  cause: unknown,
  { componentStack }: ErrorInfo,
) => {
  report(cause, {
    componentStack,
    folder,
    handled: true,
    inline: true,
    source: "shortcuts",
    surface: "resource",
  });
};

export const Register = (props: Props) => (
  <Isolate
    fallback={null}
    folder={props.path}
    onError={reportShortcutError.bind(undefined, props.path)}
    source="shortcuts"
  >
    <Suspense fallback={null}>
      <Registration {...props} />
    </Suspense>
  </Isolate>
);

export default Register;
