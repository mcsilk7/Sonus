import { useState, type FormEvent } from 'react';
import { Music2 } from 'lucide-react';
import { useAuthStore } from '../lib/sonus';

export function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);
  const isSubmitting = useAuthStore((s) => s.isSubmitting);
  const error = useAuthStore((s) => s.error);
  const clearError = useAuthStore((s) => s.clearError);

  const handleSwitchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    clearError();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (mode === 'login') {
        await login({ identifier: identifier.trim(), password });
      } else {
        await register({ email: email.trim(), username: username.trim(), password });
      }
    } catch {
      // Error state is stored in authStore
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="brand-mark">
            <Music2 size={22} />
          </div>
          <div>
            <h1>Sonus</h1>
            <p>YouTube · SoundCloud · Biblioteka lokalna</p>
          </div>
        </div>

        <div className="auth-tabs">
          <button
            type="button"
            className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
            onClick={() => handleSwitchMode('login')}
          >
            Logowanie
          </button>
          <button
            type="button"
            className={`auth-tab ${mode === 'register' ? 'active' : ''}`}
            onClick={() => handleSwitchMode('register')}
          >
            Rejestracja
          </button>
        </div>

        {error && <div className="alert-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          {mode === 'login' ? (
            <div className="form-field">
              <label htmlFor="identifier">Email lub nazwa użytkownika</label>
              <input
                id="identifier"
                className="input"
                type="text"
                autoComplete="username"
                placeholder="np. kuba lub test@sonus.app"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
              />
            </div>
          ) : (
            <>
              <div className="form-field">
                <label htmlFor="email">Email</label>
                <input
                  id="email"
                  className="input"
                  type="email"
                  autoComplete="email"
                  placeholder="jan@sonus.app"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="form-field">
                <label htmlFor="username">Nazwa użytkownika</label>
                <input
                  id="username"
                  className="input"
                  type="text"
                  autoComplete="username"
                  placeholder="jan_kowalski"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  minLength={3}
                  required
                />
              </div>
            </>
          )}

          <div className="form-field">
            <label htmlFor="password">Hasło</label>
            <input
              id="password"
              className="input"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder="Minimum 8 znaków"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={mode === 'register' ? 8 : 1}
              required
            />
          </div>

          <button className="btn-primary" type="submit" disabled={isSubmitting}>
            {isSubmitting
              ? 'Przetwarzanie...'
              : mode === 'login'
                ? 'Zaloguj się'
                : 'Utwórz konto'}
          </button>
        </form>
      </div>
    </div>
  );
}
