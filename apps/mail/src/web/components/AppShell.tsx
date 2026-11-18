import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Bell,
  CalendarBlank,
  EnvelopeSimple,
  Gear,
  MagnifyingGlass,
  Moon,
  Question,
  Sun,
  X,
} from '@phosphor-icons/react';
import { apiFetch } from './api';
import { AppLauncherMenu } from './AppLauncherMenu';
import { BrandLogo } from './BrandLogo';
import { Avatar, Button, IconButton, ModalDialog } from './UiPrimitives';
import { resolveEffectiveTheme } from './theme';
import type { NavSection, SearchResults, ThemePreference, WorkspaceUser } from './types';

interface AppShellProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  calendarEnabled?: boolean;
  user: WorkspaceUser;
  domain: string;
  localDev: boolean;
  enabledFeatures?: ReadonlyArray<string>;
  unreadCount: number;
  themePreference: ThemePreference;
  onToggleTheme: () => void;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSelectSearchThread: (threadId: string) => void;
  onComposeTo: (email: string) => void;
  onSelectSearchEvent: (startsAt: string) => void;
  sidebar: ReactNode;
  children: ReactNode;
}

const SHORTCUTS: Array<{ keys: string; description: string }> = [
  { keys: '/', description: 'Focar busca global' },
  { keys: 'C', description: 'Escrever nova mensagem' },
  { keys: 'E', description: 'Arquivar conversa selecionada' },
  { keys: '#', description: 'Mover conversa para a lixeira' },
  { keys: 'U', description: 'Marcar como lida ou não lida' },
  { keys: 'S', description: 'Adicionar ou remover estrela' },
  { keys: '?', description: 'Abrir atalhos de teclado' },
];

