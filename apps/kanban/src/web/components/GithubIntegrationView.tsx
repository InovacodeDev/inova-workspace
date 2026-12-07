import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ArrowSquareOut,
  ArrowsClockwise,
  GitBranch,
  GitCommit,
  GitMerge,
  GitPullRequest,
  GithubLogo,
  LinkSimple,
  LinkSimpleBreak,
  Plus,
  Trash,
} from '@phosphor-icons/react';
import { apiFetch } from './api';
import { STATUS_META } from './IssueBadges';
import { formatDateTime } from './theme';
import { Button, IconButton, LabelChip, ModalDialog, SelectField, TextField } from './UiPrimitives';
import type {
  GithubLinkItem,
  KanbanIssueItem,
  KanbanProjectItem,
  ProjectGithubData,
  ToastInput,
  ToneKind,
} from './types';

interface GithubIntegrationViewProps {
  project: KanbanProjectItem;
  issues: KanbanIssueItem[];
  pollTick?: number;
  onOpenIssue: (issueId: string) => void;
  onRefreshProject: () => Promise<void>;
  onShowToast: (toast: ToastInput) => void;
}

function getGithubStateTone(state: GithubLinkItem['state']): ToneKind {
  if (state === 'merged') return 'primary';
  if (state === 'closed') return 'secondary';
  return 'success';
}

function getGithubStateLabel(state: GithubLinkItem['state']): string {
  if (state === 'merged') return 'Merged';
  if (state === 'closed') return 'Fechado';
  return 'Aberto';
}

