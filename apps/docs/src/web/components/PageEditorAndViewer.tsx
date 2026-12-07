import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  ArrowRight,
  ChatCircleText,
  CheckCircle,
  ClockCounterClockwise,
  Code,
  DownloadSimple,
  Eye,
  FilePlus,
  FloppyDisk,
  Info,
  ListBullets,
  ListChecks,
  LockOpen,
  LockSimple,
  Paperclip,
  PencilSimple,
  Plus,
  Quotes,
  Star,
  Table,
  Tag,
  TextHTwo,
  Trash,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import { apiFetch } from './api';
import { DocIcon, extractHeadings, MarkdownRenderer } from './MarkdownRenderer';
import { formatBytes, formatDateTime } from './theme';
import {
  Avatar,
  Button,
  ConfirmDialog,
  IconButton,
  LabelChip,
  SelectField,
  TextAreaField,
  TextField,
} from './UiPrimitives';
import type {
  CoverTone,
  DocPageDetailResponse,
  DocPageItem,
  PageStatus,
  ToastInput,
  ToneKind,
  UserSummary,
} from './types';

interface PageEditorAndViewerProps {
  detail: DocPageDetailResponse;
  spacePages: DocPageItem[];
  currentUser: UserSummary;
  onRefreshPage: (pageId: string) => Promise<void>;
  onNavigatePage: (pageId: string) => void;
  onCreateSubpage: (parentId: string) => void;
  onOpenRevisions: () => void;
  onTrashed: () => Promise<void>;
  onShowToast: (toast: ToastInput) => void;
  onEditingChange?: (editing: boolean) => void;
}

const COVER_STYLES: Record<CoverTone, string> = {
  none: '',
  primary: 'bg-primary-subtle border-b border-primary-fill/20',
  secondary: 'bg-secondary-subtle border-b border-secondary-fill/20',
  accent: 'bg-accent-subtle border-b border-accent-fill/20',
  success: 'bg-success-bg border-b border-success-fg/20',
  warning: 'bg-warning-bg border-b border-warning-fg/20',
};

const STATUS_BADGE: Record<PageStatus, { label: string; tone: ToneKind }> = {
  published: { label: 'Publicado', tone: 'success' },
  draft: { label: 'Rascunho', tone: 'warning' },
  archived: { label: 'Arquivado', tone: 'secondary' },
};

const COVER_OPTIONS: ReadonlyArray<{ value: CoverTone; label: string }> = [
  { value: 'none', label: 'Sem capa' },
  { value: 'primary', label: 'Capa Violeta' },
  { value: 'secondary', label: 'Capa Azul' },
  { value: 'accent', label: 'Capa Celeste' },
  { value: 'success', label: 'Capa Verde' },
  { value: 'warning', label: 'Capa Âmbar' },
];

const STATUS_OPTIONS: ReadonlyArray<{ value: PageStatus; label: string }> = [
  { value: 'published', label: 'Publicado' },
  { value: 'draft', label: 'Rascunho' },
  { value: 'archived', label: 'Arquivado' },
];

function collectDescendantIds(pages: DocPageItem[], rootId: string): Set<string> {
  const result = new Set<string>([rootId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const item of pages) {
      if (item.parentId && result.has(item.parentId) && !result.has(item.id)) {
        result.add(item.id);
        expanded = true;
      }
    }
  }
  return result;
}