export function AppShell({
  activeSection,
  onSelectSection,
  calendarEnabled = true,
  user,
  domain,
  localDev,
  enabledFeatures,
  unreadCount,
  themePreference,
  onToggleTheme,
  searchQuery,
  onSearchQueryChange,
  onSelectSearchThread,
  onComposeTo,
  onSelectSearchEvent,
  sidebar,
  children,
}: AppShellProps) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searching, setSearching] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const effectiveTheme = resolveEffectiveTheme(themePreference);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (isInput) return;

      if (event.key === '/') {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (event.key === '?') {
        event.preventDefault();
        setHelpOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      queueMicrotask(() => {
        setSearchResults(null);
        setSearching(false);
      });
      return;
    }

    let cancelled = false;
    queueMicrotask(() => setSearching(true));
    const timer = setTimeout(() => {
      void apiFetch<SearchResults>(`/api/v1/search?q=${encodeURIComponent(trimmed)}`)
        .then((res) => {
          if (!cancelled) {
            setSearchResults(res);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSearchResults(null);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setSearching(false);
          }
        });
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-bg-canvas text-text-primary">
      <nav
        aria-label="Navegação principal"
        className="flex w-[72px] shrink-0 flex-col items-center justify-between border-r border-border-subtle bg-bg-surface py-4"
      >
        <div className="flex flex-col items-center gap-5">
          <button
            type="button"
            onClick={() => onSelectSection('mail')}
            aria-label="Ir para o Inova Mail"
            className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-[12px] hover:bg-bg-hover"
          >
            <BrandLogo compact size={32} />
          </button>

          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => onSelectSection('mail')}
              className={`relative flex w-14 cursor-pointer flex-col items-center gap-1 rounded-[10px] py-2 transition-colors ${
                activeSection === 'mail'
                  ? 'bg-primary-subtle text-primary-subtle-text'
                  : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
              }`}
            >
              <EnvelopeSimple size={22} weight={activeSection === 'mail' ? 'fill' : 'regular'} />
              <span className="text-[11px] font-medium leading-none">E-mail</span>
              {unreadCount > 0 && (
                <span className="absolute right-1.5 top-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-accent-fill px-1 text-[10px] font-semibold leading-4 text-accent-on">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>

            {calendarEnabled && (
              <button
                type="button"
                onClick={() => onSelectSection('calendar')}
                className={`flex w-14 cursor-pointer flex-col items-center gap-1 rounded-[10px] py-2 transition-colors ${
                  activeSection === 'calendar'
                    ? 'bg-primary-subtle text-primary-subtle-text'
                    : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
                }`}
              >
                <CalendarBlank
                  size={22}
                  weight={activeSection === 'calendar' ? 'fill' : 'regular'}
                />
                <span className="text-[11px] font-medium leading-none">Agenda</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onSelectSection('settings')}
              className={`flex w-14 cursor-pointer flex-col items-center gap-1 rounded-[10px] py-2 transition-colors ${
                activeSection === 'settings'
                  ? 'bg-primary-subtle text-primary-subtle-text'
                  : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
              }`}
            >
              <Gear size={22} weight={activeSection === 'settings' ? 'fill' : 'regular'} />
              <span className="text-[11px] font-medium leading-none">Config</span>
            </button>
          </div>
        </div>

        <div className="relative flex flex-col items-center gap-3">
          <IconButton
            label="Notificações"
            active={notificationsOpen}
            onClick={() => setNotificationsOpen((prev) => !prev)}
          >
            <Bell size={20} weight={notificationsOpen ? 'fill' : 'regular'} />
          </IconButton>

          {notificationsOpen && (
            <div className="fixed bottom-16 left-20 z-40 w-80 rounded-[14px] border border-border-default bg-bg-raised p-4 shadow-e3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-label-md text-text-primary">Central de notificações</span>
                <button
                  type="button"
                  onClick={() => setNotificationsOpen(false)}
                  aria-label="Fechar notificações"
                  className="cursor-pointer text-text-tertiary hover:text-text-primary"
                >
                  <X size={16} />
                </button>
              </div>
              <p className="text-body-sm text-text-secondary">
                {unreadCount > 0
                  ? `Você possui ${unreadCount} conversa(s) não lida(s) na caixa ${user.email}.`
                  : 'Tudo em dia! Nenhuma pendência não lida.'}
              </p>
              <div className="mt-3 flex gap-2">
                <Button
                  size="sm"
                  variant="tonal"
                  onClick={() => {
                    setNotificationsOpen(false);
                    onSelectSection('mail');
                  }}
                >
                  Abrir Caixa de entrada
                </Button>
                {calendarEnabled && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setNotificationsOpen(false);
                      onSelectSection('calendar');
                    }}
                  >
                    Ver Agenda
                  </Button>
                )}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => onSelectSection('settings')}
            aria-label={`Conta ${user.name}`}
            title={`${user.name} (${user.email})`}
            className="cursor-pointer rounded-full p-0.5 hover:ring-2 hover:ring-primary-fill"
          >
            <Avatar name={user.name} size="lg" />
          </button>
        </div>
      </nav>

      {sidebar}

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-border-subtle bg-bg-surface px-5">
          <div className="relative w-full max-w-[560px]">
            <div className="flex h-10 items-center gap-2.5 rounded-[10px] border border-border-default bg-bg-sunken px-3 focus-within:border-primary-fill focus-within:bg-bg-surface focus-within:ring-3 focus-within:ring-primary-subtle">
              <MagnifyingGlass size={18} className="shrink-0 text-text-tertiary" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
                onChange={(event) => {
                  onSearchQueryChange(event.target.value);
                  setSearchOpen(true);
                }}
                placeholder="Buscar em e-mails, contatos e eventos"
                aria-label="Buscar em e-mails, contatos e eventos"
                className="w-full bg-transparent text-[14px] text-text-primary placeholder:text-text-tertiary focus:outline-none"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => onSearchQueryChange('')}
                  aria-label="Limpar busca"
                  className="cursor-pointer text-text-tertiary hover:text-text-primary"
                >
                  <X size={16} />
                </button>
              ) : (
                <kbd className="rounded-[4px] border border-border-default bg-bg-surface px-1.5 py-0.5 text-mono-sm text-text-tertiary">
                  /
                </kbd>
              )}
            </div>

            {searchOpen && searchQuery.trim().length > 0 && (
              <div className="absolute left-0 right-0 top-12 z-40 max-h-[420px] overflow-y-auto rounded-[14px] border border-border-default bg-bg-raised p-3 shadow-e3">
                {searching && (
                  <p className="px-2 py-2 text-body-sm text-text-tertiary">Buscando...</p>
                )}
                {!searching && searchResults && (
                  <div className="space-y-3">
                    {searchResults.emails.length > 0 && (
                      <div>
                        <p className="px-2 pb-1 text-overline text-text-tertiary">E-mails</p>
                        <ul className="space-y-1">
                          {searchResults.emails.map((item) => (
                            <li key={item.id}>
                              <button
                                type="button"
                                onMouseDown={(event) => {
                                  event.preventDefault();
                                  onSelectSearchThread(item.threadId);
                                  setSearchOpen(false);
                                }}
                                className="flex w-full cursor-pointer items-center justify-between rounded-[6px] px-2.5 py-2 text-left hover:bg-bg-hover"
                              >
                                <div className="min-w-0 pr-3">
                                  <p className="truncate text-label-md text-text-primary">
                                    {item.subject}
                                  </p>
                                  <p className="truncate text-body-sm text-text-secondary">
                                    {item.fromName} · {item.snippet}
                                  </p>
                                </div>
                                <span className="shrink-0 text-label-sm text-text-tertiary">
                                  {new Date(item.receivedAt).toLocaleDateString('pt-BR', {
                                    day: '2-digit',
                                    month: 'short',
                                  })}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {searchResults.contacts.length > 0 && (
                      <div>
                        <p className="px-2 pb-1 text-overline text-text-tertiary">Contatos</p>
                        <ul className="space-y-1">
                          {searchResults.contacts.map((contact) => (
                            <li key={contact.email}>
                              <button
                                type="button"
                                onMouseDown={(event) => {
                                  event.preventDefault();
                                  onComposeTo(contact.email);
                                  setSearchOpen(false);
                                }}
                                className="flex w-full cursor-pointer items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left hover:bg-bg-hover"
                              >
                                <Avatar name={contact.name} size="sm" />
                                <div className="min-w-0">
                                  <p className="truncate text-label-md text-text-primary">
                                    {contact.name}
                                  </p>
                                  <p className="truncate text-label-sm text-text-tertiary">
                                    {contact.email}
                                  </p>
                                </div>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {searchResults.events.length > 0 && (
                      <div>
                        <p className="px-2 pb-1 text-overline text-text-tertiary">Eventos</p>
                        <ul className="space-y-1">
                          {searchResults.events.map((ev) => (
                            <li key={ev.id}>
                              <button
                                type="button"
                                onMouseDown={(event) => {
                                  event.preventDefault();
                                  onSelectSearchEvent(ev.startsAt);
                                  setSearchOpen(false);
                                }}
                                className="flex w-full cursor-pointer items-center justify-between rounded-[6px] px-2.5 py-2 text-left hover:bg-bg-hover"
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <span
                                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: ev.calendarColor }}
                                  />
                                  <span className="truncate text-label-md text-text-primary">
                                    {ev.title}
                                  </span>
                                </div>
                                <span className="shrink-0 text-label-sm text-text-tertiary">
                                  {new Date(ev.startsAt).toLocaleDateString('pt-BR', {
                                    day: '2-digit',
                                    month: 'short',
                                  })}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {searchResults.emails.length === 0 &&
                      searchResults.contacts.length === 0 &&
                      searchResults.events.length === 0 && (
                        <p className="px-2 py-3 text-center text-body-sm text-text-tertiary">
                          Nenhum resultado encontrado para "{searchQuery}".
                        </p>
                      )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <IconButton
              label={
                effectiveTheme === 'dark' ? 'Alternar para tema claro' : 'Alternar para tema escuro'
              }
              onClick={onToggleTheme}
            >
              {effectiveTheme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
            </IconButton>
            <IconButton label="Atalhos de teclado" onClick={() => setHelpOpen(true)}>
              <Question size={20} />
            </IconButton>
            <AppLauncherMenu
              currentApp="mail"
              domain={domain}
              localDev={localDev}
              userRole={user.role}
              enabledFeatures={enabledFeatures}
            />
          </div>
        </header>

        <main className="flex min-h-0 flex-1 overflow-hidden">{children}</main>
      </div>

      <ModalDialog open={helpOpen} onClose={() => setHelpOpen(false)} title="Atalhos de teclado">
        <div className="space-y-2">
          {SHORTCUTS.map((item) => (
            <div
              key={item.keys}
              className="flex items-center justify-between rounded-[6px] border border-border-subtle bg-bg-surface px-3 py-2"
            >
              <span className="text-body-md text-text-primary">{item.description}</span>
              <kbd className="rounded-[4px] border border-border-default bg-bg-sunken px-2 py-0.5 text-mono-sm text-text-secondary">
                {item.keys}
              </kbd>
            </div>
          ))}
        </div>
      </ModalDialog>
    </div>
  );
}
