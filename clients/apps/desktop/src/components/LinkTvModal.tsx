import { useEffect, useState, type FormEvent } from 'react';
import { extractDeviceUserCode, SonusApiError } from '@sonus/shared';
import { CheckCircle2, Loader2, Tv, X } from 'lucide-react';
import { apiClient } from '../lib/sonus';

interface LinkTvModalProps {
  open: boolean;
  initialCode?: string;
  onClose: () => void;
  onApproved?: (userCode: string) => void;
}

export function LinkTvModal({
  open,
  initialCode = '',
  onClose,
  onApproved,
}: LinkTvModalProps) {
  const [codeInput, setCodeInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approvedCode, setApprovedCode] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setCodeInput(initialCode ? extractDeviceUserCode(initialCode) : '');
    setError(null);
    setApprovedCode(null);
  }, [initialCode, open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open, submitting]);

  if (!open) {
    return null;
  }

  const normalized = extractDeviceUserCode(codeInput);
  const isCodeComplete = normalized.replace('-', '').length === 6;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isCodeComplete || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.approveDeviceCode(normalized);
      setApprovedCode(res.userCode);
      onApproved?.(res.userCode);
    } catch (err) {
      if (err instanceof SonusApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Nie udało się zatwierdzić kodu. Sprawdź kod na ekranie telewizora.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Połącz telewizor"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="modal-card" style={{ position: 'relative' }}>
        <button
          type="button"
          className="icon-btn"
          style={{ position: 'absolute', top: 14, right: 14 }}
          aria-label="Zamknij"
          disabled={submitting}
          onClick={onClose}
        >
          <X size={16} />
        </button>

        <div className="modal-icon-badge">
          {approvedCode ? <CheckCircle2 size={26} color="#6CC070" /> : <Tv size={26} />}
        </div>

        <h3 className="modal-title">
          {approvedCode ? 'Telewizor połączony!' : 'Połącz telewizor'}
        </h3>

        {approvedCode ? (
          <>
            <p className="modal-body">
              Kod <strong>{approvedCode}</strong> został zatwierdzony. Aplikacja{' '}
              <strong>Sonus TV</strong> zaloguje się automatycznie w ciągu kilku sekund i pojawi
              się na liście urządzeń Sonus Connect.
            </p>
            <button
              type="button"
              className="btn-primary"
              style={{ marginTop: 6 }}
              onClick={onClose}
            >
              Gotowe
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => void handleSubmit(e)}
            style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <p className="modal-body">
              Wpisz 6-znakowy kod wyświetlony na ekranie telewizora (lub wklej link z kodu QR):
            </p>

            <input
              type="text"
              autoFocus
              value={codeInput}
              onChange={(e) => {
                setCodeInput(extractDeviceUserCode(e.target.value));
                if (error) setError(null);
              }}
              placeholder="K7M-9P2"
              maxLength={64}
              disabled={submitting}
              style={{
                width: '100%',
                textAlign: 'center',
                fontSize: 26,
                fontWeight: 700,
                letterSpacing: '0.18em',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                padding: '14px 16px',
                borderRadius: 14,
                border: '1px solid var(--border-pill)',
                background: 'var(--bg-base)',
                color: 'var(--text-primary)',
                outline: 'none',
              }}
            />

            {error && (
              <p style={{ color: '#e5645a', fontSize: 13, margin: 0 }}>{error}</p>
            )}

            <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
              <button
                type="button"
                className="btn-secondary"
                style={{ flex: 1, justifyContent: 'center' }}
                disabled={submitting}
                onClick={onClose}
              >
                Anuluj
              </button>
              <button
                type="submit"
                className="btn-primary"
                style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                disabled={!isCodeComplete || submitting}
              >
                {submitting ? <Loader2 size={15} /> : null}
                {submitting ? 'Łączenie…' : 'Zatwierdź'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
