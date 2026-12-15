import { expect, test } from "vitest";

import {
  isError,
  isImage,
  isLink,
  isMedia,
  isScript,
} from "#framework/runtime/platform";

export function verifyError() {
  expect(isError(new ErrorEvent("error", { message: "Script failed" }))).toBe(
    true,
  );
  expect(isError(new Event("error"))).toBe(false);
  expect(
    isError(Object.assign(new Event("error"), { message: "Missing error" })),
  ).toBe(false);
  expect(
    isError(Object.assign(new Event("error"), { error: null, message: 42 })),
  ).toBe(false);
}

export function verifyTargets() {
  const image = document.createElement("img");
  const script = document.createElement("script");
  const link = document.createElement("link");
  const video = document.createElement("video");
  const iframe = document.createElement("iframe");

  expect(isImage(image)).toBe(true);
  expect(isScript(script)).toBe(true);
  expect(isLink(link)).toBe(true);
  expect(isMedia(video)).toBe(true);
  expect(isMedia(iframe)).toBe(true);
  expect(isMedia(image)).toBe(false);
  expect(isImage(script)).toBe(false);
  expect(isScript(image)).toBe(false);
  expect(isLink(image)).toBe(false);
  expect(isImage(null)).toBe(false);
  expect(isScript(null)).toBe(false);
  expect(isLink(null)).toBe(false);
  expect(isImage(Object.assign(new EventTarget(), { tagName: "IMG" }))).toBe(
    false,
  );
  expect(
    isImage(Object.assign(new EventTarget(), { src: 42, tagName: "IMG" })),
  ).toBe(false);
  expect(
    isScript(Object.assign(new EventTarget(), { src: 42, tagName: "SCRIPT" })),
  ).toBe(false);
  expect(
    isLink(Object.assign(new EventTarget(), { href: 42, tagName: "LINK" })),
  ).toBe(false);
}

test("error events require error and message fields", verifyError);

test("resource targets require their tag and a string address", verifyTargets);
