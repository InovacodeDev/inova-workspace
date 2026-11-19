import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChatCircleText,
  GitFork,
  Plus,
  User,
  Warning,
} from '@phosphor-icons/react';
import { IssuePriorityIcon, IssueTypeIcon } from './IssueBadges';
import { Avatar, Button, IconButton, LabelChip, SelectField } from './UiPrimitives';
import type { IssueStatus, KanbanIssueItem, KanbanProjectItem } from './types';

interface BoardViewProps {
  project: KanbanProjectItem;
  issues: KanbanIssueItem[];
  currentUserId: string;
  scopeFilter: 'all' | 'active_sprint';
  onlyMine: boolean;
  epicFilter: string;
  onScopeFilterChange: (next: 'all' | 'active_sprint') => void;
  onOnlyMineChange: (next: boolean) => void;
  onEpicFilterChange: (next: string) => void;
  onMoveIssue: (issueId: string, nextStatus: IssueStatus) => Promise<void>;
  onOpenIssue: (issueId: string) => void;
  onOpenCreateIssue: (defaultStatus: IssueStatus) => void;
}

export function BoardView({
  project,
  issues,
  currentUserId,
  scopeFilter,
  onlyMine,
  epicFilter,
  onScopeFilterChange,
  onOnlyMineChange,
  onEpicFilterChange,
  onMoveIssue,
  onOpenIssue,
  onOpenCreateIssue,
}: BoardViewProps) {
  const [draggingIssueId, setDraggingIssueId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<IssueStatus | null>(null);
  const [busyIssueId, setBusyIssueId] = useState<string | null>(null);

  const epics = issues.filter((item) => item.type === 'epic');
  const resolvedEpicId =
    epics.find(
      (ep) => ep.id === epicFilter || ep.issueKey.toLowerCase() === epicFilter.toLowerCase(),
    )?.id ?? '';
  const epicOptions = [
    { value: '', label: 'Todos os épicos' },
    ...epics.map((ep) => ({ value: ep.id, label: `${ep.issueKey} — ${ep.title}` })),
  ];

  const visibleIssues = issues.filter((issue) => {
    if (scopeFilter === 'active_sprint' && project.activeSprint) {
      if (issue.sprintId !== project.activeSprint.id) return false;
    }
    if (onlyMine && issue.assigneeId !== currentUserId) return false;
    if (resolvedEpicId && issue.parentId !== resolvedEpicId && issue.id !== resolvedEpicId) {
      return false;
    }
    return true;
  });

  const sortedColumns = [...project.columns].sort((a, b) => a.position - b.position);

  const handleDropOnColumn = async (targetStatus: IssueStatus) => {
    setDragOverStatus(null);
    if (!draggingIssueId || !project.canEdit) return;
    const dragged = issues.find((item) => item.id === draggingIssueId);
    setDraggingIssueId(null);
    if (!dragged || dragged.status === targetStatus) return;
    setBusyIssueId(dragged.id);
    try {
      await onMoveIssue(dragged.id, targetStatus);
    } finally {
      setBusyIssueId(null);
    }
  };

  const handleStepColumn = async (issue: KanbanIssueItem, direction: -1 | 1) => {
    const currentIndex = sortedColumns.findIndex((col) => col.statusKey === issue.status);
    if (currentIndex < 0) return;
    const targetColumn = sortedColumns[currentIndex + direction];
    if (!targetColumn) return;
    setBusyIssueId(issue.id);
    try {
      await onMoveIssue(issue.id, targetColumn.statusKey);
    } finally {
      setBusyIssueId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border-default bg-bg-surface p-3.5 shadow-e1">
        <div className="flex flex-wrap items-center gap-2">
          {project.activeSprint && (
            <Button
              size="sm"
              variant={scopeFilter === 'active_sprint' ? 'tonal' : 'ghost'}
              onClick={() =>
                onScopeFilterChange(scopeFilter === 'active_sprint' ? 'all' : 'active_sprint')
              }
            >
              <span>
                {scopeFilter === 'active_sprint'
                  ? `Sprint: ${project.activeSprint.name}`
                  : 'Mostrar apenas sprint ativa'}
              </span>
            </Button>
          )}
          <Button
            size="sm"
            variant={onlyMine ? 'tonal' : 'ghost'}
            onClick={() => onOnlyMineChange(!onlyMine)}
          >
            <User size={15} />
            <span>Apenas minhas</span>
          </Button>
          {epics.length > 0 && (
            <div className="w-60">
              <SelectField
                size="sm"
                value={resolvedEpicId}
                options={epicOptions}
                onChange={onEpicFilterChange}
              />
            </div>
          )}
        </div>

        <span className="text-label-sm text-text-secondary">
          {visibleIssues.length} issue(s) visível(is)
        </span>
      </div>

      <div className="flex gap-4 overflow-x-auto pb-4">
        {sortedColumns.map((column, colIdx) => {
          const columnIssues = visibleIssues.filter((issue) => issue.status === column.statusKey);
          const totalPoints = columnIssues.reduce((acc, item) => acc + (item.storyPoints ?? 0), 0);
          const wipExceeded = column.wipLimit !== null && columnIssues.length > column.wipLimit;
          const isDropTarget = dragOverStatus === column.statusKey;

          return (
            <section
              key={column.id}
              onDragOver={(event) => {
                if (!project.canEdit) return;
                event.preventDefault();
                setDragOverStatus(column.statusKey);
              }}
              onDragLeave={() => {
                if (dragOverStatus === column.statusKey) {
                  setDragOverStatus(null);
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                void handleDropOnColumn(column.statusKey);
              }}
              className={`flex min-h-[460px] w-[300px] shrink-0 flex-col rounded-[14px] border p-3 transition-colors ${
                isDropTarget
                  ? 'border-primary-fill bg-primary-subtle/30'
                  : wipExceeded
                    ? 'border-danger-fg/60 bg-danger-bg/20'
                    : 'border-border-default bg-bg-sunken/70'
              }`}
            >
              <div className="mb-3 flex items-center justify-between gap-2 px-1">
                <div className="flex min-w-0 items-center gap-2">
                  <h2 className="truncate text-label-md font-semibold text-text-primary">
                    {column.name}
                  </h2>
                  <span
                    className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold ${
                      wipExceeded
                        ? 'bg-danger-fill text-primary-on'
                        : 'bg-bg-surface text-text-secondary border border-border-subtle'
                    }`}
                  >
                    {column.wipLimit !== null
                      ? `${columnIssues.length}/${column.wipLimit}`
                      : columnIssues.length}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {wipExceeded && (
                    <span
                      title={`Limite WIP (${column.wipLimit}) excedido`}
                      className="text-danger-fg"
                    >
                      <Warning size={15} weight="fill" />
                    </span>
                  )}
                  {totalPoints > 0 && (
                    <span className="rounded-[6px] bg-bg-surface px-1.5 py-0.5 text-mono-sm text-text-tertiary">
                      {totalPoints} pts
                    </span>
                  )}
                </div>
              </div>

              <div className="flex-1 space-y-2.5">
                {columnIssues.map((issue) => (
                  <article
                    key={issue.id}
                    draggable={project.canEdit}
                    onDragStart={() => setDraggingIssueId(issue.id)}
                    onDragEnd={() => {
                      setDraggingIssueId(null);
                      setDragOverStatus(null);
                    }}
                    className={`rounded-[12px] border border-border-default bg-bg-surface p-3 shadow-e1 transition-shadow hover:border-primary-fill/50 hover:shadow-e2 ${
                      draggingIssueId === issue.id ? 'opacity-50' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenIssue(issue.id)}
                        className="inline-flex cursor-pointer items-center gap-1.5 text-mono-sm font-medium text-text-link hover:underline"
                      >
                        <IssueTypeIcon type={issue.type} size={14} />
                        <span>{issue.issueKey}</span>
                      </button>

                      <div className="flex items-center gap-1">
                        <IssuePriorityIcon priority={issue.priority} size={14} />
                        {issue.storyPoints !== null && (
                          <span className="rounded-[5px] bg-bg-sunken px-1.5 py-0.5 text-mono-sm text-text-secondary">
                            {issue.storyPoints}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenIssue(issue.id)}
                      className="mt-1.5 block w-full cursor-pointer text-left text-label-md text-text-primary hover:text-text-link"
                    >
                      {issue.title}
                    </button>

                    {issue.parent && (
                      <div className="mt-2">
                        <LabelChip
                          name={`${issue.parent.issueKey} · ${issue.parent.title.slice(0, 22)}`}
                          tone="primary"
                        />
                      </div>
                    )}

                    {issue.labels.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {issue.labels.slice(0, 3).map((lbl) => (
                          <span
                            key={lbl}
                            className="rounded-[5px] bg-bg-sunken px-1.5 py-0.5 text-[11px] text-text-secondary"
                          >
                            {lbl}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="mt-3 flex items-center justify-between border-t border-border-subtle pt-2">
                      <div className="flex items-center gap-2 text-label-sm text-text-tertiary">
                        {issue.subtaskCount > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <GitFork size={13} />
                            <span>{issue.subtaskCount}</span>
                          </span>
                        )}
                        {issue.commentCount > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <ChatCircleText size={13} />
                            <span>{issue.commentCount}</span>
                          </span>
                        )}
                        {issue.assignee ? (
                          <span title={issue.assignee.name}>
                            <Avatar name={issue.assignee.name} size="sm" />
                          </span>
                        ) : (
                          <span className="text-[11px] text-text-tertiary">Sem dono</span>
                        )}
                      </div>

                      {project.canEdit && (
                        <div className="flex items-center gap-0.5">
                          <IconButton
                            label={`Mover ${issue.issueKey} para coluna anterior`}
                            size="sm"
                            disabled={colIdx === 0 || busyIssueId === issue.id}
                            onClick={() => void handleStepColumn(issue, -1)}
                          >
                            <ArrowLeft size={14} />
                          </IconButton>
                          <IconButton
                            label={`Mover ${issue.issueKey} para próxima coluna`}
                            size="sm"
                            disabled={
                              colIdx === sortedColumns.length - 1 || busyIssueId === issue.id
                            }
                            onClick={() => void handleStepColumn(issue, 1)}
                          >
                            <ArrowRight size={14} />
                          </IconButton>
                        </div>
                      )}
                    </div>
                  </article>
                ))}
              </div>

              {project.canEdit && (
                <button
                  type="button"
                  onClick={() => onOpenCreateIssue(column.statusKey)}
                  className="mt-3 flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-dashed border-border-default text-label-sm text-text-secondary hover:border-primary-fill hover:bg-bg-surface hover:text-text-primary"
                >
                  <Plus size={14} />
                  <span>Adicionar</span>
                </button>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
