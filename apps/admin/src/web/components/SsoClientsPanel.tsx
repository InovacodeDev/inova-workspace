import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Check, Copy, Key, Plus, ShieldCheck, Trash, X } from '@phosphor-icons/react';
import { apiFetch } from './api';
import { formatDateShort } from './theme';
import {
  Button,
  ConfirmDialog,
  IconButton,
  LabelChip,
  ModalDialog,
  TextAreaField,
  TextField,
} from './UiPrimitives';
import type { OidcClientItem, OidcClientsResponse, ToastInput } from './types';

interface SsoClientsPanelProps {
  teamDomain: string;
  onShowToast: (toast: ToastInput) => void;
}

interface IssuedSecretState {
  name: string;
  clientId: string;
  clientSecret: string;
}

export function SsoClientsPanel({ teamDomain, onShowToast }: SsoClientsPanelProps) {
  const [data, setData] = useState<OidcClientsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [clientName, setClientName] = useState('');
  const [redirectText, setRedirectText] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [issuedSecret, setIssuedSecret] = useState<IssuedSecretState | null>(null);
  const [confirmDeleteClient, setConfirmDeleteClient] = useState<OidcClientItem | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadClients = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<OidcClientsResponse>('/api/v1/oidc-clients');
      setData(res);
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao carregar aplicações SSO.',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadClients();
    });
  }, [loadClients]);

  const copyValue = (value: string, label: string) => {
    void navigator.clipboard
      .writeText(value)
      .then(() => {
        onShowToast({ text: `${label} copiado.` });
      })
      .catch(() => {
        onShowToast({ text: `Não foi possível copiar ${label}.`, tone: 'error' });
      });
  };

  const handleCreateClient = async (event: FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    const uris = redirectText
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (!clientName.trim() || uris.length === 0) {
      setCreateError('Informe nome e pelo menos uma Redirect URI válida.');
      return;
    }

    setCreating(true);
    try {
      const res = await apiFetch<{ client: OidcClientItem; clientSecret: string }>(
        '/api/v1/oidc-clients',
        {
          method: 'POST',
          body: JSON.stringify({
            name: clientName.trim(),
            redirectUris: uris,
          }),
        },
      );
      setCreateOpen(false);
      setClientName('');
      setRedirectText('');
      setIssuedSecret({
        name: res.client.name,
        clientId: res.client.id,
        clientSecret: res.clientSecret,
      });
      await loadClients();
      onShowToast({ text: 'Aplicação SSO cadastrada.' });
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Erro ao cadastrar aplicação SSO.');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteClient = async (client: OidcClientItem) => {
    setConfirmError(null);
    setDeleting(true);
    try {
      await apiFetch(`/api/v1/oidc-clients/${client.id}`, { method: 'DELETE' });
      setConfirmDeleteClient(null);
      await loadClients();
      onShowToast({ text: 'Aplicação SSO removida.' });
    } catch (err: unknown) {
      setConfirmError(err instanceof Error ? err.message : 'Erro ao remover aplicação.');
    } finally {
      setDeleting(false);
    }
  };

  const cfCallback = `${teamDomain.replace(/\/+$/, '')}/cdn-cgi/access/callback`;

  return (
    <div className="space-y-5">
      {issuedSecret && (
        <div className="rounded-[14px] border border-primary-fill bg-primary-subtle p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-label-md text-primary-subtle-text">
              <Check size={16} weight="bold" />
              <span>Credenciais únicas geradas para {issuedSecret.name}</span>
            </span>
            <IconButton
              label="Fechar aviso de credenciais"
              size="sm"
              onClick={() => setIssuedSecret(null)}
            >
              <X size={16} />
            </IconButton>
          </div>
          <p className="text-body-sm text-text-secondary">
            Copie o Client Secret agora. Por segurança, ele não é armazenado em texto puro e não
            será exibido novamente.
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-2 rounded-[8px] border border-border-default bg-bg-surface px-3 py-2">
              <div className="min-w-0">
                <p className="text-overline text-text-tertiary">Client ID</p>
                <p className="truncate text-mono-sm text-text-primary">{issuedSecret.clientId}</p>
              </div>
              <IconButton
                label="Copiar Client ID"
                size="sm"
                onClick={() => copyValue(issuedSecret.clientId, 'Client ID')}
              >
                <Copy size={14} />
              </IconButton>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-[8px] border border-border-default bg-bg-surface px-3 py-2">
              <div className="min-w-0">
                <p className="text-overline text-text-tertiary">Client Secret</p>
                <p className="truncate text-mono-sm text-text-primary">
                  {issuedSecret.clientSecret}
                </p>
              </div>
              <IconButton
                label="Copiar Client Secret"
                size="sm"
                onClick={() => copyValue(issuedSecret.clientSecret, 'Client Secret')}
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
            <ShieldCheck size={20} className="text-secondary-fill" />
            <div>
              <h2 className="text-heading-sm text-text-primary">Aplicações SSO (OpenID Connect)</h2>
              <p className="text-body-sm text-text-secondary">
                Gerencie clientes OIDC conectados ao provedor de identidade InovaMail.
              </p>
            </div>
          </div>
          <Button
            variant="primary"
            onClick={() => {
              setCreateError(null);
              setCreateOpen(true);
            }}
          >
            <Plus size={16} />
            <span>Nova aplicação SSO</span>
          </Button>
        </div>

        {loading && !data ? (
          <p className="py-4 text-body-sm text-text-secondary">Carregando clientes OIDC...</p>
        ) : !data || data.clients.length === 0 ? (
          <p className="py-4 text-body-sm text-text-tertiary">Nenhuma aplicação SSO cadastrada.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {data.clients.map((client) => (
              <li
                key={client.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-label-md text-text-primary">{client.name}</span>
                    <LabelChip
                      name={`Criado em ${formatDateShort(client.createdAt)}`}
                      tone="secondary"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-mono-sm text-text-secondary">Client ID: {client.id}</span>
                    <IconButton
                      label={`Copiar Client ID de ${client.name}`}
                      size="sm"
                      onClick={() => copyValue(client.id, 'Client ID')}
                    >
                      <Copy size={13} />
                    </IconButton>
                  </div>
                  <p className="break-all text-body-sm text-text-tertiary">
                    Callbacks: {client.redirectUris.join(', ')}
                  </p>
                </div>

                <IconButton
                  label={`Remover ${client.name}`}
                  size="sm"
                  onClick={() => {
                    setConfirmError(null);
                    setConfirmDeleteClient(client);
                  }}
                >
                  <Trash size={16} className="text-danger-fg" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>

      {data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-3 lg:col-span-2">
            <h3 className="text-heading-sm text-text-primary">Endpoints OpenID Connect</h3>
            <div className="space-y-2">
              {[
                { label: 'Issuer', value: data.discovery.issuer },
                { label: 'Discovery URL', value: data.discovery.configurationUrl },
                { label: 'Authorization', value: data.discovery.authorizationEndpoint },
                { label: 'Token', value: data.discovery.tokenEndpoint },
                { label: 'UserInfo', value: data.discovery.userinfoEndpoint },
                { label: 'JWKS URI', value: data.discovery.jwksUri },
                { label: 'Callback Cloudflare Access', value: cfCallback },
              ].map((endpoint) => (
                <div
                  key={endpoint.label}
                  className="flex items-center justify-between gap-3 rounded-[10px] border border-border-subtle bg-bg-sunken px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-overline text-text-tertiary">{endpoint.label}</p>
                    <p className="truncate text-mono-sm text-text-primary">{endpoint.value}</p>
                  </div>
                  <IconButton
                    label={`Copiar ${endpoint.label}`}
                    size="sm"
                    onClick={() => copyValue(endpoint.value, endpoint.label)}
                  >
                    <Copy size={14} />
                  </IconButton>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-3">
            <div className="flex items-center gap-2">
              <Key size={18} className="text-primary-fill" />
              <h3 className="text-heading-sm text-text-primary">Chaves de assinatura</h3>
            </div>
            {data.signingKeys.length === 0 ? (
              <p className="text-body-sm text-text-tertiary">
                Nenhuma chave RS256/ES256 gerada até o momento.
              </p>
            ) : (
              <ul className="space-y-2">
                {data.signingKeys.map((key) => (
                  <li
                    key={key.kid}
                    className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3 text-body-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-mono-sm font-medium text-text-primary">{key.kid}</span>
                      <LabelChip name={key.alg} tone="primary" />
                    </div>
                    <p className="mt-1 text-text-tertiary">
                      Criada em {formatDateShort(key.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <ModalDialog
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setCreateError(null);
        }}
        title="Nova aplicação SSO (OIDC)"
      >
        <form onSubmit={(event) => void handleCreateClient(event)} className="space-y-4">
          {createError && (
            <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
              {createError}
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
            placeholder={cfCallback}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="ghost"
              disabled={creating}
              onClick={() => {
                setCreateOpen(false);
                setCreateError(null);
              }}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={creating}>
              Cadastrar aplicação
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(confirmDeleteClient)}
        onClose={() => {
          setConfirmDeleteClient(null);
          setConfirmError(null);
        }}
        onConfirm={() => {
          if (confirmDeleteClient) {
            void handleDeleteClient(confirmDeleteClient);
          }
        }}
        title="Remover aplicação SSO"
        description={
          confirmDeleteClient
            ? `Remover a aplicação ${confirmDeleteClient.name} (${confirmDeleteClient.id})? Novos logins OIDC por este cliente falharão.`
            : ''
        }
        confirmLabel="Remover aplicação"
        error={confirmError}
        busy={deleting}
      />
    </div>
  );
}
