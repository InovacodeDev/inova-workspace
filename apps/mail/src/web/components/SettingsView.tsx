import { useEffect, useState } from 'react';
import {
  ArrowSquareOut,
  At,
  Bell,
  CalendarBlank,
  Check,
  EnvelopeSimple,
  Gear,
  Globe,
  HardDrive,
  Palette,
  PenNib,
  ShieldCheck,
  SignOut,
  Trash,
  User,
  UserCircle,
  UsersThree,
} from '@phosphor-icons/react';
import { apiFetch } from './api';
import { SecurityCredentialsPanel } from './SecurityAndAdminPanels';
import { applyThemePreference, formatBytes } from './theme';
import { Avatar, Button, SelectField, Switch, TextAreaField, TextField } from './UiPrimitives';
import type {
  DensityMode,
  StorageSummary,
  ThemePreference,
  UserSettingsData,
  WorkspaceUser,
} from './types';

export type SettingsTab =
  | 'general'
  | 'account'
  | 'appearance'
  | 'inbox'
  | 'signatures'
  | 'notifications'
  | 'calendar'
  | 'privacy'
  | 'domains'
  | 'storage'
  | 'admin';

interface SettingsViewProps {
  initialTab?: SettingsTab;
  user: WorkspaceUser;
  settings: UserSettingsData;
  storage: StorageSummary;
  domain: string;
  teamDomain: string;
  localDev?: boolean;
  onSaved: (options: { user: WorkspaceUser; settings: UserSettingsData }) => void;
  onStorageChanged: (storage: StorageSummary) => void;
  onShowToast: (options: { text: string }) => void;
}

const ACCOUNT_ITEMS: Array<{ id: SettingsTab; label: string; icon: typeof Gear }> = [
  { id: 'general', label: 'Geral', icon: Gear },
  { id: 'account', label: 'Conta e perfil', icon: UserCircle },
  { id: 'appearance', label: 'Aparência', icon: Palette },
  { id: 'inbox', label: 'Caixa de entrada', icon: EnvelopeSimple },
  { id: 'signatures', label: 'Assinaturas', icon: PenNib },
  { id: 'notifications', label: 'Notificações', icon: Bell },
  { id: 'calendar', label: 'Agenda', icon: CalendarBlank },
];

const SYSTEM_ITEMS: Array<{
  id: SettingsTab;
  label: string;
  icon: typeof Gear;
  adminOnly?: boolean;
}> = [
  { id: 'privacy', label: 'Privacidade e segurança', icon: ShieldCheck },
  { id: 'domains', label: 'Domínios próprios', icon: Globe },
  { id: 'storage', label: 'Plano e armazenamento', icon: HardDrive },
  { id: 'admin', label: 'Administração (Contas & SSO)', icon: UsersThree, adminOnly: true },
];

const LANGUAGE_OPTIONS = [
  { value: 'Português (Brasil)', label: 'Português (Brasil)' },
  { value: 'English (US)', label: 'English (US)' },
] as const;

const TIMEZONE_OPTIONS = [
  { value: 'America/Sao_Paulo', label: '(GMT-03:00) Brasília — America/Sao_Paulo' },
  { value: 'UTC', label: '(GMT+00:00) UTC' },
  { value: 'America/New_York', label: '(GMT-05:00) Eastern — America/New_York' },
] as const;

const DATE_FORMAT_OPTIONS: Array<{ value: UserSettingsData['dateFormat']; label: string }> = [
  { value: 'DD/MM/AAAA', label: 'DD/MM/AAAA (16/11/2026)' },
  { value: 'MM/DD/AAAA', label: 'MM/DD/AAAA (11/16/2026)' },
  { value: 'AAAA-MM-DD', label: 'AAAA-MM-DD (2026-11-16)' },
];

const FIRST_DAY_OPTIONS: Array<{ value: 'monday' | 'sunday'; label: string }> = [
  { value: 'monday', label: 'Segunda-feira' },
  { value: 'sunday', label: 'Domingo' },
];

const EVENT_DURATION_OPTIONS = [
  { value: '15', label: '15 minutos' },
  { value: '30', label: '30 minutos' },
  { value: '45', label: '45 minutos' },
  { value: '60', label: '60 minutos' },
] as const;

