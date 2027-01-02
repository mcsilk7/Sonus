import { useState, type FormEvent } from 'react';
import { extractDeviceUserCode, SonusApiError } from '@sonus/shared';
import { CheckCircle2, Tv } from 'lucide-react';
import { tvApiClient, useTvAuthStore } from '../lib/sonus';

/**
 * Lightweight browser activation page opened when scanning a TV QR code
 * (`https://.../tv/activate?code=K7M-9P2`) on a phone or laptop.
 */
export function ActivateScreen({ initialCode }: { initialCode: string }) {
  const isAuthenticated = useTvAuthStore((s) => s.isAuthenticated);
  const user = useTvAuthStore((s) => s.user);
  const login = useTvAuthStore((s) => s.login);

  const [code, setCode] = useState(() => extractDeviceUserCode(initialCode));
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approvedCode, setApprovedCode] = useState<string | null>(null);

  const normalized = extractDeviceUserCode(code);
  const isCodeComplete = normalized.replace('-', '').length === 6;

  const handleApprove = async (e: FormEvent) => {
    e.preventDefault();
    if (!isCodeComplete || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!isAuthenticated) {
        if (!identifier.trim() || !password) {
          setError('Wpisz login/e-mail oraz hasło do swojego konta Sonus.');
          setBusy(false);
          return;
        }
        await login({ identifier: identifier.trim(), password });
      }
      const res = await tvApiClient.approveDeviceCode(normalized);
      setApprovedCode(res.userCode);
    } catch (err) {
      if (err instanceof SonusApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Nie udało się zatwierdzić telewizora.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="activate-root">
      <div className="activate-card">
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 16,
            margin: '0 auto',
            background: 'var(--accent-soft)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: approvedCode ? 'var(--online)' : 'var(--accent)',
          }}
        >
          {approvedCode ? <CheckCircle2 size={28} /> : <Tv size={28} />}
        </div>

        <h1 style={{ fontSize: 22, fontWeight: 800 }}>
          {approvedCode ? 'Telewizor połączony!' : 'Połącz Sonus TV'}
        </h1>

        {approvedCode ? (
          <p style={{ color: 'var(--text-secondary)', fontSize: 15, lineHeight: 1.5 }}>
            Kod <strong>{approvedCode}</strong> został zatwierdzony. Możesz zamknąć tę kartę —
            telewizor zaloguje się automatycznie za chwilę.
          </p>
        ) : (
          <form
            onSubmit={(e) => void handleApprove(e)}
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <p style={{ color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.45 }}>
              {isAuthenticated && user
                ? `Zalogowano jako ${user.username}. Potwierdź kod z ekranu telewizora:`
                : 'Zaloguj się na swoje konto Sonus i potwierdź kod wyświetlony na telewizorze:'}
            </p>

            <input
              type="text"
              className="activate-input pin"
              value={code}
              onChange={(e) => setCode(extractDeviceUserCode(e.target.value))}
              placeholder="K7M-9P2"
              disabled={busy}
            />

            {!isAuthenticated && (
              <>
                <input
                  type="text"
                  className="activate-input"
                  placeholder="E-mail lub nazwa użytkownika"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  disabled={busy}
                />
                <input
                  type="password"
                  className="activate-input"
                  placeholder="Hasło"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={busy}
                />
              </>
            )}

            {error && <p style={{ color: 'var(--danger)', fontSize: 13.5 }}>{error}</p>}

            <button
              type="submit"
              className="tv-btn tv-btn-primary"
              style={{ width: '100%', marginTop: 4 }}
              disabled={!isCodeComplete || busy}
            >
              {busy ? 'Zatwierdzanie…' : 'Zatwierdź telewizor'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
