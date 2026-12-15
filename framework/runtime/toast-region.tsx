import { UNSTABLE_ToastRegion as ToastRegion } from "react-aria-components";
import { UNSAFE_PortalProvider as PortalProvider } from "react-aria/PortalProvider";

import { toasts } from "./errors";
import type { ToastItem, ToastOutletProps } from "./types";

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
      <ToastRegion className={className} aria-label={title} queue={toasts}>
        {render}
      </ToastRegion>
    </PortalProvider>
  );
};

export default Region;
