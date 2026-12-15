import type { PropsWithChildren } from "react";
import { I18nProvider } from "react-aria-components";
import { useSelector } from "react-redux";

import { SOURCE_LOCALE } from "#framework/runtime/constants";
import type { FlatSession } from "#framework/runtime/types";

export const read = (
  session: FlatSession & { "settings/i18n/locale"?: string },
) => session["settings/i18n/locale"] ?? SOURCE_LOCALE;

export const WithLocale = ({ children }: PropsWithChildren) => {
  const locale = useSelector(read);

  return <I18nProvider locale={locale}>{children}</I18nProvider>;
};
