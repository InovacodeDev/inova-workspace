import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ClipboardText, Funnel, MagnifyingGlass } from '@phosphor-icons/react';
import { apiFetch } from './api';
import { formatDateTime } from './theme';
import { Button, LabelChip, SelectField, TextField } from './UiPrimitives';
import type { AuditLogItem, AuditLogsResponse, AuditStatus, ToastInput } from './types';

export interface AuditFilterValues {
  action: string;
  actor: string;
  target: string;
  status: StatusFilter;
}

interface AuditLogsPanelProps {
  initialFilters?: AuditFilterValues;
  externalFilters?: AuditFilterValues & { syncVersion: number };
  onFiltersChange?: (filters: AuditFilterValues) => void;
  onShowToast: (toast: ToastInput) => void;
}

type StatusFilter = 'all' | AuditStatus;

const EMPTY_FILTERS: AuditFilterValues = {
  action: '',
  actor: '',
  target: '',
  status: 'all',
};

const STATUS_OPTIONS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'Todos os status' },
  { value: 'success', label: 'Sucesso' },
  { value: 'failure', label: 'Falha' },
];

function buildAuditQuery(options: { filters: AuditFilterValues; before: string | null }): string {
  const params = new URLSearchParams();
  params.set('limit', '50');
  if (options.filters.action.trim()) {
    params.set('action', options.filters.action.trim());
  }
  if (options.filters.actor.trim()) {
    params.set('actor', options.filters.actor.trim());
  }
  if (options.filters.target.trim()) {
    params.set('target', options.filters.target.trim());
  }
  if (options.filters.status !== 'all') {
    params.set('status', options.filters.status);
  }
  if (options.before) {
    params.set('before', options.before);
  }
  return params.toString();
}

export function AuditLogsPanel({
  initialFilters = EMPTY_FILTERS,
  externalFilters,
  onFiltersChange,
  onShowToast,
}: AuditLogsPanelProps) {
  const [draftFilters, setDraftFilters] = useState<AuditFilterValues>(initialFilters);
  const [appliedFilters, setAppliedFilters] = useState<AuditFilterValues>(initialFilters);
  const initialFiltersRef = useRef(initialFilters);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const fetchLogs = useCallback(
    async (options: { filters: AuditFilterValues; before: string | null; append: boolean }) => {
      if (options.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      try {
        const query = buildAuditQuery({ filters: options.filters, before: options.before });
        const res = await apiFetch<AuditLogsResponse>(`/api/v1/audit-logs?${query}`);
        setLogs((prev) => (options.append ? [...prev, ...res.logs] : res.logs));
        setNextBefore(res.nextBefore);
      } catch (err: unknown) {
        onShowToast({
          text: err instanceof Error ? err.message : 'Erro ao carregar auditoria.',
          tone: 'error',
        });
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [onShowToast],
  );

  useEffect(() => {
    queueMicrotask(() => {
      void fetchLogs({ filters: initialFiltersRef.current, before: null, append: false });
    });
  }, [fetchLogs]);

  useEffect(() => {
    if (!externalFilters || externalFilters.syncVersion === 0) return;
    const next: AuditFilterValues = {
      action: externalFilters.action,
      actor: externalFilters.actor,
      target: externalFilters.target,
      status: externalFilters.status,
    };
    queueMicrotask(() => {
      setDraftFilters(next);
      setAppliedFilters(next);
      void fetchLogs({ filters: next, before: null, append: false });
    });
  }, [externalFilters, fetchLogs]);

  const handleApplyFilters = (event: FormEvent) => {
    event.preventDefault();
    setAppliedFilters(draftFilters);
    onFiltersChange?.(draftFilters);
    void fetchLogs({ filters: draftFilters, before: null, append: false });
  };

  const handleClearFilters = () => {
    setDraftFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    onFiltersChange?.(EMPTY_FILTERS);
    void fetchLogs({ filters: EMPTY_FILTERS, before: null, append: false });
  };

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleApplyFilters}
        className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <ClipboardText size={20} className="text-primary-fill" />
          <div>
            <h2 className="text-heading-sm text-text-primary">Registros de auditoria</h2>
            <p className="text-body-sm text-text-secondary">
              Consulte eventos de acesso, alterações administrativas, SSO e segurança.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <TextField
            label="Ação"
            leadingIcon={<MagnifyingGlass size={15} />}
            value={draftFilters.action}
            onChange={(event) =>
              setDraftFilters((prev) => ({ ...prev, action: event.target.value }))
            }
            placeholder="Ex.: account.create"
          />
          <TextField
            label="Ator (e-mail ou ID)"
            value={draftFilters.actor}
            onChange={(event) =>
              setDraftFilters((prev) => ({ ...prev, actor: event.target.value }))
            }
            placeholder="admin@inovacode.dev"
          />
          <TextField
            label="Alvo (ID)"
            value={draftFilters.target}
            onChange={(event) =>
              setDraftFilters((prev) => ({ ...prev, target: event.target.value }))
            }
            placeholder="ID do recurso"
          />
          <SelectField
            label="Status"
            value={draftFilters.status}
            options={STATUS_OPTIONS}
            onChange={(status) => setDraftFilters((prev) => ({ ...prev, status }))}
          />
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={handleClearFilters}>
            Limpar
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={loading}>
            <Funnel size={14} />
            <span>Filtrar</span>
          </Button>
        </div>
      </form>

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        {loading && logs.length === 0 ? (
          <p className="py-4 text-body-sm text-text-secondary">Carregando registros...</p>
        ) : logs.length === 0 ? (
          <p className="py-4 text-body-sm text-text-tertiary">
            Nenhum evento encontrado para os filtros aplicados.
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {logs.map((entry) => {
              const isExpanded = expandedId === entry.id;
              return (
                <li key={entry.id} className="py-3 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <LabelChip
                          name={entry.status === 'success' ? 'Sucesso' : 'Falha'}
                          tone={entry.status === 'success' ? 'success' : 'danger'}
                        />
                        <span className="rounded-[6px] bg-bg-sunken px-2 py-0.5 text-mono-sm font-medium text-text-primary">
                          {entry.action}
                        </span>
                        <span className="text-body-sm text-text-tertiary">
                          {formatDateTime(entry.createdAt)}
                        </span>
                      </div>

                      <p className="text-body-sm text-text-secondary">
                        Ator:{' '}
                        <strong className="font-medium text-text-primary">
                          {entry.actorEmail ?? entry.actorUserId ?? 'Sistema'}
                        </strong>
                        {entry.targetType || entry.targetId
                          ? ` · Alvo: ${entry.targetType ?? ''} ${entry.targetId ?? ''}`
                          : ''}
                        {entry.ipAddress ? ` · IP: ${entry.ipAddress}` : ''}
                      </p>
                    </div>

                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                    >
                      {isExpanded ? 'Ocultar metadados' : 'Ver metadados'}
                    </Button>
                  </div>

                  {isExpanded && (
                    <div className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3 space-y-2">
                      {entry.userAgent && (
                        <p className="break-all text-body-sm text-text-secondary">
                          User-Agent: {entry.userAgent}
                        </p>
                      )}
                      <pre className="overflow-x-auto text-mono-sm text-text-primary">
                        {JSON.stringify(entry.metadata, null, 2)}
                      </pre>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {nextBefore && (
          <div className="flex justify-center pt-2">
            <Button
              variant="secondary"
              disabled={loadingMore}
              onClick={() =>
                void fetchLogs({ filters: appliedFilters, before: nextBefore, append: true })
              }
            >
              {loadingMore ? 'Carregando...' : 'Carregar mais'}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
