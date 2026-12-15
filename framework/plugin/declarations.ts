import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

/** Writes a declaration only when its text differs, through a temporary file, so a reader never sees half of it. */
export const writeDeclaration = (file: string, source: string) => {
  if (existsSync(file) && readFileSync(file, "utf8") === source) return;
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;

  writeFileSync(temporary, source);
  renameSync(temporary, file);
};