export function GithubIntegrationView({
  project,
  issues,
  pollTick = 0,
  onOpenIssue,
  onRefreshProject,
  onShowToast,
}: GithubIntegrationViewProps) {
  const [data, setData] = useState<ProjectGithubData | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [kindFilter, setKindFilter] = useState<'all' | 'pull_request' | 'issue'>('all');
  const [stateFilter, setStateFilter] = useState<'all' | 'open' | 'merged' | 'closed'>('all');

  const [repoModalOpen, setRepoModalOpen] = useState(false);
  const [repoInput, setRepoInput] = useState('');
  const [branchInput, setBranchInput] = useState('main');
  const [connectionIdInput, setConnectionIdInput] = useState('');
  const [autoLinkInput, setAutoLinkInput] = useState(true);
  const [autoMoveInput, setAutoMoveInput] = useState(true);

  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [itemRepo, setItemRepo] = useState('');
  const [itemKind, setItemKind] = useState<'pull_request' | 'issue'>('pull_request');
  const [itemNumber, setItemNumber] = useState('');
  const [itemTitle, setItemTitle] = useState('');
  const [itemState, setItemState] = useState<'open' | 'closed' | 'merged'>('open');
  const [itemBranch, setItemBranch] = useState('');
  const [itemIssueId, setItemIssueId] = useState('');
  const [busy, setBusy] = useState(false);

  const loadGithub = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) {
        setLoading(true);
      }
      try {
        const res = await apiFetch<ProjectGithubData>(`/api/v1/projects/${project.id}/github`);
        setData(res);
        setConnectionIdInput((prev) => prev || res.connections[0]?.id || '');
        setItemRepo((prev) => prev || res.repos[0]?.repoFullName || '');
      } catch (err: unknown) {
        if (!silent) {
          onShowToast({
            text: err instanceof Error ? err.message : 'Erro ao carregar dados do GitHub.',
            tone: 'error',
          });
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [onShowToast, project.id],
  );

  useEffect(() => {
    queueMicrotask(() => {
      void loadGithub();
    });
  }, [loadGithub]);

  useEffect(() => {
    if (pollTick === 0) return;
    void loadGithub({ silent: true });
  }, [loadGithub, pollTick]);

  const handleAddRepo = async (event: FormEvent) => {
    event.preventDefault();
    if (!repoInput.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/github/repos`, {
        method: 'POST',
        body: JSON.stringify({
          repoFullName: repoInput.trim(),
          connectionId: connectionIdInput || null,
          defaultBranch: branchInput.trim() || 'main',
          autoLinkByKey: autoLinkInput,
          autoMoveStatus: autoMoveInput,
        }),
      });
      setRepoModalOpen(false);
      setRepoInput('');
      await loadGithub();
      onShowToast({ text: 'Repositório GitHub vinculado ao projeto.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao vincular repositório.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveRepo = async (repoId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/github/repos/${repoId}`, {
        method: 'DELETE',
      });
      await loadGithub();
      onShowToast({ text: 'Repositório desvinculado.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao desvincular repositório.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await apiFetch<{ syncedCount: number; autoLinkedCount: number }>(
        `/api/v1/projects/${project.id}/github/sync`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        },
      );
      await Promise.all([loadGithub(), onRefreshProject()]);
      onShowToast({
        text: `Sincronizados ${res.syncedCount} item(ns) do GitHub (${res.autoLinkedCount} vinculado(s) por chave).`,
      });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao sincronizar com GitHub.',
        tone: 'error',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleRegisterLink = async (event: FormEvent) => {
    event.preventDefault();
    const parsedNum = Number.parseInt(itemNumber.trim(), 10);
    if (!itemRepo.trim() || !Number.isFinite(parsedNum) || parsedNum <= 0 || !itemTitle.trim()) {
      onShowToast({
        text: 'Preencha repositório, número e título do item GitHub.',
        tone: 'error',
      });
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{ autoLinked: boolean; statusUpdated: string | null }>(
        `/api/v1/projects/${project.id}/github/links`,
        {
          method: 'POST',
          body: JSON.stringify({
            repoFullName: itemRepo.trim(),
            kind: itemKind,
            number: parsedNum,
            title: itemTitle.trim(),
            state: itemState,
            branchName: itemBranch.trim() || null,
            ...(itemIssueId ? { issueId: itemIssueId } : {}),
          }),
        },
      );
      setLinkModalOpen(false);
      setItemNumber('');
      setItemTitle('');
      setItemBranch('');
      setItemIssueId('');
      await Promise.all([loadGithub(), onRefreshProject()]);
      onShowToast({
        text: res.autoLinked
          ? 'Item registrado e vinculado automaticamente por chave KEY-N.'
          : 'Item do GitHub registrado no projeto.',
      });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao registrar item GitHub.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAssignIssue = async (linkId: string, issueId: string | null) => {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/github/links/${linkId}`, {
        method: 'PATCH',
        body: JSON.stringify({ issueId }),
      });
      await Promise.all([loadGithub(), onRefreshProject()]);
      onShowToast({ text: issueId ? 'Tarefa vinculada ao GitHub.' : 'Vínculo removido.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao atualizar vínculo.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateIssueFromGithub = async (linkId: string) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ issue: { issueKey: string } }>(
        `/api/v1/github/links/${linkId}/create-issue`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        },
      );
      await Promise.all([loadGithub(), onRefreshProject()]);
      onShowToast({ text: `Tarefa ${res.issue.issueKey} criada e vinculada.` });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao criar tarefa.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteLink = async (linkId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/github/links/${linkId}`, { method: 'DELETE' });
      await loadGithub();
      onShowToast({ text: 'Registro GitHub removido.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao remover registro.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const filteredItems = (data?.items ?? []).filter((item) => {
    if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
    if (stateFilter !== 'all' && item.state !== stateFilter) return false;
    return true;
  });

  const issueOptions = [
    { value: '', label: 'Vincular a uma tarefa...' },
    ...issues.map((issue) => ({
      value: issue.id,
      label: `${issue.issueKey} — ${issue.title}`,
    })),
  ];

  return (
    <div className="space-y-5">
      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <GithubLogo size={22} weight="fill" className="text-text-primary" />
            <div>
              <h2 className="text-heading-sm text-text-primary">
                Repositórios GitHub — {project.key}
              </h2>
              <p className="text-body-sm text-text-secondary">
                Vincule repositórios a este projeto para sincronizar Issues e Pull Requests com as
                tarefas do InovaFlow.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {project.canEdit && (data?.repos.length ?? 0) > 0 && (
              <Button
                size="sm"
                variant="secondary"
                disabled={syncing || (data?.connections.length ?? 0) === 0}
                onClick={() => void handleSync()}
              >
                <ArrowsClockwise size={15} />
                <span>{syncing ? 'Sincronizando...' : 'Sincronizar GitHub'}</span>
              </Button>
            )}
            {project.canEdit && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setRepoInput('');
                  setRepoModalOpen(true);
                }}
              >
                <Plus size={15} />
                <span>Vincular repositório</span>
              </Button>
            )}
          </div>
        </div>

        {loading && !data ? (
          <p className="py-3 text-body-sm text-text-secondary">Carregando repositórios...</p>
        ) : !data || data.repos.length === 0 ? (
          <div className="rounded-[12px] border border-dashed border-border-default bg-bg-sunken p-5 text-center space-y-1.5">
            <p className="text-label-md text-text-primary">Nenhum repositório vinculado</p>
            <p className="text-body-sm text-text-secondary">
              Adicione o repositório da aplicação para conectar Pull Requests e Issues às tarefas de{' '}
              {project.name}.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border-subtle rounded-[12px] border border-border-subtle px-4">
            {data.repos.map((repo) => (
              <li key={repo.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={repo.repoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-mono-sm font-semibold text-text-link hover:underline"
                    >
                      <span>{repo.repoFullName}</span>
                      <ArrowSquareOut size={13} />
                    </a>
                    <span className="inline-flex items-center gap-1 text-body-sm text-text-secondary">
                      <GitBranch size={13} />
                      <span>{repo.defaultBranch}</span>
                    </span>
                    {repo.autoLinkByKey && <LabelChip name="Auto-link KEY-N" tone="accent" />}
                    {repo.autoMoveStatus && <LabelChip name="Auto-status PR" tone="success" />}
                  </div>
                  <p className="text-body-sm text-text-tertiary">
                    Última sincronização: {formatDateTime(repo.lastSyncedAt)}
                  </p>
                </div>
                {project.canEdit && (
                  <IconButton
                    label={`Remover repositório ${repo.repoFullName}`}
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleRemoveRepo(repo.id)}
                  >
                    <Trash size={15} className="text-danger-fg" />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-heading-sm text-text-primary">
              Issues & Pull Requests ({filteredItems.length})
            </h3>
            <p className="text-body-sm text-text-secondary">
              Itens contendo {project.key}-N no título ou branch são vinculados automaticamente.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="w-40">
              <SelectField
                value={kindFilter}
                options={[
                  { value: 'all', label: 'Todos os tipos' },
                  { value: 'pull_request', label: 'Pull Requests' },
                  { value: 'issue', label: 'Issues GitHub' },
                ]}
                onChange={setKindFilter}
              />
            </div>
            <div className="w-36">
              <SelectField
                value={stateFilter}
                options={[
                  { value: 'all', label: 'Todos estados' },
                  { value: 'open', label: 'Abertos' },
                  { value: 'merged', label: 'Merged' },
                  { value: 'closed', label: 'Fechados' },
                ]}
                onChange={setStateFilter}
              />
            </div>
            {project.canEdit && (
              <Button
                size="sm"
                variant="tonal"
                onClick={() => {
                  setItemRepo(data?.repos[0]?.repoFullName ?? '');
                  setLinkModalOpen(true);
                }}
              >
                <LinkSimple size={15} />
                <span>Registrar PR / Issue</span>
              </Button>
            )}
          </div>
        </div>

        {filteredItems.length === 0 ? (
          <p className="py-6 text-center text-body-sm text-text-tertiary">
            Nenhuma Issue ou Pull Request registrado para os filtros selecionados.
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {filteredItems.map((item) => {
              const Icon =
                item.kind === 'pull_request'
                  ? item.state === 'merged'
                    ? GitMerge
                    : GitPullRequest
                  : GitCommit;
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-4 py-3.5"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Icon size={17} className="shrink-0 text-primary-fill" />
                      <a
                        href={item.htmlUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-mono-sm font-semibold text-text-link hover:underline"
                      >
                        {item.repoFullName}#{item.number}
                      </a>
                      <span className="text-label-md text-text-primary">{item.title}</span>
                      <LabelChip
                        name={getGithubStateLabel(item.state)}
                        tone={getGithubStateTone(item.state)}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-body-sm text-text-secondary">
                      {item.branchName && (
                        <span className="inline-flex items-center gap-1 text-mono-sm">
                          <GitBranch size={13} />
                          <span>{item.branchName}</span>
                        </span>
                      )}
                      {item.authorLogin && <span>Autor: @{item.authorLogin}</span>}
                      <span>Atualizado: {formatDateTime(item.updatedAt)}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {item.linkedIssue ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenIssue(item.linkedIssue!.id)}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border border-primary-fill/40 bg-primary-subtle px-2.5 py-1 text-label-sm text-primary-subtle-text hover:bg-bg-selected"
                        >
                          <span className="text-mono-sm font-semibold">
                            {item.linkedIssue.issueKey}
                          </span>
                          <span>· {STATUS_META[item.linkedIssue.status].label}</span>
                        </button>
                        {project.canEdit && (
                          <IconButton
                            label="Desvincular tarefa"
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleAssignIssue(item.id, null)}
                          >
                            <LinkSimpleBreak size={15} />
                          </IconButton>
                        )}
                      </div>
                    ) : project.canEdit ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="w-56">
                          <SelectField
                            value=""
                            options={issueOptions}
                            onChange={(val) => {
                              if (val) {
                                void handleAssignIssue(item.id, val);
                              }
                            }}
                          />
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => void handleCreateIssueFromGithub(item.id)}
                        >
                          <Plus size={14} />
                          <span>Criar tarefa</span>
                        </Button>
                      </div>
                    ) : (
                      <LabelChip name="Sem tarefa" tone="secondary" />
                    )}

                    {project.canEdit && (
                      <IconButton
                        label="Remover registro GitHub"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleDeleteLink(item.id)}
                      >
                        <Trash size={15} className="text-danger-fg" />
                      </IconButton>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ModalDialog
        open={repoModalOpen}
        onClose={() => setRepoModalOpen(false)}
        title={`Vincular repositório — ${project.key}`}
      >
        <form onSubmit={(event) => void handleAddRepo(event)} className="space-y-4">
          <TextField
            label="Repositório GitHub (owner/repo ou URL)"
            required
            value={repoInput}
            onChange={(e) => setRepoInput(e.target.value)}
            placeholder="inovacode/inova-api"
          />
          <TextField
            label="Branch padrão"
            value={branchInput}
            onChange={(e) => setBranchInput(e.target.value)}
            placeholder="main"
          />
          {(data?.connections.length ?? 0) > 0 && (
            <SelectField
              label="Conexão GitHub"
              value={connectionIdInput}
              options={[
                { value: '', label: 'Manual (sem API token)' },
                ...(data?.connections ?? []).map((c) => ({
                  value: c.id,
                  label: `${c.name} (@${c.ownerLogin})`,
                })),
              ]}
              onChange={setConnectionIdInput}
            />
          )}
          <div className="space-y-2 text-body-sm text-text-secondary">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={autoLinkInput}
                onChange={(e) => setAutoLinkInput(e.target.checked)}
                className="h-4 w-4 accent-primary-fill"
              />
              <span>Auto-vincular PRs e Issues pela chave {project.key}-N</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={autoMoveInput}
                onChange={(e) => setAutoMoveInput(e.target.checked)}
                className="h-4 w-4 accent-primary-fill"
              />
              <span>Mover tarefa para Em Revisão / Concluído automaticamente</span>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" disabled={busy} onClick={() => setRepoModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !repoInput.trim()}>
              Vincular repositório
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={linkModalOpen}
        onClose={() => setLinkModalOpen(false)}
        title={`Registrar Issue / PR do GitHub — ${project.key}`}
      >
        <form onSubmit={(event) => void handleRegisterLink(event)} className="space-y-4">
          <TextField
            label="Repositório (owner/repo)"
            required
            value={itemRepo}
            onChange={(e) => setItemRepo(e.target.value)}
            placeholder="inovacode/inova-api"
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SelectField
              label="Tipo"
              value={itemKind}
              options={[
                { value: 'pull_request', label: 'Pull Request' },
                { value: 'issue', label: 'Issue GitHub' },
              ]}
              onChange={setItemKind}
            />
            <TextField
              label="Número (#)"
              type="number"
              min={1}
              required
              value={itemNumber}
              onChange={(e) => setItemNumber(e.target.value)}
              placeholder="42"
            />
            <SelectField
              label="Estado"
              value={itemState}
              options={[
                { value: 'open', label: 'Aberto' },
                { value: 'merged', label: 'Merged' },
                { value: 'closed', label: 'Fechado' },
              ]}
              onChange={setItemState}
            />
          </div>
          <TextField
            label="Título no GitHub"
            required
            value={itemTitle}
            onChange={(e) => setItemTitle(e.target.value)}
            placeholder={`[${project.key}-1] Implementar autenticação`}
          />
          <TextField
            label="Branch (opcional)"
            value={itemBranch}
            onChange={(e) => setItemBranch(e.target.value)}
            placeholder={`feat/${project.key.toLowerCase()}-1-auth`}
          />
          <SelectField
            label="Tarefa vinculada (opcional — deixe vazio para auto-link)"
            value={itemIssueId}
            options={[
              { value: '', label: 'Auto-detectar por chave KEY-N' },
              ...issueOptions.slice(1),
            ]}
            onChange={setItemIssueId}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" disabled={busy} onClick={() => setLinkModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Registrar vínculo
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
