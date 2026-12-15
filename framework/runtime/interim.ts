import { createContext, use } from "react";

import { install } from "./style";

export const Interim = createContext(false);

export const attributes = {
  "aria-busy": true,
  "aria-hidden": true,
  inert: true,
} as const;

export const useInterim = () => use(Interim);

export const useAttributes = () => (useInterim() ? attributes : {});

export const SCOPE =
  ":is([aria-busy][inert], [aria-busy='true'] [aria-hidden='true'][inert])";

install({
  path: "framework/interim",
  rules: `${SCOPE}:not([data-interim-static]), ${SCOPE} :not([data-interim-static], [data-interim-static] *),
  ${SCOPE}:not([data-interim-static])::before, ${SCOPE}:not([data-interim-static])::after,
  ${SCOPE} :not([data-interim-static], [data-interim-static] *)::before, ${SCOPE} :not([data-interim-static], [data-interim-static] *)::after {
    color: transparent !important;
    -webkit-text-fill-color: transparent !important;
  }
  ${SCOPE} :is(input, textarea)::placeholder {
    color: transparent !important;
    -webkit-text-fill-color: transparent !important;
  }
  ${SCOPE}:is(:not(:has(*)), button, a, input, select, textarea):not(img, svg, canvas),
  ${SCOPE} :is(:not(:has(*)), button, a, input, select, textarea):not(img, svg, canvas, [data-interim-static], [data-interim-static] *) {
    background: var(--interim-gradient, linear-gradient(105deg, var(--interim-fill, var(--placeholder, color-mix(in srgb, CanvasText 8%, transparent))) 0%, var(--interim-fill, var(--placeholder, color-mix(in srgb, CanvasText 8%, transparent))) 36%, var(--interim-sheen, color-mix(in srgb, Canvas 82%, CanvasText 6%)) 50%, var(--interim-fill, var(--placeholder, color-mix(in srgb, CanvasText 8%, transparent))) 64%, var(--interim-fill, var(--placeholder, color-mix(in srgb, CanvasText 8%, transparent))) 100%)) !important;
    background-size: 260% 100% !important;
    background-position: 100% 0;
    border-color: var(--interim-border, transparent) !important;
    border-radius: var(--interim-radius, var(--radius-s, 0.2rem));
    box-shadow: var(--interim-shadow, none) !important;
    text-shadow: none;
  }
  ${SCOPE} meter::-webkit-meter-bar,
  ${SCOPE} meter::-webkit-meter-optimum-value,
  ${SCOPE} meter::-webkit-meter-suboptimum-value,
  ${SCOPE} meter::-webkit-meter-even-less-good-value {
    background: transparent !important;
  }
  ${SCOPE} progress::-webkit-progress-bar,
  ${SCOPE} progress::-webkit-progress-value {
    background: transparent !important;
  }
  ${SCOPE} meter::-moz-meter-bar {
    background: transparent !important;
  }
  ${SCOPE} progress::-moz-progress-bar {
    background: transparent !important;
  }
  ${SCOPE} :is(img, svg, canvas) {
    opacity: 0.16;
    filter: grayscale(1);
  }
  ${SCOPE} [data-interim-still] {
    animation: none !important;
    transition: none !important;
  }
  img[data-image-loading],
  img[data-image-error] {
    color: transparent !important;
    background: var(--interim-gradient, linear-gradient(105deg, var(--interim-fill, var(--placeholder, color-mix(in srgb, CanvasText 8%, transparent))) 0%, var(--interim-fill, var(--placeholder, color-mix(in srgb, CanvasText 8%, transparent))) 36%, var(--interim-sheen, color-mix(in srgb, Canvas 82%, CanvasText 6%)) 50%, var(--interim-fill, var(--placeholder, color-mix(in srgb, CanvasText 8%, transparent))) 64%, var(--interim-fill, var(--placeholder, color-mix(in srgb, CanvasText 8%, transparent))) 100%)) !important;
    background-size: 260% 100% !important;
    background-position: 100% 0;
    box-shadow: var(--interim-shadow, none);
    object-position: -9999px -9999px !important;
  }
  img[data-image-error] {
    background: var(--interim-fill, var(--placeholder, color-mix(in srgb, CanvasText 8%, transparent))) !important;
  }
  @keyframes framework-image-arrive {
    from {
      opacity: 0.01;
    }
  }
  @keyframes framework-interim-breathe {
    0%,
    38% {
      background-position: 100% 0;
    }
    100% {
      background-position: 0% 0;
    }
  }
  @keyframes framework-interim-media {
    0%,
    100% {
      opacity: 0.16;
    }
    50% {
      opacity: 0.08;
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    ${SCOPE}:is(:not(:has(*)), button, a, input, select, textarea):not(img, svg, canvas),
    ${SCOPE} :is(:not(:has(*)), button, a, input, select, textarea):not(img, svg, canvas, [data-interim-static], [data-interim-static] *),
    img[data-image-loading] {
      animation: framework-interim-breathe 2200ms cubic-bezier(0.25, 0.1, 0.25, 1)
        infinite;
    }
    img[data-image-loaded] {
      animation: framework-image-arrive 180ms cubic-bezier(0.16, 1, 0.3, 1) both;
    }
    ${SCOPE} :is(img, svg, canvas) {
      animation: framework-interim-media 2.2s linear
        infinite;
    }
  }`,
});
