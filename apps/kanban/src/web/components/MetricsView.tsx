import { useCallback, useEffect, useState } from 'react';
import { ArrowsClockwise, ChartBar } from '@phosphor-icons/react';
import { apiFetch } from './api';
import { PRIORITY_META, STATUS_META, TYPE_META } from './IssueBadges';
import { Button } from './UiPrimitives';
import type {
  IssuePriority,
  IssueStatus,
  IssueType,
  KanbanMetricsResponse,
  KanbanProjectItem,
} from './types';

interface MetricsViewProps {
  project: KanbanProjectItem;
  pollTick?: number;
}

export function MetricsView({ project, pollTick = 0 }: MetricsViewProps) {
  const [data, setData] = useState<KanbanMetricsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const loadMetrics = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) {
        setLoading(true);
      }
      try {
        const res = await apiFetch<KanbanMetricsResponse>(`/api/v1/projects/${project.id}/metrics`);
        setData(res);
      } catch {
        if (!silent) {
          setData(null);
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [project.id],
  );

  useEffect(() => {
    queueMicrotask(() => {
      void loadMetrics();
    });
  }, [loadMetrics]);

  useEffect(() => {
    if (pollTick === 0) return;
    void loadMetrics({ silent: true });
  }, [loadMetrics, pollTick]);

  if (loading && !data) {
    return (
      <div className="rounded-[14px] border border-border-default bg-bg-surface p-8 text-center text-body-md text-text-secondary">
        Carregando métricas do projeto...
      </div>
    );
  }

  if (!data) return null;

  const total = Math.max(data.totals.issues, 1);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ChartBar size={22} className="text-primary-fill" />
          <div>
            <h2 className="text-heading-lg text-text-primary">Relatórios ágeis — {project.key}</h2>
            <p className="text-body-sm text-text-secondary">
              Distribuição de issues, velocidade da sprint ativa e carga por colaborador.
            </p>
          </div>
        </div>
        <Button size="sm" variant="secondary" disabled={loading} onClick={() => void loadMetrics()}>
          <ArrowsClockwise size={15} />
          <span>Atualizar</span>
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-1">
          <p className="text-label-sm text-text-secondary">Total de issues</p>
          <p className="text-heading-xl text-text-primary">{data.totals.issues}</p>
        </div>
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-1">
          <p className="text-label-sm text-text-secondary">Issues abertas</p>
          <p className="text-heading-xl text-text-primary">{data.totals.openIssues}</p>
        </div>
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-1">
          <p className="text-label-sm text-text-secondary">Issues concluídas</p>
          <p className="text-heading-xl text-success-fg">{data.totals.doneIssues}</p>
        </div>
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-1">
          <p className="text-label-sm text-text-secondary">Story points concluídos</p>
          <p className="text-heading-xl text-text-primary">
            {data.totals.donePoints}/{data.totals.totalPoints}
          </p>
        </div>
      </div>

      {data.activeSprint && (
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-heading-sm text-text-primary">
              Progresso da {data.activeSprint.name}
            </h3>
            <span className="text-label-sm text-text-secondary">
              {data.activeSprint.doneIssues}/{data.activeSprint.totalIssues} issues ·{' '}
              {data.activeSprint.donePoints}/{data.activeSprint.totalPoints} pts
            </span>
          </div>
          <div className="h-3 w-full overflow-hidden rounded-full bg-bg-sunken">
            <div
              className="h-full bg-primary-fill transition-all"
              style={{
                width: `${
                  data.activeSprint.totalPoints > 0
                    ? Math.round(
                        (data.activeSprint.donePoints / data.activeSprint.totalPoints) * 100,
                      )
                    : data.activeSprint.totalIssues > 0
                      ? Math.round(
                          (data.activeSprint.doneIssues / data.activeSprint.totalIssues) * 100,
                        )
                      : 0
                }%`,
              }}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-3">
          <h3 className="text-heading-sm text-text-primary">Por status</h3>
          <div className="space-y-2.5">
            {(Object.keys(STATUS_META) as IssueStatus[]).map((key) => {
              const count = data.byStatus[key];
              const pct = Math.round((count / total) * 100);
              return (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between text-body-sm">
                    <span className="text-text-secondary">{STATUS_META[key].label}</span>
                    <span className="font-medium text-text-primary">{count}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-bg-sunken">
                    <div className="h-full bg-primary-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-3">
          <h3 className="text-heading-sm text-text-primary">Por prioridade</h3>
          <div className="space-y-2.5">
            {(Object.keys(PRIORITY_META) as IssuePriority[]).map((key) => {
              const count = data.byPriority[key];
              const pct = Math.round((count / total) * 100);
              return (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between text-body-sm">
                    <span className="text-text-secondary">{PRIORITY_META[key].label}</span>
                    <span className="font-medium text-text-primary">{count}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-bg-sunken">
                    <div className="h-full bg-secondary-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-3">
          <h3 className="text-heading-sm text-text-primary">Por tipo</h3>
          <div className="space-y-2.5">
            {(Object.keys(TYPE_META) as IssueType[]).map((key) => {
              const count = data.byType[key];
              const pct = Math.round((count / total) * 100);
              return (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between text-body-sm">
                    <span className="text-text-secondary">{TYPE_META[key].label}</span>
                    <span className="font-medium text-text-primary">{count}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-bg-sunken">
                    <div className="h-full bg-accent-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-3">
        <h3 className="text-heading-sm text-text-primary">Carga por responsável</h3>
        {data.workload.length === 0 ? (
          <p className="text-body-sm text-text-tertiary">Nenhuma issue registrada.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-border-subtle text-overline text-text-tertiary">
                  <th className="py-2 pr-4">Colaborador</th>
                  <th className="py-2 pr-4">Abertas</th>
                  <th className="py-2 pr-4">Concluídas</th>
                  <th className="py-2 text-right">Story Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle text-body-sm">
                {data.workload.map((row) => (
                  <tr key={row.userId}>
                    <td className="py-2.5 pr-4">
                      <p className="font-medium text-text-primary">{row.name}</p>
                      {row.email && <p className="text-mono-sm text-text-tertiary">{row.email}</p>}
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary">{row.openCount}</td>
                    <td className="py-2.5 pr-4 text-success-fg">{row.doneCount}</td>
                    <td className="py-2.5 text-right font-medium text-text-primary">
                      {row.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
