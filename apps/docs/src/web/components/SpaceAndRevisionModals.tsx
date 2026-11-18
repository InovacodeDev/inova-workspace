import { useEffect, useState } from 'react';
import { ArrowCounterClockwise, Trash, UserPlus } from '@phosphor-icons/react';
import { apiFetch } from './api';
import { MarkdownRenderer } from './MarkdownRenderer';
import { formatDateTime } from './theme';
import {
  Button,
  IconButton,
  LabelChip,
  ModalDialog,
  SelectField,
  TextAreaField,
  TextField,
} from './UiPrimitives';
import type {
  DocPageItem,
  DocRevisionItem,
  DocSpaceItem,
  DocSpaceMemberItem,
  DocTemplateItem,
  SpaceRole,
  SpaceTone,
  SpaceVisibility,
  ToastInput,
  UserSummary,
} from './types';

const TONE_OPTIONS: ReadonlyArray<{ value: SpaceTone; label: string }> = [
  { value: 'primary', label: 'Violeta' },
  { value: 'secondary', label: 'Azul' },
  { value: 'accent', label: 'Celeste' },
  { value: 'success', label: 'Verde' },
  { value: 'warning', label: 'Âmbar' },
];

const VISIBILITY_OPTIONS: ReadonlyArray<{ value: SpaceVisibility; label: string }> = [
  { value: 'workspace', label: 'Workspace inteiro (aberto)' },
  { value: 'restricted', label: 'Restrito a membros' },
];

const ROLE_OPTIONS: ReadonlyArray<{ value: SpaceRole; label: string }> = [
  { value: 'admin', label: 'Administrador' },
  { value: 'editor', label: 'Editor' },
  { value: 'viewer', label: 'Leitor' },
];

interface CreateSpaceModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (spaceId: string, homePageId: string) => Promise<void>;
  onShowToast: (toast: ToastInput) => void;
}

