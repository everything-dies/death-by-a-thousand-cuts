import type { ErrorBoundaryProps } from "react-error-boundary";
import { ErrorBoundary } from "react-error-boundary";

import type { Details } from "./types.ts";

/** Lightweight boundary that tags React 19 onCaughtError with folder and source without subscribing to the router. */
export const Isolate = ({
  folder,
  source,
  surface,
  ...props
}: ErrorBoundaryProps & {
  folder?: string;
  source?: string;
  surface?: Details["surface"];
}) => {
  const detail = { folder, source, surface };

  return <ErrorBoundary {...props} {...detail} />;
};
