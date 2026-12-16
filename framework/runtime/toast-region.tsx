import type { ComponentType } from "react";
import type { UNSTABLE_ToastQueue } from "react-aria-components";
import { UNSTABLE_ToastRegion as ToastRegion } from "react-aria-components";
import { UNSAFE_PortalProvider as PortalProvider } from "react-aria/PortalProvider";

import { toasts } from "./errors";

export type QueuedToastItem = {
  content: Error;
  key: string;
  onClose?: () => void;
  timeout?: number;
};

export type ToastItem = {
  toast: QueuedToastItem;
};

export type ToastOutletProps = {
  className: string;
  getContainer: () => HTMLElement | null;
  notification: ComponentType<ToastItem>;
  title: string;
};

export const renderItem = (
  Notification: ToastOutletProps["notification"],
  { toast }: ToastItem,
) => <Notification toast={toast} />;

export const Region = ({
  className,
  getContainer,
  notification,
  title,
}: ToastOutletProps) => {
  const render = renderItem.bind(undefined, notification);

  return (
    <PortalProvider getContainer={getContainer}>
      <ToastRegion
        className={className}
        aria-label={title}
        queue={toasts as unknown as UNSTABLE_ToastQueue<Error>}
      >
        {render}
      </ToastRegion>
    </PortalProvider>
  );
};

export default Region;
