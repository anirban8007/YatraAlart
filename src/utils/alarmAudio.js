import { alarmAudioService } from '../platform/platformAdapter';

/**
 * Unlocks HTML audio playback and speech synthesis inside a user gesture
 * (e.g. "Slide to Set Alarm") so the destination alarm can ring reliably
 * later when triggered automatically by GPS/ETA updates.
 */
export function unlockAlarmAudio(url) {
  alarmAudioService.unlock(url);
}

export function getAlarmAudioElement(url) {
  return alarmAudioService.getAudioElement(url);
}

export function stopAlarmAudio() {
  alarmAudioService.stopAudio();
}
