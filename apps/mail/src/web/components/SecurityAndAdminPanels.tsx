import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Eye, EyeSlash, Fingerprint, Key, Plus, Trash } from '@phosphor-icons/react';
import { apiFetch } from './api';
import { Button, IconButton, LabelChip, TextField } from './UiPrimitives';
import { getPasskeySupportStatus, registerUserPasskey } from './webauthnClient';
import type { PasskeyItem } from './types';

interface SecuritySectionProps {
  onShowToast: (options: { text: string }) => void;
}

export function SecurityCredentialsPanel({ onShowToast }: SecuritySectionProps) {
  const [hasPassword, setHasPassword] = useState(false);
  const [passkeysList, setPasskeysList] = useState<PasskeyItem[]>([]);
  const [passkeySupported, setPasskeySupported] = useState(false);

  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const [newKeyName, setNewKeyName] = useState('');
  const [registeringKey, setRegisteringKey] = useState(false);

  const loadSecurity = useCallback(async () => {
    const res = await apiFetch<{ hasPassword: boolean; passkeys: PasskeyItem[] }>(
      '/api/v1/security/passkeys',
    );
    setHasPassword(res.hasPassword);
    setPasskeysList(res.passkeys);
  }, []);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      void loadSecurity();
      void getPasskeySupportStatus().then((status) => {
        if (!cancelled) setPasskeySupported(status.supported);
      });
    });
    return () => {
      cancelled = true;
    };
  }, [loadSecurity]);

  const handleSavePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (newPassword.length < 8) {
      onShowToast({ text: 'A senha precisa ter pelo menos 8 caracteres.' });
      return;
    }
    setSavingPassword(true);
    try {
      await apiFetch('/api/v1/security/password', {
        method: 'POST',
        body: JSON.stringify({ password: newPassword }),
      });
      setNewPassword('');
      await loadSecurity();
      onShowToast({ text: 'Senha de acesso SSO atualizada.' });
    } finally {
      setSavingPassword(false);
    }
  };

  const handleAddPasskey = async () => {
    setRegisteringKey(true);
    try {
      const outcome = await registerUserPasskey({
        optionsUrl: '/api/v1/security/passkeys/register/options',
        verifyUrl: '/api/v1/security/passkeys/register/verify',
        promotion: false,
        name: newKeyName.trim() || undefined,
      });
      if (outcome.ok) {
        setNewKeyName('');
        await loadSecurity();
        onShowToast({ text: 'Chave de acesso registrada na conta.' });
      } else if (outcome.error) {
        onShowToast({ text: outcome.error });
      }
    } finally {
      setRegisteringKey(false);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    await apiFetch(`/api/v1/security/passkeys/${id}`, { method: 'DELETE' });
    await loadSecurity();
    onShowToast({ text: 'Chave de acesso removida.' });
  };

  return (
    <div className="space-y-5">
      <form
        onSubmit={(event) => void handleSavePassword(event)}
        className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-heading-sm text-text-primary">Senha de acesso SSO</h2>
            <p className="text-body-sm text-text-secondary">
              Usada ao autenticar no InovaMail SSO em aplicativos conectados.
            </p>
          </div>
          <LabelChip
            name={hasPassword ? 'Definida' : 'Não configurada'}
            tone={hasPassword ? 'success' : 'warning'}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="sec-new-password" className="text-label-md text-text-primary">
            {hasPassword ? 'Alterar senha' : 'Definir senha (mínimo 8 caracteres)'}
          </label>
          <div className="flex h-10 items-center gap-2 rounded-[10px] border border-border-strong bg-bg-surface px-3 focus-within:border-primary-fill focus-within:ring-3 focus-within:ring-primary-subtle">
            <input
              id="sec-new-password"
              name="new-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              minLength={8}
              required
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder="Mínimo 8 caracteres"
              className="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-md text-text-primary placeholder:text-text-tertiary focus:outline-none"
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

        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={savingPassword}>
            <Key size={16} />
            <span>{hasPassword ? 'Atualizar senha' : 'Salvar senha'}</span>
          </Button>
        </div>
      </form>

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-heading-sm text-text-primary">Chaves de acesso (Passkeys)</h2>
            <p className="text-body-sm text-text-secondary">
              Entre usando biometria (Touch ID / Face ID) ou chave de segurança USB.
            </p>
          </div>
        </div>

        {passkeySupported ? (
          <div className="flex flex-col gap-3 rounded-[10px] border border-border-subtle bg-bg-sunken p-3.5 sm:flex-row sm:items-end">
            <TextField
              label="Identificação da nova chave (opcional)"
              leadingIcon={<Fingerprint size={18} />}
              value={newKeyName}
              onChange={(event) => setNewKeyName(event.target.value)}
              placeholder="Ex.: MacBook Pro / iPhone"
            />
            <Button
              variant="tonal"
              disabled={registeringKey}
              onClick={() => void handleAddPasskey()}
              className="shrink-0"
            >
              <Plus size={16} />
              <span>Cadastrar chave</span>
            </Button>
          </div>
        ) : (
          <p className="text-body-sm text-text-secondary">
            Seu navegador ou contexto atual não suporta WebAuthn/Passkeys.
          </p>
        )}

        {passkeysList.length === 0 ? (
          <p className="text-body-sm text-text-tertiary">Nenhuma chave de acesso cadastrada.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {passkeysList.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-primary-subtle text-primary-subtle-text">
                    <Fingerprint size={18} />
                  </span>
                  <div>
                    <p className="text-label-md text-text-primary">{item.name}</p>
                    <p className="text-body-sm text-text-secondary">
                      {item.deviceType === 'multiDevice' ? 'Sincronizada' : 'Dispositivo único'} ·
                      Criada em {new Date(item.createdAt).toLocaleDateString('pt-BR')}
                      {item.lastUsedAt
                        ? ` · Último uso em ${new Date(item.lastUsedAt).toLocaleDateString('pt-BR')}`
                        : ''}
                    </p>
                  </div>
                </div>
                <IconButton
                  label={`Remover ${item.name}`}
                  size="sm"
                  onClick={() => void handleDeletePasskey(item.id)}
                >
                  <Trash size={16} className="text-danger-fg" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
