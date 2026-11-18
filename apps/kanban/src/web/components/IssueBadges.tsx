import {
  ArrowDown,
  ArrowUp,
  BookmarkSimple,
  Bug,
  CheckSquare,
  Equals,
  Flame,
  GitFork,
  Lightning,
} from '@phosphor-icons/react';
import { LabelChip } from './UiPrimitives';
import type { IssuePriority, IssueStatus, IssueType, ToneKind } from './types';

export const STATUS_META: Record<IssueStatus, { label: string; tone: ToneKind }> = {
  backlog: { label: 'Backlog', tone: 'secondary' },
  todo: { label: 'A Fazer', tone: 'accent' },
  in_progress: { label: 'Em Progresso', tone: 'primary' },
  in_review: { label: 'Em Revisão', tone: 'warning' },
  done: { label: 'Concluído', tone: 'success' },
  cancelled: { label: 'Cancelado', tone: 'danger' },
};

export const PRIORITY_META: Record<IssuePriority, { label: string; tone: ToneKind }> = {
  lowest: { label: 'Mínima', tone: 'secondary' },
  low: { label: 'Baixa', tone: 'accent' },
  medium: { label: 'Média', tone: 'primary' },
  high: { label: 'Alta', tone: 'warning' },
  critical: { label: 'Crítica', tone: 'danger' },
};

export const TYPE_META: Record<IssueType, { label: string; tone: ToneKind }> = {
  epic: { label: 'Épico', tone: 'primary' },
  story: { label: 'História', tone: 'success' },
  task: { label: 'Tarefa', tone: 'secondary' },
  bug: { label: 'Bug', tone: 'danger' },
  subtask: { label: 'Subtarefa', tone: 'accent' },
};

export function IssueTypeIcon({ type, size = 15 }: { type: IssueType; size?: number }) {
  switch (type) {
    case 'epic':
      return <Lightning size={size} weight="fill" className="text-primary-fill" />;
    case 'story':
      return <BookmarkSimple size={size} weight="fill" className="text-success-fg" />;
    case 'bug':
      return <Bug size={size} weight="fill" className="text-danger-fg" />;
    case 'subtask':
      return <GitFork size={size} weight="bold" className="text-accent-fill" />;
    case 'task':
      return <CheckSquare size={size} weight="fill" className="text-secondary-fill" />;
  }
}

export function IssuePriorityIcon({
  priority,
  size = 14,
}: {
  priority: IssuePriority;
  size?: number;
}) {
  switch (priority) {
    case 'critical':
      return <Flame size={size} weight="fill" className="text-danger-fg" />;
    case 'high':
      return <ArrowUp size={size} weight="bold" className="text-warning-fg" />;
    case 'medium':
      return <Equals size={size} weight="bold" className="text-primary-fill" />;
    case 'low':
    case 'lowest':
      return <ArrowDown size={size} weight="bold" className="text-text-tertiary" />;
  }
}

export function StatusChip({ status }: { status: IssueStatus }) {
  const meta = STATUS_META[status];
  return <LabelChip name={meta.label} tone={meta.tone} />;
}

export function PriorityChip({ priority }: { priority: IssuePriority }) {
  const meta = PRIORITY_META[priority];
  return <LabelChip name={meta.label} tone={meta.tone} />;
}
