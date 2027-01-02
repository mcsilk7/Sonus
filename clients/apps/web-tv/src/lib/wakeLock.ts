/**
 * Screen Wake Lock helper for Web-TV browsers (Wake Lock API) + Samsung Tizen TV
 * (`webapis.appcommon.setScreenSaver`). Keeps the TV screen active during audio playback.
 */

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

declare global {
  interface Window {
    webapis?: {
      appcommon?: {
        setScreenSaver?: (state: number) => void;
      };
    };
  }
}

let sentinel: WakeLockSentinelLike | null = null;
let desiredActive = false;

async function acquireBrowserWakeLock(): Promise<void> {
  try {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (nav.wakeLock && !sentinel) {
      sentinel = await nav.wakeLock.request('screen');
    }
  } catch {
    // Browser may require active visible tab or omit Wake Lock API
  }

  try {
    // Tizen AppCommon ScreenSaverState: SCREEN_SAVER_OFF = 0
    window.webapis?.appcommon?.setScreenSaver?.(0);
  } catch {
    // Ignore outside Tizen runtime
  }
}

async function releaseBrowserWakeLock(): Promise<void> {
  if (sentinel) {
    try {
      await sentinel.release();
    } catch {
      // Ignore release errors
    }
    sentinel = null;
  }

  try {
    // Tizen AppCommon ScreenSaverState: SCREEN_SAVER_ON = 1
    window.webapis?.appcommon?.setScreenSaver?.(1);
  } catch {
    // Ignore outside Tizen runtime
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && desiredActive) {
      sentinel = null;
      void acquireBrowserWakeLock();
    }
  });
}

export function setTvWakeLock(active: boolean): void {
  desiredActive = active;
  if (active) {
    void acquireBrowserWakeLock();
  } else {
    void releaseBrowserWakeLock();
  }
}
