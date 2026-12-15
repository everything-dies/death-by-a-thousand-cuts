import { act, fireEvent, render } from "@testing-library/react";
import { Schema } from "effect";
import { createFormControl } from "react-hook-form";
import { assert } from "vitest";

import {
  bind,
  FieldError,
  Mount,
  RenderControl,
  resolve,
  select,
} from "#framework/runtime/forms";

export async function verifyMessages() {
  const schema = Schema.Struct({
    count: Schema.String.check(Schema.isNonEmpty({ message: "missing" }))
      .pipe(
        Schema.decodeTo(
          Schema.NumberFromString.check(Schema.isFinite({ message: "number" })),
        ),
      )
      .check(Schema.isGreaterThan(0, { message: "range" })),
  });

  const resolver = resolve(async () => ({ default: schema }));

  for (const [count, key] of [
    ["", "missing"],
    ["abc", "number"],
    ["0", "range"],
  ] as const) {
    const result = await resolver({ count }, undefined, {
      fields: {},
      shouldUseNativeValidation: false,
    });

    expect(result.errors.count?.message).toBe(key);
  }

  expect(select({ default: "General", missing: "Required" }, "missing")).toBe(
    "Required",
  );
  expect(select({ default: "General" }, "number")).toBe("General");
  expect(select({ default: "General" }, "toString")).toBe("General");
  expect(select("One message", "range")).toBe("One message");
  expect(select({ default: "General", missing: undefined }, "missing")).toBe(
    "General",
  );
}

test(
  "schema annotations select specific messages and retain the default",
  verifyMessages,
);

export async function verifyAccessibility() {
  const form = createFormControl({ defaultValues: { count: "" } });

  const {
    fields: { count },
  } = bind(form, { count: "" }, "unique");

  assert(count, "The form must bind count.");

  const shown = render(
    <>
      <Mount {...form} formControl={form.formControl} />
      <RenderControl
        aria-describedby="hint"
        aria-label="Count"
        field={count}
        tag="input"
      />
      <FieldError field={count}>
        {{ default: "General", missing: "Required", range: "Above zero" }}
      </FieldError>
    </>,
  );

  const input = shown.getByRole("textbox");
  expect(input.getAttribute("aria-invalid")).toBe("false");
  expect(input.getAttribute("aria-describedby")).toBe("hint");
  act(() => form.setError("count", { message: "missing", type: "Filter" }));
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(shown.queryByRole("alert")).toBeNull();
  expect(input.getAttribute("aria-errormessage")).toBe(
    shown.getByText("Required").id,
  );
  expect(input.getAttribute("aria-describedby")).toBe(
    `hint ${shown.getByText("Required").id}`,
  );
  act(() => form.setError("count", { message: "range", type: "Filter" }));
  expect(shown.queryByText("Required")).toBeNull();
  expect(shown.getByText("Above zero").id).toBe("unique-count-error");
  act(() => form.clearErrors("count"));
  expect(input.getAttribute("aria-invalid")).toBe("false");
  expect(input.hasAttribute("aria-errormessage")).toBe(false);
  expect(input.getAttribute("aria-describedby")).toBe("hint");
  shown.unmount();
}

test(
  "bindings maintain invalid state and append error descriptions through issue changes",
  verifyAccessibility,
);

export async function verifyFocus() {
  const options = {
    defaultValues: { count: "" },
    resolver: resolve(loadRequired),
  };

  const form = createFormControl(options);

  const {
    fields: { count },
  } = bind(form, { count: "" }, "focus");

  assert(count, "The form must bind count.");

  const shown = render(
    <>
      <Mount {...options} formControl={form.formControl} />
      <RenderControl aria-label="Count" field={count} tag="input" />
      <FieldError field={count}>Use a number</FieldError>
    </>,
  );

  await act(form.handleSubmit(vi.fn<() => void>()));
  expect(document.activeElement).toBe(shown.getByRole("textbox"));
  expect(shown.getByRole("textbox").getAttribute("aria-errormessage")).toBe(
    shown.getByText("Use a number").id,
  );
  expect(shown.queryByRole("alert")).toBeNull();
  shown.unmount();
}

test(
  "an invalid submit focuses RHF's first control and exposes a non-alert message",
  verifyFocus,
);

export const loadRequired = async () => ({
  default: Schema.Struct({ count: Schema.NonEmptyString }),
});

export const loadCount = async () => ({
  default: Schema.Struct({
    count: Schema.String.check(Schema.isNonEmpty({ message: "missing" }))
      .pipe(
        Schema.decodeTo(
          Schema.NumberFromString.check(Schema.isFinite({ message: "number" })),
        ),
      )
      .check(Schema.isGreaterThan(0, { message: "range" })),
  }),
});

export async function verifyTouched() {
  const options = {
    defaultValues: { count: "" },
    mode: "onTouched" as const,
    resolver: resolve(loadCount),
  };

  const form = createFormControl(options);

  const {
    fields: { count },
  } = bind(form, options.defaultValues, "touched");

  assert(count, "The form must bind count.");

  const shown = render(
    <>
      <Mount {...options} formControl={form.formControl} />
      <RenderControl
        aria-label="Count"
        field={count}
        tag="input"
        type="number"
      />
      <FieldError field={count}>
        {{
          default: "General",
          missing: "Required",
          number: "Use digits",
          range: "Above zero",
        }}
      </FieldError>
    </>,
  );

  const input = shown.getByRole("spinbutton");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "0" } });
  expect(shown.queryByText("Above zero")).toBeNull();
  fireEvent.blur(input);
  await shown.findByText("Above zero");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  fireEvent.change(input, { target: { value: "" } });
  await shown.findByText("Required");
  Object.defineProperty(input, "validity", {
    configurable: true,
    value: { badInput: true },
  });
  fireEvent.blur(input);
  await shown.findByText("Use digits");
  Reflect.deleteProperty(input, "validity");
  fireEvent.change(input, { target: { value: "2" } });
  await act(() => Promise.resolve());
  expect(shown.queryByText("Use digits")).toBeNull();
  expect(input.getAttribute("aria-invalid")).toBe("false");
  shown.unmount();
}

test(
  "onTouched defers the first check and distinguishes malformed numeric input",
  verifyTouched,
);
