import { useOpenFeatureClient } from "@openfeature/react-sdk";
import { ProviderEvents } from "@openfeature/web-sdk";
import type { Client } from "@openfeature/web-sdk";
import { useSyncExternalStore } from "react";

export const attach = (
  client: Client,
  signal: AbortSignal,
  notify: () => void,
  event: ProviderEvents,
) => client.addHandler(event, notify, { signal });

export const subscribe = (client: Client, notify: () => void) => {
  const controller = new AbortController();
  Object.values(ProviderEvents).forEach(
    attach.bind(undefined, client, controller.signal, notify),
  );

  return controller.abort.bind(controller);
};

export const useValue = <Value>(client: Client, snapshot: () => Value) =>
  useSyncExternalStore(subscribe.bind(undefined, client), snapshot, snapshot);

export const useBooleanFlagValue = (name: string, fallback: boolean) => {
  const client = useOpenFeatureClient();

  return useValue(client, client.getBooleanValue.bind(client, name, fallback));
};

export const useNumberFlagValue = (name: string, fallback: number) => {
  const client = useOpenFeatureClient();

  return useValue(client, client.getNumberValue.bind(client, name, fallback));
};

export const useStringFlagValue = (name: string, fallback: string) => {
  const client = useOpenFeatureClient();

  return useValue(client, client.getStringValue.bind(client, name, fallback));
};
