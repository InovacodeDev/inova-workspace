import { useEffect, useState } from 'react';
import { Trash, UserPlus } from '@phosphor-icons/react';
import { apiFetch } from './api';
import { PRIORITY_META, STATUS_META, TYPE_META } from './IssueBadges';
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
  BoardType,
  IssuePriority,
  IssueStatus,
  IssueType,
  KanbanIssueItem,
  KanbanProjectItem,
  KanbanSprintItem,
  ProjectRole,
  ProjectTone,
  ToastInput,
  UserSummary,
} from './types';

const TONE_OPTIONS: ReadonlyArray<{ value: ProjectTone; label: string }> = [
  { value: 'primary', label: 'Violeta' },
  { value: 'secondary', label: 'Azul' },
  { value: 'accent', label: 'Celeste' },
  { value: 'success', label: 'Verde' },
  { value: 'warning', label: 'Âmbar' },
];

const BOARD_TYPE_OPTIONS: ReadonlyArray<{ value: BoardType; label: string }> = [
  { value: 'scrum', label: 'Scrum (Sprints + Backlog + Quadro)' },
  { value: 'kanban', label: 'Kanban (Fluxo contínuo + WIP)' },
];

const TYPE_OPTIONS: ReadonlyArray<{ value: IssueType; label: string }> = (
  Object.keys(TYPE_META) as IssueType[]
).map((key) => ({ value: key, label: TYPE_META[key].label }));

const STATUS_OPTIONS: ReadonlyArray<{ value: IssueStatus; label: string }> = (
  Object.keys(STATUS_META) as IssueStatus[]
).map((key) => ({ value: key, label: STATUS_META[key].label }));

const PRIORITY_OPTIONS: ReadonlyArray<{ value: IssuePriority; label: string }> = (
  Object.keys(PRIORITY_META) as IssuePriority[]
).map((key) => ({ value: key, label: PRIORITY_META[key].label }));

const ROLE_OPTIONS: ReadonlyArray<{ value: ProjectRole; label: string }> = [
  { value: 'lead', label: 'Líder' },
  { value: 'member', label: 'Membro' },
  { value: 'viewer', label: 'Leitor' },
];

interface CreateProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (projectId: string) => Promise<void>;
  onShowToast: (toast: ToastInput) => void;
}

export function CreateProjectModal({
  open,
  onClose,
  onCreated,
  onShowToast,
}: CreateProjectModalProps) {
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [boardType, setBoardType] = useState<BoardType>('scrum');
  const [tone, setTone] = useState<ProjectTone>('primary');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => {
      setKey('');
      setName('');
      setDescription('');
      setBoardType('scrum');
      setTone('primary');
      setError(null);
    });
  }, [open]);

  const handleSubmit = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ project: KanbanProjectItem }>('/api/v1/projects', {
        method: 'POST',
        body: JSON.stringify({
          key: key.trim().toUpperCase(),
          name: name.trim(),
          description: description.trim(),
          boardType,
          tone,
        }),
      });
      await onCreated(res.project.id);
      onClose();
      onShowToast({ text: `Projeto ${res.project.key} criado.` });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao criar projeto.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog open={open} onClose={onClose} title="Criar novo projeto">
      <div className="space-y-4">
        <TextField
          label="Chave do projeto"
          value={key}
          onChange={(e) => setKey(e.target.value.toUpperCase())}
          placeholder="DEV, OPS, CORE"
          helperText="2 a 10 caracteres alfanuméricos iniciando por letra."
        />
        <TextField
          label="Nome do projeto"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Plataforma Cloudflare"
        />
        <TextAreaField
          label="Descrição"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Objetivo e escopo do projeto..."
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <SelectField
            label="Metodologia"
            value={boardType}
            options={BOARD_TYPE_OPTIONS}
            onChange={setBoardType}
          />
          <SelectField label="Cor" value={tone} options={TONE_OPTIONS} onChange={setTone} />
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
            {busy ? 'Criando...' : 'Criar projeto'}
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}

interface CreateIssueModalProps {
  open: boolean;
  project: KanbanProjectItem;
  defaultStatus: IssueStatus;
  sprints: KanbanSprintItem[];
  epics: KanbanIssueItem[];
  workspaceUsers: UserSummary[];
  onClose: () => void;
  onCreated: () => Promise<void>;
  onShowToast: (toast: ToastInput) => void;
}

