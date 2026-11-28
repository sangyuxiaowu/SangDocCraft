// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PWA_UPDATE_AVAILABLE_EVENT,
  registerPwaUpdates,
  requestPwaUpdate,
} from './pwaUpdates';

function setup(controlled = true) {
  vi.useFakeTimers();
  const waiting = Object.assign(new EventTarget(), { postMessage: vi.fn() });
  const registration = Object.assign(new EventTarget(), {
    waiting: null as typeof waiting | null,
    installing: null as (EventTarget & { state: string }) | null,
    update: vi.fn().mockResolvedValue(undefined),
  });
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: controlled ? {} : null,
    register: vi.fn().mockResolvedValue(registration),
  });
  const documentMock = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const windowMock = Object.assign(new EventTarget(), {
    setInterval,
    confirm: vi.fn().mockReturnValue(true),
    location: { reload: vi.fn() },
  });
  const navigatorMock = { serviceWorker, onLine: true };
  vi.stubGlobal('navigator', navigatorMock);
  vi.stubGlobal('document', documentMock);
  vi.stubGlobal('window', windowMock);
  return { waiting, registration, serviceWorker, documentMock, windowMock, navigatorMock };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PWA updates', () => {
  it('uses the deployment base and bypasses the HTTP cache for worker updates', async () => {
    const { serviceWorker, registration } = setup();
    await registerPwaUpdates('/SangDocCraft/');
    expect(serviceWorker.register).toHaveBeenCalledWith('/SangDocCraft/sw.js', {
      scope: '/SangDocCraft/', updateViaCache: 'none',
    });
    expect(registration.update).toHaveBeenCalledOnce();
  });

  it('checks hourly, on reconnect, and on returning to the foreground', async () => {
    const { registration, documentMock, windowMock, navigatorMock } = setup();
    await registerPwaUpdates('/');
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(registration.update).toHaveBeenCalledTimes(2);
    navigatorMock.onLine = false;
    windowMock.dispatchEvent(new Event('online'));
    expect(registration.update).toHaveBeenCalledTimes(2);
    navigatorMock.onLine = true;
    windowMock.dispatchEvent(new Event('online'));
    await Promise.resolve();
    documentMock.visibilityState = 'hidden';
    documentMock.dispatchEvent(new Event('visibilitychange'));
    expect(registration.update).toHaveBeenCalledTimes(3);
    documentMock.visibilityState = 'visible';
    documentMock.dispatchEvent(new Event('visibilitychange'));
    expect(registration.update).toHaveBeenCalledTimes(4);
  });

  it('activates a waiting update only after the user requests it and reloads once', async () => {
    const { waiting, registration, serviceWorker, windowMock } = setup();
    const updateListener = vi.fn();
    windowMock.addEventListener(PWA_UPDATE_AVAILABLE_EVENT, updateListener);
    registration.waiting = waiting;
    await registerPwaUpdates('/');
    expect(updateListener).toHaveBeenCalledOnce();
    expect(waiting.postMessage).not.toHaveBeenCalled();

    requestPwaUpdate(waiting as unknown as ServiceWorker);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(windowMock.location.reload).not.toHaveBeenCalled();
    serviceWorker.dispatchEvent(new Event('controllerchange'));
    serviceWorker.dispatchEvent(new Event('controllerchange'));
    expect(windowMock.location.reload).toHaveBeenCalledOnce();
  });

  it('detects a newly installed update and waits until the user requests activation', async () => {
    const { waiting, registration, windowMock } = setup();
    const updateListener = vi.fn();
    windowMock.addEventListener(PWA_UPDATE_AVAILABLE_EVENT, updateListener);
    await registerPwaUpdates('/');
    const installing = Object.assign(new EventTarget(), { state: 'installing' });
    registration.installing = installing;
    registration.dispatchEvent(new Event('updatefound'));
    registration.waiting = waiting;
    installing.state = 'installed';
    installing.dispatchEvent(new Event('statechange'));
    installing.dispatchEvent(new Event('statechange'));
    expect(updateListener).toHaveBeenCalledOnce();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(windowMock.location.reload).not.toHaveBeenCalled();
  });

  it('does not prompt or reload on the first offline installation', async () => {
    const { registration, waiting, serviceWorker, windowMock } = setup(false);
    registration.waiting = waiting;
    await registerPwaUpdates('/');
    serviceWorker.dispatchEvent(new Event('controllerchange'));
    expect(windowMock.confirm).not.toHaveBeenCalled();
    expect(windowMock.location.reload).not.toHaveBeenCalled();
  });

  it('handles offline update failures without an unhandled rejection', async () => {
    const { registration } = setup();
    registration.update.mockRejectedValue(new Error('offline'));
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await registerPwaUpdates('/');
    await Promise.resolve();
    expect(warning).toHaveBeenCalledWith('PWA update check failed:', expect.any(Error));
  });
});