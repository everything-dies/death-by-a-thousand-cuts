import {
  isObject,
  isText as isString,
  registerSnapshotEnricher,
  report,
} from "./errors";
import { capture, ignore } from "./snapshot";

export const reject = ({ reason }: PromiseRejectionEvent) =>
  report(reason, { handled: false, surface: "promise" });

export const isError = (event: Event): event is ErrorEvent =>
  "error" in event && "message" in event && isString(event.message);

export const isImage = (
  target: EventTarget | null,
): target is HTMLImageElement =>
  isObject(target) &&
  "tagName" in target &&
  target.tagName === "IMG" &&
  "src" in target &&
  isString(target.src);

export const isScript = (
  target: EventTarget | null,
): target is HTMLScriptElement =>
  isObject(target) &&
  "tagName" in target &&
  target.tagName === "SCRIPT" &&
  "src" in target &&
  isString(target.src);

export const isLink = (target: EventTarget | null): target is HTMLLinkElement =>
  isObject(target) &&
  "tagName" in target &&
  target.tagName === "LINK" &&
  "href" in target &&
  isString(target.href);

export const MEDIA_TAGS = new Set(["AUDIO", "IFRAME", "SOURCE", "VIDEO"]);

export const isMedia = (
  target: EventTarget | null,
): target is
  | HTMLAudioElement
  | HTMLIFrameElement
  | HTMLSourceElement
  | HTMLVideoElement =>
  isObject(target) &&
  "tagName" in target &&
  isString(target.tagName) &&
  MEDIA_TAGS.has(target.tagName) &&
  "src" in target &&
  isString(target.src);

export const formatLocation = (event: ErrorEvent) =>
  event.filename
    ? `${event.filename}:${event.lineno}:${event.colno}`
    : undefined;

export const fail = (event: Event) => {
  if (isError(event)) {
    report(event.error ?? event.message, {
      handled: false,
      location: formatLocation(event),
      surface: "handler",
    });

    return;
  }

  const target = event.target;

  const address =
    isImage(target) || isScript(target) || isMedia(target)
      ? target.src
      : isLink(target)
        ? target.href
        : undefined;

  if (
    address &&
    isObject(target) &&
    "tagName" in target &&
    isString(target.tagName)
  ) {
    const tag = target.tagName.toLowerCase();

    report(new Error(`Resource failed: ${address}`), {
      handled: false,
      location: `${tag}:${address}`,
      source: tag,
      surface: "resource",
    });
  }
};

export const disconnect = (
  controller: AbortController,
  stopSnapshot: () => void,
) => {
  stopSnapshot();
  controller.abort();
};

export const connect = () => {
  if (
    typeof window === "undefined" ||
    typeof window.addEventListener !== "function"
  )
    return ignore;
  const controller = new AbortController();
  const stopSnapshot = registerSnapshotEnricher(capture);
  window.addEventListener("error", fail, {
    capture: true,
    signal: controller.signal,
  });
  window.addEventListener("unhandledrejection", reject, {
    signal: controller.signal,
  });

  return disconnect.bind(undefined, controller, stopSnapshot);
};
