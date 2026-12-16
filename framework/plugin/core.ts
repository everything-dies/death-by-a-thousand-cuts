// The framework's core, registered before its folder plugin (index.ts): the environment's checks,
// the enhanced session slices, the markers that reach them, and React's fallback throttle,
// set at build time (throttle.ts). Root's clients' provider holds only the clients the services
// read; the folder plugin writes it into Root's module (providers.ts).

import { DEFAULT_RUNTIME } from "./constants.ts";
import diagnostics from "./diagnostics.ts";
import environment from "./environment.ts";
import examples from "./examples.ts";
import flags from "./flags.ts";
import forms from "./forms.ts";
import images from "./images.ts";
import interim from "./interim.ts";
import markers from "./markers.ts";
import observers from "./observers.ts";
import pages from "./pages.ts";
import prepaint from "./prepaint.ts";
import readOptions from "./read-options.ts";
import renderObserver from "./render-observer.ts";
import routeData from "./route-data.ts";
import session from "./session.ts";
import testingAuto from "./testing-auto.ts";
import throttle from "./throttle.ts";
import type { CoreOptions as Options } from "./types.ts";

export type { CoreOptions as Options } from "./types.ts";

export default (options: Options = {}) => {
  const resolved = {
    ...options,
    root: options.root ?? "src",
    runtime: options.runtime ?? DEFAULT_RUNTIME,
  };

  return [
    diagnostics(resolved),
    observers(resolved),
    pages(resolved),
    prepaint(resolved),
    examples(resolved),
    environment(resolved),
    session(resolved),
    testingAuto(resolved),
    markers(resolved),
    forms(resolved),
    images(resolved),
    interim(resolved),
    routeData(resolved),
    flags(resolved),
    readOptions(resolved),
    renderObserver(),
    throttle(),
  ];
};
