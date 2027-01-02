import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthResponse, DeviceCodeResponse } from '@sonus/shared';
import { RefreshCw } from 'lucide-react';
import QRCode from 'qrcode';
import { tvApiClient } from '../lib/sonus';
import { focusPreferredOrFirst } from '../lib/spatialNav';

interface PairingScreenProps {
  onAuthenticated: (auth: AuthResponse) => void;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function PairingScreen({ onAuthenticated }: PairingScreenProps) {
  const [deviceInfo, setDeviceInfo] = useState<DeviceCodeResponse | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const onAuthRef = useRef(onAuthenticated);
  onAuthRef.current = onAuthenticated;

  const requestNewCode = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await tvApiClient.requestDeviceCode();
      if (!mountedRef.current) return;
      setDeviceInfo(res);
      setSecondsLeft(res.expiresIn || 300);

      const qrUrl = await QRCode.toDataURL(res.verificationUri, {
        width: 320,
        margin: 1,
        color: { dark: '#100F16', light: '#FFFFFF' },
      });
      if (mountedRef.current) {
        setQrDataUrl(qrUrl);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : 'Nie udało się połączyć z serwerem Sonus.'
      );
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void requestNewCode();
    const t = window.setTimeout(() => focusPreferredOrFirst(), 120);
    return () => {
      mountedRef.current = false;
      window.clearTimeout(t);
    };
  }, [requestNewCode]);

  useEffect(() => {
    if (!deviceInfo) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          void requestNewCode();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deviceInfo, requestNewCode]);

  useEffect(() => {
    if (!deviceInfo?.deviceCode) return;
    let cancelled = false;
    const pollMs = Math.max(3, deviceInfo.interval || 3) * 1000;

    const timer = window.setInterval(() => {
      void (async () => {
        if (cancelled) return;
        try {
          const outcome = await tvApiClient.pollDeviceToken(deviceInfo.deviceCode);
          if (cancelled || !mountedRef.current) return;
          if (outcome.status === 'approved') {
            cancelled = true;
            onAuthRef.current(outcome.auth);
          } else if (outcome.status === 'expired') {
            cancelled = true;
            void requestNewCode();
          } else if (outcome.expiresIn > 0) {
            setSecondsLeft(outcome.expiresIn);
          }
        } catch {
          // Keep polling through transient errors
        }
      })();
    }, pollMs);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [deviceInfo, requestNewCode]);

  return (
    <div className="pair-root">
      <div>
        <div className="brand-row">
          <img src="./icon.png" alt="Sonus" className="brand-logo" />
          <div>
            <div className="brand-name">Sonus TV</div>
            <div className="brand-tag">Twoja muzyka na dużym ekranie</div>
          </div>
        </div>

        <h1 className="pair-heading">Połącz telewizor z kontem</h1>

        <div className="pair-steps">
          <div>
            1. Zeskanuj kod QR aparatem w telefonie <strong>lub</strong> otwórz{' '}
            <strong>Sonus → Ustawienia → Połącz telewizor</strong>
          </div>
          <div>
            2. Zatwierdź poniższy 6-znakowy kod jednym kliknięciem
          </div>
          <div>
            3. Telewizor zaloguje się automatycznie i pojawi się w <strong>Sonus Connect 2.0</strong>
          </div>
        </div>

        <div className="pin-box">
          {loading && !deviceInfo ? (
            <div style={{ fontSize: 18, color: 'var(--text-secondary)' }}>
              Generowanie kodu parowania…
            </div>
          ) : error ? (
            <div style={{ fontSize: 18, color: 'var(--danger)' }}>{error}</div>
          ) : deviceInfo ? (
            <>
              <div className="pin-label">KOD PAROWANIA</div>
              <div className="pin-code">{deviceInfo.userCode}</div>
              <div className="poll-row">
                <span className="live-dot" />
                <span>
                  Oczekiwanie na zatwierdzenie · wygasa za {formatCountdown(secondsLeft)}
                </span>
              </div>
            </>
          ) : null}
        </div>

        <button
          type="button"
          className="tv-btn"
          data-tv-focusable="true"
          data-tv-preferred="true"
          onClick={() => void requestNewCode()}
        >
          <RefreshCw size={18} />
          Wygeneruj nowy kod
        </button>
      </div>

      <div className="qr-col">
        <div className="qr-card">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt="Kod QR Sonus TV" className="qr-img" />
          ) : (
            <div className="qr-img" />
          )}
          <div className="qr-caption">Zeskanuj aparatem w telefonie</div>
          {deviceInfo && <div className="qr-url">{deviceInfo.verificationUri}</div>}
        </div>
      </div>
    </div>
  );
}
