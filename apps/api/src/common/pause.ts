/** Waits. A file of its own, so that a test of what waits replaces it and never sleeps. */
export const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
