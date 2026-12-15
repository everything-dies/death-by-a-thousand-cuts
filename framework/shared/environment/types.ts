import type { report } from "./environment.ts";

/** One name's text, and the file that set it last. */
export type Entry = { readonly file: string; readonly text: string };

/** What a mode's files hold: every name, and the names its shared (committed) files hold. */
export type Found = {
  readonly entries: ReadonlyMap<string, Entry>;
  readonly shared: ReadonlyMap<string, Entry>;
};

export type Variables = Readonly<Record<string, string | undefined>>;

/**
 * A text that does not fit its type, a required name no file sets,
 * a file that sets `mode`, or a build in a mode no file names.
 */
export type Problem = {
  readonly expected: string;
  readonly kind: "misfit" | "missing" | "reserved" | "unknown";
  readonly mode: string;
  readonly name: string;
  readonly origin: string;
  readonly text: string | undefined;
};

export type Reported = ReturnType<typeof report>["issues"][number];

export type Segment = NonNullable<Reported["path"]>[number];

export type Kind = "boolean" | "literals" | "number" | "other" | "string";

export type Description = {
  readonly kind: Kind;
  readonly length: number;
  readonly literals: ReadonlyArray<string>;
  readonly name: string;
  readonly optional: boolean;
  /** Where the property's name sits in the file, for the editor's errors. */
  readonly start: number;
  /** The type as TypeScript prints it, for messages. */
  readonly text: string;
};
