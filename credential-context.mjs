import { AsyncLocalStorage } from 'node:async_hooks';

// Each asynchronous check gets its own credentials, even when users overlap.
const credentials = new AsyncLocalStorage();
export const withCredentials = (value, action) => credentials.run(value, action);
export const currentCredentials = () => credentials.getStore();
