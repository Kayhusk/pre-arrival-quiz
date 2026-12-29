import { AsyncLocalStorage } from "node:async_hooks";

// For presentation only. Access is decided before the application handles a request.
export const staffDisplay = new AsyncLocalStorage<{ open: boolean }>();
export const showLocalNotice = () => staffDisplay.getStore()?.open === true;
