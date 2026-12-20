import React, { useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { DEFAULT_RINGTONE } from '../constants/ringtones';
import { unlockAlarmAudio } from '../utils/alarmAudio';
import SwipeButton from './SwipeButton';

export default function AlarmPanel({ avgSpeed = 0 }) {
  const {
    currentDurationMin,
    alarmMinutes,
    setAlarmMinutes,
    alarmSet,
    setAlarmSet,
    hasSpeedExceeded2mps,
    selectedRingtone,
  } = useApp();

  const totalMinutes = currentDurationMin || 0;

  let minAlarm = 1;
  let maxAlarm = 60;

  if (totalMinutes > 0) {
    if (totalMinutes <= 5) {
      minAlarm = 1;
      maxAlarm = Math.max(2, totalMinutes - 1);
    } else if (totalMinutes <= 15) {
      minAlarm = 1;
      maxAlarm = Math.max(3, totalMinutes - 2);
    } else if (totalMinutes <= 45) {
      minAlarm = 2;
      maxAlarm = Math.max(5, totalMinutes - 4);
    } else {
      minAlarm = 5;
      maxAlarm = Math.min(120, Math.max(10, totalMinutes - 10));
    }
  }

  useEffect(() => {
    if (!alarmSet) {
      if (alarmMinutes > maxAlarm) {
        setAlarmMinutes(maxAlarm);
      } else if (alarmMinutes < minAlarm) {
        setAlarmMinutes(minAlarm);
      }
    }
  }, [maxAlarm, minAlarm, alarmSet, alarmMinutes, setAlarmMinutes]);

  if (currentDurationMin !== null && currentDurationMin !== undefined && currentDurationMin < 2) {
    return null;
  }

  const currentValue = Math.max(minAlarm, Math.min(alarmMinutes || 5, maxAlarm));

  return (
    <div className="ya-alarm-panel">
      <div className="ya-alarm-header">
        <span className="ya-alarm-title">🔔 Destination Alarm</span>
        {!hasSpeedExceeded2mps && (
          <span className="ya-stationary-badge">Waiting for 2 m/s movement</span>
        )}
      </div>

      {!alarmSet ? (
        <>
          <div className="ya-alarm-display">{currentValue} minutes before arrival</div>

          <div className="ya-slider-wrapper">
            <input
              type="range"
              className="ya-slider"
              min={minAlarm}
              max={maxAlarm}
              step={1}
              value={currentValue}
              onChange={(e) => setAlarmMinutes(Math.round(Number(e.target.value)))}
            />
            <div className="ya-range-labels">
              <span>{minAlarm}m</span>
              <span>{maxAlarm}m</span>
            </div>
          </div>

          <div className="ya-presets-row">
            {[2, 5, 10, 15].map((preset) => {
              if (preset < minAlarm || preset > maxAlarm) return null;
              const isSelected = currentValue === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  className={`ya-preset-chip ${isSelected ? 'active' : ''}`}
                  onClick={() => setAlarmMinutes(preset)}
                >
                  {preset} min
                </button>
              );
            })}
          </div>

          <SwipeButton
            text="Slide to Set Alarm"
            onSwipeSuccess={() => {
              unlockAlarmAudio(selectedRingtone?.url || DEFAULT_RINGTONE.url);
              setAlarmSet(true);
            }}
          />
        </>
      ) : (
        <div className="ya-alarm-active-box">
          <div className="ya-alarm-active-text">
            {hasSpeedExceeded2mps ? '✅ Alarm Active' : '⏳ Alarm Armed'}: Alerts {currentValue}m before arrival
          </div>
          <div className="ya-alarm-active-sub">
            {hasSpeedExceeded2mps
              ? `Moving at ${(avgSpeed || 0).toFixed(0)} km/h • Will ring ${currentValue}m before destination`
              : 'Waiting for initial movement (≥ 2 m/s / 7.2 km/h) • Will not ring until journey starts'}
          </div>
          <button type="button" className="ya-alarm-cancel-btn" onClick={() => setAlarmSet(false)}>
            Cancel Alarm
          </button>
        </div>
      )}
    </div>
  );
}
