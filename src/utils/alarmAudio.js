let unlockedAudio = null;

/**
 * Unlocks HTML audio playback and speech synthesis inside a user gesture
 * (e.g. "Slide to Set Alarm") so the destination alarm can ring reliably
 * later when triggered automatically by GPS/ETA updates.
 */
export function unlockAlarmAudio(url) {
  try {
    if (!unlockedAudio) {
      unlockedAudio = new Audio();
      unlockedAudio.preload = 'auto';
    }
    if (url) {
      unlockedAudio.src = url;
    }
    unlockedAudio.muted = true;
    unlockedAudio.loop = false;
    const playPromise = unlockedAudio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          unlockedAudio.pause();
          unlockedAudio.currentTime = 0;
          unlockedAudio.muted = false;
        })
        .catch(() => {
          unlockedAudio.muted = false;
        });
    } else {
      unlockedAudio.muted = false;
    }
  } catch (_e) {
    // ignore unlock failures
  }

  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const prime = new SpeechSynthesisUtterance('');
      prime.volume = 0;
      window.speechSynthesis.speak(prime);
      window.speechSynthesis.cancel();
    }
  } catch (_e) {
    // ignore speech unlock failures
  }
}

export function getAlarmAudioElement(url) {
  if (!unlockedAudio) {
    unlockedAudio = new Audio();
    unlockedAudio.preload = 'auto';
  }
  if (url && unlockedAudio.getAttribute('src') !== url) {
    unlockedAudio.src = url;
  }
  unlockedAudio.muted = false;
  unlockedAudio.loop = true;
  unlockedAudio.currentTime = 0;
  return unlockedAudio;
}

export function stopAlarmAudio() {
  if (unlockedAudio) {
    try {
      unlockedAudio.pause();
      unlockedAudio.currentTime = 0;
    } catch (_e) {
      // ignore
    }
  }
}
