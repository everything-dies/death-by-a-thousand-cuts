import { describe, expect, test } from "vitest";

import {
  clearActivity as busClearActivity,
  registerActivityListener as busRegisterActivityListener,
} from "../activity-bus.ts";
import { follow as statechartFollow } from "../statechart.ts";
import {
  clearActivity,
  follow,
  registerActivityListener,
} from "../testing.ts";

describe("testing runtime re-exports", () => {
  test("re-exports clearActivity, registerActivityListener, and follow", () => {
    expect(clearActivity).toBe(busClearActivity);
    expect(registerActivityListener).toBe(busRegisterActivityListener);
    expect(follow).toBe(statechartFollow);
  });
});
