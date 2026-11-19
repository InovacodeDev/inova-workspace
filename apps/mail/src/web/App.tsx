import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from './components/api';
import { AppShell } from './components/AppShell';
import { AccountActivationView, SsoLoginView } from './components/AuthViews';
import { BrandLogo } from './components/BrandLogo';
import { CalendarView } from './components/CalendarView';
import type { CalendarViewSnapshot } from './components/CalendarView';
import { MailView } from './components/MailView';
import type { MailViewFilterSnapshot } from './components/MailView';
import {
  loadInitialMailState,
  parseMailUrlParams,
  saveMailState,
  syncMailUrl,
} from './components/mailState';
import { SettingsView } from './components/SettingsView';
import type { SettingsTab } from './components/SettingsView';
import {
  applyThemePreference,
  getStoredThemePreference,
  toggleQuickTheme,
} from './components/theme';
import { ToastBanner } from './components/UiPrimitives';
import type {
  NavSection,
  StorageSummary,
  ThemePreference,
  UserSettingsData,
  WorkspaceBootstrap,
  WorkspaceUser,
} from './components/types';

interface MailUnreadSyncResponse {
  counts: {
    inboxUnread: number;
  };
}

interface ToastState {
  id: string;
  text: string;
  onUndo?: () => void;
}

