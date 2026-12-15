export const unsubscribe = <Value>(
  _receive: (value: Value) => void,
  stop: () => void,
) => stop();
