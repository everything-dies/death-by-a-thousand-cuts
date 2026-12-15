import type { ESTree, SourceCode, Token as SyntaxToken, Comment } from "@oxlint/plugins";
import type { PaddingType, StatementMatcher } from "./padding-line-options.d.ts";

export type ASTNode = ESTree.Node

/**
 * This rule is a replica of padding-line-between-statements.
 *
 * Ideally we would want to extend the rule support typescript specific support.
 * But since not all the state is exposed by the eslint and eslint has frozen stylistic rules,
 * (see - https://eslint.org/blog/2020/05/changes-to-rules-policies for details.)
 * we are forced to re-implement the rule here.
 *
 * We have tried to keep the implementation as close as possible to the eslint implementation, to make
 * patching easier for future contributors.
 *
 * Reference rule - https://github.com/eslint/eslint/blob/main/lib/rules/padding-line-between-statements.js
 */

export type NodeTest = (
  node: ASTNode,
  sourceCode: SourceCode,
) => boolean

export interface NodeTestObject {
  test: NodeTest
}

/**
 * A policy entry may name a caller-defined statement type (registered through
 * `createPaddingLineRule`) anywhere the upstream statement types are accepted.
 */
export type PolicyStatementOption<Extra extends string = never> =
  | StatementMatcher
  | Extra
  | [StatementMatcher | Extra, ...(StatementMatcher | Extra)[]]

export type PolicyOptions<Extra extends string = never> = {
  blankLine: PaddingType
  prev: PolicyStatementOption<Extra>
  next: PolicyStatementOption<Extra>
}[]

export type Token = SyntaxToken | Comment
