import { expect, vi } from "vitest";

export const observe = () => {
  vi.spyOn(console, "error");
};

export const verify = () => {
  const error = vi.spyOn(console, "error");

  try {
    expect(error).not.toHaveBeenCalled();
  } finally {
    error.mockRestore();
  }
};
