import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  CheckCircle,
  Eye,
  EyeSlash,
  Fingerprint,
  Key,
  LockSimple,
  ShieldCheck,
  Warning,
} from '@phosphor-icons/react';
import { apiFetch } from './api';
import { BrandLogo } from './BrandLogo';
import { Button, TextField } from './UiPrimitives';
import {
  authenticateWithPasskey,
  getPasskeySupportStatus,
  registerUserPasskey,
} from './webauthnClient';

interface InspectActivationResponse {
  email: string;
  name: string;
  recoveryEmail: string | null;
  expiresAt: string;
}

interface AuthViewProps {
  onShowToast: (options: { text: string }) => void;
}

export function AccountActivationView({ onShowToast }: AuthViewProps) {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [inspecting, setInspecting] = useState(true);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [account, setAccount] = useState<InspectActivationResponse | null>(null);

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [activated, setActivated] = useState(false);
  const [passkeySupported, setPasskeySupported] = useState(false);
  const [passkeyRegistered, setPasskeyRegistered] = useState(false);
  const [passkeyName, setPasskeyName] = useState('');

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!token) {
        setInspectError('Token de ativação ausente na URL.');
        setInspecting(false);
        return;
      }
      void apiFetch<InspectActivationResponse>(
        `/api/v1/public/activation/inspect?token=${encodeURIComponent(token)}`,
      )
        .then((data) => {
          if (!cancelled) setAccount(data);
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setInspectError(
              err instanceof Error ? err.message : 'Token de ativação inválido ou expirado.',
            );
          }
        })
        .finally(() => {
          if (!cancelled) setInspecting(false);
        });

      void getPasskeySupportStatus().then((status) => {
        if (!cancelled) {
          setPasskeySupported(status.platformAvailable || status.conditionalGet);
        }
      });
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleActivateSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (password.length < 8) {
      setSubmitError('A senha deve ter no mínimo 8 caracteres.');
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    try {
      await apiFetch('/api/v1/public/activation/complete', {
        method: 'POST',
        body: JSON.stringify({ token, password }),
      });
      setActivated(true);
      onShowToast({ text: 'Conta ativada e senha cadastrada.' });
    } catch (error: unknown) {
      setSubmitError(error instanceof Error ? error.message : 'Falha ao ativar conta.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterPasskey = async () => {
    setSubmitError(null);
    const result = await registerUserPasskey({
      optionsUrl: '/api/v1/public/passkeys/register/options',
      verifyUrl: '/api/v1/public/passkeys/register/verify',
      promotion: true,
      name: passkeyName.trim() || undefined,
    });
    if (result.ok) {
      setPasskeyRegistered(true);
      onShowToast({ text: 'Chave de acesso cadastrada nesta conta.' });
    } else if (result.error) {
      setSubmitError(result.error);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg-canvas p-6 text-text-primary">
      <div className="w-full max-w-[460px] rounded-[14px] border border-border-default bg-bg-surface p-7 shadow-e2">
        <div className="mb-6 flex items-center justify-between">
          <BrandLogo size={32} />
          <span className="rounded-[6px] border border-border-default bg-bg-sunken px-2 py-0.5 text-mono-sm text-text-secondary">
            SSO
          </span>
        </div>

        {inspecting && <p className="text-body-md text-text-secondary">Validando convite...</p>}

        {!inspecting && inspectError && (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-[10px] bg-danger-bg p-3.5 text-body-sm text-danger-fg">
              <Warning size={18} weight="bold" className="mt-0.5 shrink-0" />
              <span>{inspectError}</span>
            </div>
            <Button variant="secondary" onClick={() => window.location.assign('/sso/login')}>
              Ir para o login
            </Button>
          </div>
        )}

        {!inspecting && account && !activated && (
          <form onSubmit={(event) => void handleActivateSubmit(event)} className="space-y-5">
            <div className="space-y-1">
              <h1 className="text-heading-lg text-text-primary">Ativar conta corporativa</h1>
              <p className="text-body-sm text-text-secondary">
                Olá, <strong className="text-text-primary">{account.name}</strong>. Defina sua senha
                para ativar <strong className="text-text-primary">{account.email}</strong>.
              </p>
            </div>

            {submitError && (
              <div className="flex items-start gap-2 rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
                <Warning size={16} weight="bold" className="mt-0.5 shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="activate-email" className="text-label-md text-text-primary">
                E-mail corporativo
              </label>
              <input
                id="activate-email"
                name="username"
                type="email"
                value={account.email}
                readOnly
                autoComplete="username"
                spellCheck={false}
                className="h-10 rounded-[10px] border border-border-default bg-bg-sunken px-3 text-body-md text-text-secondary focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="new-password" className="text-label-md text-text-primary">
                Nova senha (mínimo 8 caracteres)
              </label>
              <div className="flex h-10 items-center gap-2 rounded-[10px] border border-border-strong bg-bg-surface px-3 focus-within:border-primary-fill focus-within:ring-3 focus-within:ring-primary-subtle">
                <LockSimple size={18} className="shrink-0 text-text-secondary" />
                <input
                  id="new-password"
                  name="new-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  enterKeyHint="done"
                  minLength={8}
                  required
                  autoFocus
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-md text-text-primary focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  className="cursor-pointer text-text-secondary hover:text-text-primary"
                >
                  {showPassword ? <EyeSlash size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            <Button type="submit" variant="primary" disabled={submitting} className="w-full">
              Criar conta e definir senha
            </Button>
          </form>
        )}

        {!inspecting && account && activated && (
          <div className="space-y-5">
            <div className="flex items-start gap-3 rounded-[10px] bg-success-bg p-3.5 text-body-sm text-success-fg">
              <CheckCircle size={20} weight="fill" className="mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">Conta ativada com sucesso!</p>
                <p>{account.email} já pode autenticar em todos os aplicativos conectados ao SSO.</p>
              </div>
            </div>

            {submitError && (
              <div className="flex items-start gap-2 rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
                <Warning size={16} weight="bold" className="mt-0.5 shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            {passkeySupported && !passkeyRegistered && (
              <div className="space-y-3 rounded-[12px] border border-border-default bg-bg-sunken p-4">
                <div className="flex items-center gap-2">
                  <Fingerprint size={20} className="text-primary-fill" />
                  <h2 className="text-heading-sm text-text-primary">
                    Cadastrar chave de acesso (Passkey)
                  </h2>
                </div>
                <p className="text-body-sm text-text-secondary">
                  Use Touch ID, Face ID ou chave do navegador para entrar sem digitar senha.
                </p>
                <TextField
                  label="Nome do dispositivo (opcional)"
                  value={passkeyName}
                  onChange={(event) => setPasskeyName(event.target.value)}
                  placeholder="Ex.: MacBook Pro / iCloud"
                />
                <Button
                  variant="tonal"
                  onClick={() => void handleRegisterPasskey()}
                  className="w-full"
                >
                  <Key size={18} />
                  <span>Cadastrar chave de acesso agora</span>
                </Button>
              </div>
            )}

            {passkeyRegistered && (
              <div className="flex items-center gap-2 rounded-[10px] border border-border-default bg-primary-subtle px-3.5 py-2.5 text-body-sm text-primary-subtle-text">
                <ShieldCheck size={18} weight="fill" />
                <span>Chave de acesso salva no dispositivo.</span>
              </div>
            )}

            <Button
              variant="primary"
              className="w-full"
              onClick={() => window.location.assign('/')}
            >
              Abrir Inova Mail
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}

export function SsoLoginView({ onShowToast }: AuthViewProps) {
  const params = new URLSearchParams(window.location.search);
  const returnTo = params.get('returnTo') ?? '/';
  const appName = params.get('app') ?? 'Inova Mail';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [passkeySupported, setPasskeySupported] = useState(false);
  const autofillAbortRef = useRef<AbortController | null>(null);

  const completeRedirect = useCallback(() => {
    window.location.assign(returnTo.startsWith('/') ? returnTo : '/');
  }, [returnTo]);

  const startConditional = useCallback(async () => {
    const status = await getPasskeySupportStatus();
    setPasskeySupported(status.supported);
    if (!status.conditionalGet) return;

    autofillAbortRef.current?.abort();
    const controller = new AbortController();
    autofillAbortRef.current = controller;

    const result = await authenticateWithPasskey({
      signal: controller.signal,
      conditional: true,
    });
    if (result.ok) {
      completeRedirect();
    } else if (!result.cancelled && result.error) {
      setErrorMsg(result.error);
    }
  }, [completeRedirect]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      void apiFetch<{ authenticated: boolean }>('/api/v1/public/session').then((res) => {
        if (!cancelled && res.authenticated && returnTo.startsWith('/oauth/')) {
          completeRedirect();
        }
      });
      void startConditional();
    });
    return () => {
      cancelled = true;
      autofillAbortRef.current?.abort();
    };
  }, [completeRedirect, returnTo, startConditional]);

  const handlePasswordSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      await apiFetch('/api/v1/public/login/password', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      onShowToast({ text: 'Sessão SSO autenticada.' });
      completeRedirect();
    } catch (error: unknown) {
      setErrorMsg(error instanceof Error ? error.message : 'Falha na autenticação.');
    } finally {
      setLoading(false);
    }
  };

  const handleExplicitPasskey = async () => {
    autofillAbortRef.current?.abort();
    const controller = new AbortController();
    autofillAbortRef.current = controller;
    setErrorMsg(null);
    setLoading(true);
    try {
      const result = await authenticateWithPasskey({
        signal: controller.signal,
        conditional: false,
      });
      if (result.ok) {
        onShowToast({ text: 'Autenticado via chave de acesso.' });
        completeRedirect();
      } else if (result.error) {
        setErrorMsg(result.error);
      } else {
        void startConditional();
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg-canvas p-6 text-text-primary">
      <div className="w-full max-w-[440px] rounded-[14px] border border-border-default bg-bg-surface p-7 shadow-e2">
        <div className="mb-6 flex items-center justify-between">
          <BrandLogo size={32} />
          <span className="rounded-[6px] border border-border-default bg-bg-sunken px-2 py-0.5 text-mono-sm text-text-secondary">
            InovaMail SSO
          </span>
        </div>

        <h1 id="signin-passkey" className="text-heading-lg text-text-primary">
          Entrar em {appName}
        </h1>
        <p className="mt-1 text-body-sm text-text-secondary">
          Use sua conta corporativa @inovacode.dev com senha ou chave de acesso.
        </p>

        {errorMsg && (
          <div className="mt-4 flex items-start gap-2 rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
            <Warning size={16} weight="bold" className="mt-0.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={(event) => void handlePasswordSubmit(event)} className="mt-5 space-y-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="sso-email" className="text-label-md text-text-primary">
              E-mail corporativo
            </label>
            <div className="flex h-10 items-center rounded-[10px] border border-border-strong bg-bg-surface px-3 focus-within:border-primary-fill focus-within:ring-3 focus-within:ring-primary-subtle">
              <input
                id="sso-email"
                name="email"
                type="email"
                aria-describedby="signin-passkey"
                autoComplete="username webauthn"
                spellCheck={false}
                required
                autoFocus
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="nome@inovacode.dev"
                className="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-md text-text-primary placeholder:text-text-tertiary focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="sso-current-password" className="text-label-md text-text-primary">
              Senha
            </label>
            <div className="flex h-10 items-center gap-2 rounded-[10px] border border-border-strong bg-bg-surface px-3 focus-within:border-primary-fill focus-within:ring-3 focus-within:ring-primary-subtle">
              <input
                id="sso-current-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                enterKeyHint="done"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-md text-text-primary focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                className="cursor-pointer text-text-secondary hover:text-text-primary"
              >
                {showPassword ? <EyeSlash size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <Button type="submit" variant="primary" disabled={loading} className="w-full">
            Entrar
          </Button>
        </form>

        {passkeySupported && (
          <div className="mt-4 border-t border-border-subtle pt-4">
            <Button
              variant="secondary"
              disabled={loading}
              onClick={() => void handleExplicitPasskey()}
              className="w-full"
            >
              <Fingerprint size={18} />
              <span>Entrar com chave de acesso (Passkey)</span>
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
