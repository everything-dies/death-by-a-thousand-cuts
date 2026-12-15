import { parse, TYPE } from "@formatjs/icu-messageformat-parser";
import type { MessageFormatElement } from "@formatjs/icu-messageformat-parser";

import {
  componentPath,
  findLayer,
  messagesOf,
} from "#framework/shared/folders.cjs";

/** Each use keeps its constraint; repeated names must accept every use. */
export const collect = (element: MessageFormatElement): [string, string][] => {
  switch (element.type) {
    case TYPE.literal:
    case TYPE.pound:
      return [];
    case TYPE.plural:
    case TYPE.select:
      return [
        [element.value, element.type === TYPE.plural ? "number" : "string"],
        ...Object.values(element.options).flatMap(descend),
      ];
    case TYPE.tag:
      return [
        [element.value, "MessageTag"],
        ...element.children.flatMap(collect),
      ];
    default:
      return [
        [
          element.value,
          element.type === TYPE.argument
            ? "string | number"
            : element.type === TYPE.number
              ? "number"
              : "Date | number",
        ],
      ];
  }
};

export const descend = (option: { value: MessageFormatElement[] }) =>
  option.value.flatMap(collect);

export const describe = ([argument, type]: [string, string]) =>
  `{ ${JSON.stringify(argument)}: ${type} }`;

export const declare = (
  folder: string,
  [key, message]: [string, null | string],
) =>
  message === null
    ? []
    : [
        `      ${JSON.stringify(`${folder}/${key}`)}: ${parse(message).flatMap(collect).map(describe).join(" & ") || "{}"};`,
      ];

/** Adds only message contracts to react-intl's registry; function leaves retain their own types. */
export const augment = (root: string, directory: string) => {
  const file = findLayer(directory, "i18n");

  const entries = file
    ? [...messagesOf(root, file).leaves].flatMap(
        declare.bind(undefined, componentPath(root, directory)),
      )
    : [];

  return entries.length
    ? [
        "import type { MessageTag } from 'react-intl';",
        "declare global {",
        "  namespace FormatjsIntl {",
        "    interface MessageArguments {",
        ...entries,
        "    }",
        "  }",
        "}",
        "",
      ]
    : [];
};
