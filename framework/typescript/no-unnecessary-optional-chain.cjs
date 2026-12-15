const assert = require("node:assert/strict");
const { plugin } = require("typescript-eslint");

const typescriptEslint =
  /** @type {typeof import("@typescript-eslint/eslint-plugin")} */ (plugin);
const rule = typescriptEslint.rules["no-unnecessary-condition"];

assert(rule);

const create = (context) => {
  const listeners = rule.create(context);

  return {
    "CallExpression[optional = true]":
      listeners["CallExpression[optional = true]"],
    "MemberExpression[optional = true]":
      listeners["MemberExpression[optional = true]"],
  };
};

module.exports = { create, meta: rule.meta, rule };
