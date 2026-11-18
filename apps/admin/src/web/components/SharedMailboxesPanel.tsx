import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { PencilSimple, Plus, Trash, Tray, UserPlus } from '@phosphor-icons/react';
import { apiFetch } from './api';
import { formatDateShort } from './theme';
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
  AdminAccountItem,
  MailboxPermission,
  SharedMailboxItem,
  SharedMailboxMember,
  ToastInput,
} from './types';

interface SharedMailboxesPanelProps {
  domain: string;
  onShowToast: (toast: ToastInput) => void;
}

interface PendingMemberDraft {
  userId: string;
  permission: MailboxPermission;
}

const PERMISSION_OPTIONS: ReadonlyArray<{ value: MailboxPermission; label: string }> = [
  { value: 'owner', label: 'Proprietário' },
  { value: 'editor', label: 'Editor' },
  { value: 'viewer', label: 'Leitor' },
];

export function SharedMailboxesPanel({ domain, onShowToast }: SharedMailboxesPanelProps) {
  const [mailboxes, setMailboxes] = useState<SharedMailboxItem[]>([]);
  const [accounts, setAccounts] = useState<AdminAccountItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [newAddress, setNewAddress] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [draftUserId, setDraftUserId] = useState('');
  const [draftPermission, setDraftPermission] = useState<MailboxPermission>('editor');
  const [draftMembers, setDraftMembers] = useState<PendingMemberDraft[]>([]);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [editTarget, setEditTarget] = useState<SharedMailboxItem | null>(null);
  const [editAddress, setEditAddress] = useState('');
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [addMemberUserByMailbox, setAddMemberUserByMailbox] = useState<Record<string, string>>({});
  const [addMemberPermByMailbox, setAddMemberPermByMailbox] = useState<
    Record<string, MailboxPermission>
  >({});

  const [confirmDeleteMailbox, setConfirmDeleteMailbox] = useState<SharedMailboxItem | null>(null);
  const [confirmRemoveMember, setConfirmRemoveMember] = useState<{
    mailbox: SharedMailboxItem;
    member: SharedMailboxMember;
  } | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [mbRes, accRes] = await Promise.all([
        apiFetch<{ mailboxes: SharedMailboxItem[] }>('/api/v1/shared-mailboxes'),
        apiFetch<{ accounts: AdminAccountItem[] }>('/api/v1/accounts'),
      ]);
      setMailboxes(mbRes.mailboxes);
      setAccounts(accRes.accounts);
      if (accRes.accounts.length > 0) {
        const firstId = accRes.accounts[0]?.id ?? '';
        setDraftUserId((prev) => prev || firstId);
      }
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao carregar caixas compartilhadas.',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadAll();
    });
  }, [loadAll]);

  const accountOptions = accounts.map((acc) => ({
    value: acc.id,
    label: `${acc.name} (${acc.email})`,
  }));

  const handleAddDraftMember = () => {
    if (!draftUserId) return;
    setDraftMembers((prev) => {
      const filtered = prev.filter((item) => item.userId !== draftUserId);
      return [...filtered, { userId: draftUserId, permission: draftPermission }];
    });
  };

  const handleCreateMailbox = async (event: FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const normalizedAddress = newAddress.includes('@')
        ? newAddress.trim().toLowerCase()
        : `${newAddress.trim().toLowerCase()}@${domain}`;
      await apiFetch('/api/v1/shared-mailboxes', {
        method: 'POST',
        body: JSON.stringify({
          address: normalizedAddress,
          displayName: newDisplayName.trim(),
          members: draftMembers.length > 0 ? draftMembers : undefined,
        }),
      });
      setCreateOpen(false);
      setNewAddress('');
      setNewDisplayName('');
      setDraftMembers([]);
      await loadAll();
      onShowToast({ text: 'Caixa compartilhada criada.' });
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Erro ao criar caixa.');
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (mailbox: SharedMailboxItem) => {
    setEditTarget(mailbox);
    setEditAddress(mailbox.address);
    setEditDisplayName(mailbox.displayName);
    setEditError(null);
  };

  const handleEditSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editTarget) return;
    setEditError(null);
    setSavingEdit(true);
    try {
      const normalizedAddress = editAddress.includes('@')
        ? editAddress.trim().toLowerCase()
        : `${editAddress.trim().toLowerCase()}@${domain}`;
      await apiFetch(`/api/v1/shared-mailboxes/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          address: normalizedAddress,
          displayName: editDisplayName.trim(),
        }),
      });
      setEditTarget(null);
      await loadAll();
      onShowToast({ text: 'Caixa compartilhada atualizada.' });
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'Erro ao atualizar caixa.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteMailbox = async (mailbox: SharedMailboxItem) => {
    setConfirmError(null);
    setActionBusy(true);
    try {
      await apiFetch(`/api/v1/shared-mailboxes/${mailbox.id}`, { method: 'DELETE' });
      setConfirmDeleteMailbox(null);
      await loadAll();
      onShowToast({ text: 'Caixa compartilhada excluída.' });
    } catch (err: unknown) {
      setConfirmError(err instanceof Error ? err.message : 'Erro ao excluir caixa.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAddMember = async (mailboxId: string) => {
    const selectedUserId = addMemberUserByMailbox[mailboxId] ?? accounts[0]?.id ?? '';
    const selectedPermission = addMemberPermByMailbox[mailboxId] ?? 'editor';
    if (!selectedUserId) return;
    try {
      await apiFetch(`/api/v1/shared-mailboxes/${mailboxId}/members`, {
        method: 'POST',
        body: JSON.stringify({ userId: selectedUserId, permission: selectedPermission }),
      });
      await loadAll();
      onShowToast({ text: 'Membro adicionado à caixa.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao adicionar membro.',
        tone: 'error',
      });
    }
  };

  const handleUpdatePermission = async (options: {
    mailboxId: string;
    userId: string;
    permission: MailboxPermission;
  }) => {
    try {
      await apiFetch(`/api/v1/shared-mailboxes/${options.mailboxId}/members/${options.userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ permission: options.permission }),
      });
      await loadAll();
      onShowToast({ text: 'Permissão atualizada.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao atualizar permissão.',
        tone: 'error',
      });
    }
  };

  const handleRemoveMember = async (options: { mailboxId: string; userId: string }) => {
    setConfirmError(null);
    setActionBusy(true);
    try {
      await apiFetch(`/api/v1/shared-mailboxes/${options.mailboxId}/members/${options.userId}`, {
        method: 'DELETE',
      });
      setConfirmRemoveMember(null);
      await loadAll();
      onShowToast({ text: 'Membro removido da caixa.' });
    } catch (err: unknown) {
      setConfirmError(err instanceof Error ? err.message : 'Erro ao remover membro.');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1">
        <div className="flex items-center gap-2.5">
          <Tray size={20} className="text-accent-fill" />
          <div>
            <h2 className="text-heading-sm text-text-primary">Caixas compartilhadas (@{domain})</h2>
            <p className="text-body-sm text-text-secondary">
              Endereços de equipe como suporte@{domain} com permissões por membro.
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
          <span>Nova caixa compartilhada</span>
        </Button>
      </div>

      {loading && mailboxes.length === 0 ? (
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-6 text-body-sm text-text-secondary">
          Carregando caixas compartilhadas...
        </div>
      ) : mailboxes.length === 0 ? (
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-6 text-body-sm text-text-tertiary">
          Nenhuma caixa compartilhada cadastrada.
        </div>
      ) : (
        <div className="space-y-4">
          {mailboxes.map((mailbox) => {
            const selectedUser = addMemberUserByMailbox[mailbox.id] ?? accounts[0]?.id ?? '';
            const selectedPerm = addMemberPermByMailbox[mailbox.id] ?? 'editor';
            return (
              <div
                key={mailbox.id}
                className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-heading-sm text-text-primary">{mailbox.displayName}</h3>
                      <LabelChip name={`${mailbox.members.length} membro(s)`} tone="secondary" />
                    </div>
                    <p className="text-mono-sm text-text-secondary">{mailbox.address}</p>
                    <p className="text-body-sm text-text-tertiary">
                      Criada em {formatDateShort(mailbox.createdAt)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" onClick={() => openEditModal(mailbox)}>
                      <PencilSimple size={14} />
                      <span>Editar</span>
                    </Button>
                    <IconButton
                      label={`Excluir ${mailbox.address}`}
                      size="sm"
                      onClick={() => {
                        setConfirmError(null);
                        setConfirmDeleteMailbox(mailbox);
                      }}
                    >
                      <Trash size={16} className="text-danger-fg" />
                    </IconButton>
                  </div>
                </div>

                {mailbox.members.length === 0 ? (
                  <p className="text-body-sm text-text-tertiary">
                    Nenhum membro vinculado a esta caixa.
                  </p>
                ) : (
                  <ul className="divide-y divide-border-subtle">
                    {mailbox.members.map((member) => (
                      <li
                        key={member.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar name={member.name} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate text-label-md text-text-primary">
                              {member.name}
                            </p>
                            <p className="truncate text-mono-sm text-text-tertiary">
                              {member.email}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <div className="w-36">
                            <SelectField
                              value={member.permission}
                              options={PERMISSION_OPTIONS}
                              onChange={(permission) =>
                                void handleUpdatePermission({
                                  mailboxId: mailbox.id,
                                  userId: member.userId,
                                  permission,
                                })
                              }
                            />
                          </div>
                          <IconButton
                            label={`Remover ${member.email}`}
                            size="sm"
                            onClick={() => {
                              setConfirmError(null);
                              setConfirmRemoveMember({ mailbox, member });
                            }}
                          >
                            <Trash size={15} className="text-danger-fg" />
                          </IconButton>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {accountOptions.length > 0 && (
                  <div className="flex flex-col gap-2 rounded-[10px] border border-border-subtle bg-bg-sunken p-3 sm:flex-row sm:items-end">
                    <div className="min-w-0 flex-1">
                      <SelectField
                        label="Adicionar ou atualizar membro"
                        value={selectedUser}
                        options={accountOptions}
                        onChange={(value) =>
                          setAddMemberUserByMailbox((prev) => ({ ...prev, [mailbox.id]: value }))
                        }
                      />
                    </div>
                    <div className="w-full sm:w-40">
                      <SelectField
                        label="Permissão"
                        value={selectedPerm}
                        options={PERMISSION_OPTIONS}
                        onChange={(value) =>
                          setAddMemberPermByMailbox((prev) => ({ ...prev, [mailbox.id]: value }))
                        }
                      />
                    </div>
                    <Button
                      size="md"
                      variant="tonal"
                      onClick={() => void handleAddMember(mailbox.id)}
                    >
                      <UserPlus size={16} />
                      <span>Adicionar</span>
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ModalDialog
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setCreateError(null);
        }}
        title="Nova caixa compartilhada"
      >
        <form onSubmit={(event) => void handleCreateMailbox(event)} className="space-y-4">
          {createError && (
            <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
              {createError}
            </div>
          )}
          <TextField
            label="Nome de exibição"
            required
            value={newDisplayName}
            onChange={(event) => setNewDisplayName(event.target.value)}
            placeholder="Suporte InovaCode"
          />
          <TextField
            label={`Endereço (@${domain})`}
            required
            value={newAddress}
            onChange={(event) => setNewAddress(event.target.value)}
            placeholder={`suporte@${domain}`}
          />

          {accountOptions.length > 0 && (
            <div className="space-y-2.5 rounded-[10px] border border-border-subtle bg-bg-sunken p-3">
              <p className="text-label-md text-text-primary">Membros iniciais (opcional)</p>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="min-w-0 flex-1">
                  <SelectField
                    value={draftUserId}
                    options={accountOptions}
                    onChange={setDraftUserId}
                  />
                </div>
                <div className="w-full sm:w-36">
                  <SelectField
                    value={draftPermission}
                    options={PERMISSION_OPTIONS}
                    onChange={setDraftPermission}
                  />
                </div>
                <Button size="md" variant="secondary" onClick={handleAddDraftMember}>
                  Incluir
                </Button>
              </div>
              {draftMembers.length > 0 && (
                <ul className="space-y-1 pt-1">
                  {draftMembers.map((draft) => {
                    const user = accounts.find((acc) => acc.id === draft.userId);
                    return (
                      <li
                        key={draft.userId}
                        className="flex items-center justify-between rounded-[6px] bg-bg-surface px-2.5 py-1.5 text-body-sm"
                      >
                        <span>
                          {user?.email ?? draft.userId} · {draft.permission}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftMembers((prev) =>
                              prev.filter((item) => item.userId !== draft.userId),
                            )
                          }
                          className="cursor-pointer text-danger-fg hover:underline"
                        >
                          Remover
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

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
              Criar caixa
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title="Editar caixa compartilhada"
      >
        <form onSubmit={(event) => void handleEditSubmit(event)} className="space-y-4">
          {editError && (
            <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
              {editError}
            </div>
          )}
          <TextField
            label="Nome de exibição"
            required
            value={editDisplayName}
            onChange={(event) => setEditDisplayName(event.target.value)}
          />
          <TextField
            label={`Endereço (@${domain})`}
            required
            value={editAddress}
            onChange={(event) => setEditAddress(event.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" disabled={savingEdit} onClick={() => setEditTarget(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={savingEdit}>
              Salvar alterações
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(confirmDeleteMailbox)}
        onClose={() => {
          setConfirmDeleteMailbox(null);
          setConfirmError(null);
        }}
        onConfirm={() => {
          if (confirmDeleteMailbox) {
            void handleDeleteMailbox(confirmDeleteMailbox);
          }
        }}
        title="Excluir caixa compartilhada"
        description={
          confirmDeleteMailbox
            ? `Excluir permanentemente a caixa ${confirmDeleteMailbox.address} e suas mensagens vinculadas?`
            : ''
        }
        confirmLabel="Excluir caixa"
        error={confirmError}
        busy={actionBusy}
      />

      <ConfirmDialog
        open={Boolean(confirmRemoveMember)}
        onClose={() => {
          setConfirmRemoveMember(null);
          setConfirmError(null);
        }}
        onConfirm={() => {
          if (confirmRemoveMember) {
            void handleRemoveMember({
              mailboxId: confirmRemoveMember.mailbox.id,
              userId: confirmRemoveMember.member.userId,
            });
          }
        }}
        title="Remover membro"
        description={
          confirmRemoveMember
            ? `Remover ${confirmRemoveMember.member.email} da caixa ${confirmRemoveMember.mailbox.address}?`
            : ''
        }
        confirmLabel="Remover membro"
        error={confirmError}
        busy={actionBusy}
      />
    </div>
  );
}
