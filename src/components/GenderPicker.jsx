import React, { useState, useEffect } from 'react';

export default function GenderPicker({ visible, defaultName = '', onSave }) {
  const [name, setName] = useState(defaultName);
  const [gender, setGender] = useState(null);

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

  const handleSave = () => {
    if (!name.trim() || !gender) return;
    onSave({ name: name.trim(), gender });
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
          className={`ya-gender-save-btn ${(!name.trim() || !gender) ? 'disabled' : ''}`}
          disabled={!name.trim() || !gender}
          onClick={handleSave}
        >
          Save & Continue →
        </button>
      </div>
    </div>
  );
}