export function CreateSpaceModal({ open, onClose, onCreated, onShowToast }: CreateSpaceModalProps) {
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tone, setTone] = useState<SpaceTone>('primary');
  const [visibility, setVisibility] = useState<SpaceVisibility>('workspace');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => {
      setKey('');
      setName('');
      setDescription('');
      setTone('primary');
      setVisibility('workspace');
      setError(null);
    });
  }, [open]);

  const handleSubmit = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ space: DocSpaceItem; homePageId: string }>('/api/v1/spaces', {
        method: 'POST',
        body: JSON.stringify({
          key: key.trim().toUpperCase(),
          name: name.trim(),
          description: description.trim(),
          tone,
          visibility,
        }),
      });
      await onCreated(res.space.id, res.homePageId);
      onClose();
      onShowToast({ text: `Espaço ${res.space.key} criado.` });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao criar espaço.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog open={open} onClose={onClose} title="Criar novo espaço">
      <div className="space-y-4">
        <TextField
          label="Chave do espaço"
          value={key}
          onChange={(event) => setKey(event.target.value.toUpperCase())}
          placeholder="ENG, PROD, OPS"
          helperText="2 a 12 caracteres alfanuméricos maiúsculos."
        />
        <TextField
          label="Nome do espaço"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Engenharia de Plataforma"
        />
        <TextAreaField
          label="Descrição"
          rows={3}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Objetivo do espaço e escopo da documentação..."
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <SelectField label="Cor" value={tone} options={TONE_OPTIONS} onChange={setTone} />
          <SelectField
            label="Visibilidade"
            value={visibility}
            options={VISIBILITY_OPTIONS}
            onChange={setVisibility}
          />
        </div>
        {error && (
          <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">{error}</div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            disabled={busy || !key.trim() || !name.trim()}
            onClick={() => void handleSubmit()}
          >
            {busy ? 'Criando...' : 'Criar espaço'}
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}

interface SpaceSettingsModalProps {
  open: boolean;
  space: DocSpaceItem | null;
  workspaceUsers: UserSummary[];
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onShowToast: (toast: ToastInput) => void;
}

export function SpaceSettingsModal({
  open,
  space,
  workspaceUsers,
  onClose,
  onUpdated,
  onShowToast,
}: SpaceSettingsModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tone, setTone] = useState<SpaceTone>('primary');
  const [visibility, setVisibility] = useState<SpaceVisibility>('workspace');
  const [members, setMembers] = useState<DocSpaceMemberItem[]>([]);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedRole, setSelectedRole] = useState<SpaceRole>('editor');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !space) return;
    queueMicrotask(() => {
      setName(space.name);
      setDescription(space.description);
      setTone(space.tone);
      setVisibility(space.visibility);
      setSelectedUserId(workspaceUsers[0]?.id ?? '');
      setSelectedRole('editor');
      setError(null);
      void apiFetch<{ members: DocSpaceMemberItem[] }>(`/api/v1/spaces/${space.id}/members`)
        .then((res) => setMembers(res.members))
        .catch(() => setMembers([]));
    });
  }, [open, space, workspaceUsers]);

  if (!space) return null;

  const handleSaveSettings = async () => {
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/api/v1/spaces/${space.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          tone,
          visibility,
        }),
      });
      await onUpdated();
      onShowToast({ text: 'Configurações do espaço atualizadas.' });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar espaço.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddMember = async () => {
    if (!selectedUserId) return;
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/api/v1/spaces/${space.id}/members`, {
        method: 'POST',
        body: JSON.stringify({ userId: selectedUserId, role: selectedRole }),
      });
      const res = await apiFetch<{ members: DocSpaceMemberItem[] }>(
        `/api/v1/spaces/${space.id}/members`,
      );
      setMembers(res.members);
      await onUpdated();
      onShowToast({ text: 'Permissão de membro atualizada.' });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao adicionar membro.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/api/v1/spaces/${space.id}/members/${userId}`, {
        method: 'DELETE',
      });
      const res = await apiFetch<{ members: DocSpaceMemberItem[] }>(
        `/api/v1/spaces/${space.id}/members`,
      );
      setMembers(res.members);
      await onUpdated();
      onShowToast({ text: 'Membro removido do espaço.' });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao remover membro.');
    } finally {
      setBusy(false);
    }
  };

  const userOptions = workspaceUsers.map((u) => ({
    value: u.id,
    label: `${u.name} (${u.email})`,
  }));

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={`Configurações — ${space.key}`}
      widthClass="max-w-[640px]"
    >
      <div className="space-y-6">
        <div className="space-y-3">
          <TextField label="Nome" value={name} onChange={(e) => setName(e.target.value)} />
          <TextAreaField
            label="Descrição"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SelectField label="Cor" value={tone} options={TONE_OPTIONS} onChange={setTone} />
            <SelectField
              label="Visibilidade"
              value={visibility}
              options={VISIBILITY_OPTIONS}
              onChange={setVisibility}
            />
          </div>
          <div className="flex justify-end">
            <Button
              variant="primary"
              size="sm"
              disabled={busy || !name.trim()}
              onClick={() => void handleSaveSettings()}
            >
              Salvar espaço
            </Button>
          </div>
        </div>

        <div className="space-y-3 border-t border-border-subtle pt-4">
          <h3 className="text-heading-sm text-text-primary">Membros e permissões</h3>
          {userOptions.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_160px_auto]">
              <SelectField
                value={selectedUserId}
                options={userOptions}
                onChange={setSelectedUserId}
              />
              <SelectField value={selectedRole} options={ROLE_OPTIONS} onChange={setSelectedRole} />
              <Button variant="tonal" disabled={busy} onClick={() => void handleAddMember()}>
                <UserPlus size={16} />
                <span>Salvar</span>
              </Button>
            </div>
          )}

          {members.length === 0 ? (
            <p className="text-body-sm text-text-tertiary">Nenhum membro explícito cadastrado.</p>
          ) : (
            <ul className="divide-y divide-border-subtle rounded-[10px] border border-border-subtle">
              {members.map((member) => (
                <li key={member.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-label-md text-text-primary">{member.name}</p>
                    <p className="truncate text-mono-sm text-text-tertiary">{member.email}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <LabelChip
                      name={member.role}
                      tone={
                        member.role === 'admin'
                          ? 'primary'
                          : member.role === 'editor'
                            ? 'success'
                            : 'secondary'
                      }
                    />
                    {member.userId !== space.createdBy && (
                      <IconButton
                        label={`Remover ${member.name}`}
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleRemoveMember(member.userId)}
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

        {error && (
          <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">{error}</div>
        )}
      </div>
    </ModalDialog>
  );
}

interface CreatePageModalProps {
  open: boolean;
  spaces: DocSpaceItem[];
  defaultSpaceId: string;
  defaultParentId: string | null;
  defaultTemplateKey: string;
  templates: DocTemplateItem[];
  spacePages: DocPageItem[];
  onClose: () => void;
  onCreated: (spaceId: string, pageId: string) => Promise<void>;
}

export function CreatePageModal({
  open,
  spaces,
  defaultSpaceId,
  defaultParentId,
  defaultTemplateKey,
  templates,
  spacePages,
  onClose,
  onCreated,
}: CreatePageModalProps) {
  const [spaceId, setSpaceId] = useState(defaultSpaceId);
  const [parentId, setParentId] = useState(defaultParentId ?? '');
  const [templateKey, setTemplateKey] = useState(defaultTemplateKey || 'blank');
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState<'published' | 'draft'>('published');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => {
      const nextSpace = defaultSpaceId || spaces[0]?.id || '';
      const nextTplKey = defaultTemplateKey || 'blank';
      const tpl = templates.find((item) => item.key === nextTplKey);
      setSpaceId(nextSpace);
      setParentId(defaultParentId ?? '');
      setTemplateKey(nextTplKey);
      setTitle(tpl && tpl.key !== 'blank' ? tpl.defaultTitle : '');
      setStatus('published');
      setError(null);
    });
  }, [open, defaultSpaceId, defaultParentId, defaultTemplateKey, spaces, templates]);

  const spaceOptions = spaces
    .filter((item) => item.canEdit)
    .map((item) => ({ value: item.id, label: `${item.key} — ${item.name}` }));

  const templateOptions = templates.map((item) => ({
    value: item.key,
    label: `${item.name} (${item.category})`,
  }));

  const parentOptions = [
    { value: '', label: 'Raiz do espaço' },
    ...(spaceId === defaultSpaceId ? spacePages : []).map((p) => ({
      value: p.id,
      label: p.title,
    })),
  ];

  const handleSubmit = async () => {
    if (!spaceId) return;
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ page: DocPageItem }>(`/api/v1/spaces/${spaceId}/pages`, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim() || undefined,
          parentId: parentId || null,
          templateKey,
          status,
        }),
      });
      await onCreated(spaceId, res.page.id);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao criar página.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog open={open} onClose={onClose} title="Nova página">
      <div className="space-y-4">
        {spaceOptions.length > 0 && (
          <SelectField
            label="Espaço"
            value={spaceId}
            options={spaceOptions}
            onChange={(next) => {
              setSpaceId(next);
              setParentId('');
            }}
          />
        )}
        <SelectField
          label="Template"
          value={templateKey}
          options={templateOptions}
          onChange={(nextKey) => {
            setTemplateKey(nextKey);
            const tpl = templates.find((item) => item.key === nextKey);
            if (tpl && tpl.key !== 'blank' && !title.trim()) {
              setTitle(tpl.defaultTitle);
            }
          }}
        />
        <TextField
          label="Título"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Título da página"
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <SelectField
            label="Página pai"
            value={parentId}
            options={parentOptions}
            onChange={setParentId}
          />
          <SelectField
            label="Estado inicial"
            value={status}
            options={[
              { value: 'published', label: 'Publicar imediatamente' },
              { value: 'draft', label: 'Salvar como rascunho' },
            ]}
            onChange={setStatus}
          />
        </div>
        {error && (
          <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">{error}</div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={busy || !spaceId} onClick={() => void handleSubmit()}>
            {busy ? 'Criando...' : 'Criar página'}
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}

interface RevisionsModalProps {
  open: boolean;
  pageId: string;
  revisions: DocRevisionItem[];
  canEdit: boolean;
  onClose: () => void;
  onRestored: (pageId: string) => Promise<void>;
  onShowToast: (toast: ToastInput) => void;
}

export function RevisionsModal({
  open,
  pageId,
  revisions,
  canEdit,
  onClose,
  onRestored,
  onShowToast,
}: RevisionsModalProps) {
  const [selectedVersion, setSelectedVersion] = useState<number>(revisions[0]?.version ?? 1);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => {
      setSelectedVersion(revisions[0]?.version ?? 1);
    });
  }, [open, revisions]);

  const activeRevision =
    revisions.find((item) => item.version === selectedVersion) ?? revisions[0] ?? null;

  const handleRestore = async (version: number) => {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/pages/${pageId}/revisions/${version}/restore`, {
        method: 'POST',
      });
      await onRestored(pageId);
      onClose();
      onShowToast({ text: `Versão v${version} restaurada como nova revisão.` });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao restaurar versão.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Histórico de versões"
      widthClass="max-w-[820px]"
    >
      {revisions.length === 0 ? (
        <p className="text-body-sm text-text-tertiary">Nenhuma revisão registrada.</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
          <ul className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
            {revisions.map((rev) => {
              const selected = activeRevision?.version === rev.version;
              return (
                <li key={rev.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedVersion(rev.version)}
                    className={`w-full cursor-pointer rounded-[10px] border p-3 text-left transition-colors ${
                      selected
                        ? 'border-primary-fill bg-primary-subtle'
                        : 'border-border-subtle bg-bg-surface hover:bg-bg-hover'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-label-md text-text-primary">v{rev.version}</span>
                      <span className="text-label-sm text-text-tertiary">
                        {formatDateTime(rev.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-body-sm text-text-secondary">
                      {rev.changeSummary || rev.title}
                    </p>
                    <p className="text-label-sm text-text-tertiary">
                      {rev.author?.name ?? 'Colaborador'}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>

          {activeRevision && (
            <div className="space-y-3 rounded-[12px] border border-border-default bg-bg-canvas p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
                <div>
                  <h3 className="text-heading-sm text-text-primary">{activeRevision.title}</h3>
                  <p className="text-body-sm text-text-secondary">
                    Versão v{activeRevision.version} ·{' '}
                    {activeRevision.author?.name ?? 'Colaborador'}
                  </p>
                </div>
                {canEdit && activeRevision.version !== revisions[0]?.version && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy}
                    onClick={() => void handleRestore(activeRevision.version)}
                  >
                    <ArrowCounterClockwise size={15} />
                    <span>{busy ? 'Restaurando...' : 'Restaurar esta versão'}</span>
                  </Button>
                )}
              </div>
              <div className="max-h-[340px] overflow-y-auto pr-1">
                <MarkdownRenderer markdown={activeRevision.contentMarkdown} />
              </div>
            </div>
          )}
        </div>
      )}
    </ModalDialog>
  );
}