export function PageEditorAndViewer({
  detail,
  spacePages,
  currentUser,
  onRefreshPage,
  onNavigatePage,
  onCreateSubpage,
  onOpenRevisions,
  onTrashed,
  onShowToast,
  onEditingChange,
}: PageEditorAndViewerProps) {
  const { page, space, breadcrumbs, canEdit, canAdmin, canManageLock, comments, attachments } =
    detail;

  const [editing, setEditing] = useState(false);
  const [previewInEdit, setPreviewInEdit] = useState(false);
  const [title, setTitle] = useState(page.title);
  const [contentMarkdown, setContentMarkdown] = useState(page.contentMarkdown);
  const [status, setStatus] = useState<PageStatus>(page.status);
  const [coverTone, setCoverTone] = useState<CoverTone>(page.coverTone);
  const [parentId, setParentId] = useState<string>(page.parentId ?? '');
  const [labels, setLabels] = useState<string[]>(page.labels);
  const [newLabelInput, setNewLabelInput] = useState('');
  const [changeSummary, setChangeSummary] = useState('');
  const [saving, setSaving] = useState(false);

  const [commentBody, setCommentBody] = useState('');
  const [commentAnchor, setCommentAnchor] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);

  const [uploadingFile, setUploadingFile] = useState(false);
  const [trashConfirmOpen, setTrashConfirmOpen] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    onEditingChange?.(editing);
    return () => {
      onEditingChange?.(false);
    };
  }, [editing, onEditingChange]);

  useEffect(() => {
    queueMicrotask(() => {
      setEditing(false);
      setPreviewInEdit(false);
      setTitle(page.title);
      setContentMarkdown(page.contentMarkdown);
      setStatus(page.status);
      setCoverTone(page.coverTone);
      setParentId(page.parentId ?? '');
      setLabels(page.labels);
      setChangeSummary('');
    });
  }, [page]);

  const headings = extractHeadings(editing ? contentMarkdown : page.contentMarkdown);
  const childPages = spacePages.filter((item) => item.parentId === page.id);
  const excludedParents = collectDescendantIds(spacePages, page.id);
  const parentOptions = [
    { value: '', label: 'Raiz do espaço (sem página pai)' },
    ...spacePages
      .filter((item) => !excludedParents.has(item.id))
      .map((item) => ({ value: item.id, label: item.title })),
  ];

  const insertMarkdownSnippet = (snippet: string) => {
    const textarea = editorTextareaRef.current;
    if (!textarea) {
      setContentMarkdown((prev) => `${prev}${prev.endsWith('\n') || !prev ? '' : '\n'}${snippet}`);
      return;
    }
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const next = `${contentMarkdown.slice(0, start)}${snippet}${contentMarkdown.slice(end)}`;
    setContentMarkdown(next);
    queueMicrotask(() => {
      textarea.focus();
      textarea.setSelectionRange(start + snippet.length, start + snippet.length);
    });
  };

  const handleSave = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      onShowToast({ text: 'Informe um título para a página.', tone: 'error' });
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/v1/pages/${page.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: trimmedTitle,
          contentMarkdown,
          status,
          coverTone,
          parentId: parentId || null,
          labels,
          changeSummary: changeSummary.trim() || undefined,
        }),
      });
      await onRefreshPage(page.id);
      setEditing(false);
      onShowToast({ text: 'Página salva com nova revisão.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao salvar página.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStar = async () => {
    try {
      const res = await apiFetch<{ starred: boolean }>(`/api/v1/pages/${page.id}/star`, {
        method: 'POST',
      });
      await onRefreshPage(page.id);
      onShowToast({
        text: res.starred ? 'Página adicionada aos favoritos.' : 'Removida dos favoritos.',
      });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao favoritar página.',
        tone: 'error',
      });
    }
  };

  const handleToggleLock = async () => {
    try {
      await apiFetch(`/api/v1/pages/${page.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isLocked: !page.isLocked }),
      });
      await onRefreshPage(page.id);
      onShowToast({
        text: page.isLocked ? 'Página desbloqueada.' : 'Página bloqueada para outros editores.',
      });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao alternar bloqueio.',
        tone: 'error',
      });
    }
  };

  const handleAddLabel = () => {
    const clean = newLabelInput.trim().toLowerCase();
    if (!clean || labels.includes(clean)) {
      setNewLabelInput('');
      return;
    }
    setLabels((prev) => [...prev, clean]);
    setNewLabelInput('');
  };

  const handleAddComment = async () => {
    const trimmed = commentBody.trim();
    if (!trimmed) return;
    setSubmittingComment(true);
    try {
      await apiFetch(`/api/v1/pages/${page.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({
          body: trimmed,
          anchorText: commentAnchor.trim() || undefined,
        }),
      });
      setCommentBody('');
      setCommentAnchor('');
      await onRefreshPage(page.id);
      onShowToast({ text: 'Comentário publicado.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao publicar comentário.',
        tone: 'error',
      });
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleToggleResolveComment = async (commentId: string, resolved: boolean) => {
    try {
      await apiFetch(`/api/v1/comments/${commentId}`, {
        method: 'PATCH',
        body: JSON.stringify({ resolved: !resolved }),
      });
      await onRefreshPage(page.id);
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao atualizar comentário.',
        tone: 'error',
      });
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await apiFetch(`/api/v1/comments/${commentId}`, { method: 'DELETE' });
      await onRefreshPage(page.id);
      onShowToast({ text: 'Comentário removido.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao remover comentário.',
        tone: 'error',
      });
    }
  };

  const handleUploadAttachment = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    if (!selected) return;
    setUploadingFile(true);
    try {
      const formData = new FormData();
      formData.append('file', selected);
      await apiFetch(`/api/v1/pages/${page.id}/attachments`, {
        method: 'POST',
        body: formData,
      });
      await onRefreshPage(page.id);
      onShowToast({ text: `Anexo "${selected.name}" enviado para o R2.` });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao enviar anexo.',
        tone: 'error',
      });
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleDeleteAttachment = async (attachmentId: string) => {
    try {
      await apiFetch(`/api/v1/attachments/${attachmentId}`, { method: 'DELETE' });
      await onRefreshPage(page.id);
      onShowToast({ text: 'Anexo removido.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao remover anexo.',
        tone: 'error',
      });
    }
  };

  const handleMoveToTrash = async () => {
    setTrashing(true);
    try {
      await apiFetch(`/api/v1/pages/${page.id}/trash`, { method: 'POST' });
      setTrashConfirmOpen(false);
      await onTrashed();
      onShowToast({ text: 'Página movida para a lixeira.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao mover para a lixeira.',
        tone: 'error',
      });
    } finally {
      setTrashing(false);
    }
  };

  const statusMeta = STATUS_BADGE[page.status];

  return (
    <div className="space-y-5">
      <div className="overflow-hidden rounded-[14px] border border-border-default bg-bg-surface shadow-e1">
        {(editing ? coverTone : page.coverTone) !== 'none' && (
          <div className={`h-14 w-full ${COVER_STYLES[editing ? coverTone : page.coverTone]}`} />
        )}

        <div className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <nav
              aria-label="Caminho da página"
              className="flex flex-wrap items-center gap-1.5 text-label-sm text-text-secondary"
            >
              <span className="rounded-[6px] bg-bg-sunken px-2 py-0.5 text-mono-sm text-text-primary">
                {space.key}
              </span>
              {breadcrumbs.map((crumb) => (
                <span key={crumb.id} className="inline-flex items-center gap-1.5">
                  <span className="text-text-tertiary">/</span>
                  <button
                    type="button"
                    onClick={() => onNavigatePage(crumb.id)}
                    className={`cursor-pointer truncate max-w-[200px] hover:underline ${
                      crumb.id === page.id
                        ? 'font-semibold text-text-primary'
                        : 'text-text-secondary'
                    }`}
                  >
                    {crumb.title}
                  </button>
                </span>
              ))}
            </nav>

            <div className="flex flex-wrap items-center gap-2">
              <IconButton
                label={page.starred ? 'Remover dos favoritos' : 'Favoritar página'}
                active={page.starred}
                size="sm"
                onClick={() => void handleToggleStar()}
              >
                <Star size={18} weight={page.starred ? 'fill' : 'regular'} />
              </IconButton>

              {canManageLock && (
                <IconButton
                  label={page.isLocked ? 'Desbloquear edição' : 'Bloquear edição'}
                  active={page.isLocked}
                  size="sm"
                  onClick={() => void handleToggleLock()}
                >
                  {page.isLocked ? <LockSimple size={18} weight="fill" /> : <LockOpen size={18} />}
                </IconButton>
              )}

              <Button size="sm" variant="ghost" onClick={onOpenRevisions}>
                <ClockCounterClockwise size={16} />
                <span>v{page.version}</span>
              </Button>

              {canEdit && !editing && (
                <>
                  <Button size="sm" variant="secondary" onClick={() => onCreateSubpage(page.id)}>
                    <FilePlus size={16} />
                    <span>Subpágina</span>
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => setEditing(true)}>
                    <PencilSimple size={16} />
                    <span>Editar</span>
                  </Button>
                </>
              )}

              {canEdit && !editing && (
                <IconButton
                  label="Mover para a lixeira"
                  size="sm"
                  onClick={() => setTrashConfirmOpen(true)}
                >
                  <Trash size={17} />
                </IconButton>
              )}
            </div>
          </div>

          {editing ? (
            <div className="space-y-4">
              <TextField
                label="Título da página"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Digite o título da página"
              />

              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <SelectField
                  size="sm"
                  label="Página pai"
                  value={parentId}
                  options={parentOptions}
                  onChange={setParentId}
                />
                <SelectField
                  size="sm"
                  label="Status"
                  value={status}
                  options={STATUS_OPTIONS}
                  onChange={setStatus}
                />
                <SelectField
                  size="sm"
                  label="Capa"
                  value={coverTone}
                  options={COVER_OPTIONS}
                  onChange={setCoverTone}
                />
              </div>

              <div className="space-y-2">
                <span className="text-label-md text-text-primary">Labels</span>
                <div className="flex flex-wrap items-center gap-2">
                  {labels.map((lbl) => (
                    <span
                      key={lbl}
                      className="inline-flex items-center gap-1 rounded-[8px] bg-primary-subtle px-2.5 py-1 text-label-sm text-primary-subtle-text"
                    >
                      <Tag size={13} />
                      <span>{lbl}</span>
                      <button
                        type="button"
                        aria-label={`Remover label ${lbl}`}
                        onClick={() => setLabels((prev) => prev.filter((item) => item !== lbl))}
                        className="ml-0.5 cursor-pointer hover:text-danger-fg"
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newLabelInput}
                      onChange={(event) => setNewLabelInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          handleAddLabel();
                        }
                      }}
                      placeholder="Nova label"
                      className="h-8 w-36 rounded-[8px] border border-border-default bg-bg-surface px-2.5 text-body-sm text-text-primary focus:border-primary-fill focus:outline-none"
                    />
                    <Button size="sm" variant="ghost" onClick={handleAddLabel}>
                      <Plus size={14} />
                      <span>Adicionar</span>
                    </Button>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border-default bg-bg-sunken px-2.5 py-1.5">
                  <div className="flex flex-wrap items-center gap-1">
                    <IconButton
                      label="Inserir título H2"
                      size="sm"
                      onClick={() => insertMarkdownSnippet('\n## Seção\n\n')}
                    >
                      <TextHTwo size={17} />
                    </IconButton>
                    <IconButton
                      label="Inserir lista"
                      size="sm"
                      onClick={() => insertMarkdownSnippet('\n- Item 1\n- Item 2\n')}
                    >
                      <ListBullets size={17} />
                    </IconButton>
                    <IconButton
                      label="Inserir checklist"
                      size="sm"
                      onClick={() => insertMarkdownSnippet('\n- [ ] Tarefa pendente\n')}
                    >
                      <ListChecks size={17} />
                    </IconButton>
                    <IconButton
                      label="Inserir citação"
                      size="sm"
                      onClick={() => insertMarkdownSnippet('\n> Citação ou destaque\n')}
                    >
                      <Quotes size={17} />
                    </IconButton>
                    <IconButton
                      label="Inserir callout informativo"
                      size="sm"
                      onClick={() =>
                        insertMarkdownSnippet('\n> [!NOTE]\n> Mensagem em destaque.\n')
                      }
                    >
                      <Info size={17} />
                    </IconButton>
                    <IconButton
                      label="Inserir bloco de código"
                      size="sm"
                      onClick={() => insertMarkdownSnippet('\n```ts\nconst ok = true;\n```\n')}
                    >
                      <Code size={17} />
                    </IconButton>
                    <IconButton
                      label="Inserir tabela"
                      size="sm"
                      onClick={() =>
                        insertMarkdownSnippet(
                          '\n| Coluna A | Coluna B |\n| --- | --- |\n| Valor 1 | Valor 2 |\n',
                        )
                      }
                    >
                      <Table size={17} />
                    </IconButton>
                  </div>

                  <Button
                    size="sm"
                    variant={previewInEdit ? 'tonal' : 'ghost'}
                    onClick={() => setPreviewInEdit((prev) => !prev)}
                  >
                    <Eye size={16} />
                    <span>{previewInEdit ? 'Ocultar prévia' : 'Pré-visualizar'}</span>
                  </Button>
                </div>

                <div className={previewInEdit ? 'grid grid-cols-1 gap-4 lg:grid-cols-2' : ''}>
                  <textarea
                    ref={editorTextareaRef}
                    value={contentMarkdown}
                    onChange={(event) => setContentMarkdown(event.target.value)}
                    rows={16}
                    placeholder="Escreva em Markdown usando títulos, tabelas, callouts [!NOTE] e checklists..."
                    className="w-full rounded-[12px] border border-border-strong bg-bg-surface p-4 font-mono text-[13px] leading-6 text-text-primary focus:border-primary-fill focus:outline-none focus:ring-3 focus:ring-primary-subtle"
                  />
                  {previewInEdit && (
                    <div className="max-h-[430px] overflow-y-auto rounded-[12px] border border-border-default bg-bg-canvas p-4">
                      <MarkdownRenderer markdown={contentMarkdown} />
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border-subtle pt-4">
                <div className="min-w-[240px] flex-1">
                  <TextField
                    label="Resumo da alteração (histórico de revisões)"
                    value={changeSummary}
                    onChange={(event) => setChangeSummary(event.target.value)}
                    placeholder="Ex.: Atualização da matriz de arquitetura"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    disabled={saving}
                    onClick={() => {
                      setTitle(page.title);
                      setContentMarkdown(page.contentMarkdown);
                      setStatus(page.status);
                      setCoverTone(page.coverTone);
                      setParentId(page.parentId ?? '');
                      setLabels(page.labels);
                      setEditing(false);
                    }}
                  >
                    Cancelar
                  </Button>
                  <Button variant="primary" disabled={saving} onClick={() => void handleSave()}>
                    <FloppyDisk size={16} />
                    <span>{saving ? 'Salvando...' : 'Publicar alteração'}</span>
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-primary-subtle text-primary-subtle-text">
                  <DocIcon name={page.icon} size={22} />
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-heading-xl text-text-primary">{page.title}</h1>
                    <LabelChip name={statusMeta.label} tone={statusMeta.tone} />
                    {page.isLocked && <LabelChip name="Bloqueada" tone="warning" />}
                  </div>
                  <p className="text-body-sm text-text-secondary">
                    Criada por {page.author?.name ?? 'Colaborador'} · Atualizada por{' '}
                    {page.updater?.name ?? 'Colaborador'} em {formatDateTime(page.updatedAt)}
                  </p>
                </div>
              </div>

              {page.labels.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {page.labels.map((lbl) => (
                    <LabelChip key={lbl} name={lbl} tone="primary" />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {!editing && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <article className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 sm:p-7">
              <MarkdownRenderer markdown={page.contentMarkdown} />
            </article>

            {childPages.length > 0 && (
              <section className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-3">
                <h2 className="text-heading-sm text-text-primary">Subpáginas</h2>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {childPages.map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      onClick={() => onNavigatePage(child.id)}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-[10px] border border-border-subtle bg-bg-sunken px-3.5 py-2.5 text-left hover:border-primary-fill/50 hover:bg-bg-hover"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <DocIcon name={child.icon} size={17} />
                        <span className="truncate text-label-md text-text-primary">
                          {child.title}
                        </span>
                      </span>
                      <ArrowRight size={15} className="shrink-0 text-text-tertiary" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
              <div className="flex items-center gap-2">
                <ChatCircleText size={20} className="text-primary-fill" />
                <h2 className="text-heading-sm text-text-primary">
                  Comentários e revisão ({comments.length})
                </h2>
              </div>

              <div className="space-y-3">
                <TextField
                  value={commentAnchor}
                  onChange={(event) => setCommentAnchor(event.target.value)}
                  placeholder="Trecho de referência (opcional)"
                />
                <TextAreaField
                  rows={3}
                  value={commentBody}
                  onChange={(event) => setCommentBody(event.target.value)}
                  placeholder="Adicione feedback, dúvida ou decisão de revisão..."
                />
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={submittingComment || !commentBody.trim()}
                    onClick={() => void handleAddComment()}
                  >
                    {submittingComment ? 'Publicando...' : 'Publicar comentário'}
                  </Button>
                </div>
              </div>

              {comments.length === 0 ? (
                <p className="text-body-sm text-text-tertiary">
                  Nenhum comentário registrado nesta página.
                </p>
              ) : (
                <ul className="divide-y divide-border-subtle">
                  {comments.map((comment) => {
                    const canDeleteComment =
                      comment.authorId === currentUser.id ||
                      canAdmin ||
                      currentUser.role === 'admin';
                    return (
                      <li key={comment.id} className="space-y-2 py-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Avatar name={comment.author?.name ?? 'User'} size="sm" />
                            <span className="text-label-md text-text-primary">
                              {comment.author?.name ?? 'Colaborador'}
                            </span>
                            <span className="text-label-sm text-text-tertiary">
                              {formatDateTime(comment.createdAt)}
                            </span>
                            {comment.resolved && <LabelChip name="Resolvido" tone="success" />}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                void handleToggleResolveComment(comment.id, comment.resolved)
                              }
                            >
                              <CheckCircle size={15} />
                              <span>{comment.resolved ? 'Reabrir' : 'Resolver'}</span>
                            </Button>
                            {canDeleteComment && (
                              <IconButton
                                label="Excluir comentário"
                                size="sm"
                                onClick={() => void handleDeleteComment(comment.id)}
                              >
                                <Trash size={15} />
                              </IconButton>
                            )}
                          </div>
                        </div>
                        {comment.anchorText && (
                          <p className="rounded-[8px] border-l-3 border-primary-fill bg-bg-sunken px-3 py-1.5 text-body-sm italic text-text-secondary">
                            "{comment.anchorText}"
                          </p>
                        )}
                        <p className="whitespace-pre-wrap text-body-md text-text-primary">
                          {comment.body}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          <aside className="space-y-4">
            <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-3">
              <h2 className="text-overline text-text-tertiary">Sumário da página</h2>
              {headings.length === 0 ? (
                <p className="text-body-sm text-text-tertiary">
                  Adicione títulos (#, ##, ###) para gerar o sumário automático.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {headings.map((heading) => (
                    <li key={heading.id} style={{ paddingLeft: `${(heading.level - 1) * 12}px` }}>
                      <button
                        type="button"
                        onClick={() => {
                          document.getElementById(heading.id)?.scrollIntoView({
                            behavior: 'smooth',
                            block: 'start',
                          });
                        }}
                        className="w-full cursor-pointer truncate text-left text-body-sm text-text-secondary hover:text-text-link"
                      >
                        {heading.text}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Paperclip size={16} className="text-primary-fill" />
                  <h2 className="text-overline text-text-tertiary">
                    Anexos R2 ({attachments.length})
                  </h2>
                </div>
                {canEdit && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      onChange={(event) => void handleUploadAttachment(event)}
                    />
                    <Button
                      size="sm"
                      variant="tonal"
                      disabled={uploadingFile}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <UploadSimple size={14} />
                      <span>{uploadingFile ? 'Enviando...' : 'Anexar'}</span>
                    </Button>
                  </>
                )}
              </div>

              {attachments.length === 0 ? (
                <p className="text-body-sm text-text-tertiary">
                  Nenhum arquivo anexado a esta página.
                </p>
              ) : (
                <ul className="space-y-2">
                  {attachments.map((att) => (
                    <li
                      key={att.id}
                      className="flex items-center justify-between gap-2 rounded-[10px] border border-border-subtle bg-bg-sunken px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-label-sm text-text-primary">{att.filename}</p>
                        <p className="text-body-sm text-text-tertiary">
                          {formatBytes(att.sizeBytes)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <a
                          href={`/api/v1/attachments/${att.id}/download`}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Baixar ${att.filename}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                        >
                          <DownloadSimple size={16} />
                        </a>
                        {canEdit && (
                          <IconButton
                            label={`Excluir ${att.filename}`}
                            size="sm"
                            onClick={() => void handleDeleteAttachment(att.id)}
                          >
                            <Trash size={15} />
                          </IconButton>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        </div>
      )}

      <ConfirmDialog
        open={trashConfirmOpen}
        onClose={() => setTrashConfirmOpen(false)}
        title="Mover página para a lixeira?"
        description={`A página "${page.title}" será movida para a lixeira e poderá ser restaurada a qualquer momento.`}
        confirmLabel="Mover para lixeira"
        busy={trashing}
        onConfirm={() => void handleMoveToTrash()}
      />
    </div>
  );
}
