#!/usr/bin/env node
const plugin = import.meta
  .resolve("@everything-dies/death-by-a-thousand-cuts/plugin");
await import(new URL("../bin/dbatc.js", plugin).href);
