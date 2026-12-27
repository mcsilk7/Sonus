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
        <div className="auth-logo-mark">
          <Music2 size={26} />
        </div>

        <div className="auth-heading">
          <h1>{mode === 'login' ? 'Witaj z powrotem' : 'Dołącz do Sonus'}</h1>
          <p>
            {mode === 'login'
              ? 'Zaloguj się, aby wrócić do swojej muzyki'
              : 'Utwórz konto, aby słuchać muzyki z YouTube, SoundCloud i R2'}
          </p>
        </div>

        {error && <div className="alert-error">{error}</div>}

        <form className="auth-form" onSubmit={handleSubmit}>
          {mode === 'login' ? (
            <div className="form-field">
              <label htmlFor="identifier">E-mail lub nazwa użytkownika</label>
              <input
                id="identifier"
                className="input"
                type="text"
                autoComplete="username"
                placeholder="ty@przyklad.pl"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
              />
            </div>
          ) : (
            <>
              <div className="form-field">
                <label htmlFor="email">E-mail</label>
                <input
                  id="email"
                  className="input"
                  type="email"
                  autoComplete="email"
                  placeholder="ty@przyklad.pl"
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
                  placeholder="kuba"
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
              placeholder="••••••••"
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
                : 'Zarejestruj się'}
          </button>
        </form>

        <div className="auth-footer">
          {mode === 'login' ? (
            <>
              Nie masz konta?
              <button
                type="button"
                className="auth-link"
                onClick={() => handleSwitchMode('register')}
              >
                Zarejestruj się
              </button>
            </>
          ) : (
            <>
              Masz już konto?
              <button
                type="button"
                className="auth-link"
                onClick={() => handleSwitchMode('login')}
              >
                Zaloguj się
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
