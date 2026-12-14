import { useRef, useState } from 'react';
import {
  CalendarCheck,
  CloudArrowDown,
  FileArrowUp,
  Globe,
  Info,
  LinkSimple,
  Repeat,
  Warning,
} from '@phosphor-icons/react';
import { ApiError, apiFetch } from './api';
import {
  Button,
  ModalDialog,
  SegmentedControl,
  SelectField,
  Switch,
  TextAreaField,
  TextField,
} from './UiPrimitives';
import type { CalendarImportPreview, CalendarItem, ExternalCalendarProvider } from './types';

type ImportMode = 'url' | 'ics';
type IcsDestination = 'new' | 'existing';

interface CalendarImportModalProps {
  open: boolean;
  onClose: () => void;
  writableCalendars: CalendarItem[];
  onImported: (result: { calendarName: string; created: number; updated: number }) => Promise<void>;
}

const IMPORT_MODE_OPTIONS: ReadonlyArray<{ value: ImportMode; label: string }> = [
  { value: 'url', label: 'Link iCal / Webcal (Sync)' },
  { value: 'ics', label: 'Arquivo .ics' },
];

const PROVIDER_OPTIONS: ReadonlyArray<{
  id: ExternalCalendarProvider;
  label: string;
  urlGuide: string[];
  fileGuide: string[];
}> = [
  {
    id: 'google',
    label: 'Google',
    urlGuide: [
      'Abra o Google Agenda na web e passe o mouse na agenda específica desejada.',
      'Clique em Configurações e compartilhamento → Integrar agenda.',
      'Copie o "Endereço secreto no formato iCal" (.ics) e cole abaixo.',
    ],
    fileGuide: [
      'Abra o Google Agenda → Configurações → Importar e exportar → Exportar.',
      'Extraia o arquivo .zip e selecione o arquivo .ics da agenda específica.',
    ],
  },
  {
    id: 'apple',
    label: 'Apple iCloud',
    urlGuide: [
      'No iPhone, Mac ou iCloud.com, abra a lista de agendas e toque no ícone (i) da agenda específica.',
      'Ative "Calendário Público" e clique em "Copiar Link" (webcal://...).',
      'Cole o link abaixo para sincronizar somente esta agenda.',
    ],
    fileGuide: [
      'No app Calendário do Mac, selecione a agenda específica na barra lateral.',
      'Clique em Arquivo → Exportar → Exportar… para salvar o arquivo .ics.',
    ],
  },
  {
    id: 'samsung',
    label: 'Samsung',
    urlGuide: [
      'Para agendas Samsung sincronizadas com Outlook, Google ou CalDAV, copie o link iCal/webcal da agenda.',
      'Para agendas locais do aparelho, use a aba "Arquivo .ics".',
    ],
    fileGuide: [
      'No Samsung Calendar, abra os eventos ou a agenda específica e exporte/compartilhe como arquivo .ics.',
      'Envie o arquivo .ics abaixo para criar uma agenda dedicada no InovaMail.',
    ],
  },
  {
    id: 'outlook',
    label: 'Outlook',
    urlGuide: [
      'No Outlook Web, acesse Configurações → Calendário → Calendários compartilhados.',
      'Em "Publicar um calendário", selecione a agenda específica e copie o link ICS.',
    ],
    fileGuide: ['Exporte o calendário do Outlook em formato .ics e selecione o arquivo abaixo.'],
  },
  {
    id: 'other',
    label: 'Outro provedor',
    urlGuide: [
      'Qualquer provedor compatível com RFC 5545 (Nextcloud, Proton, Fastmail, Yahoo, etc.).',
      'Cole um link https:// ou webcal:// público ou secreto em formato iCalendar (.ics).',
    ],
    fileGuide: [
      'Selecione qualquer arquivo .ics ou .ical padrão RFC 5545 ou cole o conteúdo abaixo.',
    ],
  },
];

