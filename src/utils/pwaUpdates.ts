const UPDATE_INTERVAL_MS = 60 * 60 * 1000;
export const PWA_UPDATE_AVAILABLE_EVENT = 'pwa-update-available';

export interface PwaUpdateAvailableEvent extends CustomEvent {
  detail: { worker: ServiceWorker };
}

let activateRequestedWorker: ((worker: ServiceWorker) => void) | null = null;

export function requestPwaUpdate(worker: ServiceWorker): void {
  activateRequestedWorker?.(worker);
}

export async function registerPwaUpdates(baseUrl: string): Promise<void> {
  if (!('serviceWorker' in navigator)) return;

  try {
    const serviceWorker = navigator.serviceWorker;
    let hadController = Boolean(serviceWorker.controller);
    let reloadRequested = false;
    let reloaded = false;
    let promptedWorker: ServiceWorker | null = null;

    serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      if (reloaded) return;
      if (reloadRequested) {
        reloaded = true;
        window.location.reload();
      }
    });

    activateRequestedWorker = (worker: ServiceWorker) => {
      reloadRequested = true;
      worker.postMessage({ type: 'SKIP_WAITING' });
    };

    const registration = await serviceWorker.register(`${baseUrl}sw.js`, {
      scope: baseUrl,
      updateViaCache: 'none',
    });

    const promptUpdate = () => {
      const waiting = registration.waiting;
      if (!waiting || !serviceWorker.controller || promptedWorker === waiting) return;
      promptedWorker = waiting;
      window.dispatchEvent(new CustomEvent(PWA_UPDATE_AVAILABLE_EVENT, {
        detail: { worker: waiting },
      }));
    };

    const watchInstalling = () => {
      const installing = registration.installing;
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'installed') promptUpdate();
      });
    };
    registration.addEventListener('updatefound', watchInstalling);
    watchInstalling();
    promptUpdate();

    let checking = false;
    const checkForUpdate = async () => {
      if (!navigator.onLine || document.visibilityState !== 'visible'
        || registration.installing || checking) return;
      checking = true;
      try {
        await registration.update();
      } catch (error) {
        console.warn('PWA update check failed:', error);
      } finally {
        checking = false;
      }
    };

    window.setInterval(() => void checkForUpdate(), UPDATE_INTERVAL_MS);
    window.addEventListener('online', () => void checkForUpdate());
    document.addEventListener('visibilitychange', () => void checkForUpdate());
    void checkForUpdate();
  } catch (error) {
    console.warn('PWA registration failed:', error);
  }
}