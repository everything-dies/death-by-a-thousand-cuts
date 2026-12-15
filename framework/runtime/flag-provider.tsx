import { OpenFeatureProvider } from "@openfeature/react-sdk";
import type { ReactNode } from "react";

export const Provide = ({ children }: { children: ReactNode }) => (
  <OpenFeatureProvider>{children}</OpenFeatureProvider>
);

export default Provide;
