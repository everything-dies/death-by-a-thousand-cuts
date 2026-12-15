// Root imports the last error layer so it can recover failures that escape the folders' boundaries,
// even when the server is unavailable.

import { createElement } from "react";
import type { FallbackProps } from "react-error-boundary";

export function Failure({ resetErrorBoundary }: FallbackProps) {
  return createElement(
    "div",
    { role: "alert" },
    createElement("p", null, "Something went wrong."),
    createElement(
      "button",
      { onClick: resetErrorBoundary, type: "button" },
      "Try again",
    ),
  );
}
