import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import {
  Bell,
  CalendarBlank,
  EnvelopeSimple,
  Gear,
  List,
  MagnifyingGlass,
  Moon,
  Question,
  Sun,
  X,
} from '@phosphor-icons/react';
import { apiFetch } from './api';
import { AppLauncherMenu } from './AppLauncherMenu';
import { BrandLogo } from './BrandLogo';
import { ProfileMenu } from './ProfileMenu';
import { Avatar, Button, IconButton, LabelChip, ModalDialog } from './UiPrimitives';
import { resolveEffectiveTheme } from './theme';
import type { NavSection, SearchResults, ThemePreference, WorkspaceUser } from './types';

const SidebarSlotContext = createContext<HTMLDivElement | null>(null);

export function SidebarPortal({ children }: { children: ReactNode }) {
  const slot = useContext(SidebarSlotContext);
  if (!slot) return null;
  return createPortal(children, slot);
}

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
  onLogout: () => void | Promise<void>;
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
  onLogout,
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [desktopSlot, setDesktopSlot] = useState<HTMLDivElement | null>(null);
  const [mobileSlot, setMobileSlot] = useState<HTMLDivElement | null>(null);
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

  const activeSlot = mobileMenuOpen && mobileSlot ? mobileSlot : desktopSlot;

  const renderSidebarContent = (slotRef: (node: HTMLDivElement | null) => void) => (
    <div className="flex h-full flex-col gap-5 p-4">
      <div className="flex items-center justify-between px-1">
        <button
          type="button"
          onClick={() => {
            onSelectSection('mail');
            setMobileMenuOpen(false);
          }}
          aria-label="Ir para o Inova Mail"
          className="cursor-pointer rounded-[8px] focus-visible:outline-2 focus-visible:outline-primary-fill"
        >
          <BrandLogo />
        </button>
        <div className="lg:hidden">
          <IconButton label="Fechar menu" size="sm" onClick={() => setMobileMenuOpen(false)}>
            <X size={18} />
          </IconButton>
        </div>
      </div>

      <nav aria-label="Navegação principal" className="space-y-1">
        <button
          type="button"
          onClick={() => {
            onSelectSection('mail');
            setMobileMenuOpen(false);
          }}
          className={`flex w-full cursor-pointer items-center justify-between rounded-[10px] px-3 py-2 text-left text-label-md transition-colors ${
            activeSection === 'mail'
              ? 'bg-primary-subtle font-semibold text-primary-subtle-text'
              : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <EnvelopeSimple size={18} weight={activeSection === 'mail' ? 'fill' : 'regular'} />
            <span>E-mail</span>
          </span>
          {unreadCount > 0 && (
            <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-accent-fill px-1.5 text-[11px] font-semibold leading-5 text-accent-on">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>

        {calendarEnabled && (
          <button
            type="button"
            onClick={() => {
              onSelectSection('calendar');
              setMobileMenuOpen(false);
            }}
            className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-label-md transition-colors ${
              activeSection === 'calendar'
                ? 'bg-primary-subtle font-semibold text-primary-subtle-text'
                : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
            }`}
          >
            <CalendarBlank size={18} weight={activeSection === 'calendar' ? 'fill' : 'regular'} />
            <span>Agenda</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            onSelectSection('settings');
            setMobileMenuOpen(false);
          }}
          className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-label-md transition-colors ${
            activeSection === 'settings'
              ? 'bg-primary-subtle font-semibold text-primary-subtle-text'
              : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
          }`}
        >
          <Gear size={18} weight={activeSection === 'settings' ? 'fill' : 'regular'} />
          <span>Configurações</span>
        </button>
      </nav>

      <div
        ref={slotRef}
        className="flex min-h-0 flex-1 flex-col border-t border-border-subtle pt-4"
      >
        {sidebar}
      </div>
    </div>
  );

  return (
    <SidebarSlotContext.Provider value={activeSlot}>
      <div className="flex h-screen w-screen overflow-hidden bg-bg-canvas text-text-primary">
        <aside className="hidden w-[256px] shrink-0 overflow-y-auto border-r border-border-subtle bg-bg-surface lg:block">
          {renderSidebarContent(setDesktopSlot)}
        </aside>

        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <button
              type="button"
              aria-label="Fechar navegação"
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-black/50"
            />
            <aside className="relative z-10 h-full w-[272px] overflow-y-auto border-r border-border-subtle bg-bg-surface shadow-e4">
              {renderSidebarContent(setMobileSlot)}
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-border-subtle bg-bg-surface px-4 sm:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div className="lg:hidden">
                <IconButton label="Abrir menu" onClick={() => setMobileMenuOpen(true)}>
                  <List size={20} />
                </IconButton>
              </div>

              <div className="relative w-full max-w-[480px]">
                <div className="flex h-10 items-center gap-2 rounded-[10px] border border-border-default bg-bg-sunken px-3 focus-within:border-primary-fill focus-within:bg-bg-surface focus-within:ring-3 focus-within:ring-primary-subtle">
                  <MagnifyingGlass size={17} className="shrink-0 text-text-tertiary" />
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
                    className="w-full bg-transparent text-body-md text-text-primary placeholder:text-text-tertiary focus:outline-none"
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => onSearchQueryChange('')}
                      aria-label="Limpar busca"
                      className="cursor-pointer text-text-tertiary hover:text-text-primary"
                    >
                      <X size={15} />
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
            </div>

            <div className="relative flex items-center gap-2.5">
              {localDev && <LabelChip name="Local" tone="warning" />}

              <IconButton
                label="Notificações"
                active={notificationsOpen}
                onClick={() => setNotificationsOpen((prev) => !prev)}
              >
                <Bell size={20} weight={notificationsOpen ? 'fill' : 'regular'} />
              </IconButton>

              {notificationsOpen && (
                <div className="absolute right-0 top-12 z-40 w-80 rounded-[14px] border border-border-default bg-bg-raised p-4 shadow-e3">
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

              <IconButton label="Atalhos de teclado" onClick={() => setHelpOpen(true)}>
                <Question size={20} />
              </IconButton>

              <IconButton
                label={
                  effectiveTheme === 'dark'
                    ? 'Alternar para tema claro'
                    : 'Alternar para tema escuro'
                }
                onClick={onToggleTheme}
              >
                {effectiveTheme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
              </IconButton>

              <AppLauncherMenu
                currentApp="mail"
                domain={domain}
                localDev={localDev}
                userRole={user.role}
                enabledFeatures={enabledFeatures}
              />

              <ProfileMenu
                name={user.name}
                email={user.email}
                role={user.role}
                onOpenSettings={() => onSelectSection('settings')}
                onLogout={onLogout}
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
    </SidebarSlotContext.Provider>
  );
}
