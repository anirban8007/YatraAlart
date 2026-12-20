import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';

const AlertContext = createContext(null);

export function AlertProvider({ children }) {
  const [dialog, setDialog] = useState(null);

  const showAlert = useCallback((title, message = '', buttons = [{ text: 'OK' }]) => {
    setDialog({ title, message, buttons });
  }, []);

  const closeDialog = useCallback(() => {
    setDialog(null);
  }, []);

  useEffect(() => {
    window.__yatraAlert = showAlert;
    return () => {
      delete window.__yatraAlert;
    };
  }, [showAlert]);

  const handleButtonClick = (btn) => {
    closeDialog();
    if (btn?.onPress) {
      btn.onPress();
    }
  };

  return (
    <AlertContext.Provider value={{ showAlert }}>
      {children}
      {dialog && (
        <div className="ya-alert-overlay" role="alertdialog" aria-modal="true" onClick={closeDialog}>
          <div className="ya-alert-card" onClick={(e) => e.stopPropagation()}>
            {dialog.title && <div className="ya-alert-title">{dialog.title}</div>}
            {dialog.message && <div className="ya-alert-message">{dialog.message}</div>}
            <div className="ya-alert-actions">
              {(dialog.buttons && dialog.buttons.length > 0 ? dialog.buttons : [{ text: 'OK' }]).map((btn, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={`ya-alert-btn ${
                    btn.style === 'destructive'
                      ? 'ya-alert-btn-destructive'
                      : btn.style === 'cancel'
                        ? 'ya-alert-btn-cancel'
                        : 'ya-alert-btn-default'
                  }`}
                  onClick={() => handleButtonClick(btn)}
                >
                  {btn.text || 'OK'}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </AlertContext.Provider>
  );
}

export const useAlert = () => {
  const ctx = useContext(AlertContext);
  if (!ctx) {
    return {
      showAlert: (title, message) => window.alert(message ? `${title}\n\n${message}` : title),
    };
  }
  return ctx;
};

export function alertDialog(title, message, buttons) {
  if (typeof window.__yatraAlert === 'function') {
    window.__yatraAlert(title, message, buttons);
  } else {
    window.alert(message ? `${title}\n\n${message}` : title);
  }
}
