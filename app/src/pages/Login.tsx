import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/auth';
import AppBar from '../components/AppBar';
import Logo from '../components/Logo';

type Mode = 'password' | 'magiclink';
type PasswordAction = 'signin' | 'signup';

export default function Login() {
  const { user, signInWithEmail, signInWithPassword, signUpWithPassword } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Retour à l'écran qui a demandé la connexion (création, édition) ; seuls
  // les chemins internes sont acceptés.
  const nextParam = searchParams.get('next');
  const next = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/';

  const [mode, setMode] = useState<Mode>('password');
  const [passwordAction, setPasswordAction] = useState<PasswordAction>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function handleMagicLinkSubmit(e: FormEvent) {
    e.preventDefault();
    setStatus('sending');
    setError(null);
    const { error } = await signInWithEmail(email);
    if (error) {
      setError(error);
      setStatus('error');
    } else {
      setStatus('sent');
    }
  }

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setStatus('sending');
    setError(null);
    const { error } =
      passwordAction === 'signin'
        ? await signInWithPassword(email, password)
        : await signUpWithPassword(email, password);
    if (error) {
      setError(error);
      setStatus('error');
      return;
    }
    if (passwordAction === 'signup') {
      setStatus('sent');
    } else {
      navigate(next, { replace: true });
    }
  }

  // Déjà connecté (retour de lien magique, onglet resté ouvert) : rien à faire ici.
  if (user && status !== 'sent') return <Navigate to={next} replace />;

  if (status === 'sent') {
    return (
      <>
        <AppBar back="/" />
        <main className="screen auth">
          <div className="auth-hero">
            <Logo size={56} />
            <h1 className="auth-title">Vérifiez vos emails</h1>
            <p className="auth-text">
              {mode === 'magiclink' ? (
                <>
                  Un lien de connexion a été envoyé à <strong>{email}</strong>. Ouvrez-le sur cet appareil pour vous
                  connecter.
                </>
              ) : (
                <>
                  Un email de confirmation a été envoyé à <strong>{email}</strong>. Ouvrez-le pour activer votre
                  compte, puis connectez-vous avec votre mot de passe.
                </>
              )}
            </p>
          </div>
        </main>
      </>
    );
  }

  return (
    <>
    <AppBar back="/" />
    <main className="screen auth">
      <div className="auth-hero">
        <Logo size={56} />
        <h1 className="auth-title">{passwordAction === 'signup' && mode === 'password' ? 'Créer un compte' : 'Bon retour !'}</h1>
        <p className="auth-text">Apprenez par cœur, une carte à la fois.</p>
      </div>
      <div className="segmented segmented-block" role="group" aria-label="Méthode de connexion">
        <button
          type="button"
          aria-pressed={mode === 'password'}
          onClick={() => {
            setMode('password');
            setStatus('idle');
            setError(null);
          }}
        >
          Mot de passe
        </button>
        <button
          type="button"
          aria-pressed={mode === 'magiclink'}
          onClick={() => {
            setMode('magiclink');
            setStatus('idle');
            setError(null);
          }}
        >
          Lien magique
        </button>
      </div>

      {mode === 'password' ? (
        <form className="form" onSubmit={handlePasswordSubmit}>
          <label htmlFor="email">Adresse email</label>
          <input
            id="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="vous@exemple.fr"
            autoComplete="email"
            inputMode="email"
          />
          <label htmlFor="password">Mot de passe</label>
          <input
            id="password"
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={passwordAction === 'signin' ? 'current-password' : 'new-password'}
          />
          <button type="submit" className="btn btn-primary btn-block btn-large" disabled={status === 'sending'}>
            {status === 'sending'
              ? 'Envoi…'
              : passwordAction === 'signin'
                ? 'Se connecter'
                : 'Créer le compte'}
          </button>
          {error && <p className="error">{error}</p>}
          <p className="hint auth-switch">
            {passwordAction === 'signin' ? (
              <>
                Pas encore de compte ?{' '}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setPasswordAction('signup');
                    setStatus('idle');
                    setError(null);
                  }}
                >
                  Créer un compte
                </button>
              </>
            ) : (
              <>
                Déjà un compte ?{' '}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setPasswordAction('signin');
                    setStatus('idle');
                    setError(null);
                  }}
                >
                  Se connecter
                </button>
              </>
            )}
          </p>
        </form>
      ) : (
        <form className="form" onSubmit={handleMagicLinkSubmit}>
          <p className="hint">Recevez un lien de connexion par email, sans mot de passe.</p>
          <label htmlFor="magiclink-email">Adresse email</label>
          <input
            id="magiclink-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="vous@exemple.fr"
            autoComplete="email"
            inputMode="email"
          />
          <button type="submit" className="btn btn-primary btn-block btn-large" disabled={status === 'sending'}>
            {status === 'sending' ? 'Envoi…' : 'Recevoir un lien magique'}
          </button>
          {error && <p className="error">{error}</p>}
        </form>
      )}
    </main>
    </>
  );
}
