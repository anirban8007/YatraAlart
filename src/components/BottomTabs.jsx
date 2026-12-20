import React from 'react';
import { NavLink } from 'react-router-dom';

const TABS = [
  { to: '/tabs/client', label: 'Yatra', icon: '🧭' },
  { to: '/tabs/stations', label: 'Stations', icon: '🚆' },
  { to: '/tabs/admin', label: 'Guardian', icon: '🛡️' },
  { to: '/tabs/profile', label: 'Settings', icon: '⚙️' },
];

export default function BottomTabs() {
  return (
    <nav className="ya-tab-bar" aria-label="Main navigation">
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          className={({ isActive }) => `ya-tab-item ${isActive ? 'active' : ''}`}
        >
          <span className="ya-tab-icon">{tab.icon}</span>
          <span className="ya-tab-label">{tab.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