export function App() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const isActivationRoute = pathname === '/activate';
  const isSsoLoginRoute = pathname === '/sso/login';
  const isPublicAuthRoute = isActivationRoute || isSsoLoginRoute;

  const initialStateRef = useRef(isPublicAuthRoute ? null : loadInitialMailState());
  const skipNextHistoryPushRef = useRef(true);
  const nextNavModeRef = useRef<'replace' | 'push'>('replace');

  const [bootstrap, setBootstrap] = useState<WorkspaceBootstrap | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<NavSection>(
    () => initialStateRef.current?.state.section ?? 'mail',
  );
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(
    () => initialStateRef.current?.state.settingsTab ?? 'appearance',
  );
  const [unreadCount, setUnreadCount] = useState(0);
  const [searchQuery, setSearchQuery] = useState(() => initialStateRef.current?.state.q ?? '');
  const [mailViewState, setMailViewState] = useState<MailViewFilterSnapshot>(() => ({
    folder: initialStateRef.current?.state.folder ?? 'inbox',
    category: initialStateRef.current?.state.category ?? 'primary',
    labelId: initialStateRef.current?.state.labelId ?? '',
    unread: initialStateRef.current?.state.unread ?? false,
    attachment: initialStateRef.current?.state.attachment ?? false,
    threadId: initialStateRef.current?.state.threadId ?? '',
  }));
  const [mailSyncVersion, setMailSyncVersion] = useState(0);
  const [calendarViewState, setCalendarViewState] = useState<CalendarViewSnapshot>(() => ({
    viewMode: initialStateRef.current?.state.calView ?? 'week',
    date: initialStateRef.current?.state.calDate ?? '',
  }));
  const [calendarSyncVersion, setCalendarSyncVersion] = useState(0);

  const [externalThreadId, setExternalThreadId] = useState<string | null>(null);
  const [composeToAddress, setComposeToAddress] = useState<string | null>(null);
  const [calendarFocusDate, setCalendarFocusDate] = useState<string | null>(null);
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    getStoredThemePreference(),
  );
  const [toast, setToast] = useState<ToastState | null>(null);

  const loadWorkspace = useCallback(async () => {
    try {
      const data = await apiFetch<WorkspaceBootstrap>('/api/v1/me');
      setBootstrap(data);
      const effectivePref = data.settings.theme ?? getStoredThemePreference();
      setThemePreference(effectivePref);
      applyThemePreference(effectivePref);
    } catch (error: unknown) {
      setLoadError(error instanceof Error ? error.message : 'Falha ao carregar o Inova Mail.');
    }
  }, []);

  useEffect(() => {
    if (isPublicAuthRoute) {
      applyThemePreference(getStoredThemePreference());
      return;
    }
    queueMicrotask(() => {
      void loadWorkspace();
    });
  }, [isPublicAuthRoute, loadWorkspace]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== 'inova-theme') return;
      const next = getStoredThemePreference();
      setThemePreference(next);
      applyThemePreference(next);
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  useEffect(() => {
    if (isPublicAuthRoute) return;
    document.title = unreadCount > 0 ? `(${unreadCount}) Inova Mail` : 'Inova Mail';
  }, [isPublicAuthRoute, unreadCount]);

  useEffect(() => {
    if (isPublicAuthRoute || !bootstrap) return;
    const snapshot = {
      section: activeSection,
      q: searchQuery,
      folder: mailViewState.folder,
      category: mailViewState.category,
      labelId: mailViewState.labelId,
      unread: mailViewState.unread,
      attachment: mailViewState.attachment,
      threadId: mailViewState.threadId,
      calView: calendarViewState.viewMode,
      calDate: calendarViewState.date,
      settingsTab,
    };
    saveMailState(snapshot);

    const mode = skipNextHistoryPushRef.current ? 'replace' : nextNavModeRef.current;
    skipNextHistoryPushRef.current = false;
    nextNavModeRef.current = 'replace';
    syncMailUrl(snapshot, mode);
  }, [
    activeSection,
    bootstrap,
    calendarViewState.date,
    calendarViewState.viewMode,
    isPublicAuthRoute,
    mailViewState.attachment,
    mailViewState.category,
    mailViewState.folder,
    mailViewState.labelId,
    mailViewState.threadId,
    mailViewState.unread,
    searchQuery,
    settingsTab,
  ]);

  useEffect(() => {
    if (isPublicAuthRoute) return;
    const handlePopState = () => {
      const parsed = parseMailUrlParams(new URLSearchParams(window.location.search));
      skipNextHistoryPushRef.current = true;
      setActiveSection(parsed.section ?? 'mail');
      setSearchQuery(parsed.q ?? '');
      setSettingsTab(parsed.settingsTab ?? 'appearance');
      setMailViewState({
        folder: parsed.folder ?? 'inbox',
        category: parsed.category ?? 'primary',
        labelId: parsed.labelId ?? '',
        unread: parsed.unread ?? false,
        attachment: parsed.attachment ?? false,
        threadId: parsed.threadId ?? '',
      });
      setMailSyncVersion((prev) => prev + 1);
      setCalendarViewState({
        viewMode: parsed.calView ?? 'week',
        date: parsed.calDate ?? '',
      });
      setCalendarSyncVersion((prev) => prev + 1);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isPublicAuthRoute]);

  const handleMailViewChange = useCallback((next: MailViewFilterSnapshot) => {
    setMailViewState((prev) => {
      if (
        prev.folder === next.folder &&
        prev.category === next.category &&
        prev.labelId === next.labelId &&
        prev.unread === next.unread &&
        prev.attachment === next.attachment &&
        prev.threadId === next.threadId
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const handleCalendarViewChange = useCallback((next: CalendarViewSnapshot) => {
    setCalendarViewState((prev) => {
      if (prev.viewMode === next.viewMode && prev.date === next.date) {
        return prev;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (isPublicAuthRoute || !bootstrap || activeSection === 'mail') return;

    const syncUnreadCount = async () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      try {
        const data = await apiFetch<MailUnreadSyncResponse>(
          '/api/v1/mail/threads?folder=inbox&category=primary',
        );
        setUnreadCount(data.counts.inboxUnread);
      } catch {
        return;
      }
    };

    const handleTriggerSync = () => {
      void syncUnreadCount();
    };

    const intervalId = window.setInterval(handleTriggerSync, 30_000);

    document.addEventListener('visibilitychange', handleTriggerSync);
    window.addEventListener('focus', handleTriggerSync);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleTriggerSync);
      window.removeEventListener('focus', handleTriggerSync);
    };
  }, [isPublicAuthRoute, bootstrap, activeSection]);

  const showToast = useCallback((options: { text: string; onUndo?: () => void }) => {
    const id = crypto.randomUUID();
    setToast({ id, text: options.text, onUndo: options.onUndo });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 5000);
  }, []);

  const handleToggleTheme = () => {
    const next = toggleQuickTheme(themePreference);
    setThemePreference(next);
    if (bootstrap) {
      setBootstrap((prev) =>
        prev ? { ...prev, settings: { ...prev.settings, theme: next } } : prev,
      );
      void apiFetch('/api/v1/settings', {
        method: 'PATCH',
        body: JSON.stringify({ theme: next }),
      }).catch(() => {});
    }
  };

  const handleSettingsSaved = (options: { user: WorkspaceUser; settings: UserSettingsData }) => {
    setThemePreference(options.settings.theme);
    setBootstrap((prev) =>
      prev
        ? {
            ...prev,
            user: options.user,
            settings: options.settings,
          }
        : prev,
    );
  };

  const handleStorageChanged = (storage: StorageSummary) => {
    setBootstrap((prev) => (prev ? { ...prev, storage } : prev));
  };

  if (isActivationRoute) {
    return (
      <>
        <AccountActivationView onShowToast={showToast} />
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (isSsoLoginRoute) {
    return (
      <>
        <SsoLoginView onShowToast={showToast} />
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-bg-canvas p-6 text-center">
        <BrandLogo size={42} />
        <h1 className="text-heading-lg text-text-primary">Não foi possível conectar</h1>
        <p className="max-w-md text-body-md text-text-secondary">{loadError}</p>
      </div>
    );
  }

  if (!bootstrap) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-bg-canvas">
        <BrandLogo size={44} />
        <p className="text-body-sm text-text-secondary">Carregando área de trabalho...</p>
      </div>
    );
  }

  const calendarEnabled = bootstrap.enabledFeatures
    ? bootstrap.enabledFeatures.includes('calendar')
    : true;

  const handleLogout = async () => {
    await apiFetch('/api/v1/public/logout', { method: 'POST' }).catch(() => {});
    const res = await apiFetch<{ ok: boolean; logoutUrl: string | null }>('/api/v1/auth/logout', {
      method: 'POST',
    });
    if (res.logoutUrl && window.location.hostname !== 'localhost') {
      window.location.href = res.logoutUrl;
      return;
    }
    showToast({ text: 'Sessão encerrada.' });
  };

  return (
    <>
      <AppShell
        activeSection={activeSection}
        onSelectSection={(section) => {
          nextNavModeRef.current = 'push';
          setActiveSection(section);
        }}
        calendarEnabled={calendarEnabled}
        user={bootstrap.user}
        domain={bootstrap.domain}
        localDev={bootstrap.localDev}
        enabledFeatures={bootstrap.enabledFeatures}
        unreadCount={unreadCount}
        themePreference={themePreference}
        onToggleTheme={handleToggleTheme}
        onLogout={handleLogout}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        onSelectSearchThread={(threadId) => {
          setActiveSection('mail');
          setExternalThreadId(threadId);
        }}
        onComposeTo={(email) => {
          setActiveSection('mail');
          setComposeToAddress(email);
        }}
        onSelectSearchEvent={(startsAt) => {
          if (!calendarEnabled) return;
          setActiveSection('calendar');
          setCalendarFocusDate(startsAt);
        }}
        sidebar={null}
      >
        {activeSection === 'mail' && (
          <MailView
            user={bootstrap.user}
            settings={bootstrap.settings}
            storage={bootstrap.storage}
            searchQuery={searchQuery}
            externalSelectedThreadId={externalThreadId}
            composeToAddress={composeToAddress}
            initialViewState={mailViewState}
            externalViewState={{ ...mailViewState, syncVersion: mailSyncVersion }}
            onViewStateChange={handleMailViewChange}
            onClearExternalCompose={() => setComposeToAddress(null)}
            onOpenStorageSettings={() => {
              nextNavModeRef.current = 'push';
              setSettingsTab('storage');
              setActiveSection('settings');
            }}
            onUnreadCountChange={setUnreadCount}
            onShowToast={showToast}
          />
        )}

        {activeSection === 'calendar' && calendarEnabled && (
          <CalendarView
            settings={bootstrap.settings}
            focusDateIso={calendarFocusDate}
            initialViewState={calendarViewState}
            externalViewState={{ ...calendarViewState, syncVersion: calendarSyncVersion }}
            onViewStateChange={handleCalendarViewChange}
            onShowToast={showToast}
          />
        )}

        {activeSection === 'settings' && (
          <SettingsView
            initialTab={settingsTab}
            user={bootstrap.user}
            settings={bootstrap.settings}
            storage={bootstrap.storage}
            domain={bootstrap.domain}
            teamDomain={bootstrap.teamDomain}
            localDev={bootstrap.localDev}
            onTabChange={(tab) => {
              nextNavModeRef.current = 'push';
              setSettingsTab(tab);
            }}
            onSaved={handleSettingsSaved}
            onStorageChanged={handleStorageChanged}
            onShowToast={showToast}
          />
        )}
      </AppShell>

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}
