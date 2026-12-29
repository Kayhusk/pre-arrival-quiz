/** Share a successful startup, but allow another request to retry after a failed startup. */
export function retryingApplication<T>(load: () => Promise<T>): () => Promise<T> {
  let ready: Promise<T> | undefined;
  return () =>
    (ready ??= Promise.resolve()
      .then(load)
      .catch((error) => {
        ready = undefined;
        throw error;
      }));
}
