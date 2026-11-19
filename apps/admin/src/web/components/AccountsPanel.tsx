import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Check,
  Copy,
  Fingerprint,
  Info,
  Key,
  LinkSimple,
  MagnifyingGlass,
  Plus,
  SignOut,
  Users,
  X,
} from '@phosphor-icons/react';
import { apiFetch } from './api';
import { formatDateShort, formatDateTime } from './theme';
import {
  Avatar,
  Button,
  ConfirmDialog,
  IconButton,
  LabelChip,
  ModalDialog,
  SelectField,
  TextField,
} from './UiPrimitives';
import type {
  AccountDetailResponse,
  AccountRole,
  AccountStatus,
  AdminAccountItem,
  ToastInput,
} from './types';

interface AccountsPanelProps {
  domain: string;
  currentAdminId: string;
  searchFilter: string;
  statusFilter: StatusFilter;
  onSearchFilterChange: (next: string) => void;
  onStatusFilterChange: (next: StatusFilter) => void;
  onShowToast: (toast: ToastInput) => void;
}

interface IssuedActivationState {
  email: string;
  recoveryEmail: string | null;
  token: string;
  activationUrl: string;
  expiresAt: string;
}

type StatusFilter = 'all' | AccountStatus;

const STATUS_FILTER_OPTIONS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'Todos os status' },
  { value: 'active', label: 'Ativas' },
  { value: 'pending', label: 'Aguardando ativação' },
  { value: 'disabled', label: 'Desativadas' },
];

const ROLE_OPTIONS: ReadonlyArray<{ value: AccountRole; label: string }> = [
  { value: 'member', label: 'Membro' },
  { value: 'admin', label: 'Administrador' },
];

function getStatusBadge(status: AccountStatus): {
  label: string;
  tone: 'success' | 'warning' | 'danger';
} {
  switch (status) {
    case 'active':
      return { label: 'Ativa', tone: 'success' };
    case 'pending':
      return { label: 'Aguardando ativação', tone: 'warning' };
    case 'disabled':
      return { label: 'Desativada', tone: 'danger' };
  }
}

