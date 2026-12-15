import { OpenFeatureProvider } from "@openfeature/react-sdk";
import { QueryClientProvider } from "@tanstack/react-query";
import type { RenderResult } from "@testing-library/react";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { MemoryRouter } from "react-router";

import { Clients } from "./clients";
import { Interim } from "./interim";
import { queries } from "./queries";
import { Session } from "./session";
import type { RenderFolderOptions } from "./types.ts";

export const EMPTY = {};

export const TestProviders = ({
  children,
  clients = EMPTY,
  interim = false,
  route = "/",
}: RenderFolderOptions & { children: ReactNode }) => (
  <OpenFeatureProvider>
    <Session>
      <Clients value={clients}>
        <QueryClientProvider client={queries}>
          <MemoryRouter initialEntries={[route]}>
            <Suspense fallback={null}>
              <Interim value={interim}>{children}</Interim>
            </Suspense>
          </MemoryRouter>
        </QueryClientProvider>
      </Clients>
    </Session>
  </OpenFeatureProvider>
);

export const renderFolder = (
  element: ReactNode,
  options: RenderFolderOptions = EMPTY,
): RenderResult =>
  render(<TestProviders {...options}>{element}</TestProviders>);
