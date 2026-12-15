import { clearPendingFailures } from "../errors.ts";

beforeAll(async () => {
  const { combineSlices, createSlice } = await import("@reduxjs/toolkit");
  const { configure, restoreSession } = await import("../session.ts");

  const setting = (name: string, initialState: string) =>
    createSlice({
      name,
      initialState,
      reducers: {
        set: (_state, action: { payload: string }) => action.payload,
      },
    });

  configure(
    combineSlices(
      setting("settings/i18n/locale", "en-US"),
      setting("settings/style/mode", "light"),
      setting("settings/style/skin", "default"),
    ),
  );
  await restoreSession();
});

afterEach(clearPendingFailures);
