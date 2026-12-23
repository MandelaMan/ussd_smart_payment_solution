import { registerSW, type RegisterSWOptions } from "virtual:pwa-register";

/**
 * Kept in its own module so the dev server does not have to resolve
 * `virtual:pwa-register` while transforming the update banner. That virtual
 * module exists for production builds; dev leaves the service worker off.
 */
export function registerProdServiceWorker(options?: RegisterSWOptions) {
  return registerSW(options);
}
