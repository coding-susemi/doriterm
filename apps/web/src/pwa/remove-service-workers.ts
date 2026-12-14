export interface ServiceWorkerHost {
  readonly serviceWorker?: Pick<ServiceWorkerContainer, "getRegistrations">;
  readonly caches?: Pick<CacheStorage, "keys" | "delete">;
}

/** A document whose origin cannot have registrations: Electron's `app://` page, or a sandboxed frame. */
function unsupportedOrigin(error: unknown): boolean {
  const name = typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";
  return name === "InvalidStateError" || name === "SecurityError";
}

export async function removeServiceWorkers(
  host: ServiceWorkerHost = { serviceWorker: navigator.serviceWorker, caches: globalThis.caches },
): Promise<{ readonly workers: number; readonly caches: number }> {
  let registrations: readonly ServiceWorkerRegistration[] = [];
  try {
    registrations = (await host.serviceWorker?.getRegistrations()) ?? [];
  } catch (error) {
    if (!unsupportedOrigin(error)) throw error;
  }
  const unregistered = await Promise.all(registrations.map((registration) => registration.unregister()));
  const names = (await host.caches?.keys()) ?? [];
  const deleted = await Promise.all(names.map((name) => host.caches?.delete(name) ?? Promise.resolve(false)));
  return { workers: unregistered.filter(Boolean).length, caches: deleted.filter(Boolean).length };
}