const CALENDAR_TONE_OPTIONS: ReadonlyArray<{
  value: CalendarItem['tone'];
  label: string;
  colorDot: string;
}> = [
  { value: 'primary', label: 'Violeta pessoal', colorDot: '#5B33E6' },
  { value: 'accent', label: 'Azul foco', colorDot: '#0476CB' },
  { value: 'secondary', label: 'Azul trabalho', colorDot: '#0B5BDB' },
  { value: 'success', label: 'Verde feriados', colorDot: '#0D6640' },
  { value: 'warning', label: 'Âmbar datas', colorDot: '#8A4C00' },
];

export function CalendarImportModal({
  open,
  onClose,
  writableCalendars,
  onImported,
}: CalendarImportModalProps) {
  const [mode, setMode] = useState<ImportMode>('url');
  const [provider, setProvider] = useState<ExternalCalendarProvider>('google');
  const [url, setUrl] = useState('');
  const [icsContent, setIcsContent] = useState('');
  const [fileName, setFileName] = useState('');
  const [destination, setDestination] = useState<IcsDestination>('new');
  const [targetCalendarId, setTargetCalendarId] = useState('');
  const [calendarName, setCalendarName] = useState('');
  const [tone, setTone] = useState<CalendarItem['tone']>('primary');
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [preview, setPreview] = useState<CalendarImportPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedGuide =
    PROVIDER_OPTIONS.find((item) => item.id === provider) ?? PROVIDER_OPTIONS[0];

  const resetForm = () => {
    setUrl('');
    setIcsContent('');
    setFileName('');
    setDestination('new');
    setTargetCalendarId('');
    setCalendarName('');
    setPreview(null);
    setErrorMessage(null);
  };

  const handleClose = () => {
    if (submitting || loadingPreview) return;
    resetForm();
    onClose();
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setErrorMessage(null);
    setPreview(null);
    if (file.size > 5 * 1024 * 1024) {
      setErrorMessage('O arquivo excede o limite máximo de 5 MB.');
      return;
    }
    const text = await file.text();
    setFileName(file.name);
    setIcsContent(text);
    if (!calendarName.trim()) {
      const cleaned = file.name
        .replace(/\.[^.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .trim();
      if (cleaned) {
        setCalendarName(cleaned.slice(0, 60));
      }
    }
  };

  const handlePreview = async () => {
    setErrorMessage(null);
    setLoadingPreview(true);
    try {
      const payload =
        mode === 'url'
          ? { mode: 'url' as const, url: url.trim() }
          : { mode: 'ics' as const, icsContent, fileName: fileName || undefined };

      const result = await apiFetch<CalendarImportPreview>('/api/v1/calendar/import/preview', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setPreview(result);
      setProvider(result.detectedProvider);
      if (!calendarName.trim() && result.suggestedName) {
        setCalendarName(result.suggestedName);
      }
    } catch (error: unknown) {
      setPreview(null);
      setErrorMessage(
        error instanceof ApiError ? error.message : 'Não foi possível analisar a agenda informada.',
      );
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSubmit = async () => {
    setErrorMessage(null);
    setSubmitting(true);
    try {
      if (mode === 'url') {
        const res = await apiFetch<{
          calendar: CalendarItem | null;
          summary: { created: number; updated: number; removed: number };
        }>('/api/v1/calendar/import', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'url',
            url: url.trim(),
            name: calendarName.trim() || undefined,
            tone,
            provider,
            syncEnabled,
          }),
        });
        await onImported({
          calendarName: res.calendar?.name ?? (calendarName.trim() || 'Agenda importada'),
          created: res.summary.created,
          updated: res.summary.updated,
        });
      } else {
        const effectiveTargetId =
          destination === 'existing' ? targetCalendarId || writableCalendars[0]?.id : undefined;
        const res = await apiFetch<{
          calendar: CalendarItem | null;
          summary: { created: number; updated: number; removed: number };
        }>('/api/v1/calendar/import', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'ics',
            icsContent,
            targetCalendarId: effectiveTargetId,
            name: destination === 'new' ? calendarName.trim() || undefined : undefined,
            tone,
            provider,
            fileName: fileName || undefined,
          }),
        });
        await onImported({
          calendarName: res.calendar?.name ?? (calendarName.trim() || 'Agenda importada'),
          created: res.summary.created,
          updated: res.summary.updated,
        });
      }
      resetForm();
      onClose();
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof ApiError ? error.message : 'Falha ao importar a agenda externa.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const canAnalyze = mode === 'url' ? url.trim().length > 8 : icsContent.trim().length > 20;

  return (
    <ModalDialog
      open={open}
      onClose={handleClose}
      title="Importar agenda externa"
      widthClass="max-w-[600px]"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl
            value={mode}
            options={IMPORT_MODE_OPTIONS}
            onChange={(nextMode) => {
              setMode(nextMode);
              setPreview(null);
              setErrorMessage(null);
            }}
            ariaLabel="Modo de importação da agenda"
          />
          <span className="text-body-sm text-text-tertiary">Padrão RFC 5545 (.ics / webcal)</span>
        </div>

        <div className="space-y-2">
          <p className="text-label-sm text-text-secondary">Provedor de origem</p>
          <div className="flex flex-wrap gap-1.5">
            {PROVIDER_OPTIONS.map((item) => {
              const active = provider === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setProvider(item.id)}
                  className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] border px-2.5 text-[12px] font-medium transition-colors ${
                    active
                      ? 'border-primary-fill bg-primary-subtle text-primary-subtle-text'
                      : 'border-border-default bg-bg-surface text-text-secondary hover:bg-bg-hover hover:text-text-primary'
                  }`}
                >
                  <Globe size={14} weight={active ? 'bold' : 'regular'} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {selectedGuide && (
          <div className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3 text-body-sm text-text-secondary">
            <p className="mb-1.5 flex items-center gap-1.5 text-label-sm text-text-primary">
              <Info size={15} weight="bold" className="text-primary-fill" />
              <span>Como importar uma agenda específica do {selectedGuide.label}</span>
            </p>
            <ol className="list-decimal space-y-1 pl-4 text-[12px] leading-5">
              {(mode === 'url' ? selectedGuide.urlGuide : selectedGuide.fileGuide).map(
                (step, idx) => (
                  <li key={idx}>{step}</li>
                ),
              )}
            </ol>
          </div>
        )}

        {mode === 'url' ? (
          <TextField
            label="Link iCal / Webcal da agenda"
            leadingIcon={<LinkSimple size={18} />}
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              setPreview(null);
            }}
            placeholder="https://calendar.google.com/calendar/ical/.../basic.ics ou webcal://..."
            helperText="Agendas por link sincronizam automaticamente e ficam protegidas como somente leitura."
          />
        ) : (
          <div className="space-y-3">
            <div className="flex flex-col gap-2">
              <span className="text-label-sm text-text-secondary">Arquivo iCalendar (.ics)</span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".ics,.ical,text/calendar"
                className="hidden"
                onChange={(event) => {
                  const selected = event.target.files?.[0];
                  void handleFileChange(selected);
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-border-strong/60 bg-bg-sunken/70 px-4 py-5 text-center transition-colors hover:border-primary-fill hover:bg-primary-subtle/20"
              >
                <FileArrowUp size={24} className="text-primary-fill" />
                <span className="text-label-md text-text-primary">
                  {fileName ? `Arquivo selecionado: ${fileName}` : 'Selecionar arquivo .ics'}
                </span>
                <span className="text-[12px] text-text-tertiary">
                  Compatível com Apple, Google, Samsung, Outlook e qualquer arquivo .ics (máx. 5 MB)
                </span>
              </button>
            </div>

            <TextAreaField
              label="Ou cole o conteúdo .ics diretamente"
              rows={3}
              value={icsContent}
              onChange={(event) => {
                setIcsContent(event.target.value);
                setPreview(null);
              }}
              placeholder="BEGIN:VCALENDAR..."
            />
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={!canAnalyze || loadingPreview || submitting}
            onClick={() => void handlePreview()}
          >
            <CloudArrowDown size={16} weight="bold" />
            <span>{loadingPreview ? 'Analisando...' : 'Pré-visualizar agenda'}</span>
          </Button>
          {preview && (
            <span className="inline-flex items-center gap-1.5 text-label-sm text-success-fg">
              <CalendarCheck size={15} weight="bold" />
              <span>{preview.eventCount} evento(s) detectado(s)</span>
            </span>
          )}
        </div>

        {preview && (
          <div className="space-y-2 rounded-[10px] border border-border-default bg-bg-surface p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-text-secondary">
              <span>
                Fuso: <strong className="text-text-primary">{preview.timeZone}</strong>
              </span>
              {preview.recurringCount > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Repeat size={13} />
                  <span>{preview.recurringCount} recorrente(s)</span>
                </span>
              )}
            </div>
            {preview.warnings.length > 0 && (
              <div className="rounded-[8px] bg-warning-bg px-2.5 py-1.5 text-[12px] text-warning-fg">
                {preview.warnings.join(' ')}
              </div>
            )}
            {preview.sampleEvents.length > 0 && (
              <ul className="space-y-1 border-t border-border-subtle pt-2">
                {preview.sampleEvents.map((ev, idx) => (
                  <li
                    key={`${ev.title}-${idx}`}
                    className="flex items-center justify-between gap-2 text-[12px]"
                  >
                    <span className="truncate font-medium text-text-primary">{ev.title}</span>
                    <span className="shrink-0 text-text-tertiary">
                      {new Date(ev.startsAt).toLocaleDateString('pt-BR', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {mode === 'ics' && writableCalendars.length > 0 && (
          <div className="space-y-2">
            <p className="text-label-sm text-text-secondary">Destino dos eventos</p>
            <SegmentedControl
              value={destination}
              options={[
                { value: 'new', label: 'Criar nova agenda específica' },
                { value: 'existing', label: 'Adicionar em agenda existente' },
              ]}
              onChange={setDestination}
              ariaLabel="Destino da importação do arquivo .ics"
            />
          </div>
        )}

        {mode === 'ics' && destination === 'existing' ? (
          <SelectField
            label="Agenda de destino"
            value={targetCalendarId || writableCalendars[0]?.id || ''}
            options={writableCalendars.map((cal) => ({
              value: cal.id,
              label: cal.name,
              colorDot: cal.color,
            }))}
            onChange={setTargetCalendarId}
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              label="Nome da agenda"
              value={calendarName}
              onChange={(event) => setCalendarName(event.target.value)}
              placeholder="Ex.: Pessoal (Apple), Família (Google)"
            />
            <SelectField
              label="Cor da agenda"
              value={tone}
              options={CALENDAR_TONE_OPTIONS}
              onChange={setTone}
            />
          </div>
        )}

        {mode === 'url' && (
          <div className="flex items-center justify-between rounded-[10px] border border-border-subtle bg-bg-sunken px-3 py-2.5">
            <div>
              <p className="text-label-md text-text-primary">Sincronização automática</p>
              <p className="text-[12px] text-text-secondary">
                Atualiza eventos desta agenda periodicamente em segundo plano.
              </p>
            </div>
            <Switch
              label="Sincronização automática"
              checked={syncEnabled}
              onChange={setSyncEnabled}
            />
          </div>
        )}

        {errorMessage && (
          <div className="flex items-start gap-2 rounded-[10px] border border-danger-fg/30 bg-danger-bg px-3 py-2.5 text-body-sm text-danger-fg">
            <Warning size={16} weight="bold" className="mt-0.5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-border-subtle pt-3">
          <Button variant="ghost" disabled={submitting} onClick={handleClose}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            disabled={!canAnalyze || submitting || loadingPreview}
            onClick={() => void handleSubmit()}
          >
            <CloudArrowDown size={16} weight="bold" />
            <span>{submitting ? 'Importando...' : 'Importar agenda'}</span>
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}
