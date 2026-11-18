import { useCallback, useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  CalendarBlank,
  Database,
  EnvelopeSimple,
  HardDrives,
  ShieldCheck,
  Tray,
  Users,
} from '@phosphor-icons/react';
import { apiFetch } from './api';
import { formatBytes } from './theme';
import { Button, LabelChip } from './UiPrimitives';
import type { OverviewResponse, ToastInput } from './types';

interface OverviewPanelProps {
  onShowToast: (toast: ToastInput) => void;
}

export function OverviewPanel({ onShowToast }: OverviewPanelProps) {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(
    async (notifySuccess = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch<OverviewResponse>('/api/v1/overview');
        setData(res);
        if (notifySuccess) {
          onShowToast({ text: 'Métricas atualizadas.' });
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Falha ao carregar métricas.');
      } finally {
        setLoading(false);
      }
    },
    [onShowToast],
  );

  useEffect(() => {
    queueMicrotask(() => {
      void loadOverview(false);
    });
  }, [loadOverview]);

  if (loading && !data) {
    return (
      <div className="rounded-[14px] border border-border-default bg-bg-surface p-8 text-center text-body-md text-text-secondary">
        Carregando métricas do domínio...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-[14px] border border-danger-fg/40 bg-danger-bg p-6 space-y-3">
        <p className="text-body-md text-danger-fg">{error}</p>
        <Button variant="secondary" size="sm" onClick={() => void loadOverview(false)}>
          Tentar novamente
        </Button>
      </div>
    );
  }

  if (!data) return null;

  const totalStorage = Math.max(data.storage.totalBytes, 1);
  const mailPct = Math.round((data.storage.d1MailBodyBytes / totalStorage) * 100);
  const attachPct = Math.round((data.storage.r2AttachmentBytes / totalStorage) * 100);
  const drivePct = Math.max(0, 100 - mailPct - attachPct);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-body-sm text-text-secondary">
          Resumo de contas, segurança, caixas e armazenamento compartilhado no D1 e R2.
        </p>
        <Button
          size="sm"
          variant="secondary"
          disabled={loading}
          onClick={() => void loadOverview(true)}
        >
          <ArrowsClockwise size={15} />
          <span>Atualizar</span>
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-label-sm text-text-secondary">Contas</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-primary-subtle text-primary-subtle-text">
              <Users size={18} />
            </span>
          </div>
          <p className="text-heading-xl text-text-primary">{data.accounts.total}</p>
          <div className="flex flex-wrap gap-1.5">
            <LabelChip name={`${data.accounts.active} ativas`} tone="success" />
            <LabelChip name={`${data.accounts.pending} pendentes`} tone="warning" />
            <LabelChip name={`${data.accounts.admins} admins`} tone="primary" />
          </div>
        </div>

        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-label-sm text-text-secondary">Segurança e SSO</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-secondary-subtle text-secondary-subtle-text">
              <ShieldCheck size={18} />
            </span>
          </div>
          <p className="text-heading-xl text-text-primary">{data.security.activeSessions}</p>
          <p className="text-body-sm text-text-secondary">
            Sessões SSO ativas · {data.security.totalPasskeys} passkeys ·{' '}
            {data.security.oidcClients} clientes OIDC
          </p>
        </div>

        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-label-sm text-text-secondary">Caixas de e-mail</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-accent-subtle text-accent-subtle-text">
              <Tray size={18} />
            </span>
          </div>
          <p className="text-heading-xl text-text-primary">
            {data.mailboxes.personal + data.mailboxes.shared}
          </p>
          <p className="text-body-sm text-text-secondary">
            {data.mailboxes.personal} pessoais · {data.mailboxes.shared} compartilhadas
          </p>
        </div>

        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-label-sm text-text-secondary">Tráfego (30 dias)</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-success-bg text-success-fg">
              <EnvelopeSimple size={18} />
            </span>
          </div>
          <p className="text-heading-xl text-text-primary">{data.traffic.messagesLast30Days}</p>
          <p className="text-body-sm text-text-secondary">
            {data.traffic.messagesLast7Days} nos últimos 7 dias · {data.traffic.sentLast30Days}{' '}
            enviados
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <HardDrives size={20} className="text-primary-fill" />
              <div>
                <h2 className="text-heading-sm text-text-primary">Uso de armazenamento</h2>
                <p className="text-body-sm text-text-secondary">
                  Total consolidado no D1 e bucket R2
                </p>
              </div>
            </div>
            <span className="text-heading-md text-text-primary">
              {formatBytes(data.storage.totalBytes)}
            </span>
          </div>

          <div className="flex h-3 w-full overflow-hidden rounded-full bg-bg-sunken">
            {data.storage.totalBytes > 0 && (
              <>
                <div
                  className="bg-primary-fill"
                  style={{ width: `${mailPct}%` }}
                  title={`D1 E-mails: ${formatBytes(data.storage.d1MailBodyBytes)}`}
                />
                <div
                  className="bg-secondary-fill"
                  style={{ width: `${attachPct}%` }}
                  title={`R2 Anexos: ${formatBytes(data.storage.r2AttachmentBytes)}`}
                />
                <div
                  className="bg-accent-fill"
                  style={{ width: `${drivePct}%` }}
                  title={`R2 Drive: ${formatBytes(data.storage.r2DriveBytes)}`}
                />
              </>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3">
              <div className="flex items-center gap-2 text-label-sm text-text-secondary">
                <span className="h-2.5 w-2.5 rounded-full bg-primary-fill" />
                <span>D1 Corpo de e-mails</span>
              </div>
              <p className="mt-1 text-heading-sm text-text-primary">
                {formatBytes(data.storage.d1MailBodyBytes)}
              </p>
            </div>
            <div className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3">
              <div className="flex items-center gap-2 text-label-sm text-text-secondary">
                <span className="h-2.5 w-2.5 rounded-full bg-secondary-fill" />
                <span>R2 Anexos</span>
              </div>
              <p className="mt-1 text-heading-sm text-text-primary">
                {formatBytes(data.storage.r2AttachmentBytes)}
              </p>
            </div>
            <div className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3">
              <div className="flex items-center gap-2 text-label-sm text-text-secondary">
                <span className="h-2.5 w-2.5 rounded-full bg-accent-fill" />
                <span>R2 Drive</span>
              </div>
              <p className="mt-1 text-heading-sm text-text-primary">
                {formatBytes(data.storage.r2DriveBytes)}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
          <div className="flex items-center gap-2.5">
            <CalendarBlank size={20} className="text-secondary-fill" />
            <div>
              <h2 className="text-heading-sm text-text-primary">Volume histórico</h2>
              <p className="text-body-sm text-text-secondary">Mensagens e agenda no D1</p>
            </div>
          </div>

          <dl className="space-y-3">
            <div className="flex items-center justify-between border-b border-border-subtle pb-2">
              <dt className="text-body-sm text-text-secondary">Total de mensagens</dt>
              <dd className="text-label-md text-text-primary">{data.traffic.totalMessages}</dd>
            </div>
            <div className="flex items-center justify-between border-b border-border-subtle pb-2">
              <dt className="text-body-sm text-text-secondary">Enviadas (7 dias)</dt>
              <dd className="text-label-md text-text-primary">{data.traffic.sentLast7Days}</dd>
            </div>
            <div className="flex items-center justify-between border-b border-border-subtle pb-2">
              <dt className="text-body-sm text-text-secondary">Total de eventos</dt>
              <dd className="text-label-md text-text-primary">{data.traffic.totalEvents}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-body-sm text-text-secondary">Eventos (30 dias)</dt>
              <dd className="text-label-md text-text-primary">{data.traffic.eventsLast30Days}</dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <div className="flex items-center gap-2.5">
          <Database size={20} className="text-primary-fill" />
          <div>
            <h2 className="text-heading-sm text-text-primary">Consumo por conta</h2>
            <p className="text-body-sm text-text-secondary">
              Uso acumulado de caixas pessoais e Drive por usuário
            </p>
          </div>
        </div>

        {data.storage.byUser.length === 0 ? (
          <p className="text-body-sm text-text-tertiary">Nenhuma conta cadastrada.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-border-subtle text-overline text-text-tertiary">
                  <th className="py-2 pr-4">Usuário</th>
                  <th className="py-2 pr-4">E-mails (D1)</th>
                  <th className="py-2 pr-4">Anexos (R2)</th>
                  <th className="py-2 pr-4">Drive (R2)</th>
                  <th className="py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle text-body-sm">
                {data.storage.byUser.map((item) => (
                  <tr key={item.userId}>
                    <td className="py-2.5 pr-4">
                      <p className="text-label-md text-text-primary">{item.name}</p>
                      <p className="text-mono-sm text-text-tertiary">{item.email}</p>
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary">
                      {formatBytes(item.mailBodyBytes)}
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary">
                      {formatBytes(item.attachmentBytes)}
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary">
                      {formatBytes(item.driveBytes)}
                    </td>
                    <td className="py-2.5 text-right font-medium text-text-primary">
                      {formatBytes(item.totalBytes)}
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
