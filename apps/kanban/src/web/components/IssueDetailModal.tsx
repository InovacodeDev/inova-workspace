import { useCallback, useEffect, useState } from 'react';
import {
  ArrowSquareOut,
  ChatCircleText,
  ClockCounterClockwise,
  Copy,
  FloppyDisk,
  GitCommit,
  GitFork,
  GitMerge,
  GitPullRequest,
  GithubLogo,
  LinkSimple,
  LinkSimpleBreak,
  Plus,
  Tag,
  Terminal,
  Trash,
  X,
} from '@phosphor-icons/react';
import { apiFetch } from './api';
import { IssueTypeIcon, PRIORITY_META, STATUS_META, TYPE_META } from './IssueBadges';
import { formatDateTime } from './theme';
import {
  Avatar,
  Button,
  ConfirmDialog,
  IconButton,
  LabelChip,
  ModalDialog,
  SelectField,
  TextAreaField,
  TextField,
} from './UiPrimitives';
import type {
  GithubLinkItem,
  IssuePriority,
  IssueStatus,
  IssueType,
  KanbanIssueDetailResponse,
  KanbanIssueItem,
  KanbanProjectItem,
  KanbanSprintItem,
  ToastInput,
  ToneKind,
  UserSummary,
} from './types';

interface IssueDetailModalProps {
  issueId: string | null;
  project: KanbanProjectItem;
  allProjectIssues: KanbanIssueItem[];
  sprints: KanbanSprintItem[];
  workspaceUsers: UserSummary[];
  currentUser: UserSummary;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onSelectIssue: (issueId: string) => void;
  onShowToast: (toast: ToastInput) => void;
}

const STATUS_OPTIONS: ReadonlyArray<{ value: IssueStatus; label: string }> = (
  Object.keys(STATUS_META) as IssueStatus[]
).map((key) => ({ value: key, label: STATUS_META[key].label }));

const PRIORITY_OPTIONS: ReadonlyArray<{ value: IssuePriority; label: string }> = (
  Object.keys(PRIORITY_META) as IssuePriority[]
).map((key) => ({ value: key, label: PRIORITY_META[key].label }));

const TYPE_OPTIONS: ReadonlyArray<{ value: IssueType; label: string }> = (
  Object.keys(TYPE_META) as IssueType[]
).map((key) => ({ value: key, label: TYPE_META[key].label }));

const POINTS_OPTIONS = [
  { value: '', label: 'Sem estimativa' },
  { value: '1', label: '1 pt' },
  { value: '2', label: '2 pts' },
  { value: '3', label: '3 pts' },
  { value: '5', label: '5 pts' },
  { value: '8', label: '8 pts' },
  { value: '13', label: '13 pts' },
  { value: '21', label: '21 pts' },
];

const GH_KIND_OPTIONS: ReadonlyArray<{ value: 'pull_request' | 'issue'; label: string }> = [
  { value: 'pull_request', label: 'Pull Request' },
  { value: 'issue', label: 'Issue GitHub' },
];

const GH_STATE_OPTIONS: ReadonlyArray<{ value: 'open' | 'closed' | 'merged'; label: string }> = [
  { value: 'open', label: 'Aberto' },
  { value: 'merged', label: 'Mergeado' },
  { value: 'closed', label: 'Fechado' },
];

function getGithubBadgeMeta(state: GithubLinkItem['state']): {
  label: string;
  tone: ToneKind;
} {
  if (state === 'merged') return { label: 'Merged', tone: 'primary' };
  if (state === 'closed') return { label: 'Fechado', tone: 'secondary' };
  return { label: 'Aberto', tone: 'success' };
}

