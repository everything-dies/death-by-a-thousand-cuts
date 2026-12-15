import "vite/client";

declare global {
  interface ImportMetaEnv {
    readonly FRAMEWORK_SESSION_DEVTOOLS_NAME?: string;
    readonly FRAMEWORK_SESSION_STORAGE_KEY?: string;
  }
}
