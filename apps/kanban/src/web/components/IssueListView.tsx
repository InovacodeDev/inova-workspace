import { useState } from 'react';
import { Terminal } from '@phosphor-icons/react';
import { apiFetch } from './api';
import { IssuePriorityIcon, IssueTypeIcon, StatusChip } from './IssueBadges';
import { formatDateTime } from './theme';
import { Avatar, Button, TextField } from './UiPrimitives';
import type { KanbanIssueItem, KanbanProjectItem, ToastInput } from './types';

interface IssueListViewProps {
  project: KanbanProjectItem;
  issues: KanbanIssueItem[];
  searchQuery: string;
  onApplyQueryFilter: (query: string) => void;
  onOpenIssue: (issueId: string) => void;
  onRefresh: () => Promise<void>;
  onShowToast: (toast: ToastInput) => void;
}

const YOUTRACK_FILTER_PRESETS = [
  'status:in_progress',
  'priority:critical',
  'type:bug',
  'assignee:me',
  'sprint:active',
] as const;

export function IssueListView({
  project,
  issues,
  searchQuery,
  onApplyQueryFilter,
  onOpenIssue,
  onRefresh,
  onShowToast,
}: IssueListViewProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchCommand, setBatchCommand] = useState('');
  const [executing, setExecuting] = useState(false);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleAll = () => {
    if (selectedIds.length === issues.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(issues.map((i) => i.id));
    }
  };

  const handleRunBatchCommand = async () => {
    const cmd = batchCommand.trim();
    if (!cmd || selectedIds.length === 0) return;
    setExecuting(true);
    try {
      await Promise.all(
        selectedIds.map((issueId) =>
          apiFetch(`/api/v1/issues/${issueId}/command`, {
            method: 'POST',
            body: JSON.stringify({ command: cmd }),
          }),
        ),
      );
      setBatchCommand('');
      setSelectedIds([]);
      await onRefresh();
      onShowToast({ text: `Comando aplicado em ${selectedIds.length} issue(s).` });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao executar comando em lote.',
        tone: 'error',
      });
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-overline text-text-tertiary">Filtros YouTrack:</span>
          {YOUTRACK_FILTER_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => onApplyQueryFilter(searchQuery === preset ? '' : preset)}
              className={`cursor-pointer rounded-[8px] border px-2.5 py-1 text-mono-sm transition-colors ${
                searchQuery === preset
                  ? 'border-primary-fill bg-primary-subtle text-primary-subtle-text'
                  : 'border-border-default bg-bg-surface text-text-secondary hover:bg-bg-hover'
              }`}
            >
              {preset}
            </button>
          ))}
        </div>
        <span className="text-label-sm text-text-secondary">{issues.length} resultado(s)</span>
      </div>

      {project.canEdit && selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-primary-fill/40 bg-primary-subtle/40 p-3">
          <span className="text-label-sm text-primary-subtle-text">
            {selectedIds.length} selecionada(s)
          </span>
          <div className="min-w-[260px] flex-1">
            <TextField
              leadingIcon={<Terminal size={16} />}
              value={batchCommand}
              onChange={(e) => setBatchCommand(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleRunBatchCommand();
                }
              }}
              placeholder="Comando: status in_review priority high assign me +label sprint1"
            />
          </div>
          <Button
            size="sm"
            variant="primary"
            disabled={executing || !batchCommand.trim()}
            onClick={() => void handleRunBatchCommand()}
          >
            {executing ? 'Aplicando...' : 'Executar comando'}
          </Button>
        </div>
      )}

      <div className="overflow-x-auto rounded-[14px] border border-border-default bg-bg-surface shadow-e1">
        <table className="w-full border-collapse text-left">
          <thead className="border-b border-border-subtle bg-bg-sunken text-overline text-text-tertiary">
            <tr>
              {project.canEdit && (
                <th className="w-10 px-3 py-2.5">
                  <input
                    type="checkbox"
                    aria-label="Selecionar todas as issues"
                    checked={issues.length > 0 && selectedIds.length === issues.length}
                    onChange={toggleAll}
                  />
                </th>
              )}
              <th className="px-3 py-2.5">Chave</th>
              <th className="px-3 py-2.5">Título</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Prioridade</th>
              <th className="px-3 py-2.5">Pontos</th>
              <th className="px-3 py-2.5">Responsável</th>
              <th className="px-3 py-2.5 text-right">Atualizada</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle text-body-sm">
            {issues.length === 0 ? (
              <tr>
                <td
                  colSpan={project.canEdit ? 8 : 7}
                  className="px-4 py-8 text-center text-text-tertiary"
                >
                  Nenhuma issue encontrada com os filtros atuais.
                </td>
              </tr>
            ) : (
              issues.map((issue) => (
                <tr key={issue.id} className="hover:bg-bg-hover/40">
                  {project.canEdit && (
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Selecionar ${issue.issueKey}`}
                        checked={selectedIds.includes(issue.id)}
                        onChange={() => toggleSelect(issue.id)}
                      />
                    </td>
                  )}
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => onOpenIssue(issue.id)}
                      className="inline-flex cursor-pointer items-center gap-1.5 text-mono-sm font-medium text-text-link hover:underline"
                    >
                      <IssueTypeIcon type={issue.type} size={14} />
                      <span>{issue.issueKey}</span>
                    </button>
                  </td>
                  <td className="max-w-[380px] px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => onOpenIssue(issue.id)}
                      className="block w-full cursor-pointer truncate text-left font-medium text-text-primary hover:text-text-link"
                    >
                      {issue.title}
                    </button>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <StatusChip status={issue.status} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span className="inline-flex items-center gap-1.5 text-text-secondary">
                      <IssuePriorityIcon priority={issue.priority} size={14} />
                      <span>{issue.priority}</span>
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-mono-sm text-text-secondary">
                    {issue.storyPoints ?? '—'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {issue.assignee ? (
                      <span className="inline-flex items-center gap-2">
                        <Avatar name={issue.assignee.name} size="sm" />
                        <span className="text-text-primary">{issue.assignee.name}</span>
                      </span>
                    ) : (
                      <span className="text-text-tertiary">Não atribuído</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right text-text-tertiary">
                    {formatDateTime(issue.updatedAt)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