export function IssueDetailModal({
  issueId,
  project,
  allProjectIssues,
  sprints,
  workspaceUsers,
  currentUser,
  onClose,
  onChanged,
  onSelectIssue,
  onShowToast,
}: IssueDetailModalProps) {
  const [detail, setDetail] = useState<KanbanIssueDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<IssueStatus>('todo');
  const [priority, setPriority] = useState<IssuePriority>('medium');
  const [type, setType] = useState<IssueType>('task');
  const [storyPoints, setStoryPoints] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [sprintId, setSprintId] = useState('');
  const [parentId, setParentId] = useState('');
  const [labels, setLabels] = useState<string[]>([]);
  const [newLabel, setNewLabel] = useState('');

  const [commandText, setCommandText] = useState('');
  const [runningCommand, setRunningCommand] = useState(false);
  const [saving, setSaving] = useState(false);

  const [subtaskTitle, setSubtaskTitle] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [ghLinkFormOpen, setGhLinkFormOpen] = useState(false);
  const [ghRepo, setGhRepo] = useState('');
  const [ghKind, setGhKind] = useState<'pull_request' | 'issue'>('pull_request');
  const [ghNumber, setGhNumber] = useState('');
  const [ghState, setGhState] = useState<'open' | 'closed' | 'merged'>('open');
  const [ghTitle, setGhTitle] = useState('');
  const [ghBranch, setGhBranch] = useState('');
  const [ghSubmitting, setGhSubmitting] = useState(false);

  const syncFromDetail = useCallback((res: KanbanIssueDetailResponse) => {
    setDetail(res);
    setTitle(res.issue.title);
    setDescription(res.issue.description);
    setStatus(res.issue.status);
    setPriority(res.issue.priority);
    setType(res.issue.type);
    setStoryPoints(res.issue.storyPoints !== null ? String(res.issue.storyPoints) : '');
    setAssigneeId(res.issue.assigneeId ?? '');
    setSprintId(res.issue.sprintId ?? '');
    setParentId(res.issue.parentId ?? '');
    setLabels(res.issue.labels);
    setGhLinkFormOpen(false);
  }, []);

  const loadIssue = useCallback(
    async (id: string) => {
      setLoading(true);
      try {
        const res = await apiFetch<KanbanIssueDetailResponse>(`/api/v1/issues/${id}`);
        syncFromDetail(res);
      } catch (err: unknown) {
        onShowToast({
          text: err instanceof Error ? err.message : 'Erro ao carregar issue.',
          tone: 'error',
        });
      } finally {
        setLoading(false);
      }
    },
    [onShowToast, syncFromDetail],
  );

  useEffect(() => {
    if (!issueId) {
      queueMicrotask(() => setDetail(null));
      return;
    }
    queueMicrotask(() => {
      void loadIssue(issueId);
    });
  }, [issueId, loadIssue]);

  const handleSave = async () => {
    if (!detail || !title.trim()) return;
    setSaving(true);
    try {
      await apiFetch(`/api/v1/issues/${detail.issue.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: title.trim(),
          description,
          status,
          priority,
          type,
          storyPoints: storyPoints ? Number.parseInt(storyPoints, 10) : null,
          assigneeId: assigneeId || null,
          sprintId: sprintId || null,
          parentId: parentId || null,
          labels,
        }),
      });
      await Promise.all([loadIssue(detail.issue.id), onChanged()]);
      onShowToast({ text: `${detail.issue.issueKey} atualizada.` });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao atualizar issue.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRunCommand = async () => {
    if (!detail || !commandText.trim()) return;
    setRunningCommand(true);
    try {
      await apiFetch(`/api/v1/issues/${detail.issue.id}/command`, {
        method: 'POST',
        body: JSON.stringify({ command: commandText.trim() }),
      });
      setCommandText('');
      await Promise.all([loadIssue(detail.issue.id), onChanged()]);
      onShowToast({ text: 'Comando YouTrack aplicado.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Comando inválido.',
        tone: 'error',
      });
    } finally {
      setRunningCommand(false);
    }
  };

  const handleAddSubtask = async () => {
    if (!detail || !subtaskTitle.trim()) return;
    try {
      await apiFetch(`/api/v1/projects/${project.id}/issues`, {
        method: 'POST',
        body: JSON.stringify({
          title: subtaskTitle.trim(),
          type: 'subtask',
          status: 'todo',
          priority: detail.issue.priority,
          sprintId: detail.issue.sprintId,
          parentId: detail.issue.id,
        }),
      });
      setSubtaskTitle('');
      await Promise.all([loadIssue(detail.issue.id), onChanged()]);
      onShowToast({ text: 'Subtarefa criada.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao criar subtarefa.',
        tone: 'error',
      });
    }
  };

  const handleAddComment = async () => {
    if (!detail || !commentBody.trim()) return;
    try {
      await apiFetch(`/api/v1/issues/${detail.issue.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: commentBody.trim() }),
      });
      setCommentBody('');
      await Promise.all([loadIssue(detail.issue.id), onChanged()]);
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao comentar.',
        tone: 'error',
      });
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!detail) return;
    await apiFetch(`/api/v1/comments/${commentId}`, { method: 'DELETE' });
    await Promise.all([loadIssue(detail.issue.id), onChanged()]);
  };

  const handleDeleteIssue = async () => {
    if (!detail) return;
    try {
      await apiFetch(`/api/v1/issues/${detail.issue.id}`, { method: 'DELETE' });
      setConfirmDeleteOpen(false);
      onClose();
      await onChanged();
      onShowToast({ text: `${detail.issue.issueKey} removida.` });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao remover issue.',
        tone: 'error',
      });
    }
  };

  const handleAddGithubLink = async () => {
    if (!detail) return;
    const parsedNumber = Number.parseInt(ghNumber.trim(), 10);
    if (!ghRepo.trim() || Number.isNaN(parsedNumber) || parsedNumber < 1 || !ghTitle.trim()) {
      onShowToast({
        text: 'Informe repositório (owner/repo), número válido e título do item GitHub.',
        tone: 'error',
      });
      return;
    }
    setGhSubmitting(true);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/github/links`, {
        method: 'POST',
        body: JSON.stringify({
          repoFullName: ghRepo.trim(),
          kind: ghKind,
          number: parsedNumber,
          title: ghTitle.trim(),
          state: ghKind === 'issue' && ghState === 'merged' ? 'closed' : ghState,
          branchName: ghBranch.trim() || null,
          issueId: detail.issue.id,
        }),
      });
      setGhRepo('');
      setGhNumber('');
      setGhTitle('');
      setGhBranch('');
      setGhLinkFormOpen(false);
      await loadIssue(detail.issue.id);
      await onChanged();
      onShowToast({ text: 'Item do GitHub vinculado à tarefa.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao vincular item do GitHub.',
        tone: 'error',
      });
    } finally {
      setGhSubmitting(false);
    }
  };

  const handleUnlinkGithub = async (linkId: string) => {
    if (!detail) return;
    try {
      await apiFetch(`/api/v1/github/links/${linkId}`, {
        method: 'PATCH',
        body: JSON.stringify({ issueId: null }),
      });
      await loadIssue(detail.issue.id);
      await onChanged();
      onShowToast({ text: 'Vínculo com o GitHub removido desta tarefa.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao desvincular item do GitHub.',
        tone: 'error',
      });
    }
  };

  const assigneeOptions = [
    { value: '', label: 'Não atribuído' },
    ...workspaceUsers.map((u) => ({ value: u.id, label: u.name })),
  ];
  const sprintOptions = [
    { value: '', label: 'Backlog' },
    ...sprints
      .filter((s) => s.status !== 'completed' || s.id === sprintId)
      .map((s) => ({ value: s.id, label: s.name })),
  ];
  const parentOptions = [
    { value: '', label: 'Sem issue pai / épico' },
    ...allProjectIssues
      .filter((item) => item.id !== detail?.issue.id)
      .map((item) => ({ value: item.id, label: `${item.issueKey} — ${item.title}` })),
  ];

  const canDeleteIssue =
    Boolean(detail) &&
    (detail?.canAdmin ||
      detail?.issue.reporterId === currentUser.id ||
      currentUser.role === 'admin');

  return (
    <ModalDialog
      open={Boolean(issueId)}
      onClose={onClose}
      title={detail ? `${detail.issue.issueKey} — Detalhes da issue` : 'Carregando issue...'}
      widthClass="max-w-[920px]"
    >
      {loading && !detail ? (
        <p className="py-6 text-center text-body-md text-text-secondary">Carregando...</p>
      ) : detail ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <IssueTypeIcon type={detail.issue.type} size={18} />
              <span className="rounded-[6px] bg-bg-sunken px-2 py-1 text-mono-sm font-semibold text-text-primary">
                {detail.issue.issueKey}
              </span>
              <IconButton
                label="Copiar chave da issue"
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(detail.issue.issueKey);
                  onShowToast({ text: `${detail.issue.issueKey} copiada.` });
                }}
              >
                <Copy size={15} />
              </IconButton>
            </div>
            <div className="flex items-center gap-2">
              {canDeleteIssue && (
                <Button size="sm" variant="danger" onClick={() => setConfirmDeleteOpen(true)}>
                  <Trash size={15} />
                  <span>Excluir</span>
                </Button>
              )}
              {detail.canEdit && (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={saving || !title.trim()}
                  onClick={() => void handleSave()}
                >
                  <FloppyDisk size={15} />
                  <span>{saving ? 'Salvando...' : 'Salvar alterações'}</span>
                </Button>
              )}
            </div>
          </div>

          {detail.canEdit && (
            <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-primary-fill/30 bg-primary-subtle/30 p-2.5">
              <div className="min-w-[240px] flex-1">
                <TextField
                  leadingIcon={<Terminal size={16} />}
                  value={commandText}
                  onChange={(e) => setCommandText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleRunCommand();
                    }
                  }}
                  placeholder="Comando rápido YouTrack: status in_review priority high points 5 assign me +label backend"
                />
              </div>
              <Button
                size="sm"
                variant="tonal"
                disabled={runningCommand || !commandText.trim()}
                onClick={() => void handleRunCommand()}
              >
                {runningCommand ? 'Aplicando...' : 'Aplicar'}
              </Button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
            <div className="space-y-4">
              <TextField
                label="Título"
                value={title}
                disabled={!detail.canEdit}
                onChange={(e) => setTitle(e.target.value)}
              />
              <TextAreaField
                label="Descrição"
                rows={5}
                value={description}
                disabled={!detail.canEdit}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Contexto técnico, passos de reprodução ou critérios de aceite..."
              />

              <div className="space-y-2 rounded-[12px] border border-border-default bg-bg-sunken/50 p-3.5">
                <div className="flex items-center gap-2">
                  <GitFork size={16} className="text-primary-fill" />
                  <h3 className="text-label-md text-text-primary">
                    Subtarefas ({detail.subtasks.length})
                  </h3>
                </div>
                {detail.subtasks.length > 0 && (
                  <ul className="space-y-1.5">
                    {detail.subtasks.map((sub) => (
                      <li
                        key={sub.id}
                        className="flex items-center justify-between gap-2 rounded-[8px] border border-border-subtle bg-bg-surface px-3 py-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectIssue(sub.id)}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-body-sm hover:text-text-link"
                        >
                          <span className="text-mono-sm text-text-link">{sub.issueKey}</span>
                          <span className="truncate text-text-primary">{sub.title}</span>
                        </button>
                        <LabelChip
                          name={STATUS_META[sub.status].label}
                          tone={STATUS_META[sub.status].tone}
                        />
                      </li>
                    ))}
                  </ul>
                )}
                {detail.canEdit && (
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={subtaskTitle}
                      onChange={(e) => setSubtaskTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddSubtask();
                        }
                      }}
                      placeholder="Adicionar subtarefa..."
                      className="h-8 flex-1 rounded-[8px] border border-border-default bg-bg-surface px-2.5 text-body-sm text-text-primary focus:border-primary-fill focus:outline-none"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!subtaskTitle.trim()}
                      onClick={() => void handleAddSubtask()}
                    >
                      <Plus size={14} />
                      <span>Criar</span>
                    </Button>
                  </div>
                )}
              </div>

              <div className="space-y-2.5 rounded-[12px] border border-border-default bg-bg-sunken/50 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <GithubLogo size={16} className="text-primary-fill" />
                    <h3 className="text-label-md text-text-primary">
                      GitHub — Issues & Pull Requests ({(detail.githubLinks ?? []).length})
                    </h3>
                  </div>
                  {detail.canEdit && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setGhLinkFormOpen((prev) => !prev)}
                    >
                      <LinkSimple size={14} />
                      <span>{ghLinkFormOpen ? 'Fechar' : 'Vincular PR / Issue'}</span>
                    </Button>
                  )}
                </div>

                {ghLinkFormOpen && detail.canEdit && (
                  <div className="space-y-2 rounded-[10px] border border-border-subtle bg-bg-surface p-3">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <TextField
                        label="Repositório"
                        placeholder="owner/repo"
                        value={ghRepo}
                        onChange={(e) => setGhRepo(e.target.value)}
                      />
                      <SelectField
                        label="Tipo"
                        value={ghKind}
                        options={GH_KIND_OPTIONS}
                        onChange={setGhKind}
                      />
                      <TextField
                        label="Número #"
                        type="number"
                        min={1}
                        placeholder="42"
                        value={ghNumber}
                        onChange={(e) => setGhNumber(e.target.value)}
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <div className="sm:col-span-2">
                        <TextField
                          label="Título no GitHub"
                          placeholder={`${detail.issue.issueKey}: descrição do PR ou issue`}
                          value={ghTitle}
                          onChange={(e) => setGhTitle(e.target.value)}
                        />
                      </div>
                      <SelectField
                        label="Estado"
                        value={ghState}
                        options={GH_STATE_OPTIONS}
                        onChange={setGhState}
                      />
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                      <div className="flex-1">
                        <TextField
                          label="Branch (opcional)"
                          placeholder={`feat/${detail.issue.issueKey.toLowerCase()}-oauth`}
                          value={ghBranch}
                          onChange={(e) => setGhBranch(e.target.value)}
                        />
                      </div>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={ghSubmitting}
                        onClick={() => void handleAddGithubLink()}
                      >
                        <LinkSimple size={14} />
                        <span>{ghSubmitting ? 'Vinculando...' : 'Salvar vínculo'}</span>
                      </Button>
                    </div>
                  </div>
                )}

                {(detail.githubLinks ?? []).length === 0 ? (
                  <p className="text-body-sm text-text-secondary">
                    Nenhum Pull Request ou Issue do GitHub vinculado a esta tarefa.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {(detail.githubLinks ?? []).map((link) => {
                      const badge = getGithubBadgeMeta(link.state);
                      return (
                        <li
                          key={link.id}
                          className="flex items-center justify-between gap-2 rounded-[8px] border border-border-subtle bg-bg-surface px-3 py-2"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            {link.kind === 'pull_request' ? (
                              link.state === 'merged' ? (
                                <GitMerge size={15} className="shrink-0 text-primary-fill" />
                              ) : (
                                <GitPullRequest size={15} className="shrink-0 text-primary-fill" />
                              )
                            ) : (
                              <GitCommit size={15} className="shrink-0 text-text-secondary" />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-mono-sm text-text-secondary">
                                  {link.repoFullName}#{link.number}
                                </span>
                                <LabelChip name={badge.label} tone={badge.tone} />
                                {link.branchName && (
                                  <span className="truncate rounded-[4px] bg-bg-sunken px-1.5 py-0.5 text-mono-sm text-text-tertiary">
                                    {link.branchName}
                                  </span>
                                )}
                              </div>
                              <p className="truncate text-body-sm text-text-primary">
                                {link.title}
                              </p>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <a
                              href={link.htmlUrl}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Abrir ${link.repoFullName}#${link.number} no GitHub`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                            >
                              <ArrowSquareOut size={14} />
                            </a>
                            {detail.canEdit && (
                              <IconButton
                                label={`Desvincular ${link.repoFullName}#${link.number}`}
                                size="sm"
                                onClick={() => void handleUnlinkGithub(link.id)}
                              >
                                <LinkSimpleBreak size={14} />
                              </IconButton>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="space-y-3 rounded-[12px] border border-border-default bg-bg-surface p-4">
                <div className="flex items-center gap-2">
                  <ChatCircleText size={17} className="text-primary-fill" />
                  <h3 className="text-label-md text-text-primary">
                    Comentários ({detail.comments.length})
                  </h3>
                </div>
                <div className="space-y-2">
                  <TextAreaField
                    rows={2}
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder="Escreva um comentário..."
                  />
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!commentBody.trim()}
                      onClick={() => void handleAddComment()}
                    >
                      Comentar
                    </Button>
                  </div>
                </div>
                {detail.comments.length > 0 && (
                  <ul className="divide-y divide-border-subtle">
                    {detail.comments.map((cmt) => (
                      <li key={cmt.id} className="space-y-1 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2">
                            <Avatar name={cmt.author?.name ?? 'User'} size="sm" />
                            <span className="text-label-sm text-text-primary">
                              {cmt.author?.name ?? 'Colaborador'}
                            </span>
                            <span className="text-label-sm text-text-tertiary">
                              {formatDateTime(cmt.createdAt)}
                            </span>
                          </span>
                          {(cmt.authorId === currentUser.id || detail.canAdmin) && (
                            <IconButton
                              label="Excluir comentário"
                              size="sm"
                              onClick={() => void handleDeleteComment(cmt.id)}
                            >
                              <Trash size={14} />
                            </IconButton>
                          )}
                        </div>
                        <p className="whitespace-pre-wrap text-body-sm text-text-primary">
                          {cmt.body}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <aside className="space-y-2.5">
              <SelectField
                size="sm"
                label="Status"
                value={status}
                options={STATUS_OPTIONS}
                disabled={!detail.canEdit}
                onChange={setStatus}
              />
              <SelectField
                size="sm"
                label="Prioridade"
                value={priority}
                options={PRIORITY_OPTIONS}
                disabled={!detail.canEdit}
                onChange={setPriority}
              />
              <SelectField
                size="sm"
                label="Tipo"
                value={type}
                options={TYPE_OPTIONS}
                disabled={!detail.canEdit}
                onChange={setType}
              />
              <SelectField
                size="sm"
                label="Story Points"
                value={storyPoints}
                options={POINTS_OPTIONS}
                disabled={!detail.canEdit}
                onChange={setStoryPoints}
              />
              <SelectField
                size="sm"
                label="Responsável"
                value={assigneeId}
                options={assigneeOptions}
                disabled={!detail.canEdit}
                onChange={setAssigneeId}
              />
              <SelectField
                size="sm"
                label="Sprint"
                value={sprintId}
                options={sprintOptions}
                disabled={!detail.canEdit}
                onChange={setSprintId}
              />
              <SelectField
                size="sm"
                label="Issue pai / Épico"
                value={parentId}
                options={parentOptions}
                disabled={!detail.canEdit}
                onChange={setParentId}
              />

              <div className="space-y-2 rounded-[10px] border border-border-subtle bg-bg-sunken p-3">
                <span className="text-label-sm text-text-primary">Labels</span>
                <div className="flex flex-wrap gap-1.5">
                  {labels.map((lbl) => (
                    <span
                      key={lbl}
                      className="inline-flex items-center gap-1 rounded-[6px] bg-primary-subtle px-2 py-0.5 text-label-sm text-primary-subtle-text"
                    >
                      <Tag size={12} />
                      <span>{lbl}</span>
                      {detail.canEdit && (
                        <button
                          type="button"
                          onClick={() => setLabels((prev) => prev.filter((x) => x !== lbl))}
                          className="cursor-pointer hover:text-danger-fg"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
                {detail.canEdit && (
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const clean = newLabel.trim().toLowerCase();
                          if (clean && !labels.includes(clean)) {
                            setLabels((prev) => [...prev, clean]);
                          }
                          setNewLabel('');
                        }
                      }}
                      placeholder="Nova label"
                      className="h-8 min-w-0 flex-1 rounded-[8px] border border-border-default bg-bg-surface px-2 text-body-sm"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-[10px] border border-border-subtle bg-bg-sunken p-3">
                <div className="flex items-center gap-1.5 text-overline text-text-tertiary">
                  <ClockCounterClockwise size={14} />
                  <span>Atividades ({detail.activities.length})</span>
                </div>
                <ul className="max-h-48 space-y-1.5 overflow-y-auto text-body-sm">
                  {detail.activities.map((act) => (
                    <li key={act.id} className="text-text-secondary">
                      <span className="font-medium text-text-primary">
                        {act.actor?.name ?? 'Sistema'}
                      </span>{' '}
                      {act.field === 'created'
                        ? 'criou a issue'
                        : `alterou ${act.field} (${act.fromValue ?? '—'} → ${act.toValue ?? '—'})`}
                    </li>
                  ))}
                </ul>
              </div>
            </aside>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        title={`Excluir ${detail?.issue.issueKey ?? 'issue'}?`}
        description="A issue, seus comentários e o histórico de atividades serão excluídos permanentemente."
        confirmLabel="Excluir issue"
        onConfirm={() => void handleDeleteIssue()}
      />
    </ModalDialog>
  );
}
