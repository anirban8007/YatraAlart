/**
 * YatraAlert — Lightweight Platform Adapter Layer
 *
 * Isolates browser-specific APIs behind clean, web-compatible wrappers so the
 * app can later be wrapped with Capacitor Android without modifying UI, routing,
 * or alarm logic.
 *
 * On standard web browsers, `isNativeApp()` returns `false` and every wrapper
 * delegates 1:1 to the exact underlying browser API.
 */

export function isNativeApp() {
  return (
    typeof window !== 'undefined' &&
    typeof window.Capacitor !== 'undefined' &&
    typeof window.Capacitor.isNativePlatform === 'function' &&
    Boolean(window.Capacitor.isNativePlatform())
  );
}

// ── 1. Geolocation Service ──────────────────────────────────────────

export const locationService = {
  isSupported() {
    return typeof navigator !== 'undefined' && Boolean(navigator.geolocation);
  },

  watchPosition(onSuccess, onError, options) {
    if (!this.isSupported()) return null;
    return navigator.geolocation.watchPosition(onSuccess, onError, options);
  },

  clearWatch(watchId) {
    if (!this.isSupported() || watchId === null || watchId === undefined) return;
    navigator.geolocation.clearWatch(watchId);
  },

  getCurrentPosition(options) {
    return new Promise((resolve, reject) => {
      if (!this.isSupported()) {
        reject(new Error('Geolocation API is not supported by this browser.'));
        return;
      }
      navigator.geolocation.getCurrentPosition(resolve, reject, options);
    });
  },
};

// ── 2. Alarm Audio, Speech & Vibration Service ──────────────────────

let sharedAlarmAudio = null;

export const alarmAudioService = {
  unlock(url) {
    try {
      if (!sharedAlarmAudio) {
        sharedAlarmAudio = new Audio();
        sharedAlarmAudio.preload = 'auto';
      }
      if (url) {
        sharedAlarmAudio.src = url;
      }
      sharedAlarmAudio.muted = true;
      sharedAlarmAudio.loop = false;
      const playPromise = sharedAlarmAudio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            sharedAlarmAudio.pause();
            sharedAlarmAudio.currentTime = 0;
            sharedAlarmAudio.muted = false;
          })
          .catch(() => {
            sharedAlarmAudio.muted = false;
          });
      } else {
        sharedAlarmAudio.muted = false;
      }
    } catch (_e) {
      // ignore unlock failures
    }

    try {
      if (this.isSpeechSupported()) {
        const prime = new SpeechSynthesisUtterance('');
        prime.volume = 0;
        window.speechSynthesis.speak(prime);
        window.speechSynthesis.cancel();
      }
    } catch (_e) {
      // ignore speech unlock failures
    }
  },

  getAudioElement(url) {
    if (!sharedAlarmAudio) {
      sharedAlarmAudio = new Audio();
      sharedAlarmAudio.preload = 'auto';
    }
    if (url && sharedAlarmAudio.getAttribute('src') !== url) {
      sharedAlarmAudio.src = url;
    }
    sharedAlarmAudio.muted = false;
    sharedAlarmAudio.loop = true;
    sharedAlarmAudio.currentTime = 0;
    return sharedAlarmAudio;
  },

  stopAudio() {
    if (sharedAlarmAudio) {
      try {
        sharedAlarmAudio.pause();
        sharedAlarmAudio.currentTime = 0;
      } catch (_e) {
        // ignore
      }
    }
  },

  createPreviewAudio(url) {
    return new Audio(url);
  },

  isSpeechSupported() {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  },

  speak(text, { rate = 1, pitch = 1, volume = 1 } = {}) {
    if (!this.isSpeechSupported()) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = rate;
      utterance.pitch = pitch;
      utterance.volume = volume;
      window.speechSynthesis.speak(utterance);
    } catch (_e) {
      // ignore speech errors
    }
  },

  cancelSpeech() {
    if (!this.isSpeechSupported()) return;
    try {
      window.speechSynthesis.cancel();
    } catch (_e) {
      // ignore
    }
  },

  vibrate(pattern) {
    if (typeof navigator === 'undefined' || !navigator.vibrate) return;
    try {
      navigator.vibrate(pattern);
    } catch (_e) {
      // ignore
    }
  },

  stopVibration() {
    if (typeof navigator === 'undefined' || !navigator.vibrate) return;
    try {
      navigator.vibrate(0);
    } catch (_e) {
      // ignore
    }
  },
};

// ── 3. Screen Wake Lock Service ─────────────────────────────────────

export const wakeLockService = {
  isSupported() {
    return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  },

  async request(type = 'screen') {
    if (!this.isSupported()) return null;
    try {
      return await navigator.wakeLock.request(type);
    } catch (_e) {
      return null;
    }
  },

  release(sentinel) {
    if (!sentinel) return;
    try {
      sentinel.release();
    } catch (_e) {
      // ignore
    }
  },
};

// ── 4. Local / Push Notification Service ────────────────────────────

export const notificationService = {
  getPermission() {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return Notification.permission;
  },

  async requestPermission() {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    try {
      return await Notification.requestPermission();
    } catch (err) {
      console.warn('Notification permission check failed:', err);
      return 'unsupported';
    }
  },

  show(title, options) {
    if (this.getPermission() !== 'granted') return null;
    try {
      return new Notification(title, options);
    } catch (err) {
      console.warn('Error triggering notification popup:', err);
      return null;
    }
  },
};

// ── 5. Local & Session Storage Service ──────────────────────────────

export const storageService = {
  getItem(key) {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  },

  setItem(key, value) {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, String(value));
  },

  removeItem(key) {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(key);
  },

  getSessionItem(key) {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    return window.sessionStorage.getItem(key);
  },

  setSessionItem(key, value) {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(key, String(value));
  },

  removeSessionItem(key) {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.removeItem(key);
  },

  getLocalStorageRef() {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : undefined;
  },
};
