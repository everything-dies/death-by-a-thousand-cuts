import { createAction } from "@reduxjs/toolkit";

import { awaitResources } from "#framework/runtime/route";
import { restoreSession, store } from "#framework/runtime/session";

export const setLocale = createAction<string>("settings/i18n/locale/set");
export const setMode = createAction<string>("settings/style/mode/set");
export const setSkin = createAction<string>("settings/style/skin/set");

export const isSetting = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

export const restore = restoreSession;

export const synchronize = async ({
  globals: { locale, mode, skin },
}: {
  globals: { locale?: unknown; mode?: unknown; skin?: unknown };
}) => {
  await restore();

  if (isSetting(locale)) store.dispatch(setLocale(locale));

  if (isSetting(mode)) store.dispatch(setMode(mode));

  if (isSetting(skin)) store.dispatch(setSkin(skin));

  await awaitResources();
};
