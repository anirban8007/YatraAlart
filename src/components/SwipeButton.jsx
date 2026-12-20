import React, { useState, useRef } from 'react';

const SWIPEABLE_SIZE = 44;

export default function SwipeButton({ onSwipeSuccess, text = 'Slide to Set' }) {
  const [toggled, setToggled] = useState(false);
  const [posX, setPosX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const trackRef = useRef(null);
  const startPointerXRef = useRef(0);
  const startPosXRef = useRef(0);
  const maxRangeRef = useRef(0);

  const getMaxRange = () => {
    if (!trackRef.current) return 0;
    return Math.max(0, trackRef.current.clientWidth - SWIPEABLE_SIZE - 6);
  };

  const handlePointerDown = (e) => {
    if (toggled) return;
    maxRangeRef.current = getMaxRange();
    startPointerXRef.current = e.clientX;
    startPosXRef.current = posX;
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e) => {
    if (!dragging || toggled) return;
    const range = maxRangeRef.current || getMaxRange();
    if (range <= 0) return;
    const delta = e.clientX - startPointerXRef.current;
    const next = Math.max(0, Math.min(range, startPosXRef.current + delta));
    setPosX(next);
  };

  const handlePointerUp = () => {
    if (!dragging || toggled) return;
    setDragging(false);
    const range = maxRangeRef.current || getMaxRange();
    if (range > 0 && posX >= range - 30) {
      setPosX(range);
      setToggled(true);
      if (onSwipeSuccess) onSwipeSuccess();
    } else {
      setPosX(0);
    }
  };

  return (
    <div ref={trackRef} className="ya-swipe-container">
      <div
        className="ya-swipe-track"
        style={{
          width: `${posX + SWIPEABLE_SIZE}px`,
          transition: dragging ? 'none' : 'width 0.25s cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      />
      <span className="ya-swipe-text">{text}</span>
      <div
        role="slider"
        tabIndex={0}
        aria-label={text}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={toggled ? 100 : 0}
        className="ya-swipe-thumb"
        style={{
          transform: `translateX(${posX}px)`,
          transition: dragging ? 'none' : 'transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setToggled(true);
            if (onSwipeSuccess) onSwipeSuccess();
          }
        }}
      >
        <span className="ya-swipe-arrow">»</span>
      </div>
    </div>
  );
}
