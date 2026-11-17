import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeSlash,
  Fingerprint,
  Key,
  LinkSimple,
  Plus,
  ShieldCheck,
  Trash,
  Users,
} from '@phosphor-icons/react';
import { apiFetch } from './api';
import {
  Button,
  IconButton,
  LabelChip,
  ModalDialog,
  SelectField,
  TextAreaField,
  TextField,
} from './UiPrimitives';
import { getPasskeySupportStatus, registerUserPasskey } from './webauthnClient';
import type { AdminUserItem, OidcClientItem, PasskeyItem } from './types';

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

const ROLE_OPTIONS = [
  { value: 'member', label: 'Membro (@inovacode.dev)' },
  { value: 'admin', label: 'Administrador' },
] as const;

export function AdminSsoPanel({
  domain,
  teamDomain,
  onShowToast,
}: {
  domain: string;
  teamDomain: string;
  onShowToast: (options: { text: string }) => void;
}) {
  const [usersList, setUsersList] = useState<AdminUserItem[]>([]);
  const [clientsList, setClientsList] = useState<OidcClientItem[]>([]);

  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRecovery, setNewRecovery] = useState('');
  const [newRole, setNewRole] = useState<'member' | 'admin'>('member');
  const [userError, setUserError] = useState<string | null>(null);
  const [issuedLink, setIssuedLink] = useState<{
    email: string;
    recoveryEmail: string | null;
    activationUrl: string;
  } | null>(null);

  const [createClientOpen, setCreateClientOpen] = useState(false);
  const [clientName, setClientName] = useState('');
  const [redirectText, setRedirectText] = useState('');
  const [clientError, setClientError] = useState<string | null>(null);
  const [issuedSecret, setIssuedSecret] = useState<{
    name: string;
    clientId: string;
    clientSecret: string;
  } | null>(null);

  const loadAdminData = useCallback(async () => {
    const [uRes, cRes] = await Promise.all([
      apiFetch<{ users: AdminUserItem[] }>('/api/v1/admin/users'),
      apiFetch<{ clients: OidcClientItem[] }>('/api/v1/admin/oidc-clients'),
    ]);
    setUsersList(uRes.users);
    setClientsList(cRes.clients);
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadAdminData();
    });
  }, [loadAdminData]);

  const copyText = (text: string, label: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      onShowToast({ text: `${label} copiado.` });
    });
  };

  const handleCreateUser = async (event: FormEvent) => {
    event.preventDefault();
    setUserError(null);
    try {
      const normalizedEmail = newEmail.includes('@')
        ? newEmail.trim().toLowerCase()
        : `${newEmail.trim().toLowerCase()}@${domain}`;
      const res = await apiFetch<{
        user: AdminUserItem;
        activationUrl: string;
      }>('/api/v1/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          email: normalizedEmail,
          recoveryEmail: newRecovery.trim(),
          role: newRole,
        }),
      });
      setCreateUserOpen(false);
      setNewName('');
      setNewEmail('');
      setNewRecovery('');
      setIssuedLink({
        email: res.user.email,
        recoveryEmail: res.user.recoveryEmail,
        activationUrl: res.activationUrl,
      });
      await loadAdminData();
      onShowToast({ text: 'Conta criada. Envie o link de ativação ao e-mail pessoal.' });
    } catch (error: unknown) {
      setUserError(error instanceof Error ? error.message : 'Erro ao criar conta.');
    }
  };

  const handleRegenerateToken = async (target: AdminUserItem) => {
    const res = await apiFetch<{ activationUrl: string }>(
      `/api/v1/admin/users/${target.id}/regenerate-token`,
      { method: 'POST' },
    );
    setIssuedLink({
      email: target.email,
      recoveryEmail: target.recoveryEmail,
      activationUrl: res.activationUrl,
    });
    onShowToast({ text: 'Novo token de ativação gerado.' });
  };

  const handleToggleUserStatus = async (target: AdminUserItem) => {
    const nextStatus = target.status === 'disabled' ? 'active' : 'disabled';
    await apiFetch(`/api/v1/admin/users/${target.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadAdminData();
  };

  const handleCreateClient = async (event: FormEvent) => {
    event.preventDefault();
    setClientError(null);
    const uris = redirectText
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (!clientName.trim() || uris.length === 0) {
      setClientError('Informe nome e pelo menos uma Redirect URI.');
      return;
    }
    try {
      const res = await apiFetch<{ client: OidcClientItem; clientSecret: string }>(
        '/api/v1/admin/oidc-clients',
        {
          method: 'POST',
          body: JSON.stringify({ name: clientName.trim(), redirectUris: uris }),
        },
      );
      setCreateClientOpen(false);
      setClientName('');
      setRedirectText('');
      setIssuedSecret({
        name: res.client.name,
        clientId: res.client.id,
        clientSecret: res.clientSecret,
      });
      await loadAdminData();
      onShowToast({ text: 'Aplicação SSO cadastrada.' });
    } catch (error: unknown) {
      setClientError(error instanceof Error ? error.message : 'Erro ao cadastrar aplicação.');
    }
  };

  const handleDeleteClient = async (id: string) => {
    await apiFetch(`/api/v1/admin/oidc-clients/${id}`, { method: 'DELETE' });
    await loadAdminData();
    onShowToast({ text: 'Aplicação SSO removida.' });
  };

  const origin = window.location.origin;

  return (
    <div className="space-y-5">
      {issuedLink && (
        <div className="rounded-[14px] border border-primary-fill bg-primary-subtle p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-label-md text-primary-subtle-text">
              <Check size={16} weight="bold" />
              <span>Link de ativação único para {issuedLink.email}</span>
            </span>
            <Button
              size="sm"
              variant="primary"
              onClick={() => copyText(issuedLink.activationUrl, 'Link de ativação')}
            >
              <Copy size={14} />
              <span>Copiar link</span>
            </Button>
          </div>
          <p className="text-body-sm text-text-secondary">
            Como o envio externo está bloqueado, envie este link para o e-mail pessoal{' '}
            <strong className="text-text-primary">{issuedLink.recoveryEmail ?? ''}</strong>. Ao
            abrir, a pessoa define senha e chave de acesso.
          </p>
          <code className="block break-all rounded-[8px] bg-bg-surface p-2.5 text-mono-sm text-text-primary border border-border-default">
            {issuedLink.activationUrl}
          </code>
        </div>
      )}

      {issuedSecret && (
        <div className="rounded-[14px] border border-primary-fill bg-primary-subtle p-4 space-y-2.5">
          <p className="text-label-md text-primary-subtle-text">
            Credenciais geradas para <strong>{issuedSecret.name}</strong> (salve o Secret agora):
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded-[8px] border border-border-default bg-bg-surface px-3 py-2">
              <span className="truncate text-mono-sm">{issuedSecret.clientId}</span>
              <IconButton
                label="Copiar Client ID"
                size="sm"
                onClick={() => copyText(issuedSecret.clientId, 'Client ID')}
              >
                <Copy size={14} />
              </IconButton>
            </div>
            <div className="flex items-center justify-between rounded-[8px] border border-border-default bg-bg-surface px-3 py-2">
              <span className="truncate text-mono-sm">{issuedSecret.clientSecret}</span>
              <IconButton
                label="Copiar Client Secret"
                size="sm"
                onClick={() => copyText(issuedSecret.clientSecret, 'Client Secret')}
              >
                <Copy size={14} />
              </IconButton>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users size={20} className="text-primary-fill" />
            <div>
              <h2 className="text-heading-sm text-text-primary">Contas da equipe (@{domain})</h2>
              <p className="text-body-sm text-text-secondary">
                Crie contas com e-mail pessoal para ativação por token, senha e Passkey.
              </p>
            </div>
          </div>
          <Button variant="primary" onClick={() => setCreateUserOpen(true)}>
            <Plus size={16} />
            <span>Nova conta</span>
          </Button>
        </div>

        <ul className="divide-y divide-border-subtle">
          {usersList.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-label-md text-text-primary">{item.name}</span>
                  <span className="text-body-sm text-text-secondary">{item.email}</span>
                  <LabelChip
                    name={
                      item.status === 'active'
                        ? 'Ativa'
                        : item.status === 'pending'
                          ? 'Aguardando ativação'
                          : 'Desativada'
                    }
                    tone={
                      item.status === 'active'
                        ? 'success'
                        : item.status === 'pending'
                          ? 'warning'
                          : 'danger'
                    }
                  />
                </div>
                <p className="text-body-sm text-text-tertiary">
                  Pessoal: {item.recoveryEmail ?? 'não informado'} · Senha:{' '}
                  {item.hasPassword ? 'sim' : 'não'} · Passkeys: {item.passkeyCount}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleRegenerateToken(item)}
                >
                  <LinkSimple size={14} />
                  <span>Gerar token</span>
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void handleToggleUserStatus(item)}>
                  {item.status === 'disabled' ? 'Reativar' : 'Desativar'}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck size={20} className="text-secondary-fill" />
            <div>
              <h2 className="text-heading-sm text-text-primary">Provedor SSO (OpenID Connect)</h2>
              <p className="text-body-sm text-text-secondary">
                Conecte Cloudflare Access, Claude Team/Enterprise e aplicativos internos ao
                InovaMail.
              </p>
            </div>
          </div>
          <Button variant="primary" onClick={() => setCreateClientOpen(true)}>
            <Plus size={16} />
            <span>Nova aplicação SSO</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-2 rounded-[10px] border border-border-subtle bg-bg-sunken p-3.5 text-mono-sm text-text-secondary">
          <div>
            <strong>Discovery:</strong> {origin}/.well-known/openid-configuration
          </div>
          <div>
            <strong>Auth URL:</strong> {origin}/oauth/authorize
          </div>
          <div>
            <strong>Token URL:</strong> {origin}/oauth/token
          </div>
          <div>
            <strong>JWKS URL:</strong> {origin}/.well-known/jwks.json
          </div>
          <div>
            <strong>UserInfo URL:</strong> {origin}/oauth/userinfo
          </div>
          <div>
            <strong>Callback Cloudflare Zero Trust:</strong> {teamDomain.replace(/\/+$/, '')}
            /cdn-cgi/access/callback
          </div>
        </div>

        {clientsList.length === 0 ? (
          <p className="text-body-sm text-text-tertiary">Nenhuma aplicação SSO cadastrada.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {clientsList.map((client) => (
              <li
                key={client.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-label-md text-text-primary">{client.name}</p>
                  <p className="text-mono-sm text-text-secondary">Client ID: {client.id}</p>
                  <p className="truncate text-body-sm text-text-tertiary">
                    Callbacks: {client.redirectUris.join(', ')}
                  </p>
                </div>
                <IconButton
                  label={`Remover ${client.name}`}
                  size="sm"
                  onClick={() => void handleDeleteClient(client.id)}
                >
                  <Trash size={16} className="text-danger-fg" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ModalDialog
        open={createUserOpen}
        onClose={() => setCreateUserOpen(false)}
        title="Criar conta corporativa"
      >
        <form onSubmit={(event) => void handleCreateUser(event)} className="space-y-4">
          {userError && (
            <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
              {userError}
            </div>
          )}
          <TextField
            label="Nome completo"
            required
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="Ana Paula Silva"
          />
          <TextField
            label={`E-mail corporativo (@${domain})`}
            required
            value={newEmail}
            onChange={(event) => setNewEmail(event.target.value)}
            placeholder={`ana@${domain}`}
          />
          <TextField
            label="E-mail pessoal (receberá o link de ativação)"
            type="email"
            required
            value={newRecovery}
            onChange={(event) => setNewRecovery(event.target.value)}
            placeholder="ana.silva@gmail.com"
          />
          <SelectField
            label="Perfil"
            value={newRole}
            options={ROLE_OPTIONS}
            onChange={setNewRole}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCreateUserOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Criar conta e gerar token
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={createClientOpen}
        onClose={() => setCreateClientOpen(false)}
        title="Nova aplicação SSO (OIDC)"
      >
        <form onSubmit={(event) => void handleCreateClient(event)} className="space-y-4">
          {clientError && (
            <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
              {clientError}
            </div>
          )}
          <TextField
            label="Nome da aplicação"
            required
            value={clientName}
            onChange={(event) => setClientName(event.target.value)}
            placeholder="Ex.: Cloudflare Zero Trust ou Claude"
          />
          <TextAreaField
            label="Redirect URIs (uma por linha)"
            rows={4}
            required
            value={redirectText}
            onChange={(event) => setRedirectText(event.target.value)}
            placeholder={`${teamDomain.replace(/\/+$/, '')}/cdn-cgi/access/callback`}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCreateClientOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Cadastrar aplicação
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
