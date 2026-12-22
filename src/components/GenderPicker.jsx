import React, { useState, useEffect } from 'react';

export default function GenderPicker({ visible, defaultName = '', onSave }) {
  const [name, setName] = useState(defaultName);
  const [gender, setGender] = useState(null);
  const [ageGroup, setAgeGroup] = useState('adult'); // 'adult' | 'minor'
  const [parentName, setParentName] = useState('');
  const [parentContact, setParentContact] = useState('');
  const [parentConsent, setParentConsent] = useState(false);

  useEffect(() => {
    if (defaultName && !name) {
      setName(defaultName);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultName]);

  if (!visible) return null;

  const options = [
    { key: 'male', label: '👨 Male', pronoun: 'him' },
    { key: 'female', label: '👩 Female', pronoun: 'her' },
    { key: 'other', label: '🧑 Other', pronoun: 'them' },
  ];

  const isMinor = ageGroup === 'minor';
  const minorGateOk =
    !isMinor || (parentName.trim().length > 0 && parentContact.trim().length >= 5 && parentConsent);
  const canSave = Boolean(name.trim() && gender && minorGateOk);

  const handleSave = () => {
    if (!canSave) return;
    onSave({
      name: name.trim(),
      gender,
      isMinor,
      nonEssentialTrackingDisabled: isMinor,
      promotionalBannersDisabled: isMinor,
      ...(isMinor
        ? {
            parentGuardianName: parentName.trim(),
            parentGuardianContact: parentContact.trim(),
            parentConsentVerified: true,
          }
        : {}),
    });
  };

  return (
    <div className="ya-gender-overlay" role="dialog" aria-modal="true">
      <div className="ya-gender-card">
        <div className="ya-gender-emoji">🆘</div>
        <h2 className="ya-gender-title">Emergency Profile</h2>
        <p className="ya-gender-subtitle">This info personalizes your SOS alerts.</p>

        <label className="ya-gender-label" htmlFor="gender-name-input">Your Name</label>
        <input
          id="gender-name-input"
          type="text"
          className="ya-gender-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Anirban"
          autoCorrect="off"
        />

        <div className="ya-gender-label">Your Gender</div>
        <div className="ya-gender-options">
          {options.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`ya-gender-option-btn ${gender === opt.key ? 'selected' : ''}`}
              onClick={() => setGender(opt.key)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* DPDP Section 9 / Rule 10: Optional Age Confirmation & Parental Guardian Gate */}
        <div className="ya-gender-label" style={{ marginTop: 12 }}>Age Confirmation (Optional — DPDP Sec. 9)</div>
        <div className="ya-gender-options">
          <button
            type="button"
            className={`ya-gender-option-btn ${ageGroup === 'adult' ? 'selected' : ''}`}
            onClick={() => setAgeGroup('adult')}
          >
            18 or older
          </button>
          <button
            type="button"
            className={`ya-gender-option-btn ${ageGroup === 'minor' ? 'selected' : ''}`}
            onClick={() => setAgeGroup('minor')}
          >
            Under 18
          </button>
        </div>

        {isMinor && (
          <div className="ya-minor-gate-box">
            <div className="ya-minor-gate-title">🛡️ Parent / Guardian Consent Required</div>
            <p className="ya-minor-gate-desc">
              For travelers under 18, a verified parent/guardian must be linked. Non-essential tracking and promotional banners are strictly disabled.
            </p>
            <input
              type="text"
              className="ya-gender-input"
              placeholder="Parent / Guardian Full Name"
              value={parentName}
              onChange={(e) => setParentName(e.target.value)}
            />
            <input
              type="text"
              className="ya-gender-input"
              placeholder="Parent Phone or Email"
              value={parentContact}
              onChange={(e) => setParentContact(e.target.value)}
            />
            <label className="ya-minor-check">
              <input
                type="checkbox"
                checked={parentConsent}
                onChange={(e) => setParentConsent(e.target.checked)}
              />
              <span>I confirm verifiable parent/guardian consent to link them as Guardian.</span>
            </label>
          </div>
        )}

        {name.trim() && gender && (
          <div className="ya-gender-preview">
            <div className="ya-gender-preview-label">SOS message preview:</div>
            <div className="ya-gender-preview-text">
              🚨 {name.trim()} needs help! Please call {options.find((o) => o.key === gender)?.pronoun}.
            </div>
          </div>
        )}

        <button
          type="button"
          className={`ya-gender-save-btn ${!canSave ? 'disabled' : ''}`}
          disabled={!canSave}
          onClick={handleSave}
        >
          Save & Continue →
        </button>
      </div>
    </div>
  );
}
