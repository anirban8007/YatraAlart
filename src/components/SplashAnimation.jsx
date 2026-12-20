import React from 'react';

export default function SplashAnimation() {
  return (
    <div className="ya-splash-container">
      <div className="ya-splash-blobs">
        <div className="ya-blob ya-blob-rose" />
        <div className="ya-blob ya-blob-coral" />
        <div className="ya-blob ya-blob-teal" />
        <div className="ya-blob ya-blob-gold" />
        <div className="ya-blob ya-blob-pink" />
        <div className="ya-blob ya-blob-purple" />
        <div className="ya-blob ya-blob-green" />
      </div>

      <div className="ya-splash-blur" />

      <div className="ya-splash-dots" aria-hidden="true">
        <div className="ya-dot ya-dot-1" />
        <div className="ya-dot ya-dot-2" />
        <div className="ya-dot ya-dot-3" />
        <div className="ya-dot ya-dot-4" />
      </div>

      <div className="ya-splash-branding">
        <div className="ya-splash-icon-box">
          <img src="/images/icon.png" alt="YatraAlert" className="ya-splash-icon-img" />
        </div>
        <div className="ya-splash-app-name">YatraAlert</div>
      </div>
    </div>
  );
}