export function CreateIssueModal({
  open,
  project,
  defaultStatus,
  sprints,
  epics,
  workspaceUsers,
  onClose,
  onCreated,
  onShowToast,
}: CreateIssueModalProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<IssueType>('task');
  const [status, setStatus] = useState<IssueStatus>(defaultStatus);
  const [priority, setPriority] = useState<IssuePriority>('medium');
  const [storyPoints, setStoryPoints] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [sprintId, setSprintId] = useState('');
  const [parentId, setParentId] = useState('');
  const [labelsInput, setLabelsInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => {
      setTitle('');
      setDescription('');
      setType('task');
      setStatus(defaultStatus);
      setPriority('medium');
      setStoryPoints('');
      setAssigneeId('');
      setSprintId(project.activeSprint?.id ?? '');
      setParentId('');
      setLabelsInput('');
      setError(null);
    });
  }, [open, defaultStatus, project.activeSprint?.id]);

  const handleSubmit = async () => {
    setError(null);
    setBusy(true);
    try {
      const labels = labelsInput
        .split(',')
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
      const res = await apiFetch<{ issue: KanbanIssueItem }>(
        `/api/v1/projects/${project.id}/issues`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            description,
            type,
            status,
            priority,
            storyPoints: storyPoints ? Number.parseInt(storyPoints, 10) : null,
            assigneeId: assigneeId || null,
            sprintId: sprintId || null,
            parentId: parentId || null,
            labels,
          }),
        },
      );
      await onCreated();
      onClose();
      onShowToast({ text: `Issue ${res.issue.issueKey} criada.` });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao criar issue.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={`Nova issue — ${project.key}`}
      widthClass="max-w-[640px]"
    >
      <div className="space-y-4">
        <TextField
          label="Título"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Resumo objetivo da tarefa ou bug"
        />
        <TextAreaField
          label="Descrição"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Detalhes técnicos e critérios de aceite..."
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <SelectField label="Tipo" value={type} options={TYPE_OPTIONS} onChange={setType} />
          <SelectField
            label="Status"
            value={status}
            options={STATUS_OPTIONS}
            onChange={setStatus}
          />
          <SelectField
            label="Prioridade"
            value={priority}
            options={PRIORITY_OPTIONS}
            onChange={setPriority}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <SelectField
            label="Responsável"
            value={assigneeId}
            options={[
              { value: '', label: 'Não atribuído' },
              ...workspaceUsers.map((u) => ({ value: u.id, label: u.name })),
            ]}
            onChange={setAssigneeId}
          />
          <SelectField
            label="Sprint"
            value={sprintId}
            options={[
              { value: '', label: 'Backlog' },
              ...sprints
                .filter((s) => s.status !== 'completed')
                .map((s) => ({ value: s.id, label: s.name })),
            ]}
            onChange={setSprintId}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <SelectField
            label="Épico / Issue pai"
            value={parentId}
            options={[
              { value: '', label: 'Nenhum' },
              ...epics.map((ep) => ({ value: ep.id, label: `${ep.issueKey} — ${ep.title}` })),
            ]}
            onChange={setParentId}
          />
          <TextField
            label="Story Points"
            type="number"
            min={0}
            max={100}
            value={storyPoints}
            onChange={(e) => setStoryPoints(e.target.value)}
            placeholder="Ex.: 3, 5, 8"
          />
        </div>
        <TextField
          label="Labels (separadas por vírgula)"
          value={labelsInput}
          onChange={(e) => setLabelsInput(e.target.value)}
          placeholder="backend, d1, urgente"
        />
        {error && (
          <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">{error}</div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            disabled={busy || !title.trim()}
            onClick={() => void handleSubmit()}
          >
            {busy ? 'Criando...' : 'Criar issue'}
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}

interface ProjectSettingsPanelProps {
  project: KanbanProjectItem;
  workspaceUsers: UserSummary[];
  onRefresh: () => Promise<void>;
  onShowToast: (toast: ToastInput) => void;
}

export function ProjectSettingsPanel({
  project,
  workspaceUsers,
  onRefresh,
  onShowToast,
}: ProjectSettingsPanelProps) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [boardType, setBoardType] = useState<BoardType>(project.boardType);
  const [tone, setTone] = useState<ProjectTone>(project.tone);
  const [wipByColId, setWipByColId] = useState<Record<string, string>>({});
  const [memberUserId, setMemberUserId] = useState(workspaceUsers[0]?.id ?? '');
  const [memberRole, setMemberRole] = useState<ProjectRole>('member');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
      setName(project.name);
      setDescription(project.description);
      setBoardType(project.boardType);
      setTone(project.tone);
      const map: Record<string, string> = {};
      for (const col of project.columns) {
        map[col.id] = col.wipLimit !== null ? String(col.wipLimit) : '';
      }
      setWipByColId(map);
    });
  }, [project]);

  const handleSaveProject = async () => {
    setBusy(true);
    try {
      const columnsPayload = project.columns.map((col) => {
        const rawWip = (wipByColId[col.id] ?? '').trim();
        const parsedWip = rawWip ? Number.parseInt(rawWip, 10) : null;
        return {
          id: col.id,
          wipLimit: Number.isFinite(parsedWip) && (parsedWip ?? 0) > 0 ? parsedWip : null,
        };
      });
      await apiFetch(`/api/v1/projects/${project.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          boardType,
          tone,
          columns: columnsPayload,
        }),
      });
      await onRefresh();
      onShowToast({ text: 'Configurações do projeto atualizadas.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao atualizar projeto.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAddMember = async () => {
    if (!memberUserId) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/members`, {
        method: 'POST',
        body: JSON.stringify({ userId: memberUserId, role: memberRole }),
      });
      await onRefresh();
      onShowToast({ text: 'Membro atualizado.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao atualizar membro.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/members/${userId}`, {
        method: 'DELETE',
      });
      await onRefresh();
      onShowToast({ text: 'Membro removido do projeto.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao remover membro.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <h2 className="text-heading-sm text-text-primary">
          Configurações do projeto ({project.key})
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField
            label="Nome"
            value={name}
            disabled={!project.canAdmin}
            onChange={(e) => setName(e.target.value)}
          />
          <SelectField
            label="Metodologia"
            value={boardType}
            options={BOARD_TYPE_OPTIONS}
            disabled={!project.canAdmin}
            onChange={setBoardType}
          />
        </div>
        <TextAreaField
          label="Descrição"
          rows={2}
          value={description}
          disabled={!project.canAdmin}
          onChange={(e) => setDescription(e.target.value)}
        />
        <div className="max-w-xs">
          <SelectField
            label="Cor"
            value={tone}
            options={TONE_OPTIONS}
            disabled={!project.canAdmin}
            onChange={setTone}
          />
        </div>

        <div className="space-y-2 border-t border-border-subtle pt-4">
          <h3 className="text-label-md text-text-primary">Limites WIP por coluna</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {project.columns.map((col) => (
              <TextField
                key={col.id}
                label={col.name}
                type="number"
                min={1}
                max={100}
                disabled={!project.canAdmin}
                value={wipByColId[col.id] ?? ''}
                onChange={(e) => setWipByColId((prev) => ({ ...prev, [col.id]: e.target.value }))}
                placeholder="Sem limite"
              />
            ))}
          </div>
        </div>

        {project.canAdmin && (
          <div className="flex justify-end">
            <Button
              variant="primary"
              size="sm"
              disabled={busy || !name.trim()}
              onClick={() => void handleSaveProject()}
            >
              Salvar configurações
            </Button>
          </div>
        )}
      </div>

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <h2 className="text-heading-sm text-text-primary">Equipe do projeto</h2>
        {project.canAdmin && workspaceUsers.length > 0 && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_160px_auto]">
            <SelectField
              value={memberUserId}
              options={workspaceUsers.map((u) => ({
                value: u.id,
                label: `${u.name} (${u.email})`,
              }))}
              onChange={setMemberUserId}
            />
            <SelectField value={memberRole} options={ROLE_OPTIONS} onChange={setMemberRole} />
            <Button variant="tonal" disabled={busy} onClick={() => void handleAddMember()}>
              <UserPlus size={16} />
              <span>Salvar</span>
            </Button>
          </div>
        )}

        <ul className="divide-y divide-border-subtle rounded-[10px] border border-border-subtle">
          {project.members.map((member) => (
            <li key={member.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-label-md text-text-primary">{member.name}</p>
                <p className="truncate text-mono-sm text-text-tertiary">{member.email}</p>
              </div>
              <div className="flex items-center gap-2">
                <LabelChip
                  name={member.role}
                  tone={
                    member.role === 'lead'
                      ? 'primary'
                      : member.role === 'member'
                        ? 'success'
                        : 'secondary'
                  }
                />
                {project.canAdmin && member.userId !== project.leadUserId && (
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
      </div>
    </div>
  );
}