const REMINDER_OPTIONS = [
  { value: '5', label: '5 minutos antes' },
  { value: '10', label: '10 minutos antes' },
  { value: '15', label: '15 minutos antes' },
  { value: '30', label: '30 minutos antes' },
] as const;

export function SettingsView({
  initialTab = 'appearance',
  user,
  settings,
  storage,
  domain,
  teamDomain,
  localDev = false,
  onSaved,
  onStorageChanged,
  onShowToast,
}: SettingsViewProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [draftName, setDraftName] = useState(user.name);
  const [draftRecovery, setDraftRecovery] = useState(user.recoveryEmail ?? '');
  const [draftSettings, setDraftSettings] = useState<UserSettingsData>(settings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
      setActiveTab(initialTab);
    });
  }, [initialTab]);

  useEffect(() => {
    queueMicrotask(() => {
      setDraftName(user.name);
      setDraftRecovery(user.recoveryEmail ?? '');
      setDraftSettings(settings);
    });
  }, [user, settings]);

  const recoveryEmailInvalid =
    draftRecovery.trim().length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draftRecovery.trim());

  const isDirty =
    draftName !== user.name ||
    draftRecovery !== (user.recoveryEmail ?? '') ||
    JSON.stringify(draftSettings) !== JSON.stringify(settings);

  const handleThemeSelect = (theme: ThemePreference) => {
    setDraftSettings((prev) => ({ ...prev, theme }));
    applyThemePreference(theme);
  };

  const handleSave = async () => {
    if (recoveryEmailInvalid) return;
    setSaving(true);
    try {
      const response = await apiFetch<{ user: WorkspaceUser; settings: UserSettingsData }>(
        '/api/v1/settings',
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: draftName.trim() || user.name,
            recoveryEmail: draftRecovery.trim() ? draftRecovery.trim() : null,
            theme: draftSettings.theme,
            density: draftSettings.density,
            groupConversations: draftSettings.groupConversations,
            showPreview: draftSettings.showPreview,
            markReadOnOpen: draftSettings.markReadOnOpen,
            loadExternalImages: draftSettings.loadExternalImages,
            language: draftSettings.language,
            timeZone: draftSettings.timeZone,
            dateFormat: draftSettings.dateFormat,
            firstDayOfWeek: draftSettings.firstDayOfWeek,
            signature: draftSettings.signature,
            notifyDesktop: draftSettings.notifyDesktop,
            notifySound: draftSettings.notifySound,
            defaultEventMinutes: draftSettings.defaultEventMinutes,
            defaultReminderMinutes: draftSettings.defaultReminderMinutes,
          }),
        },
      );
      applyThemePreference(response.settings.theme);
      onSaved(response);
      onShowToast({ text: 'Configurações salvas.' });
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setDraftName(user.name);
    setDraftRecovery(user.recoveryEmail ?? '');
    setDraftSettings(settings);
    applyThemePreference(settings.theme);
  };

  const handleEmptyFolder = async (folder: 'trash' | 'spam') => {
    setSaving(true);
    try {
      const res = await apiFetch<{ deletedMessages: number; storage?: StorageSummary }>(
        '/api/v1/storage/empty',
        {
          method: 'POST',
          body: JSON.stringify({ folder }),
        },
      );
      if (res.storage) {
        onStorageChanged(res.storage);
      }
      onShowToast({
        text: `${res.deletedMessages} mensagem(ns) removida(s) permanentemente de ${
          folder === 'trash' ? 'Lixeira' : 'Spam'
        }.`,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    await apiFetch('/api/v1/public/logout', { method: 'POST' }).catch(() => {});
    const res = await apiFetch<{ ok: boolean; logoutUrl: string | null }>('/api/v1/auth/logout', {
      method: 'POST',
    });
    if (res.logoutUrl && window.location.hostname !== 'localhost') {
      window.location.href = res.logoutUrl;
      return;
    }
    onShowToast({ text: 'Sessão encerrada.' });
  };

  const activeLabel =
    [...ACCOUNT_ITEMS, ...SYSTEM_ITEMS].find((item) => item.id === activeTab)?.label ?? 'Aparência';
  const storagePercent = Math.min(
    100,
    Math.round((storage.usedBytes / Math.max(storage.quotaBytes, 1)) * 100),
  );

  return (
    <div className="flex h-full w-full overflow-hidden">
      <aside className="flex w-[248px] shrink-0 flex-col justify-between overflow-y-auto border-r border-border-subtle bg-bg-surface p-3">
        <div className="space-y-4">
          <div className="px-2.5 pt-1">
            <h2 className="text-heading-sm text-text-primary">Configurações</h2>
          </div>

          <ul className="space-y-0.5">
            {ACCOUNT_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setActiveTab(item.id)}
                    className={`flex h-9 w-full cursor-pointer items-center gap-3 rounded-[10px] px-2.5 text-[14px] transition-colors ${
                      active
                        ? 'bg-bg-selected font-semibold text-primary-subtle-text'
                        : 'font-medium text-text-primary hover:bg-bg-hover'
                    }`}
                  >
                    <Icon
                      size={20}
                      weight={active ? 'fill' : 'regular'}
                      className={active ? 'text-primary-fill' : 'text-text-secondary'}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="border-t border-border-subtle pt-3">
            <ul className="space-y-0.5">
              {SYSTEM_ITEMS.filter((item) => !item.adminOnly || user.role === 'admin').map(
                (item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => setActiveTab(item.id)}
                        className={`flex h-9 w-full cursor-pointer items-center gap-3 rounded-[10px] px-2.5 text-[14px] transition-colors ${
                          active
                            ? 'bg-bg-selected font-semibold text-primary-subtle-text'
                            : 'font-medium text-text-primary hover:bg-bg-hover'
                        }`}
                      >
                        <Icon
                          size={20}
                          weight={active ? 'fill' : 'regular'}
                          className={active ? 'text-primary-fill' : 'text-text-secondary'}
                        />
                        <span className="truncate">{item.label}</span>
                      </button>
                    </li>
                  );
                },
              )}
            </ul>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleLogout()}
          className="flex h-9 w-full cursor-pointer items-center gap-3 rounded-[10px] px-2.5 text-[14px] font-medium text-danger-fg hover:bg-danger-bg"
        >
          <SignOut size={20} />
          <span>Sair</span>
        </button>
      </aside>

      <section className="flex-1 overflow-y-auto bg-bg-canvas p-8">
        <div className="mx-auto max-w-[780px] space-y-6">
          <header className="space-y-1">
            <p className="text-label-sm text-text-tertiary">Configurações &rsaquo; {activeLabel}</p>
            <h1 className="text-heading-xl text-text-primary">{activeLabel}</h1>
          </header>

          {activeTab === 'appearance' && (
            <div className="space-y-5">
              <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1">
                <h2 className="text-heading-sm text-text-primary">Tema</h2>
                <p className="mt-1 text-body-sm text-text-secondary">
                  Escolha como o Inova Mail será exibido nesta estação de trabalho.
                </p>

                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {(
                    [
                      { id: 'light', title: 'Claro', desc: 'Superfícies claras e nítidas' },
                      { id: 'dark', title: 'Escuro', desc: 'Conforto visual noturno' },
                      { id: 'system', title: 'Sistema', desc: 'Segue o sistema operacional' },
                    ] as const
                  ).map((opt) => {
                    const selected = draftSettings.theme === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleThemeSelect(opt.id)}
                        className={`cursor-pointer rounded-[12px] border p-3 text-left transition-all ${
                          selected
                            ? 'border-primary-fill bg-primary-subtle ring-2 ring-primary-subtle'
                            : 'border-border-default bg-bg-surface hover:bg-bg-hover'
                        }`}
                      >
                        <div className="mb-3 h-20 overflow-hidden rounded-[8px] border border-border-subtle">
                          {opt.id === 'light' && (
                            <div className="flex h-full bg-[#F8F9FC] p-2">
                              <div className="w-5 rounded border border-[#E5E8F1] bg-white" />
                              <div className="ml-2 flex-1 space-y-1.5 rounded border border-[#E5E8F1] bg-white p-2">
                                <div className="h-2 w-12 rounded bg-[#5B33E6]" />
                                <div className="h-1.5 w-full rounded bg-[#E5E8F1]" />
                                <div className="h-1.5 w-2/3 rounded bg-[#E5E8F1]" />
                              </div>
                            </div>
                          )}
                          {opt.id === 'dark' && (
                            <div className="flex h-full bg-[#070B17] p-2">
                              <div className="w-5 rounded border border-[#1A2037] bg-[#0B1020]" />
                              <div className="ml-2 flex-1 space-y-1.5 rounded border border-[#232A44] bg-[#121829] p-2">
                                <div className="h-2 w-12 rounded bg-[#9472FF]" />
                                <div className="h-1.5 w-full rounded bg-[#232A44]" />
                                <div className="h-1.5 w-2/3 rounded bg-[#232A44]" />
                              </div>
                            </div>
                          )}
                          {opt.id === 'system' && (
                            <div className="flex h-full">
                              <div className="w-1/2 bg-[#F8F9FC] p-2">
                                <div className="h-full space-y-1.5 rounded border border-[#E5E8F1] bg-white p-1.5">
                                  <div className="h-2 w-8 rounded bg-[#5B33E6]" />
                                  <div className="h-1.5 w-full rounded bg-[#E5E8F1]" />
                                </div>
                              </div>
                              <div className="w-1/2 bg-[#070B17] p-2">
                                <div className="h-full space-y-1.5 rounded border border-[#232A44] bg-[#121829] p-1.5">
                                  <div className="h-2 w-8 rounded bg-[#9472FF]" />
                                  <div className="h-1.5 w-full rounded bg-[#232A44]" />
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-label-md text-text-primary">{opt.title}</span>
                          {selected && (
                            <Check size={16} className="text-primary-fill" weight="bold" />
                          )}
                        </div>
                        <p className="mt-0.5 text-body-sm text-text-secondary">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1">
                <h2 className="text-heading-sm text-text-primary">Densidade da lista</h2>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {(
                    [
                      {
                        id: 'comfortable' as DensityMode,
                        title: 'Confortável',
                        desc: 'Linhas de 76 px com trecho de leitura e espaçamento amplo',
                      },
                      {
                        id: 'compact' as DensityMode,
                        title: 'Compacta',
                        desc: 'Linhas de 52 px para visualizar mais conversas por tela',
                      },
                    ] as const
                  ).map((opt) => {
                    const selected = draftSettings.density === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setDraftSettings((prev) => ({ ...prev, density: opt.id }))}
                        className={`flex cursor-pointer items-start gap-3 rounded-[10px] border p-3.5 text-left transition-colors ${
                          selected
                            ? 'border-primary-fill bg-primary-subtle'
                            : 'border-border-default bg-bg-surface hover:bg-bg-hover'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`mt-0.5 h-[18px] w-[18px] shrink-0 rounded-full bg-bg-surface ${
                            selected
                              ? 'border-[5px] border-primary-fill'
                              : 'border-[1.5px] border-border-strong'
                          }`}
                        />
                        <div>
                          <span className="text-label-md text-text-primary">{opt.title}</span>
                          <p className="mt-0.5 text-body-sm text-text-secondary">{opt.desc}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1">
                <h2 className="text-heading-sm text-text-primary">Leitura</h2>
                <div className="mt-3 divide-y divide-border-subtle">
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-label-md text-text-primary">
                        Agrupar mensagens por conversa
                      </p>
                      <p className="text-body-sm text-text-secondary">
                        Exibe respostas relacionadas na mesma linha do tempo.
                      </p>
                    </div>
                    <Switch
                      label="Agrupar mensagens por conversa"
                      checked={draftSettings.groupConversations}
                      onChange={(checked) =>
                        setDraftSettings((prev) => ({ ...prev, groupConversations: checked }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-label-md text-text-primary">Mostrar trecho na lista</p>
                      <p className="text-body-sm text-text-secondary">
                        Pré-visualiza o início da mensagem abaixo do assunto.
                      </p>
                    </div>
                    <Switch
                      label="Mostrar trecho na lista"
                      checked={draftSettings.showPreview}
                      onChange={(checked) =>
                        setDraftSettings((prev) => ({ ...prev, showPreview: checked }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-label-md text-text-primary">Marcar como lida ao abrir</p>
                      <p className="text-body-sm text-text-secondary">
                        Remove o marcador de não lida automaticamente ao selecionar.
                      </p>
                    </div>
                    <Switch
                      label="Marcar como lida ao abrir"
                      checked={draftSettings.markReadOnOpen}
                      onChange={(checked) =>
                        setDraftSettings((prev) => ({ ...prev, markReadOnOpen: checked }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-label-md text-text-primary">Carregar imagens externas</p>
                      <p className="text-body-sm text-text-secondary">
                        Quando desativado, protege contra pixels de rastreamento.
                      </p>
                    </div>
                    <Switch
                      label="Carregar imagens externas"
                      checked={draftSettings.loadExternalImages}
                      onChange={(checked) =>
                        setDraftSettings((prev) => ({ ...prev, loadExternalImages: checked }))
                      }
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1">
                <h2 className="text-heading-sm text-text-primary">Idioma e região</h2>
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <SelectField
                    label="Idioma"
                    value={draftSettings.language}
                    options={LANGUAGE_OPTIONS}
                    onChange={(value) => setDraftSettings((prev) => ({ ...prev, language: value }))}
                  />
                  <SelectField
                    label="Fuso horário"
                    value={draftSettings.timeZone}
                    options={TIMEZONE_OPTIONS}
                    onChange={(value) => setDraftSettings((prev) => ({ ...prev, timeZone: value }))}
                  />
                  <SelectField
                    label="Formato de data"
                    value={draftSettings.dateFormat}
                    options={DATE_FORMAT_OPTIONS}
                    onChange={(value) =>
                      setDraftSettings((prev) => ({ ...prev, dateFormat: value }))
                    }
                  />
                  <SelectField
                    label="Primeiro dia da semana"
                    value={draftSettings.firstDayOfWeek}
                    options={FIRST_DAY_OPTIONS}
                    onChange={(value) =>
                      setDraftSettings((prev) => ({ ...prev, firstDayOfWeek: value }))
                    }
                  />
                </div>
              </div>
            </div>
          )}

          {activeTab === 'general' && (
            <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-5">
              <div>
                <h2 className="text-heading-sm text-text-primary">Idioma, região e preferências</h2>
                <p className="mt-1 text-body-sm text-text-secondary">
                  Configurações principais sincronizadas com sua conta @{domain}.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SelectField
                  label="Idioma"
                  value={draftSettings.language}
                  options={LANGUAGE_OPTIONS}
                  onChange={(value) => setDraftSettings((prev) => ({ ...prev, language: value }))}
                />
                <SelectField
                  label="Fuso horário"
                  value={draftSettings.timeZone}
                  options={TIMEZONE_OPTIONS}
                  onChange={(value) => setDraftSettings((prev) => ({ ...prev, timeZone: value }))}
                />
                <SelectField
                  label="Formato de data"
                  value={draftSettings.dateFormat}
                  options={DATE_FORMAT_OPTIONS}
                  onChange={(value) => setDraftSettings((prev) => ({ ...prev, dateFormat: value }))}
                />
                <SelectField
                  label="Primeiro dia da semana"
                  value={draftSettings.firstDayOfWeek}
                  options={FIRST_DAY_OPTIONS}
                  onChange={(value) =>
                    setDraftSettings((prev) => ({ ...prev, firstDayOfWeek: value }))
                  }
                />
              </div>
            </div>
          )}

          {activeTab === 'account' && (
            <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-5">
              <div className="flex items-center gap-4">
                <Avatar name={draftName || user.name} size="lg" />
                <div>
                  <p className="text-heading-sm text-text-primary">{draftName}</p>
                  <p className="text-body-sm text-text-secondary">{user.email}</p>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextField
                  label="Nome de exibição"
                  leadingIcon={<User size={18} />}
                  value={draftName}
                  onChange={(event) => setDraftName(event.target.value)}
                />
                <TextField
                  label="E-mail de recuperação"
                  type="email"
                  leadingIcon={<At size={18} />}
                  value={draftRecovery}
                  onChange={(event) => setDraftRecovery(event.target.value)}
                  placeholder="pessoal@exemplo.com"
                  error={
                    recoveryEmailInvalid ? 'Digite um e-mail válido, ex.: nome@dominio.com' : null
                  }
                />
              </div>
            </div>
          )}

          {activeTab === 'inbox' && (
            <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
              <h2 className="text-heading-sm text-text-primary">
                Comportamento da Caixa de entrada
              </h2>
              <div className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3.5 text-body-sm text-text-secondary">
                Recebimento via Cloudflare Email Routing ativo para @{domain}. O envio externo
                permanece bloqueado nesta fase inicial.
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-label-md text-text-primary">Marcar como lida ao abrir</span>
                <Switch
                  label="Marcar como lida ao abrir"
                  checked={draftSettings.markReadOnOpen}
                  onChange={(checked) =>
                    setDraftSettings((prev) => ({ ...prev, markReadOnOpen: checked }))
                  }
                />
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-label-md text-text-primary">
                  Agrupar mensagens por conversa
                </span>
                <Switch
                  label="Agrupar mensagens por conversa"
                  checked={draftSettings.groupConversations}
                  onChange={(checked) =>
                    setDraftSettings((prev) => ({ ...prev, groupConversations: checked }))
                  }
                />
              </div>
            </div>
          )}

          {activeTab === 'signatures' && (
            <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
              <h2 className="text-heading-sm text-text-primary">Assinatura de e-mail</h2>
              <TextAreaField
                rows={6}
                value={draftSettings.signature}
                onChange={(event) =>
                  setDraftSettings((prev) => ({ ...prev, signature: event.target.value }))
                }
                placeholder="Atenciosamente,&#10;Seu Nome — NovaCode"
              />
            </div>
          )}

          {activeTab === 'notifications' && (
            <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-3">
              <h2 className="text-heading-sm text-text-primary">Notificações</h2>
              <div className="flex items-center justify-between py-2">
                <div>
                  <p className="text-label-md text-text-primary">Alertas na área de trabalho</p>
                  <p className="text-body-sm text-text-secondary">
                    Notificar ao receber novas mensagens em @{domain}.
                  </p>
                </div>
                <Switch
                  label="Alertas na área de trabalho"
                  checked={draftSettings.notifyDesktop}
                  onChange={(checked) =>
                    setDraftSettings((prev) => ({ ...prev, notifyDesktop: checked }))
                  }
                />
              </div>
              <div className="flex items-center justify-between py-2">
                <div>
                  <p className="text-label-md text-text-primary">Sons de notificação</p>
                  <p className="text-body-sm text-text-secondary">
                    Reproduzir sinal sonoro discreto para lembretes da Agenda.
                  </p>
                </div>
                <Switch
                  label="Sons de notificação"
                  checked={draftSettings.notifySound}
                  onChange={(checked) =>
                    setDraftSettings((prev) => ({ ...prev, notifySound: checked }))
                  }
                />
              </div>
            </div>
          )}

          {activeTab === 'calendar' && (
            <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
              <h2 className="text-heading-sm text-text-primary">Padrões da Agenda</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SelectField
                  label="Duração padrão dos eventos"
                  value={String(draftSettings.defaultEventMinutes)}
                  options={EVENT_DURATION_OPTIONS}
                  onChange={(value) =>
                    setDraftSettings((prev) => ({
                      ...prev,
                      defaultEventMinutes: Number(value),
                    }))
                  }
                />
                <SelectField
                  label="Lembrete padrão"
                  value={String(draftSettings.defaultReminderMinutes)}
                  options={REMINDER_OPTIONS}
                  onChange={(value) =>
                    setDraftSettings((prev) => ({
                      ...prev,
                      defaultReminderMinutes: Number(value),
                    }))
                  }
                />
              </div>
            </div>
          )}

          {activeTab === 'privacy' && (
            <div className="space-y-4">
              <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
                <h2 className="text-heading-sm text-text-primary">Privacidade e leitura</h2>
                <p className="text-body-sm text-text-secondary">
                  Sessão protegida por InovaMail SSO e Cloudflare Access Zero Trust ({teamDomain}).
                </p>
                <div className="flex items-center justify-between py-2">
                  <div>
                    <p className="text-label-md text-text-primary">Carregar imagens externas</p>
                    <p className="text-body-sm text-text-secondary">
                      Bloqueia pixels externos por padrão durante a leitura de HTML.
                    </p>
                  </div>
                  <Switch
                    label="Carregar imagens externas"
                    checked={draftSettings.loadExternalImages}
                    onChange={(checked) =>
                      setDraftSettings((prev) => ({ ...prev, loadExternalImages: checked }))
                    }
                  />
                </div>
              </div>

              <SecurityCredentialsPanel onShowToast={onShowToast} />
            </div>
          )}

          {activeTab === 'admin' && user.role === 'admin' && (
            <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-heading-sm text-text-primary">
                    Administração do Workspace (InovaAdmin)
                  </h2>
                  <p className="text-body-sm text-text-secondary">
                    Contas corporativas, aplicações OIDC/SSO, caixas compartilhadas, feature flags e
                    logs de auditoria são gerenciados centralmente no InovaAdmin.
                  </p>
                </div>
                <a
                  href={localDev ? 'http://localhost:8789' : `https://admin.${domain}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-[10px] bg-primary-fill px-4 text-label-md text-primary-on shadow-e1 transition-colors hover:bg-primary-hover"
                >
                  <span>
                    {localDev
                      ? 'Abrir InovaAdmin (localhost:8789)'
                      : `Abrir InovaAdmin (admin.${domain})`}
                  </span>
                  <ArrowSquareOut size={16} />
                </a>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3.5">
                  <p className="text-label-md text-text-primary">Contas e caixas compartilhadas</p>
                  <p className="text-body-sm text-text-secondary">
                    Provisione usuários, regenere tokens de ativação e administre permissões de
                    caixas da equipe.
                  </p>
                </div>
                <div className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3.5">
                  <p className="text-label-md text-text-primary">SSO, feature flags e auditoria</p>
                  <p className="text-body-sm text-text-secondary">
                    Configure clientes OIDC, controle acesso aos aplicativos e acompanhe eventos
                    críticos em tempo real.
                  </p>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'domains' && (
            <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-heading-sm text-text-primary">{domain}</h2>
                  <p className="text-body-sm text-text-secondary">
                    Cloudflare Email Routing conectado ao Worker de entrada.
                  </p>
                </div>
                <span className="rounded-full bg-success-bg px-3 py-1 text-label-sm text-success-fg">
                  Recebimento ativo
                </span>
              </div>
              <div className="rounded-[10px] bg-bg-sunken p-3 text-body-sm text-text-secondary">
                Envio SMTP/API externo desabilitado por diretriz de projeto nesta fase.
              </div>
            </div>
          )}

          {activeTab === 'storage' && (
            <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-heading-sm text-text-primary">Uso de armazenamento</h2>
                  <p className="text-body-sm text-text-secondary">
                    {formatBytes(storage.usedBytes)} utilizados de {formatBytes(storage.quotaBytes)}{' '}
                    ({storagePercent}%)
                  </p>
                </div>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-bg-sunken">
                <div
                  className="h-full rounded-full bg-primary-fill"
                  style={{ width: `${Math.max(4, storagePercent)}%` }}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-[10px] border border-border-subtle p-3">
                  <p className="text-label-sm text-text-tertiary">Mensagens</p>
                  <p className="mt-1 text-heading-sm text-text-primary">{storage.mailCount}</p>
                </div>
                <div className="rounded-[10px] border border-border-subtle p-3">
                  <p className="text-label-sm text-text-tertiary">Anexos no R2</p>
                  <p className="mt-1 text-heading-sm text-text-primary">
                    {formatBytes(storage.mailAttachmentBytes)}
                  </p>
                </div>
                <div className="rounded-[10px] border border-border-subtle p-3">
                  <p className="text-label-sm text-text-tertiary">Arquivos Drive R2</p>
                  <p className="mt-1 text-heading-sm text-text-primary">
                    {formatBytes(storage.fileBytes)}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-3 pt-2">
                <Button
                  variant="secondary"
                  disabled={saving || storage.trashCount === 0}
                  onClick={() => void handleEmptyFolder('trash')}
                >
                  <Trash size={16} />
                  <span>Esvaziar Lixeira ({storage.trashCount})</span>
                </Button>
                <Button
                  variant="secondary"
                  disabled={saving || storage.spamCount === 0}
                  onClick={() => void handleEmptyFolder('spam')}
                >
                  <Trash size={16} />
                  <span>Esvaziar Spam ({storage.spamCount})</span>
                </Button>
              </div>
            </div>
          )}

          {isDirty && (
            <div className="sticky bottom-4 flex items-center justify-between rounded-[14px] border border-border-default bg-bg-raised px-5 py-3 shadow-e3">
              <span className="text-body-sm text-text-secondary">
                Você possui alterações não salvas.
              </span>
              <div className="flex items-center gap-2">
                <Button variant="ghost" disabled={saving} onClick={handleCancel}>
                  Cancelar
                </Button>
                <Button
                  variant="primary"
                  disabled={saving || recoveryEmailInvalid}
                  onClick={() => void handleSave()}
                >
                  Salvar alterações
                </Button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
