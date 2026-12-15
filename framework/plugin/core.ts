// The framework's core, registered before its folder plugin (index.ts): the environment's checks,
// the enhanced session slices, the markers that reach them, and React's fallback throttle,
// set at build time (throttle.ts). Root's clients' provider holds only the clients the services
// read; the folder plugin writes it into Root's module (providers.ts).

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
import throttle from "./throttle.ts";
import type { CoreOptions as Options } from "./types.ts";

export type { CoreOptions as Options } from "./types.ts";

export default (options: Options) => [
  diagnostics(options),
  observers(options),
  pages(options),
  prepaint(options),
  examples(options),
  environment(options),
  session(options),
  markers(options),
  forms(options),
  images(options),
  interim(options),
  routeData(options),
  flags(options),
  readOptions(options),
  renderObserver(),
  throttle(),
];
