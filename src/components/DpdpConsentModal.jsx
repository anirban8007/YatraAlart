import React, { useState } from 'react';
import { DPDP_COPY, saveDpdpConsent } from '../utils/dpdpCompliance';

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'bn', label: 'বাংলা' },
];

export default function DpdpConsentModal({ visible, userId = 'guest', onAccept, onDecline }) {
  const [lang, setLang] = useState('en');
  const [checks, setChecks] = useState({
    gps_active_trips: true,
    profile_name_gender: true,
    emergency_contacts: true,
    anonymized_corridor_agg: false,
  });
  const [saving, setSaving] = useState(false);

  if (!visible) return null;

  const copy = DPDP_COPY[lang] || DPDP_COPY.en;
  const requiredOk =
    checks.gps_active_trips && checks.profile_name_gender && checks.emergency_contacts;

  const handleToggle = (key) => {
    setChecks((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSave = async () => {
    if (!requiredOk || saving) return;
    setSaving(true);
    const saved = await saveDpdpConsent({ ...checks, language: lang }, userId);
    setSaving(false);
    onAccept?.(saved);
  };

  return (
    <div className="ya-dpdp-overlay" role="dialog" aria-modal="true" aria-label="Privacy and consent">
      <div className="ya-dpdp-card">
        <div className="ya-dpdp-header">
          <div className="ya-dpdp-badge">DPDP RULES 2025</div>
          <div className="ya-dpdp-lang-row" role="group" aria-label="Select language">
            {LANGUAGES.map((l) => (
              <button
                key={l.code}
                type="button"
                className={`ya-dpdp-lang-btn ${lang === l.code ? 'active' : ''}`}
                onClick={() => setLang(l.code)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>

        <h2 className="ya-dpdp-title">{copy.title}</h2>
        <p className="ya-dpdp-subtitle">{copy.subtitle}</p>

        <div className="ya-dpdp-items">
          {copy.items.map((item) => (
            <label key={item.key} className="ya-dpdp-item">
              <input
                type="checkbox"
                checked={Boolean(checks[item.key])}
                onChange={() => handleToggle(item.key)}
              />
              <div className="ya-dpdp-item-body">
                <div className="ya-dpdp-item-title">
                  {item.title}{' '}
                  <span className={`ya-dpdp-req ${item.required ? 'req' : 'opt'}`}>
                    {item.required ? 'Required' : 'Optional'}
                  </span>
                </div>
                <div className="ya-dpdp-item-desc">{item.desc}</div>
              </div>
            </label>
          ))}
        </div>

        <div className="ya-dpdp-note">🔒 {copy.retentionNote}</div>

        <div className="ya-dpdp-actions">
          {onDecline && (
            <button type="button" className="ya-dpdp-decline-btn" onClick={onDecline}>
              {copy.declineBtn}
            </button>
          )}
          <button
            type="button"
            className="ya-dpdp-accept-btn"
            disabled={!requiredOk || saving}
            onClick={handleSave}
          >
            {saving ? 'Saving...' : copy.acceptBtn}
          </button>
        </div>
      </div>
    </div>
  );
}
