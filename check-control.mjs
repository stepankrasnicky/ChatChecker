import { AsyncLocalStorage } from 'node:async_hooks';

// Like account credentials, cancellation belongs to one check, never the whole server.
const control = new AsyncLocalStorage();
export const checkSignal = () => control.getStore();
export const cancelledError = () => new DOMException('Check cancelled.', 'AbortError');
export function throwIfCancelled(signal = checkSignal()) {
  if (signal?.aborted) throw cancelledError();
}
export function withCheckControl(signal, work) {
  return control.run(signal, async () => {
    throwIfCancelled();
    const result = await work();
    throwIfCancelled();
    return result;
  });
}
