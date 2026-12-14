import { useEffect, useState } from 'react';
import { ArrowsClockwise, CheckCircle, LockSimple, Trash, Warning } from '@phosphor-icons/react';
import { ApiError, apiFetch } from './api';
import { Button, ModalDialog, SelectField, Switch, TextField } from './UiPrimitives';
import type { CalendarItem, ExternalCalendarProvider } from './types';

interface CalendarManageModalProps {
  calendar: CalendarItem | null;
  canDelete: boolean;
  onClose: () => void;
  onUpdated: (message: string) => Promise<void>;
  onSync: (cal: CalendarItem) => Promise<void>;
  syncing: boolean;
}

const CALENDAR_TONE_OPTIONS: ReadonlyArray<{
  value: CalendarItem['tone'];
  label: string;
  colorDot: string;
}> = [
  { value: 'secondary', label: 'Azul trabalho', colorDot: '#0B5BDB' },
  { value: 'primary', label: 'Violeta pessoal', colorDot: '#5B33E6' },
  { value: 'accent', label: 'Azul foco', colorDot: '#0476CB' },
  { value: 'success', label: 'Verde feriados', colorDot: '#0D6640' },
  { value: 'warning', label: 'Âmbar datas', colorDot: '#8A4C00' },
];

const EXTERNAL_PROVIDER_OPTIONS: ReadonlyArray<{
  value: ExternalCalendarProvider;
  label: string;
}> = [
  { value: 'google', label: 'Google Calendar' },
  { value: 'apple', label: 'Apple iCloud' },
  { value: 'samsung', label: 'Samsung Calendar' },
  { value: 'outlook', label: 'Outlook' },
  { value: 'other', label: 'Outro provedor (.ics)' },
];

export function CalendarManageModal({
  calendar,
  canDelete,
  onClose,
  onUpdated,
  onSync,
  syncing,
}: CalendarManageModalProps) {
  const [name, setName] = useState('');
  const [tone, setTone] = useState<CalendarItem['tone']>('secondary');
  const [provider, setProvider] = useState<ExternalCalendarProvider>('other');
  const [syncEnabled, setSyncEnabled] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!calendar) return;
    queueMicrotask(() => {
      setName(calendar.name);
      setTone(calendar.tone);
      setProvider(calendar.provider && calendar.provider !== 'local' ? calendar.provider : 'other');
      setSyncEnabled(Boolean(calendar.syncEnabled));
      setConfirmDelete(false);
      setErrorMessage(null);
    });
  }, [calendar]);

  if (!calendar) {
    return null;
  }

  const isUrlSubscribed = calendar.sourceType === 'ics_url';
  const isExternal = calendar.sourceType !== undefined && calendar.sourceType !== 'local';

  const handleSave = async () => {
    if (!name.trim()) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      await apiFetch(`/api/v1/calendar/calendars/${calendar.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          tone,
          ...(isUrlSubscribed ? { syncEnabled } : {}),
          ...(isExternal ? { provider } : {}),
        }),
      });
      await onUpdated('Configurações da agenda salvas.');
      onClose();
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof ApiError ? error.message : 'Falha ao salvar alterações da agenda.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setSaving(true);
    setErrorMessage(null);
    try {
      await apiFetch(`/api/v1/calendar/calendars/${calendar.id}`, {
        method: 'DELETE',
      });
      await onUpdated(`Agenda "${calendar.name}" removida.`);
      onClose();
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof ApiError ? error.message : 'Não foi possível excluir a agenda.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalDialog
      open={Boolean(calendar)}
      onClose={onClose}
      title={`Gerenciar agenda: ${calendar.name}`}
      widthClass="max-w-[500px]"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField
            label="Nome da agenda"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <SelectField
            label="Cor"
            value={tone}
            options={CALENDAR_TONE_OPTIONS}
            onChange={setTone}
          />
        </div>

        {isExternal && (
          <SelectField
            label="Provedor"
            value={provider}
            options={EXTERNAL_PROVIDER_OPTIONS}
            onChange={setProvider}
          />
        )}

        {isUrlSubscribed && (
          <div className="space-y-3 rounded-[10px] border border-border-subtle bg-bg-sunken p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-label-sm text-text-primary">Assinatura iCalendar</p>
                <p className="truncate text-[12px] text-text-tertiary">
                  {calendar.sourceUrlMasked ?? 'https://•••'}
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={syncing}
                onClick={() => void onSync(calendar)}
              >
                <ArrowsClockwise
                  size={14}
                  weight="bold"
                  className={syncing ? 'animate-spin' : ''}
                />
                <span>{syncing ? 'Sincronizando...' : 'Sincronizar'}</span>
              </Button>
            </div>

            <div className="flex items-center justify-between border-t border-border-subtle pt-2.5">
              <div>
                <p className="text-label-sm text-text-primary">Sincronização automática</p>
                <p className="text-[12px] text-text-secondary">
                  {calendar.lastSyncedAt
                    ? `Último sync: ${new Date(calendar.lastSyncedAt).toLocaleString('pt-BR')}`
                    : 'Ainda não sincronizada'}
                </p>
              </div>
              <Switch
                label="Sincronização automática"
                checked={syncEnabled}
                onChange={setSyncEnabled}
              />
            </div>

            {calendar.lastSyncStatus === 'ok' && (
              <p className="flex items-center gap-1.5 text-[12px] text-success-fg">
                <CheckCircle size={14} weight="fill" />
                <span>Sincronizada com sucesso ({calendar.eventCount ?? 0} eventos).</span>
              </p>
            )}

            {calendar.lastSyncStatus === 'error' && calendar.lastSyncError && (
              <p className="flex items-start gap-1.5 rounded-[8px] bg-danger-bg px-2.5 py-2 text-[12px] text-danger-fg">
                <Warning size={14} weight="bold" className="mt-0.5 shrink-0" />
                <span>{calendar.lastSyncError}</span>
              </p>
            )}

            {calendar.isReadOnly && (
              <p className="flex items-center gap-1.5 text-[12px] text-text-tertiary">
                <LockSimple size={13} />
                <span>Eventos desta assinatura são somente leitura no InovaMail.</span>
              </p>
            )}
          </div>
        )}

        {errorMessage && (
          <div className="flex items-start gap-2 rounded-[10px] border border-danger-fg/30 bg-danger-bg px-3 py-2 text-body-sm text-danger-fg">
            <Warning size={15} weight="bold" className="mt-0.5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
          {canDelete ? (
            confirmDelete ? (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="danger"
                  disabled={saving}
                  onClick={() => void handleDelete()}
                >
                  Confirmar exclusão
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
                  Cancelar
                </Button>
              </div>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                className="text-danger-fg hover:bg-danger-bg"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash size={15} />
                <span>Excluir agenda</span>
              </Button>
            )
          ) : (
            <span className="text-[12px] text-text-tertiary">Agenda principal obrigatória</span>
          )}

          <div className="flex items-center gap-2">
            <Button variant="ghost" disabled={saving} onClick={onClose}>
              Fechar
            </Button>
            <Button
              variant="primary"
              disabled={saving || !name.trim()}
              onClick={() => void handleSave()}
            >
              Salvar
            </Button>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
