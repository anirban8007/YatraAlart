import React, { useState } from 'react';
import { verifySosCode } from '../utils/api';
import { setJSON } from '../utils/storage';
import ShakeAnimation from './ShakeAnimation';

export default function SosModal({ visible, onClose, onComplete }) {
  const [step, setStep] = useState('count');
  const [contactCount, setContactCount] = useState(1);
  const [contactIndex, setContactIndex] = useState(0);
  const [contacts, setContacts] = useState([]);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('I need help! Please call me immediately.');

  if (!visible) return null;

  async function handleVerify() {
    if (!name) {
      setError('Please enter a name');
      return;
    }
    if (!/^\d{5}$/.test(code)) {
      setError('Enter a 5-digit code');
      return;
    }

    setError('Verifying...');
    const data = await verifySosCode(code);
    if (data?.chat_id) {
      const newContacts = [...contacts, { name, chat_id: String(data.chat_id) }];
      setContacts(newContacts);
      setName('');
      setCode('');
      setError('');

      if (contactIndex + 1 >= contactCount) {
        setStep('message');
      } else {
        setContactIndex(contactIndex + 1);
      }
    } else {
      setError(data?.error || 'Invalid code');
    }
  }

  async function handleSave() {
    await setJSON('sosContacts', contacts);
    await setJSON('sosContactCount', contactCount);
    await setJSON('sosCustomMessage', message);
    await setJSON('sosSetupDone', true);
    onComplete?.();
    onClose?.();
  }

  return (
    <div className="ya-sos-modal-overlay" role="dialog" aria-modal="true">
      <div className="ya-sos-modal-box">
        {step === 'count' && (
          <>
            <h3 className="ya-sos-modal-title">🆘 Link Telegram Contacts</h3>
            <p className="ya-sos-modal-text">How many contacts do you want to alert?</p>
            <div className="ya-sos-modal-pills">
              {[1, 2, 3].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setContactCount(n)}
                  className={`ya-sos-modal-pill ${contactCount === n ? 'active' : ''}`}
                >
                  {n}
                </button>
              ))}
            </div>
            <button type="button" className="ya-sos-modal-btn" onClick={() => setStep('contact')}>
              Begin Setup →
            </button>
            <button type="button" className="ya-sos-modal-cancel" onClick={onClose}>
              Cancel
            </button>
          </>
        )}

        {step === 'contact' && (
          <>
            <h3 className="ya-sos-modal-title">
              Contact {contactIndex + 1} of {contactCount}
            </h3>
            <div className="ya-sos-modal-instructions">
              1. Open Telegram
              <br />
              2. Search @YatraAlertbot
              <br />
              3. Press Start
              <br />
              4. Send ANY 5-digit code to the bot (e.g. 12345)
              <br />
              5. Enter the exact same 5-digit code below
            </div>
            <input
              type="text"
              className="ya-sos-modal-input"
              placeholder="Contact Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              type="text"
              inputMode="numeric"
              className="ya-sos-modal-input"
              placeholder="5-digit code you sent"
              value={code}
              maxLength={5}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 5))}
            />
            {error && <div className="ya-sos-modal-error">{error}</div>}
            <button type="button" className="ya-sos-modal-btn" onClick={handleVerify}>
              {contactIndex + 1 === contactCount ? 'Verify & Finish ✓' : 'Verify & Next →'}
            </button>
            <button type="button" className="ya-sos-modal-cancel" onClick={onClose}>
              Cancel
            </button>
          </>
        )}

        {step === 'message' && (
          <>
            <h3 className="ya-sos-modal-title">Custom Message</h3>
            {contacts.map((c, i) => (
              <div key={i} className="ya-sos-modal-chip">
                👤 {c.name} ✅
              </div>
            ))}
            <textarea
              className="ya-sos-modal-input"
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            <div className="ya-sos-modal-shake-guide">
              <ShakeAnimation compact />
              <div className="ya-sos-modal-shake-tip">
                💡 Tip: Shake LEFT → RIGHT → LEFT (within 2s) to trigger SOS
              </div>
            </div>
            <button type="button" className="ya-sos-modal-btn success" onClick={handleSave}>
              Save Contacts ✓
            </button>
          </>
        )}
      </div>
    </div>
  );
}
