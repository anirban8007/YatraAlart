import React, { useState, useEffect } from 'react';
import { useRole } from '../context/RoleContext';
import { alertDialog } from '../context/AlertContext';
import { supabase } from '../utils/api';
import ShakeAnimation from '../components/ShakeAnimation';

export default function PairingScreen({ mode, onClose }) {
  const { userId } = useRole();
  const [pairingCode, setPairingCode] = useState('');
  const [generatedCode, setGeneratedCode] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showSuccessGuide, setShowSuccessGuide] = useState(false);

  useEffect(() => {
    if (!generatedCode || mode !== 'Traveler') return undefined;

    let subscription = null;
    let pollInterval = null;

    subscription = supabase
      .channel(`pairing-${generatedCode}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'guardian_pairings',
          filter: `pairing_code=eq.${generatedCode}`,
        },
        (payload) => {
          if (payload.new && payload.new.status === 'active') {
            setShowSuccessGuide(true);
          }
        }
      )
      .subscribe();

    pollInterval = setInterval(async () => {
      try {
        const { data } = await supabase
          .from('guardian_pairings')
          .select('status')
          .eq('pairing_code', generatedCode)
          .maybeSingle();

        if (data && data.status === 'active') {
          setShowSuccessGuide(true);
          clearInterval(pollInterval);
        }
      } catch (_e) {}
    }, 3000);

    return () => {
      if (subscription) supabase.removeChannel(subscription);
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [generatedCode, mode]);

  const generateCode = async () => {
    if (!userId) {
      alertDialog('Error', 'User ID is missing. Please log in or restart the app.');
      return;
    }
    setLoading(true);
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const { error } = await supabase.from('guardian_pairings').insert([
      {
        traveler_id: userId,
        guardian_id: '00000000-0000-0000-0000-000000000000',
        pairing_code: code,
        status: 'pending',
      },
    ]);

    setLoading(false);
    if (error) {
      alertDialog('Error', error.message);
    } else {
      setGeneratedCode(code);
    }
  };

  const connectToTraveler = async () => {
    if (!userId) {
      alertDialog('Error', 'User ID is missing. Please log in or restart the app.');
      return;
    }
    if (pairingCode.length !== 6) {
      alertDialog('Invalid Code', 'Code must be 6 digits.');
      return;
    }
    setLoading(true);

    const { data, error } = await supabase
      .from('guardian_pairings')
      .select('*')
      .eq('pairing_code', pairingCode)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) {
      setLoading(false);
      alertDialog('Error', 'Invalid or expired code.');
      return;
    }

    const { error: updateError } = await supabase
      .from('guardian_pairings')
      .update({ guardian_id: userId, status: 'active' })
      .eq('id', data.id);

    setLoading(false);

    if (updateError) {
      alertDialog('Error', updateError.message);
    } else {
      setShowSuccessGuide(true);
      setPairingCode('');
    }
  };

  if (showSuccessGuide) {
    return (
      <div className="ya-modal-screen ya-pairing-guide-scroll">
        <div className="ya-pairing-guide-card">
          <div className="ya-pairing-success-badge">✅ PAIRING COMPLETE</div>
          <h2 className="ya-pairing-guide-title">Guardian Linked Successfully!</h2>
          <p className="ya-pairing-guide-subtitle">
            Now that your devices are connected, emergency alerts will dispatch live location updates.
          </p>

          <div className="ya-pairing-anim-section">
            <div className="ya-pairing-section-header">🚨 HOW TO ACTIVATE SOS</div>
            <ShakeAnimation />
          </div>

          <div className="ya-pairing-rules">
            <p className="ya-pairing-rule">
              1️⃣ <strong>Gesture:</strong> Firmly shake your phone{' '}
              <strong className="ya-blue">Left → Right → Left</strong> within 2 seconds.
            </p>
            <p className="ya-pairing-rule">
              2️⃣ <strong>5-Sec Countdown:</strong> A voice warning plays. Tap{' '}
              <strong>Cancel SOS</strong> anytime if accidental.
            </p>
            <p className="ya-pairing-rule">
              3️⃣ <strong>Live Tracking:</strong> Coordinates update every 60s until you tap Stop.
            </p>
            <p className="ya-pairing-rule">
              4️⃣ <strong>Manual Fallback:</strong> You can also tap the red SOS button on your screen anytime.
            </p>
          </div>

          <button type="button" className="ya-pairing-finish-btn" onClick={onClose}>
            Got it, Return to Map ✓
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="ya-modal-screen ya-pairing-container">
      <div className="ya-pairing-inner">
        <h2 className="ya-pairing-title">Pairing Setup</h2>
        <p className="ya-pairing-subtitle">Current Mode: {mode}</p>

        {mode === 'Traveler' ? (
          <div className="ya-pairing-card">
            <p className="ya-pairing-instruction">Generate a code to share with your Guardian.</p>
            {generatedCode ? (
              <>
                <div className="ya-pairing-code">{generatedCode}</div>
                <p className="ya-pairing-waiting">⏳ Waiting for Guardian to connect...</p>
                <button
                  type="button"
                  className="ya-pairing-btn secondary"
                  onClick={() => setShowSuccessGuide(true)}
                >
                  View SOS Gesture Guide →
                </button>
              </>
            ) : (
              <button
                type="button"
                className="ya-pairing-btn"
                onClick={generateCode}
                disabled={loading}
              >
                {loading ? <div className="ya-spinner" /> : 'Generate Code'}
              </button>
            )}
          </div>
        ) : (
          <div className="ya-pairing-card">
            <p className="ya-pairing-instruction">Enter the 6-digit code from the Traveler.</p>
            <input
              type="text"
              inputMode="numeric"
              className="ya-pairing-input"
              maxLength={6}
              value={pairingCode}
              onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
            />
            <button
              type="button"
              className="ya-pairing-btn"
              onClick={connectToTraveler}
              disabled={loading}
            >
              {loading ? <div className="ya-spinner" /> : 'Connect'}
            </button>
          </div>
        )}

        {onClose && (
          <button type="button" className="ya-pairing-close-btn" onClick={onClose}>
            Close
          </button>
        )}
      </div>
    </div>
  );
}
