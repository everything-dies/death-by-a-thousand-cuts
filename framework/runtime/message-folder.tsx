import { Suspense, useDeferredValue } from "react";
import { useLocale } from "react-aria-components";
import { IntlProvider } from "react-intl";

import { useMessages } from "./i18n.ts";
import { useInterim } from "./interim.ts";
import type { MessageFolderProps, MessagesSpec, Passed } from "./types.ts";

export const MessageContent = ({
  Component,
  props,
  spec,
}: MessageFolderProps) => {
  const { locale } = useLocale();
  const deferred = useDeferredValue(locale);
  const messages = useMessages(spec, deferred);

  return (
    <IntlProvider
      defaultLocale={messages.defaultLocale}
      locale={messages.locale}
      messages={messages.messages}
    >
      <Component {...props} />
    </IntlProvider>
  );
};

export const StaticMessageFolder = (
  Component: MessageFolderProps["Component"],
  spec: MessagesSpec,
  props: Passed,
) => {
  const { locale } = useLocale();
  const deferred = useDeferredValue(locale);
  const messages = useMessages(spec, deferred);

  return (
    <IntlProvider
      defaultLocale={messages.defaultLocale}
      locale={messages.locale}
      messages={messages.messages}
    >
      <Component {...props} />
    </IntlProvider>
  );
};

export const MessageFolder = (
  Component: MessageFolderProps["Component"],
  spec: MessagesSpec,
  props: Passed,
) => {
  const interim = useInterim();

  const content = (
    <MessageContent Component={Component} props={props} spec={spec} />
  );

  return interim ? content : <Suspense fallback={null}>{content}</Suspense>;
};
