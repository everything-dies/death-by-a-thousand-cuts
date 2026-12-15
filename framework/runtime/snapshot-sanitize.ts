import { formatJson } from "effect/Formatter";
import { decodeUnknownSync, JsonObject } from "effect/Schema";

export const sanitizeWith = <Value>(
  value: Value,
  replacer: Parameters<typeof JSON.parse>[1],
) => decodeUnknownSync(JsonObject)(JSON.parse(formatJson(value), replacer));
