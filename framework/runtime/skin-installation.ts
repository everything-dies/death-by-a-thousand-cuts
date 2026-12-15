export const pendingSkins = new Set<Promise<void>>();

export const trackSkin = (installation: Promise<void>) => {
  pendingSkins.add(installation);

  const clear = () => {
    pendingSkins.delete(installation);
  };

  void installation.then(clear, clear);
};

export const awaitSkins = () => Promise.allSettled(pendingSkins);
