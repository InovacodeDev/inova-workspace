import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowsClockwise,
  Bell,
  CalendarBlank,
  CaretLeft,
  CaretRight,
  Check,
  Clock,
  CloudArrowDown,
  Eye,
  LinkSimple,
  LockSimple,
  MapPin,
  PencilSimple,
  Plus,
  Repeat,
  SlidersHorizontal,
  Trash,
  Users,
  VideoCamera,
  WarningCircle,
} from '@phosphor-icons/react';
import { ApiError, apiFetch } from './api';
import { SidebarPortal } from './AppShell';
import { CalendarImportModal } from './CalendarImportModal';
import { CalendarManageModal } from './CalendarManageModal';
import { formatLocalIsoDate, parseLocalIsoDate } from './navigation';
import {
  Avatar,
  Button,
  Checkbox,
  IconButton,
  ModalDialog,
  SegmentedControl,
  SelectField,
  Switch,
  TextAreaField,
  TextField,
} from './UiPrimitives';
import type {
  CalendarEventItem,
  CalendarItem,
  CalendarProvider,
  CalendarViewMode,
  RsvpStatus,
  UserSettingsData,
} from './types';

interface CalendarViewProps {
  settings: UserSettingsData;
  focusDateIso: string | null;
  initialViewMode?: CalendarViewMode;
  initialDateIso?: string | null;
  onNavChange?: (next: { viewMode: CalendarViewMode; dateIso: string }) => void;
  onShowToast: (options: { text: string }) => void;
}

interface EventFormState {
  open: boolean;
  editingId?: string;
  calendarId: string;
  title: string;
  description: string;
  location: string;
  meetingUrl: string;
  date: string;
  startTime: string;
  endTime: string;
  isAllDay: boolean;
  reminderMinutes: number;
  attendees: string;
}

const HOUR_START = 7;
const HOUR_END = 21;
const HOUR_HEIGHT = 56;

const VIEW_MODE_OPTIONS: ReadonlyArray<{ value: CalendarViewMode; label: string }> = [
  { value: 'day', label: 'Dia' },
  { value: 'week', label: 'Semana' },
  { value: 'month', label: 'Mês' },
  { value: 'agenda', label: 'Agenda' },
];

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

const PROVIDER_BADGE_LABELS: Record<CalendarProvider, string> = {
  local: 'Local',
  google: 'Google',
  apple: 'Apple',
  samsung: 'Samsung',
  outlook: 'Outlook',
  other: 'ICS',
};

const REMINDER_SELECT_OPTIONS = [
  { value: '0', label: 'Sem lembrete' },
  { value: '5', label: '5 minutos antes' },
  { value: '10', label: '10 minutos antes' },
  { value: '15', label: '15 minutos antes' },
  { value: '30', label: '30 minutos antes' },
  { value: '60', label: '1 hora antes' },
] as const;

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 0, 0, 0, 0);
}

function getWeekStart(date: Date, firstDay: 'monday' | 'sunday'): Date {
  const d = startOfDay(date);
  const day = d.getDay();
  const diff = firstDay === 'monday' ? (day === 0 ? -6 : 1 - day) : -day;
  return addDays(d, diff);
}

function toDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toTimeInputValue(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function CalendarView({
  settings,
  focusDateIso,
  initialViewMode = 'week',
  initialDateIso = null,
  onNavChange,
  onShowToast,
}: CalendarViewProps) {
  const [anchorDate, setAnchorDate] = useState<Date>(
    () => parseLocalIsoDate(initialDateIso) ?? new Date(),
  );
  const [viewMode, setViewMode] = useState<CalendarViewMode>(initialViewMode);
  const [calendarsList, setCalendarsList] = useState<CalendarItem[]>([]);
  const [eventsList, setEventsList] = useState<CalendarEventItem[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEventItem | null>(null);

  const [newCalOpen, setNewCalOpen] = useState(false);
  const [newCalName, setNewCalName] = useState('');
  const [newCalTone, setNewCalTone] = useState<CalendarItem['tone']>('secondary');
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [managingCalendarId, setManagingCalendarId] = useState<string | null>(null);
  const [syncingCalendarIds, setSyncingCalendarIds] = useState<Record<string, boolean>>({});
  const [syncingAll, setSyncingAll] = useState(false);

  const [form, setForm] = useState<EventFormState>({
    open: false,
    calendarId: '',
    title: '',
    description: '',
    location: '',
    meetingUrl: '',
    date: toDateInputValue(new Date()),
    startTime: '09:00',
    endTime: '09:30',
    isAllDay: false,
    reminderMinutes: settings.defaultReminderMinutes,
    attendees: '',
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const parsed = parseLocalIsoDate(initialDateIso);
    queueMicrotask(() => {
      setViewMode(initialViewMode);
      if (parsed) {
        setAnchorDate((prev) =>
          formatLocalIsoDate(prev) === formatLocalIsoDate(parsed) ? prev : parsed,
        );
      }
    });
  }, [initialDateIso, initialViewMode]);

  useEffect(() => {
    if (focusDateIso) {
      queueMicrotask(() => {
        const parsed = new Date(focusDateIso);
        if (!Number.isNaN(parsed.getTime())) {
          setAnchorDate(parsed);
        }
      });
    }
  }, [focusDateIso]);

  useEffect(() => {
    onNavChange?.({
      viewMode,
      dateIso: formatLocalIsoDate(anchorDate),
    });
  }, [anchorDate, onNavChange, viewMode]);

  const dateRange = useMemo(() => {
    if (viewMode === 'day') {
      const from = startOfDay(anchorDate);
      const to = addDays(from, 1);
      return { from, to };
    }
    if (viewMode === 'week') {
      const from = getWeekStart(anchorDate, settings.firstDayOfWeek);
      const to = addDays(from, 7);
      return { from, to };
    }
    if (viewMode === 'month') {
      const monthFirst = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
      const from = getWeekStart(monthFirst, settings.firstDayOfWeek);
      const to = addDays(from, 42);
      return { from, to };
    }
    const from = startOfDay(anchorDate);
    const to = addDays(from, 30);
    return { from, to };
  }, [anchorDate, settings.firstDayOfWeek, viewMode]);

  const loadCalendarData = useCallback(async () => {
    const calRes = await apiFetch<{ calendars: CalendarItem[] }>('/api/v1/calendar/calendars');
    setCalendarsList(calRes.calendars);

    const monthFirst = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
    const miniStart = getWeekStart(monthFirst, settings.firstDayOfWeek);
    const fetchFrom = miniStart.getTime() < dateRange.from.getTime() ? miniStart : dateRange.from;
    const miniEnd = addDays(miniStart, 42);
    const fetchTo = miniEnd.getTime() > dateRange.to.getTime() ? miniEnd : dateRange.to;

    const params = new URLSearchParams({
      start: fetchFrom.toISOString(),
      end: fetchTo.toISOString(),
    });
    const evRes = await apiFetch<{ events: CalendarEventItem[] }>(
      `/api/v1/calendar/events?${params.toString()}`,
    );
    setEventsList(evRes.events);
    setSelectedEvent((prev) =>
      prev ? (evRes.events.find((item) => item.id === prev.id) ?? null) : null,
    );
  }, [anchorDate, dateRange.from, dateRange.to, settings.firstDayOfWeek]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadCalendarData();
    });
  }, [loadCalendarData]);

  const calendarMap = useMemo(
    () => new Map(calendarsList.map((cal) => [cal.id, cal])),
    [calendarsList],
  );

  const visibleEvents = useMemo(
    () =>
      eventsList.filter((ev) => {
        const cal = calendarMap.get(ev.calendarId);
        return cal ? cal.visible : true;
      }),
    [calendarMap, eventsList],
  );

  const localCalendars = useMemo(
    () => calendarsList.filter((cal) => !cal.sourceType || cal.sourceType === 'local'),
    [calendarsList],
  );

  const importedCalendars = useMemo(
    () => calendarsList.filter((cal) => cal.sourceType && cal.sourceType !== 'local'),
    [calendarsList],
  );

  const writableCalendars = useMemo(
    () => calendarsList.filter((cal) => !cal.isReadOnly),
    [calendarsList],
  );

  const hasSubscribedCalendars = useMemo(
    () => calendarsList.some((cal) => cal.sourceType === 'ics_url' && cal.syncEnabled),
    [calendarsList],
  );

  const hasHiddenCalendars = useMemo(
    () => calendarsList.some((cal) => !cal.visible),
    [calendarsList],
  );

  const managingCalendar = useMemo(
    () =>
      managingCalendarId
        ? (calendarsList.find((cal) => cal.id === managingCalendarId) ?? null)
        : null,
    [calendarsList, managingCalendarId],
  );

  const calendarSelectOptions = useMemo(
    () =>
      writableCalendars.map((cal) => ({
        value: cal.id,
        label: cal.name,
        colorDot: cal.color,
      })),
    [writableCalendars],
  );

  const openNewEventModal = (dateOverride?: Date, hourOverride?: number) => {
    const target = dateOverride ? new Date(dateOverride) : new Date(anchorDate);
    const startHour = hourOverride ?? 10;
    const start = new Date(target.getFullYear(), target.getMonth(), target.getDate(), startHour, 0);
    const end = new Date(start.getTime() + settings.defaultEventMinutes * 60_000);
    setForm({
      open: true,
      calendarId: writableCalendars[0]?.id ?? calendarsList[0]?.id ?? '',
      title: '',
      description: '',
      location: '',
      meetingUrl: '',
      date: toDateInputValue(start),
      startTime: toTimeInputValue(start),
      endTime: toTimeInputValue(end),
      isAllDay: false,
      reminderMinutes: settings.defaultReminderMinutes,
      attendees: '',
    });
  };

  const openEditEventModal = (ev: CalendarEventItem) => {
    if (ev.isReadOnly) return;
    const start = new Date(ev.startsAt);
    const end = new Date(ev.endsAt);
    setSelectedEvent(null);
    setForm({
      open: true,
      editingId: ev.baseEventId ?? ev.id,
      calendarId: ev.calendarId,
      title: ev.title,
      description: ev.description,
      location: ev.location,
      meetingUrl: ev.meetingUrl,
      date: toDateInputValue(start),
      startTime: toTimeInputValue(start),
      endTime: toTimeInputValue(end),
      isAllDay: ev.isAllDay,
      reminderMinutes: ev.reminderMinutes,
      attendees: ev.attendees.map((att) => att.email).join(', '),
    });
  };

  const handleToggleCalendar = async (cal: CalendarItem) => {
    await apiFetch(`/api/v1/calendar/calendars/${cal.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ visible: !cal.visible }),
    });
    await loadCalendarData();
  };

  const handleFocusOnlyCalendar = async (targetCal: CalendarItem) => {
    const updates = calendarsList.filter((cal) => cal.visible !== (cal.id === targetCal.id));
    await Promise.all(
      updates.map((cal) =>
        apiFetch(`/api/v1/calendar/calendars/${cal.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ visible: cal.id === targetCal.id }),
        }),
      ),
    );
    await loadCalendarData();
    onShowToast({ text: `Exibindo apenas "${targetCal.name}".` });
  };

  const handleShowAllCalendars = async () => {
    const hidden = calendarsList.filter((cal) => !cal.visible);
    await Promise.all(
      hidden.map((cal) =>
        apiFetch(`/api/v1/calendar/calendars/${cal.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ visible: true }),
        }),
      ),
    );
    await loadCalendarData();
    onShowToast({ text: 'Todas as agendas estão visíveis.' });
  };

  const handleSyncCalendar = async (cal: CalendarItem) => {
    setSyncingCalendarIds((prev) => ({ ...prev, [cal.id]: true }));
    try {
      const res = await apiFetch<{
        notModified: boolean;
        summary: { created: number; updated: number; removed: number };
      }>(`/api/v1/calendar/calendars/${cal.id}/sync`, { method: 'POST' });
      await loadCalendarData();
      if (res.notModified) {
        onShowToast({ text: `"${cal.name}" já está atualizada.` });
      } else {
        onShowToast({
          text: `"${cal.name}" sincronizada (+${res.summary.created} novo(s), ${res.summary.updated} atualizado(s)).`,
        });
      }
    } catch (error: unknown) {
      await loadCalendarData();
      onShowToast({
        text:
          error instanceof ApiError
            ? `Erro ao sincronizar "${cal.name}": ${error.message}`
            : `Erro ao sincronizar "${cal.name}".`,
      });
    } finally {
      setSyncingCalendarIds((prev) => ({ ...prev, [cal.id]: false }));
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const res = await apiFetch<{ syncedCount: number; failedCount: number }>(
        '/api/v1/calendar/sync-all',
        { method: 'POST' },
      );
      await loadCalendarData();
      onShowToast({
        text:
          res.failedCount > 0
            ? `${res.syncedCount} agenda(s) sincronizada(s), ${res.failedCount} com erro.`
            : `${res.syncedCount} agenda(s) sincronizada(s).`,
      });
    } catch (error: unknown) {
      onShowToast({
        text: error instanceof ApiError ? error.message : 'Falha ao sincronizar agendas externas.',
      });
    } finally {
      setSyncingAll(false);
    }
  };

  const handleCreateCalendar = async () => {
    if (!newCalName.trim()) return;
    await apiFetch('/api/v1/calendar/calendars', {
      method: 'POST',
      body: JSON.stringify({ name: newCalName.trim(), tone: newCalTone }),
    });
    setNewCalName('');
    setNewCalOpen(false);
    await loadCalendarData();
    onShowToast({ text: 'Calendário criado.' });
  };

  const handleSaveEvent = async () => {
    if (!form.title.trim() || !form.calendarId) return;
    setSaving(true);
    try {
      const startIso = form.isAllDay
        ? new Date(`${form.date}T00:00:00`).toISOString()
        : new Date(`${form.date}T${form.startTime}:00`).toISOString();
      const endIso = form.isAllDay
        ? new Date(`${form.date}T23:59:00`).toISOString()
        : new Date(`${form.date}T${form.endTime}:00`).toISOString();

      if (form.editingId) {
        await apiFetch(`/api/v1/calendar/events/${form.editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            calendarId: form.calendarId,
            title: form.title.trim(),
            description: form.description,
            location: form.location,
            meetingUrl: form.meetingUrl,
            startsAt: startIso,
            endsAt: endIso,
            isAllDay: form.isAllDay,
            reminderMinutes: form.reminderMinutes,
          }),
        });
        onShowToast({ text: 'Evento atualizado.' });
      } else {
        const attendees = form.attendees
          .split(/[,;\s]+/)
          .map((item) => item.trim())
          .filter(Boolean);
        await apiFetch('/api/v1/calendar/events', {
          method: 'POST',
          body: JSON.stringify({
            calendarId: form.calendarId,
            title: form.title.trim(),
            description: form.description,
            location: form.location,
            meetingUrl: form.meetingUrl,
            startsAt: startIso,
            endsAt: endIso,
            isAllDay: form.isAllDay,
            reminderMinutes: form.reminderMinutes,
            attendees,
          }),
        });
        onShowToast({ text: 'Evento criado na Agenda.' });
      }
      setForm((prev) => ({ ...prev, open: false }));
      await loadCalendarData();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEvent = async (eventId: string) => {
    await apiFetch(`/api/v1/calendar/events/${eventId}`, { method: 'DELETE' });
    setSelectedEvent(null);
    await loadCalendarData();
    onShowToast({ text: 'Evento removido da Agenda.' });
  };

  const handleRsvp = async (eventId: string, status: Exclude<RsvpStatus, 'pending'>) => {
    await apiFetch(`/api/v1/calendar/events/${eventId}/rsvp`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    await loadCalendarData();
    onShowToast({ text: 'Confirmação de presença atualizada.' });
  };

  const navigateStep = (direction: -1 | 1) => {
    if (viewMode === 'day') {
      setAnchorDate((prev) => addDays(prev, direction));
    } else if (viewMode === 'week') {
      setAnchorDate((prev) => addDays(prev, direction * 7));
    } else {
      setAnchorDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + direction, 1));
    }
  };

  const miniDays = useMemo(() => {
    const monthStart = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
    const gridStart = getWeekStart(monthStart, settings.firstDayOfWeek);
    return Array.from({ length: 42 }, (_, idx) => addDays(gridStart, idx));
  }, [anchorDate, settings.firstDayOfWeek]);

  const weekColumns = useMemo(() => {
    if (viewMode === 'day') return [startOfDay(anchorDate)];
    const start = getWeekStart(anchorDate, settings.firstDayOfWeek);
    return Array.from({ length: 7 }, (_, idx) => addDays(start, idx));
  }, [anchorDate, settings.firstDayOfWeek, viewMode]);

  const weekdayHeaders =
    settings.firstDayOfWeek === 'monday'
      ? ['S', 'T', 'Q', 'Q', 'S', 'S', 'D']
      : ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

  const hours = Array.from({ length: HOUR_END - HOUR_START + 1 }, (_, idx) => HOUR_START + idx);
  const now = new Date();
  const nowMinutesOffset = (now.getHours() - HOUR_START) * 60 + now.getMinutes();
  const showNowBar = nowMinutesOffset >= 0 && nowMinutesOffset <= (HOUR_END - HOUR_START + 1) * 60;

  return (
    <div className="flex h-full w-full overflow-hidden">
      <SidebarPortal>
        <div className="flex flex-col gap-5">
          <div className="space-y-2">
            <Button
              variant="primary"
              className="w-full justify-center"
              onClick={() => openNewEventModal()}
            >
              <Plus size={18} weight="bold" />
              <span>Novo evento</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="w-full justify-center"
              onClick={() => setImportModalOpen(true)}
            >
              <CloudArrowDown size={16} weight="bold" />
              <span>Importar agenda</span>
            </Button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-label-md capitalize text-text-primary">
                {anchorDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}
              </span>
              <div className="flex items-center gap-0.5">
                <IconButton
                  label="Mês anterior"
                  size="sm"
                  onClick={() =>
                    setAnchorDate((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))
                  }
                >
                  <CaretLeft size={14} />
                </IconButton>
                <IconButton
                  label="Próximo mês"
                  size="sm"
                  onClick={() =>
                    setAnchorDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))
                  }
                >
                  <CaretRight size={14} />
                </IconButton>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-y-1 text-center">
              {weekdayHeaders.map((label, idx) => (
                <span key={idx} className="text-[11px] font-medium text-text-tertiary">
                  {label}
                </span>
              ))}
              {miniDays.map((day) => {
                const inMonth = day.getMonth() === anchorDate.getMonth();
                const isToday = isSameCalendarDay(day, now);
                const isSelected = isSameCalendarDay(day, anchorDate);
                const hasEvents = visibleEvents.some((ev) =>
                  isSameCalendarDay(new Date(ev.startsAt), day),
                );
                return (
                  <button
                    key={day.toISOString()}
                    type="button"
                    onClick={() => setAnchorDate(day)}
                    className={`relative mx-auto flex h-7 w-7 cursor-pointer flex-col items-center justify-center rounded-full text-[12px] transition-colors ${
                      isToday
                        ? 'bg-primary-fill font-semibold text-primary-on'
                        : isSelected
                          ? 'bg-primary-subtle font-semibold text-primary-subtle-text'
                          : inMonth
                            ? 'text-text-primary hover:bg-bg-hover'
                            : 'text-text-tertiary hover:bg-bg-hover'
                    }`}
                  >
                    <span>{day.getDate()}</span>
                    {hasEvents && !isToday && (
                      <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-secondary-fill" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-border-subtle pt-4">
            <div className="mb-2 flex items-center justify-between gap-1">
              <p className="text-overline text-text-tertiary">Minhas agendas</p>
              <div className="flex items-center gap-0.5">
                {hasHiddenCalendars && (
                  <button
                    type="button"
                    onClick={() => void handleShowAllCalendars()}
                    className="cursor-pointer rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium text-primary-fill hover:bg-primary-subtle"
                  >
                    Todas
                  </button>
                )}
                <IconButton
                  label="Novo calendário"
                  size="sm"
                  onClick={() => setNewCalOpen((prev) => !prev)}
                >
                  <Plus size={14} />
                </IconButton>
              </div>
            </div>

            {newCalOpen && (
              <div className="mb-3 space-y-2 rounded-[10px] border border-border-default bg-bg-sunken p-2.5">
                <TextField
                  value={newCalName}
                  onChange={(event) => setNewCalName(event.target.value)}
                  placeholder="Nome do calendário"
                />
                <SelectField
                  value={newCalTone}
                  options={CALENDAR_TONE_OPTIONS}
                  onChange={setNewCalTone}
                />
                <div className="flex justify-end gap-1.5">
                  <Button size="sm" variant="ghost" onClick={() => setNewCalOpen(false)}>
                    Cancelar
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => void handleCreateCalendar()}>
                    Criar
                  </Button>
                </div>
              </div>
            )}

            <ul className="space-y-1">
              {localCalendars.map((cal) => (
                <li
                  key={cal.id}
                  className="group flex items-center justify-between gap-1 rounded-[10px] px-1.5 hover:bg-bg-hover"
                >
                  <div className="min-w-0 flex-1">
                    <Checkbox
                      checked={cal.visible}
                      onChange={() => void handleToggleCalendar(cal)}
                      label={cal.name}
                      accentColor={cal.color}
                    />
                  </div>
                  <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    <IconButton
                      label={`Mostrar somente ${cal.name}`}
                      size="sm"
                      className="!h-6 !w-6"
                      onClick={() => void handleFocusOnlyCalendar(cal)}
                    >
                      <Eye size={13} />
                    </IconButton>
                    <IconButton
                      label={`Gerenciar ${cal.name}`}
                      size="sm"
                      className="!h-6 !w-6"
                      onClick={() => setManagingCalendarId(cal.id)}
                    >
                      <SlidersHorizontal size={13} />
                    </IconButton>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="border-t border-border-subtle pt-4">
            <div className="mb-2 flex items-center justify-between gap-1">
              <p className="text-overline text-text-tertiary">Agendas importadas</p>
              <div className="flex items-center gap-0.5">
                {hasSubscribedCalendars && (
                  <IconButton
                    label="Sincronizar todas as agendas"
                    size="sm"
                    disabled={syncingAll}
                    onClick={() => void handleSyncAll()}
                  >
                    <ArrowsClockwise size={14} className={syncingAll ? 'animate-spin' : ''} />
                  </IconButton>
                )}
                <IconButton
                  label="Importar agenda externa"
                  size="sm"
                  onClick={() => setImportModalOpen(true)}
                >
                  <Plus size={14} />
                </IconButton>
              </div>
            </div>

            {importedCalendars.length === 0 ? (
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="w-full cursor-pointer rounded-[10px] border border-dashed border-border-default px-3 py-2.5 text-left text-[12px] text-text-secondary transition-colors hover:border-primary-fill hover:bg-bg-hover hover:text-text-primary"
              >
                Importe agendas da Apple, Google, Samsung ou qualquer provedor (.ics / webcal).
              </button>
            ) : (
              <ul className="space-y-1">
                {importedCalendars.map((cal) => {
                  const isSyncing = Boolean(syncingCalendarIds[cal.id]);
                  const providerLabel = PROVIDER_BADGE_LABELS[cal.provider ?? 'other'];
                  const hasError = cal.lastSyncStatus === 'error';
                  return (
                    <li
                      key={cal.id}
                      className="group flex items-center justify-between gap-1 rounded-[10px] px-1.5 py-0.5 hover:bg-bg-hover"
                    >
                      <div className="min-w-0 flex-1">
                        <Checkbox
                          checked={cal.visible}
                          onChange={() => void handleToggleCalendar(cal)}
                          label={cal.name}
                          accentColor={cal.color}
                        />
                        <div className="flex items-center gap-1.5 pl-[28px] text-[10px] text-text-tertiary">
                          <span className="rounded bg-bg-sunken px-1 py-0.5 font-medium text-text-secondary">
                            {providerLabel}
                          </span>
                          {cal.isReadOnly && (
                            <span title="Somente leitura (sincronizada)">
                              <LockSimple size={10} />
                            </span>
                          )}
                          {hasError && (
                            <span
                              title={cal.lastSyncError ?? 'Erro na última sincronização'}
                              className="inline-flex items-center gap-0.5 text-danger-fg"
                            >
                              <WarningCircle size={11} weight="fill" />
                              <span>Erro</span>
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        {cal.sourceType === 'ics_url' && (
                          <IconButton
                            label={`Sincronizar ${cal.name}`}
                            size="sm"
                            className="!h-6 !w-6"
                            disabled={isSyncing}
                            onClick={() => void handleSyncCalendar(cal)}
                          >
                            <ArrowsClockwise
                              size={13}
                              className={isSyncing ? 'animate-spin' : ''}
                            />
                          </IconButton>
                        )}
                        <IconButton
                          label={`Mostrar somente ${cal.name}`}
                          size="sm"
                          className="!h-6 !w-6"
                          onClick={() => void handleFocusOnlyCalendar(cal)}
                        >
                          <Eye size={13} />
                        </IconButton>
                        <IconButton
                          label={`Gerenciar ${cal.name}`}
                          size="sm"
                          className="!h-6 !w-6"
                          onClick={() => setManagingCalendarId(cal.id)}
                        >
                          <SlidersHorizontal size={13} />
                        </IconButton>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </SidebarPortal>

      <section className="flex min-w-0 flex-1 flex-col bg-bg-canvas">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border-subtle bg-bg-surface px-5">
          <div className="flex items-center gap-3">
            <Button size="sm" variant="secondary" onClick={() => setAnchorDate(new Date())}>
              Hoje
            </Button>
            <div className="flex items-center gap-1">
              <IconButton label="Período anterior" size="sm" onClick={() => navigateStep(-1)}>
                <CaretLeft size={16} />
              </IconButton>
              <IconButton label="Próximo período" size="sm" onClick={() => navigateStep(1)}>
                <CaretRight size={16} />
              </IconButton>
            </div>
            <h1 className="text-heading-md capitalize text-text-primary">
              {anchorDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}
            </h1>
          </div>

          <SegmentedControl
            value={viewMode}
            options={VIEW_MODE_OPTIONS}
            onChange={setViewMode}
            ariaLabel="Modo de visualização da Agenda"
          />
        </div>

        {(viewMode === 'week' || viewMode === 'day') && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg-surface">
            <div
              className="grid shrink-0 border-b border-border-subtle"
              style={{
                gridTemplateColumns: `64px repeat(${weekColumns.length}, minmax(0, 1fr))`,
              }}
            >
              <div className="flex items-end justify-center pb-2 text-[11px] text-text-tertiary">
                GMT-3
              </div>
              {weekColumns.map((day) => {
                const isToday = isSameCalendarDay(day, now);
                const allDayEvents = visibleEvents.filter(
                  (ev) => ev.isAllDay && isSameCalendarDay(new Date(ev.startsAt), day),
                );
                return (
                  <div
                    key={day.toISOString()}
                    className="border-l border-border-subtle px-2 py-2 text-center"
                  >
                    <p
                      className={`text-[11px] font-semibold uppercase ${
                        isToday ? 'text-primary-fill' : 'text-text-tertiary'
                      }`}
                    >
                      {day.toLocaleDateString('pt-BR', { weekday: 'short' })}
                    </p>
                    <p
                      className={`mx-auto mt-1 flex h-8 w-8 items-center justify-center rounded-full text-[16px] font-semibold ${
                        isToday ? 'bg-primary-fill text-primary-on' : 'text-text-primary'
                      }`}
                    >
                      {day.getDate()}
                    </p>
                    {allDayEvents.length > 0 && (
                      <div className="mt-1 space-y-1">
                        {allDayEvents.map((ev) => {
                          const cal = calendarMap.get(ev.calendarId);
                          return (
                            <button
                              key={ev.id}
                              type="button"
                              onClick={() => setSelectedEvent(ev)}
                              className="w-full cursor-pointer truncate rounded-[6px] px-1.5 py-0.5 text-left text-[11px] font-medium text-white"
                              style={{ backgroundColor: cal?.color ?? '#0B5BDB' }}
                            >
                              {ev.title}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto">
              <div
                className="relative grid"
                style={{
                  gridTemplateColumns: `64px repeat(${weekColumns.length}, minmax(0, 1fr))`,
                  height: `${hours.length * HOUR_HEIGHT}px`,
                }}
              >
                <div className="relative border-r border-border-subtle">
                  {hours.map((hour) => (
                    <div
                      key={hour}
                      className="pr-2 text-right text-[11px] text-text-tertiary"
                      style={{ height: `${HOUR_HEIGHT}px` }}
                    >
                      <span className="relative -top-2">{`${String(hour).padStart(2, '0')}:00`}</span>
                    </div>
                  ))}
                </div>

                {weekColumns.map((day) => {
                  const isToday = isSameCalendarDay(day, now);
                  const timedEvents = visibleEvents.filter(
                    (ev) => !ev.isAllDay && isSameCalendarDay(new Date(ev.startsAt), day),
                  );
                  return (
                    <div key={day.toISOString()} className="relative border-l border-border-subtle">
                      {hours.map((hour) => (
                        <button
                          key={hour}
                          type="button"
                          aria-label={`Novo evento ${day.toLocaleDateString('pt-BR')} ${hour}:00`}
                          onClick={() => openNewEventModal(day, hour)}
                          className="block w-full cursor-pointer border-b border-border-subtle/70 text-left hover:bg-bg-hover/40"
                          style={{ height: `${HOUR_HEIGHT}px` }}
                        />
                      ))}

                      {isToday && showNowBar && (
                        <div
                          className="pointer-events-none absolute left-0 right-0 z-10 flex items-center"
                          style={{ top: `${(nowMinutesOffset / 60) * HOUR_HEIGHT}px` }}
                        >
                          <span className="-ml-1 h-2.5 w-2.5 rounded-full bg-danger-fill" />
                          <span className="h-0.5 flex-1 bg-danger-fill" />
                        </div>
                      )}

                      {timedEvents.map((ev) => {
                        const start = new Date(ev.startsAt);
                        const end = new Date(ev.endsAt);
                        const startMins = (start.getHours() - HOUR_START) * 60 + start.getMinutes();
                        const durationMins = Math.max(
                          25,
                          Math.round((end.getTime() - start.getTime()) / 60_000),
                        );
                        const top = Math.max(0, (startMins / 60) * HOUR_HEIGHT);
                        const height = (durationMins / 60) * HOUR_HEIGHT;
                        const cal = calendarMap.get(ev.calendarId);
                        const color = cal?.color ?? '#0B5BDB';

                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedEvent(ev);
                            }}
                            className={`absolute left-1 right-1 z-20 cursor-pointer overflow-hidden rounded-[6px] border-l-4 px-2 py-1 text-left shadow-e1 transition-transform hover:brightness-95 ${
                              ev.myRsvp === 'declined' ? 'opacity-50 line-through' : ''
                            }`}
                            style={{
                              top: `${top}px`,
                              height: `${height}px`,
                              backgroundColor: `${color}1A`,
                              borderLeftColor: color,
                              color,
                            }}
                          >
                            <p className="truncate text-[12px] font-semibold text-text-primary">
                              {ev.title}
                            </p>
                            <p className="truncate text-[11px] text-text-secondary">
                              {start.toLocaleTimeString('pt-BR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}{' '}
                              –{' '}
                              {end.toLocaleTimeString('pt-BR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {viewMode === 'month' && (
          <div className="grid flex-1 grid-cols-7 grid-rows-6 gap-px overflow-y-auto bg-border-subtle">
            {miniDays.map((day) => {
              const dayEvents = visibleEvents.filter((ev) =>
                isSameCalendarDay(new Date(ev.startsAt), day),
              );
              const isToday = isSameCalendarDay(day, now);
              return (
                <div
                  key={day.toISOString()}
                  onClick={() => openNewEventModal(day, 10)}
                  className="flex min-h-[108px] cursor-pointer flex-col gap-1 bg-bg-surface p-2 hover:bg-bg-hover/40"
                >
                  <span
                    className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[12px] font-medium ${
                      isToday ? 'bg-primary-fill text-primary-on' : 'text-text-secondary'
                    }`}
                  >
                    {day.getDate()}
                  </span>
                  <div className="space-y-1">
                    {dayEvents.slice(0, 3).map((ev) => {
                      const cal = calendarMap.get(ev.calendarId);
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedEvent(ev);
                          }}
                          className="block w-full cursor-pointer truncate rounded-[6px] px-1.5 py-0.5 text-left text-[11px] font-medium text-text-primary hover:opacity-85"
                          style={{ backgroundColor: `${cal?.color ?? '#0B5BDB'}22` }}
                        >
                          {ev.title}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {viewMode === 'agenda' && (
          <div className="flex-1 overflow-y-auto p-6">
            <div className="mx-auto max-w-[760px] space-y-3">
              {visibleEvents.length === 0 && (
                <div className="rounded-[14px] border border-border-default bg-bg-surface p-8 text-center">
                  <CalendarBlank size={36} className="mx-auto text-text-tertiary" />
                  <p className="mt-2 text-heading-sm text-text-primary">
                    Nenhum evento nos próximos 30 dias
                  </p>
                </div>
              )}
              {visibleEvents.map((ev) => {
                const cal = calendarMap.get(ev.calendarId);
                return (
                  <div
                    key={ev.id}
                    onClick={() => setSelectedEvent(ev)}
                    className="flex cursor-pointer items-center justify-between gap-4 rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 hover:bg-bg-hover"
                  >
                    <div className="flex items-center gap-3.5">
                      <span
                        className="h-10 w-1.5 rounded-full"
                        style={{ backgroundColor: cal?.color ?? '#0B5BDB' }}
                      />
                      <div>
                        <p className="text-heading-sm text-text-primary">{ev.title}</p>
                        <p className="text-body-sm text-text-secondary">
                          {new Date(ev.startsAt).toLocaleDateString('pt-BR', {
                            weekday: 'short',
                            day: '2-digit',
                            month: 'short',
                          })}{' '}
                          ·{' '}
                          {ev.isAllDay
                            ? 'Dia todo'
                            : `${new Date(ev.startsAt).toLocaleTimeString('pt-BR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })} – ${new Date(ev.endsAt).toLocaleTimeString('pt-BR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}`}
                        </p>
                      </div>
                    </div>
                    <span className="text-label-sm text-text-tertiary">{cal?.name}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <ModalDialog
        open={Boolean(selectedEvent)}
        onClose={() => setSelectedEvent(null)}
        title={selectedEvent?.title ?? 'Detalhes do evento'}
      >
        {selectedEvent && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                <span className="inline-flex items-center gap-1.5 rounded-[6px] bg-bg-sunken px-2 py-1 font-medium text-text-primary">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{
                      backgroundColor:
                        calendarMap.get(selectedEvent.calendarId)?.color ?? '#0B5BDB',
                    }}
                  />
                  <span>
                    {selectedEvent.calendarName ??
                      calendarMap.get(selectedEvent.calendarId)?.name ??
                      'Agenda'}
                  </span>
                  {selectedEvent.provider && selectedEvent.provider !== 'local' && (
                    <span className="text-text-tertiary">
                      · {PROVIDER_BADGE_LABELS[selectedEvent.provider]}
                    </span>
                  )}
                </span>
                {selectedEvent.isRecurring && (
                  <span className="inline-flex items-center gap-1 rounded-[6px] bg-bg-sunken px-2 py-1 text-text-secondary">
                    <Repeat size={13} />
                    <span>Recorrente</span>
                  </span>
                )}
              </div>

              {selectedEvent.isReadOnly ? (
                <span className="inline-flex items-center gap-1 text-[12px] text-text-tertiary">
                  <LockSimple size={13} />
                  <span>Somente leitura</span>
                </span>
              ) : (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => openEditEventModal(selectedEvent)}
                  >
                    <PencilSimple size={15} />
                    <span>Editar</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() =>
                      void handleDeleteEvent(selectedEvent.baseEventId ?? selectedEvent.id)
                    }
                  >
                    <Trash size={15} />
                    <span>Excluir</span>
                  </Button>
                </div>
              )}
            </div>

            <div className="space-y-2.5 text-body-md text-text-secondary">
              <div className="flex items-center gap-2.5">
                <Clock size={18} className="text-text-tertiary" />
                <span>
                  {new Date(selectedEvent.startsAt).toLocaleDateString('pt-BR', {
                    weekday: 'long',
                    day: '2-digit',
                    month: 'long',
                  })}{' '}
                  ·{' '}
                  {selectedEvent.isAllDay
                    ? 'Dia todo'
                    : `${new Date(selectedEvent.startsAt).toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })} – ${new Date(selectedEvent.endsAt).toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}`}
                </span>
              </div>

              {selectedEvent.location && (
                <div className="flex items-center gap-2.5">
                  <MapPin size={18} className="text-text-tertiary" />
                  <span>{selectedEvent.location}</span>
                </div>
              )}

              {selectedEvent.meetingUrl && (
                <div className="flex items-center gap-2.5">
                  <VideoCamera size={18} className="text-secondary-fill" />
                  <a
                    href={selectedEvent.meetingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-text-link hover:underline"
                  >
                    <span>{selectedEvent.meetingUrl}</span>
                    <LinkSimple size={14} />
                  </a>
                </div>
              )}

              <div className="flex items-center gap-2.5">
                <Bell size={18} className="text-text-tertiary" />
                <span>Lembrete {selectedEvent.reminderMinutes} min antes</span>
              </div>
            </div>

            {selectedEvent.description && (
              <p className="rounded-[10px] bg-bg-sunken p-3 text-body-sm text-text-primary">
                {selectedEvent.description}
              </p>
            )}

            {selectedEvent.attendees.length > 0 && (
              <div className="space-y-2 border-t border-border-subtle pt-3">
                <p className="flex items-center gap-1.5 text-label-sm text-text-secondary">
                  <Users size={15} />
                  <span>Participantes ({selectedEvent.attendees.length})</span>
                </p>
                <div className="space-y-1.5">
                  {selectedEvent.attendees.map((att) => (
                    <div key={att.id} className="flex items-center justify-between text-body-sm">
                      <div className="flex items-center gap-2">
                        <Avatar name={att.name || att.email} size="sm" />
                        <span className="text-text-primary">{att.name || att.email}</span>
                      </div>
                      <span className="text-label-sm text-text-tertiary">{att.email}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
              <span className="text-label-md text-text-primary">Vai participar?</span>
              <div className="flex items-center gap-2">
                {(
                  [
                    { id: 'accepted', label: 'Sim' },
                    { id: 'maybe', label: 'Talvez' },
                    { id: 'declined', label: 'Não' },
                  ] as const
                ).map((opt) => {
                  const active = selectedEvent.myRsvp === opt.id;
                  return (
                    <Button
                      key={opt.id}
                      size="sm"
                      variant={active ? 'tonal' : 'secondary'}
                      onClick={() =>
                        void handleRsvp(selectedEvent.baseEventId ?? selectedEvent.id, opt.id)
                      }
                    >
                      {active && <Check size={14} weight="bold" />}
                      <span>{opt.label}</span>
                    </Button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </ModalDialog>

      <ModalDialog
        open={form.open}
        onClose={() => setForm((prev) => ({ ...prev, open: false }))}
        title={form.editingId ? 'Editar evento' : 'Novo evento'}
      >
        <div className="space-y-4">
          <TextField
            label="Título"
            value={form.title}
            onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
            placeholder="Nome do evento"
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SelectField
              label="Calendário"
              value={form.calendarId}
              options={calendarSelectOptions}
              onChange={(value) => setForm((prev) => ({ ...prev, calendarId: value }))}
            />
            <TextField
              label="Data"
              type="date"
              value={form.date}
              onChange={(event) => setForm((prev) => ({ ...prev, date: event.target.value }))}
            />
          </div>

          <div className="flex items-center justify-between py-1">
            <span className="text-label-md text-text-primary">Dia todo</span>
            <Switch
              label="Dia todo"
              checked={form.isAllDay}
              onChange={(checked) => setForm((prev) => ({ ...prev, isAllDay: checked }))}
            />
          </div>

          {!form.isAllDay && (
            <div className="grid grid-cols-2 gap-3">
              <TextField
                label="Início"
                type="time"
                value={form.startTime}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, startTime: event.target.value }))
                }
              />
              <TextField
                label="Fim"
                type="time"
                value={form.endTime}
                onChange={(event) => setForm((prev) => ({ ...prev, endTime: event.target.value }))}
              />
            </div>
          )}

          <SelectField
            label="Lembrete"
            value={String(form.reminderMinutes)}
            options={REMINDER_SELECT_OPTIONS}
            onChange={(value) => setForm((prev) => ({ ...prev, reminderMinutes: Number(value) }))}
          />

          <TextField
            label="Local ou link de vídeo"
            leadingIcon={<MapPin size={18} />}
            value={form.meetingUrl || form.location}
            onChange={(event) => {
              const value = event.target.value;
              if (value.startsWith('http://') || value.startsWith('https://')) {
                setForm((prev) => ({ ...prev, meetingUrl: value, location: '' }));
              } else {
                setForm((prev) => ({ ...prev, location: value, meetingUrl: '' }));
              }
            }}
            placeholder="https://meet.inovacode.dev/... ou Sala"
          />

          {!form.editingId && (
            <TextField
              label="Convidados (e-mails separados por vírgula)"
              leadingIcon={<Users size={18} />}
              value={form.attendees}
              onChange={(event) => setForm((prev) => ({ ...prev, attendees: event.target.value }))}
              placeholder="colega@inovacode.dev"
            />
          )}

          <TextAreaField
            label="Descrição"
            rows={3}
            value={form.description}
            onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="ghost"
              disabled={saving}
              onClick={() => setForm((prev) => ({ ...prev, open: false }))}
            >
              Cancelar
            </Button>
            <Button variant="primary" disabled={saving} onClick={() => void handleSaveEvent()}>
              Salvar evento
            </Button>
          </div>
        </div>
      </ModalDialog>
      <CalendarImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        writableCalendars={writableCalendars}
        onImported={async ({ calendarName, created, updated }) => {
          await loadCalendarData();
          onShowToast({
            text: `Agenda "${calendarName}" importada (${created} novo(s), ${updated} atualizado(s)).`,
          });
        }}
      />

      <CalendarManageModal
        calendar={managingCalendar}
        canDelete={
          managingCalendar
            ? managingCalendar.sourceType !== 'local' || localCalendars.length > 1
            : false
        }
        onClose={() => setManagingCalendarId(null)}
        onUpdated={async (message) => {
          await loadCalendarData();
          onShowToast({ text: message });
        }}
        onSync={handleSyncCalendar}
        syncing={managingCalendar ? Boolean(syncingCalendarIds[managingCalendar.id]) : false}
      />
    </div>
  );
}
