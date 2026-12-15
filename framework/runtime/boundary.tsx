import { useContext, useState, useSyncExternalStore } from "react";
import type { ErrorBoundaryProps } from "react-error-boundary";
import { ErrorBoundary } from "react-error-boundary";
import { UNSAFE_DataRouterContext } from "react-router";

import { unwrapRouter } from "./route";
import { navigate } from "./snapshot";
import type { Details, SnapshotRouter as Router } from "./types.ts";

export const read = (router: Router, failed: null | string) =>
  failed === null ? null : router.state.location.key;

export const increment = (value: number) => value + 1;

export const ignore = () => undefined;

export const skip = () => ignore;

/** React Router owns this stable closure, which does not use a receiver. */
export const listen = ({ subscribe }: { subscribe: Router["subscribe"] }) =>
  subscribe;

/**
 * Healthy boundaries keep a constant snapshot. A failure records its location key so only the
 * next navigation changes resetKeys, rather than the render that first subscribes to the location.
 * Completed resets retain their key when a retry fails again.
 */
export const Located = ({
  children,
  onError,
  onReset,
  router,
  ...props
}: ErrorBoundaryProps & { router: Router }) => {
  const [failed, setFailed] = useState<null | string>(null);
  const [resets, setResets] = useState(0);
  const snapshot = read.bind(undefined, router, failed);

  const key = useSyncExternalStore(
    failed === null ? skip : listen(router),
    snapshot,
    snapshot,
  );

  const handleError: NonNullable<ErrorBoundaryProps["onError"]> = (
    error,
    info,
  ) => {
    setFailed(router.state.location.key);
    onError?.(error, info);
  };

  const handleReset: NonNullable<ErrorBoundaryProps["onReset"]> = (details) => {
    setFailed(null);

    if (details.reason === "keys") setResets(increment);
    onReset?.(details);
  };

  return (
    <ErrorBoundary
      {...props}
      onError={handleError}
      onReset={handleReset}
      resetKeys={[failed !== null && key !== failed ? resets + 1 : resets]}
    >
      {children}
    </ErrorBoundary>
  );
};

/** Outside a router (a test, an isolated story) nothing navigates, so nothing resets the boundary. */
export const Catch = ({
  folder,
  source,
  surface,
  ...props
}: ErrorBoundaryProps & {
  folder?: string;
  source?: string;
  surface?: Details["surface"];
}) => {
  const context = useContext(UNSAFE_DataRouterContext);
  const router = unwrapRouter(context?.router);

  const detail = {
    folder,
    snapshot: router ? navigate.bind(undefined, router) : undefined,
    source,
    surface,
  };

  return router ? (
    <Located {...props} {...detail} router={router} />
  ) : (
    <ErrorBoundary {...props} {...detail} />
  );
};

export default Catch;
