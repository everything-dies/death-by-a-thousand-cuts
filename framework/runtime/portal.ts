export const ROOT_CLASS = "components/root";

export const portalContainer = (): HTMLElement | null =>
  typeof document === "undefined"
    ? null
    : document.querySelector<HTMLElement>(`[class~="${ROOT_CLASS}"]`);
