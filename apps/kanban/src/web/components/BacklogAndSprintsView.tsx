import { useState } from 'react';
import { CheckCircle, FlagCheckered, Play, Plus } from '@phosphor-icons/react';
import { apiFetch } from './api';
import { IssuePriorityIcon, IssueTypeIcon, StatusChip } from './IssueBadges';
import { formatDateShort } from './theme';
import {
  Avatar,
  Button,
  LabelChip,
  ModalDialog,
  SelectField,
  TextAreaField,
  TextField,
} from './UiPrimitives';
import type { KanbanIssueItem, KanbanProjectItem, KanbanSprintItem, ToastInput } from './types';

interface BacklogAndSprintsViewProps {
  project: KanbanProjectItem;
  sprints: KanbanSprintItem[];
  issues: KanbanIssueItem[];
  onRefresh: () => Promise<void>;
  onOpenIssue: (issueId: string) => void;
  onOpenCreateIssue: () => void;
  onShowToast: (toast: ToastInput) => void;
}

export function BacklogAndSprintsView({
  project,
  sprints,
  issues,
  onRefresh,
  onOpenIssue,
  onOpenCreateIssue,
  onShowToast,
}: BacklogAndSprintsViewProps) {
  const [createSprintOpen, setCreateSprintOpen] = useState(false);
  const [sprintName, setSprintName] = useState('');
  const [sprintGoal, setSprintGoal] = useState('');
  const [completingSprint, setCompletingSprint] = useState<KanbanSprintItem | null>(null);
  const [rolloverTargetId, setRolloverTargetId] = useState('');
  const [busy, setBusy] = useState(false);

  const activeSprint = sprints.find((s) => s.status === 'active') ?? null;
  const plannedSprints = sprints.filter((s) => s.status === 'planned');
  const completedSprints = sprints.filter((s) => s.status === 'completed');
  const backlogIssues = issues.filter((item) => item.sprintId === null);

  const sprintMoveOptions = [
    { value: '', label: 'Backlog' },
    ...(activeSprint ? [{ value: activeSprint.id, label: `Ativa: ${activeSprint.name}` }] : []),
    ...plannedSprints.map((s) => ({ value: s.id, label: `Planejada: ${s.name}` })),
  ];

  const handleCreateSprint = async () => {
    if (!sprintName.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/sprints`, {
        method: 'POST',
        body: JSON.stringify({
          name: sprintName.trim(),
          goal: sprintGoal.trim(),
        }),
      });
      setSprintName('');
      setSprintGoal('');
      setCreateSprintOpen(false);
      await onRefresh();
      onShowToast({ text: 'Sprint criada no backlog.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao criar sprint.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStartSprint = async (sprintId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/sprints/${sprintId}/start`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await onRefresh();
      onShowToast({ text: 'Sprint iniciada com sucesso.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao iniciar sprint.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteSprint = async () => {
    if (!completingSprint) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ completedIssues: number; rolledOverIssues: number }>(
        `/api/v1/sprints/${completingSprint.id}/complete`,
        {
          method: 'POST',
          body: JSON.stringify({
            rolloverSprintId: rolloverTargetId || null,
          }),
        },
      );
      setCompletingSprint(null);
      setRolloverTargetId('');
      await onRefresh();
      onShowToast({
        text: `Sprint concluída (${res.completedIssues} concluída(s), ${res.rolledOverIssues} movida(s)).`,
      });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao concluir sprint.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAssignIssueToSprint = async (issueId: string, nextSprintId: string) => {
    try {
      await apiFetch(`/api/v1/issues/${issueId}`, {
        method: 'PATCH',
        body: JSON.stringify({ sprintId: nextSprintId || null }),
      });
      await onRefresh();
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao mover issue de sprint.',
        tone: 'error',
      });
    }
  };

  const renderIssueRows = (list: KanbanIssueItem[], emptyText: string) => {
    if (list.length === 0) {
      return <p className="px-4 py-4 text-body-sm text-text-tertiary">{emptyText}</p>;
    }
    return (
      <ul className="divide-y divide-border-subtle">
        {list.map((issue) => (
          <li
            key={issue.id}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 hover:bg-bg-hover/40"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <IssueTypeIcon type={issue.type} size={15} />
              <button
                type="button"
                onClick={() => onOpenIssue(issue.id)}
                className="shrink-0 cursor-pointer text-mono-sm font-medium text-text-link hover:underline"
              >
                {issue.issueKey}
              </button>
              <button
                type="button"
                onClick={() => onOpenIssue(issue.id)}
                className="min-w-0 flex-1 cursor-pointer truncate text-left text-body-md text-text-primary hover:text-text-link"
              >
                {issue.title}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <StatusChip status={issue.status} />
              <IssuePriorityIcon priority={issue.priority} size={15} />
              {issue.storyPoints !== null && (
                <span className="rounded-[6px] bg-bg-sunken px-2 py-0.5 text-mono-sm text-text-secondary">
                  {issue.storyPoints} pts
                </span>
              )}
              {issue.assignee && <Avatar name={issue.assignee.name} size="sm" />}
              {project.canEdit && (
                <div className="w-44">
                  <SelectField
                    size="sm"
                    value={issue.sprintId ?? ''}
                    options={sprintMoveOptions}
                    onChange={(nextSprintId) =>
                      void handleAssignIssueToSprint(issue.id, nextSprintId)
                    }
                  />
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-heading-lg text-text-primary">Backlog e Sprints</h2>
          <p className="text-body-sm text-text-secondary">
            Organize sprints Scrum, acompanhe story points e mova pendências no encerramento.
          </p>
        </div>
        {project.canEdit && (
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setCreateSprintOpen(true)}>
              <Plus size={15} />
              <span>Nova sprint</span>
            </Button>
            <Button variant="primary" size="sm" onClick={onOpenCreateIssue}>
              <Plus size={15} />
              <span>Nova issue</span>
            </Button>
          </div>
        )}
      </div>

      {activeSprint && (
        <section className="overflow-hidden rounded-[14px] border border-primary-fill/40 bg-bg-surface shadow-e1">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-primary-subtle/30 px-4 py-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <LabelChip name="Sprint ativa" tone="primary" />
                <h3 className="text-heading-sm text-text-primary">{activeSprint.name}</h3>
              </div>
              <p className="text-body-sm text-text-secondary">
                {activeSprint.goal || 'Sem objetivo registrado.'} ·{' '}
                {formatDateShort(activeSprint.startsAt)} até {formatDateShort(activeSprint.endsAt)}
              </p>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-label-sm text-text-primary">
                {activeSprint.donePoints}/{activeSprint.totalPoints} pts concluídos
              </span>
              {project.canEdit && (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => {
                    setRolloverTargetId(plannedSprints[0]?.id ?? '');
                    setCompletingSprint(activeSprint);
                  }}
                >
                  <FlagCheckered size={15} />
                  <span>Concluir sprint</span>
                </Button>
              )}
            </div>
          </div>

          <div className="h-1.5 w-full bg-bg-sunken">
            <div
              className="h-full bg-success-fg transition-all"
              style={{
                width: `${
                  activeSprint.totalPoints > 0
                    ? Math.round((activeSprint.donePoints / activeSprint.totalPoints) * 100)
                    : activeSprint.issueCount > 0
                      ? Math.round((activeSprint.doneCount / activeSprint.issueCount) * 100)
                      : 0
                }%`,
              }}
            />
          </div>

          {renderIssueRows(
            issues.filter((i) => i.sprintId === activeSprint.id),
            'Nenhuma issue nesta sprint ainda.',
          )}
        </section>
      )}

      {plannedSprints.map((sprint) => (
        <section
          key={sprint.id}
          className="overflow-hidden rounded-[14px] border border-border-default bg-bg-surface shadow-e1"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
            <div>
              <div className="flex items-center gap-2">
                <LabelChip name="Planejada" tone="secondary" />
                <h3 className="text-heading-sm text-text-primary">{sprint.name}</h3>
              </div>
              {sprint.goal && <p className="text-body-sm text-text-secondary">{sprint.goal}</p>}
            </div>

            {project.canEdit && (
              <Button
                size="sm"
                variant="tonal"
                disabled={busy || Boolean(activeSprint)}
                onClick={() => void handleStartSprint(sprint.id)}
              >
                <Play size={14} weight="fill" />
                <span>{activeSprint ? 'Aguardando sprint ativa' : 'Iniciar sprint'}</span>
              </Button>
            )}
          </div>
          {renderIssueRows(
            issues.filter((i) => i.sprintId === sprint.id),
            'Arraste ou atribua issues do backlog para esta sprint.',
          )}
        </section>
      ))}

      <section className="overflow-hidden rounded-[14px] border border-border-default bg-bg-surface shadow-e1">
        <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
          <div className="flex items-center gap-2">
            <h3 className="text-heading-sm text-text-primary">Backlog do produto</h3>
            <span className="rounded-full bg-bg-sunken px-2 py-0.5 text-label-sm text-text-secondary">
              {backlogIssues.length}
            </span>
          </div>
        </div>
        {renderIssueRows(backlogIssues, 'Nenhuma issue no backlog.')}
      </section>

      {completedSprints.length > 0 && (
        <section className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-2.5">
          <div className="flex items-center gap-2">
            <CheckCircle size={18} weight="fill" className="text-success-fg" />
            <h3 className="text-heading-sm text-text-primary">Sprints concluídas</h3>
          </div>
          <ul className="divide-y divide-border-subtle">
            {completedSprints.map((sprint) => (
              <li key={sprint.id} className="flex items-center justify-between py-2 text-body-sm">
                <span className="font-medium text-text-primary">{sprint.name}</span>
                <span className="text-text-tertiary">
                  Encerrada em {formatDateShort(sprint.completedAt)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ModalDialog
        open={createSprintOpen}
        onClose={() => setCreateSprintOpen(false)}
        title="Criar nova sprint"
      >
        <div className="space-y-4">
          <TextField
            label="Nome da sprint"
            value={sprintName}
            onChange={(e) => setSprintName(e.target.value)}
            placeholder="Sprint 2 — Melhorias de busca"
          />
          <TextAreaField
            label="Objetivo da sprint"
            rows={3}
            value={sprintGoal}
            onChange={(e) => setSprintGoal(e.target.value)}
            placeholder="Meta principal a entregar neste ciclo..."
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" disabled={busy} onClick={() => setCreateSprintOpen(false)}>
              Cancelar
            </Button>
            <Button
              variant="primary"
              disabled={busy || !sprintName.trim()}
              onClick={() => void handleCreateSprint()}
            >
              {busy ? 'Criando...' : 'Criar sprint'}
            </Button>
          </div>
        </div>
      </ModalDialog>

      <ModalDialog
        open={Boolean(completingSprint)}
        onClose={() => setCompletingSprint(null)}
        title={`Concluir ${completingSprint?.name ?? 'Sprint'}`}
      >
        <div className="space-y-4">
          <p className="text-body-md text-text-secondary">
            Issues concluídas permanecem registradas nesta sprint. Escolha para onde mover as issues
            que ainda não foram finalizadas:
          </p>
          <SelectField
            label="Destino das issues abertas"
            value={rolloverTargetId}
            options={[
              { value: '', label: 'Retornar ao Backlog' },
              ...plannedSprints.map((s) => ({ value: s.id, label: s.name })),
            ]}
            onChange={setRolloverTargetId}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" disabled={busy} onClick={() => setCompletingSprint(null)}>
              Cancelar
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void handleCompleteSprint()}>
              {busy ? 'Concluindo...' : 'Confirmar encerramento'}
            </Button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
