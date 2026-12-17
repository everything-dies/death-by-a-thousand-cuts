import type { PropsWithChildren } from "react";
import { useSelector } from "react-redux";

import { SOURCE_LOCALE } from "#framework/runtime/constants";
import { LocaleProvider } from "#framework/runtime/i18n";
import type { FlatSession } from "#framework/runtime/types";

export const read = (
  session: FlatSession & { "settings/i18n/locale"?: string },
) => session["settings/i18n/locale"] ?? SOURCE_LOCALE;

export const WithLocale = ({ children }: PropsWithChildren) => {
  const locale = useSelector(read);

  return <LocaleProvider locale={locale}>{children}</LocaleProvider>;
};