export function AccountsPanel({
  domain,
  currentAdminId,
  searchFilter: search,
  statusFilter,
  onSearchFilterChange: setSearch,
  onStatusFilterChange: setStatusFilter,
  onShowToast,
}: AccountsPanelProps) {
  const [accounts, setAccounts] = useState<AdminAccountItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRecovery, setNewRecovery] = useState('');
  const [newRole, setNewRole] = useState<AccountRole>('member');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [issuedActivation, setIssuedActivation] = useState<IssuedActivationState | null>(null);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<AccountDetailResponse | null>(null);
  const [editName, setEditName] = useState('');
  const [editRecovery, setEditRecovery] = useState('');
  const [editRole, setEditRole] = useState<AccountRole>('member');
  const [savingDetail, setSavingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailSuccess, setDetailSuccess] = useState<string | null>(null);

  const [confirmDisableTarget, setConfirmDisableTarget] = useState<AdminAccountItem | null>(null);
  const [confirmRevokeTarget, setConfirmRevokeTarget] = useState<AdminAccountItem | null>(null);
  const [confirmDemoteSave, setConfirmDemoteSave] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ accounts: AdminAccountItem[] }>('/api/v1/accounts');
      setAccounts(res.accounts);
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao listar contas.',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadAccounts();
    });
  }, [loadAccounts]);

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

  const openAccountDetail = async (accountId: string, preserveFeedback = false) => {
    setDetailOpen(true);
    setDetailLoading(true);
    if (!preserveFeedback) {
      setDetail(null);
      setDetailError(null);
      setDetailSuccess(null);
    }
    try {
      const res = await apiFetch<AccountDetailResponse>(`/api/v1/accounts/${accountId}`);
      setDetail(res);
      setEditName(res.account.name);
      setEditRecovery(res.account.recoveryEmail ?? '');
      setEditRole(res.account.role);
    } catch (err: unknown) {
      setDetailOpen(false);
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao abrir detalhes da conta.',
        tone: 'error',
      });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleCreateAccount = async (event: FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const normalizedEmail = newEmail.includes('@')
        ? newEmail.trim().toLowerCase()
        : `${newEmail.trim().toLowerCase()}@${domain}`;
      const res = await apiFetch<{
        account: AdminAccountItem;
        token: string;
        activationUrl: string;
        expiresAt: string;
      }>('/api/v1/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          email: normalizedEmail,
          recoveryEmail: newRecovery.trim(),
          role: newRole,
        }),
      });
      setCreateOpen(false);
      setNewName('');
      setNewEmail('');
      setNewRecovery('');
      setNewRole('member');
      setIssuedActivation({
        email: res.account.email,
        recoveryEmail: res.account.recoveryEmail,
        token: res.token,
        activationUrl: res.activationUrl,
        expiresAt: res.expiresAt,
      });
      await loadAccounts();
      onShowToast({ text: 'Conta criada. Copie o link de ativação.' });
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Erro ao criar conta.');
    } finally {
      setCreating(false);
    }
  };

  const handleRegenerateToken = async (target: AdminAccountItem) => {
    try {
      const res = await apiFetch<{
        token: string;
        activationUrl: string;
        expiresAt: string;
      }>(`/api/v1/accounts/${target.id}/regenerate-token`, { method: 'POST' });
      setIssuedActivation({
        email: target.email,
        recoveryEmail: target.recoveryEmail,
        token: res.token,
        activationUrl: res.activationUrl,
        expiresAt: res.expiresAt,
      });
      onShowToast({ text: 'Novo token de ativação gerado.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao gerar token.',
        tone: 'error',
      });
    }
  };

  const updateAccountStatus = async (
    target: AdminAccountItem,
    nextStatus: 'active' | 'disabled',
  ) => {
    setConfirmError(null);
    setActionBusy(true);
    try {
      await apiFetch(`/api/v1/accounts/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setConfirmDisableTarget(null);
      await loadAccounts();
      if (detail?.account.id === target.id) {
        await openAccountDetail(target.id, true);
      }
      onShowToast({
        text: nextStatus === 'disabled' ? 'Conta desativada.' : 'Conta reativada.',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao alterar status da conta.';
      if (nextStatus === 'disabled') {
        setConfirmError(message);
      } else {
        onShowToast({ text: message, tone: 'error' });
      }
    } finally {
      setActionBusy(false);
    }
  };

  const commitDetailEdit = async () => {
    if (!detail) return;
    setDetailError(null);
    setDetailSuccess(null);
    setConfirmError(null);
    setSavingDetail(true);
    try {
      await apiFetch(`/api/v1/accounts/${detail.account.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          recoveryEmail: editRecovery.trim() || null,
          role: editRole,
        }),
      });
      setConfirmDemoteSave(false);
      await loadAccounts();
      await openAccountDetail(detail.account.id, true);
      setDetailSuccess('Dados da conta atualizados.');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao atualizar conta.';
      if (confirmDemoteSave) {
        setConfirmError(message);
      } else {
        setDetailError(message);
      }
    } finally {
      setSavingDetail(false);
    }
  };

  const handleDetailSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    setDetailError(null);
    setDetailSuccess(null);
    if (detail.account.role === 'admin' && editRole === 'member') {
      setConfirmError(null);
      setConfirmDemoteSave(true);
      return;
    }
    void commitDetailEdit();
  };

  const handleRevokeSessions = async (target: AdminAccountItem) => {
    setConfirmError(null);
    setDetailError(null);
    setDetailSuccess(null);
    setActionBusy(true);
    try {
      const res = await apiFetch<{ ok: true; revokedSessions: number }>(
        `/api/v1/accounts/${target.id}/sessions`,
        { method: 'DELETE' },
      );
      setConfirmRevokeTarget(null);
      await loadAccounts();
      if (detail?.account.id === target.id) {
        await openAccountDetail(target.id, true);
      }
      setDetailSuccess(`${res.revokedSessions} sessão(ões) SSO revogada(s).`);
    } catch (err: unknown) {
      setConfirmError(err instanceof Error ? err.message : 'Erro ao revogar sessões.');
    } finally {
      setActionBusy(false);
    }
  };

  const normalizedQuery = search.trim().toLowerCase();
  const filteredAccounts = accounts.filter((item) => {
    if (statusFilter !== 'all' && item.status !== statusFilter) {
      return false;
    }
    if (!normalizedQuery) return true;
    return (
      item.name.toLowerCase().includes(normalizedQuery) ||
      item.email.toLowerCase().includes(normalizedQuery) ||
      (item.recoveryEmail?.toLowerCase().includes(normalizedQuery) ?? false)
    );
  });

  return (
    <div className="space-y-5">
      {issuedActivation && (
        <div className="rounded-[14px] border border-primary-fill bg-primary-subtle p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-label-md text-primary-subtle-text">
              <Check size={16} weight="bold" />
              <span>Link único de ativação para {issuedActivation.email}</span>
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="primary"
                onClick={() => copyValue(issuedActivation.activationUrl, 'Link de ativação')}
              >
                <Copy size={14} />
                <span>Copiar link</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => copyValue(issuedActivation.token, 'Token de ativação')}
              >
                <Key size={14} />
                <span>Copiar token</span>
              </Button>
              <IconButton
                label="Fechar aviso de ativação"
                size="sm"
                onClick={() => setIssuedActivation(null)}
              >
                <X size={16} />
              </IconButton>
            </div>
          </div>

          <p className="text-body-sm text-text-secondary">
            {issuedActivation.recoveryEmail ? (
              <>
                Envie este link para o e-mail pessoal{' '}
                <strong className="text-text-primary">{issuedActivation.recoveryEmail}</strong>.
              </>
            ) : (
              'Envie este link para o e-mail pessoal do usuário.'
            )}{' '}
            Este token expira em {formatDateTime(issuedActivation.expiresAt)} e não pode ser exibido
            novamente após fechar.
          </p>

          <code className="block break-all rounded-[8px] border border-border-default bg-bg-surface p-2.5 text-mono-sm text-text-primary">
            {issuedActivation.activationUrl}
          </code>
        </div>
      )}

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users size={20} className="text-primary-fill" />
            <div>
              <h2 className="text-heading-sm text-text-primary">Contas (@{domain})</h2>
              <p className="text-body-sm text-text-secondary">
                Gerencie acessos corporativos, passkeys, sessões SSO e tokens de ativação.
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
            <span>Nova conta</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="md:col-span-2">
            <TextField
              leadingIcon={<MagnifyingGlass size={16} />}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar por nome, e-mail corporativo ou recuperação"
              aria-label="Buscar contas"
            />
          </div>
          <SelectField
            value={statusFilter}
            options={STATUS_FILTER_OPTIONS}
            onChange={setStatusFilter}
          />
        </div>

        {loading && accounts.length === 0 ? (
          <p className="py-4 text-body-sm text-text-secondary">Carregando contas...</p>
        ) : filteredAccounts.length === 0 ? (
          <p className="py-4 text-body-sm text-text-tertiary">
            Nenhuma conta encontrada para os filtros atuais.
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {filteredAccounts.map((item) => {
              const badge = getStatusBadge(item.status);
              const isSelf = item.id === currentAdminId;
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar
                      name={item.name}
                      tone={item.role === 'admin' ? 'primary' : 'secondary'}
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-label-md text-text-primary">{item.name}</span>
                        {isSelf && <LabelChip name="Você" tone="accent" />}
                        <LabelChip
                          name={item.role === 'admin' ? 'Administrador' : 'Membro'}
                          tone={item.role === 'admin' ? 'primary' : 'secondary'}
                        />
                        <LabelChip name={badge.label} tone={badge.tone} />
                      </div>
                      <p className="truncate text-mono-sm text-text-secondary">{item.email}</p>
                      <p className="text-body-sm text-text-tertiary">
                        Recuperação: {item.recoveryEmail ?? 'não informado'} · Senha:{' '}
                        {item.hasPassword ? 'sim' : 'não'} · Passkeys: {item.passkeyCount} · Sessões
                        SSO: {item.activeSessionCount}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void openAccountDetail(item.id)}
                    >
                      <Info size={14} />
                      <span>Detalhes</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleRegenerateToken(item)}
                    >
                      <LinkSimple size={14} />
                      <span>Gerar token</span>
                    </Button>
                    {item.status === 'disabled' ? (
                      <Button
                        size="sm"
                        variant="tonal"
                        onClick={() => void updateAccountStatus(item, 'active')}
                      >
                        Reativar
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setConfirmError(null);
                          setConfirmDisableTarget(item);
                        }}
                      >
                        Desativar
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ModalDialog
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setCreateError(null);
        }}
        title="Criar conta corporativa"
      >
        <form onSubmit={(event) => void handleCreateAccount(event)} className="space-y-4">
          {createError && (
            <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
              {createError}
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
            label="E-mail pessoal de recuperação"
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
              Criar conta e gerar token
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detail ? `Conta: ${detail.account.name}` : 'Detalhes da conta'}
        widthClass="max-w-[640px]"
      >
        {detailLoading || !detail ? (
          <p className="py-4 text-body-sm text-text-secondary">Carregando detalhes...</p>
        ) : (
          <div className="space-y-5">
            {detailError && (
              <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
                {detailError}
              </div>
            )}
            {detailSuccess && (
              <div className="rounded-[10px] bg-success-bg p-3 text-body-sm text-success-fg">
                {detailSuccess}
              </div>
            )}
            <form onSubmit={handleDetailSubmit} className="space-y-4">
              <div className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3 text-body-sm text-text-secondary">
                <p className="text-mono-sm text-text-primary">{detail.account.email}</p>
                <p className="mt-1">
                  Criada em {formatDateShort(detail.account.createdAt)} · Ativada em{' '}
                  {detail.account.activatedAt
                    ? formatDateTime(detail.account.activatedAt)
                    : 'Pendente'}
                </p>
              </div>

              <TextField
                label="Nome completo"
                required
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
              />
              <TextField
                label="E-mail pessoal de recuperação"
                type="email"
                value={editRecovery}
                onChange={(event) => setEditRecovery(event.target.value)}
              />
              <SelectField
                label="Perfil"
                value={editRole}
                options={ROLE_OPTIONS}
                onChange={setEditRole}
              />

              <div className="flex flex-wrap justify-end gap-2">
                <Button type="submit" variant="primary" size="sm" disabled={savingDetail}>
                  Salvar alterações
                </Button>
              </div>
            </form>

            <div className="border-t border-border-subtle pt-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Fingerprint size={18} className="text-primary-fill" />
                  <h3 className="text-label-md text-text-primary">
                    Passkeys ({detail.passkeys.length})
                  </h3>
                </div>
              </div>
              {detail.passkeys.length === 0 ? (
                <p className="text-body-sm text-text-tertiary">Nenhuma passkey cadastrada.</p>
              ) : (
                <ul className="space-y-1.5">
                  {detail.passkeys.map((pk) => (
                    <li
                      key={pk.id}
                      className="flex items-center justify-between rounded-[8px] border border-border-subtle bg-bg-sunken px-3 py-2 text-body-sm"
                    >
                      <span className="font-medium text-text-primary">{pk.name}</span>
                      <span className="text-text-tertiary">
                        {pk.deviceType === 'multiDevice' ? 'Sincronizada' : 'Dispositivo único'} ·
                        Último uso: {formatDateTime(pk.lastUsedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-border-subtle pt-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-label-md text-text-primary">
                  Sessões SSO ativas ({detail.activeSessions.length})
                </h3>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={detail.activeSessions.length === 0}
                  onClick={() => {
                    setConfirmError(null);
                    setConfirmRevokeTarget(detail.account);
                  }}
                >
                  <SignOut size={14} />
                  <span>Revogar sessões</span>
                </Button>
              </div>
              {detail.activeSessions.length === 0 ? (
                <p className="text-body-sm text-text-tertiary">Nenhuma sessão ativa.</p>
              ) : (
                <ul className="space-y-1.5">
                  {detail.activeSessions.map((session) => (
                    <li
                      key={session.id}
                      className="flex items-center justify-between rounded-[8px] border border-border-subtle bg-bg-sunken px-3 py-2 text-body-sm"
                    >
                      <span className="text-mono-sm text-text-secondary">
                        {session.id.slice(0, 12)}...
                      </span>
                      <span className="text-text-tertiary">
                        Expira em {formatDateTime(session.expiresAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-border-subtle pt-4 space-y-2">
              <h3 className="text-label-md text-text-primary">Módulos efetivos</h3>
              <div className="flex flex-wrap gap-1.5">
                {detail.features.map((feat) => (
                  <LabelChip
                    key={feat.key}
                    name={`${feat.name}: ${feat.enabled ? 'ativo' : 'bloqueado'}`}
                    tone={feat.enabled ? 'success' : 'danger'}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(confirmDisableTarget)}
        onClose={() => {
          setConfirmDisableTarget(null);
          setConfirmError(null);
        }}
        onConfirm={() => {
          if (confirmDisableTarget) {
            void updateAccountStatus(confirmDisableTarget, 'disabled');
          }
        }}
        title="Desativar conta"
        description={
          confirmDisableTarget
            ? `Desativar a conta ${confirmDisableTarget.email}? O acesso ao Workspace e ao SSO será bloqueado.`
            : ''
        }
        confirmLabel="Desativar conta"
        error={confirmError}
        busy={actionBusy}
      />

      <ConfirmDialog
        open={Boolean(confirmRevokeTarget)}
        onClose={() => {
          setConfirmRevokeTarget(null);
          setConfirmError(null);
        }}
        onConfirm={() => {
          if (confirmRevokeTarget) {
            void handleRevokeSessions(confirmRevokeTarget);
          }
        }}
        title="Revogar sessões SSO"
        description={
          confirmRevokeTarget
            ? `Encerrar todas as sessões SSO ativas de ${confirmRevokeTarget.email}?`
            : ''
        }
        confirmLabel="Revogar sessões"
        error={confirmError}
        busy={actionBusy}
      />

      <ConfirmDialog
        open={confirmDemoteSave}
        onClose={() => {
          setConfirmDemoteSave(false);
          setConfirmError(null);
        }}
        onConfirm={() => void commitDetailEdit()}
        title="Remover perfil administrador"
        description="Rebaixar esta conta para Membro remove o acesso ao InovaAdmin. Continuar?"
        confirmLabel="Confirmar rebaixamento"
        error={confirmError}
        busy={savingDetail}
      />
    </div>
  );
}
