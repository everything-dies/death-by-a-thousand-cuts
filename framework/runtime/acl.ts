import type { QueryFunctionContext } from "@tanstack/query-core";
import { createContext, use } from "react";

export const load = <Value>(
  profile: (signal: AbortSignal) => Promise<Value>,
  { signal }: QueryFunctionContext,
) => {
  signal.throwIfAborted();

  return profile(signal);
};

export const ALLOWED = { allowed: true };

export const REFUSED = { allowed: false };

export const Acl = createContext(ALLOWED);

export const useAcl = () => use(Acl);
