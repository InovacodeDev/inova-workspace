import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from './components/api';
import { AppShell } from './components/AppShell';
import { AccountActivationView, SsoLoginView } from './components/AuthViews';
import { BrandLogo } from './components/BrandLogo';
import { CalendarView } from './components/CalendarView';
import { MailView } from './components/MailView';
import {
  DEFAULT_MAIL_NAV,
  formatLocalIsoDate,
  parseMailNavFromSearch,
  persistMailNav,
  readMailNavFromWindow,
} from './components/navigation';
import type { MailNavState } from './components/navigation';
import { SettingsView } from './components/SettingsView';
import type { SettingsTab } from './components/SettingsView';
import {
  applyThemePreference,
  getStoredThemePreference,
  toggleQuickTheme,
} from './components/theme';
import { ToastBanner } from './components/UiPrimitives';
import type {
  CalendarViewMode,
  MailCategory,
  MailFolder,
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

  const [bootstrap, setBootstrap] = useState<WorkspaceBootstrap | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [navState, setNavState] = useState<MailNavState>(() =>
    isPublicAuthRoute ? { ...DEFAULT_MAIL_NAV } : readMailNavFromWindow(),
  );
  const navStateRef = useRef<MailNavState>(navState);
  const [unreadCount, setUnreadCount] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [externalThreadId, setExternalThreadId] = useState<string | null>(null);
  const [composeToAddress, setComposeToAddress] = useState<string | null>(null);
  const [calendarFocusDate, setCalendarFocusDate] = useState<string | null>(null);
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    getStoredThemePreference(),
  );
  const [toast, setToast] = useState<ToastState | null>(null);

  const activeSection = navState.section;
  const settingsTab = navState.settingsTab;

  const updateNavState = useCallback(
    (
      updater: (prev: MailNavState) => MailNavState,
      mode: 'push' | 'replace' | 'storage-only' = 'push',
    ) => {
      const next = updater(navStateRef.current);
      navStateRef.current = next;
      setNavState(next);
      if (!isPublicAuthRoute) {
        persistMailNav(next, mode);
      }
    },
    [isPublicAuthRoute],
  );

  const mailNavSlice = useMemo(
    () => ({
      folder: navState.folder,
      category: navState.category,
      labelId: navState.labelId,
      threadId: navState.threadId,
    }),
    [navState.category, navState.folder, navState.labelId, navState.threadId],
  );

  const handleMailNavChange = useCallback(
    (
      next: {
        folder: MailFolder;
        category: MailCategory;
        labelId: string | null;
        threadId: string | null;
      },
      mode: 'push' | 'replace',
    ) => {
      updateNavState(
        (prev) => ({
          ...prev,
          folder: next.folder,
          category: next.category,
          labelId: next.labelId,
          threadId: next.threadId,
        }),
        mode,
      );
    },
    [updateNavState],
  );

  const handleCalendarNavChange = useCallback(
    (next: { viewMode: CalendarViewMode; dateIso: string }) => {
      if (
        navStateRef.current.calendarView === next.viewMode &&
        navStateRef.current.calendarDate === next.dateIso
      ) {
        return;
      }
      updateNavState(
        (prev) => ({
          ...prev,
          calendarView: next.viewMode,
          calendarDate: next.dateIso,
        }),
        'replace',
      );
    },
    [updateNavState],
  );

  const handleSettingsTabChange = useCallback(
    (tab: SettingsTab) => {
      updateNavState((prev) => ({ ...prev, settingsTab: tab }), 'push');
    },
    [updateNavState],
  );

  const loadWorkspace = useCallback(async () => {
    try {
      const data = await apiFetch<WorkspaceBootstrap>('/api/v1/me');
      setBootstrap(data);
      const effectivePref = data.settings.theme ?? getStoredThemePreference();
      setThemePreference(effectivePref);
      applyThemePreference(effectivePref);
      const isCalendarAllowed = data.enabledFeatures
        ? data.enabledFeatures.includes('calendar')
        : true;
      if (!isCalendarAllowed && navStateRef.current.section === 'calendar') {
        updateNavState((prev) => ({ ...prev, section: 'mail' }), 'replace');
      } else {
        persistMailNav(navStateRef.current, 'replace');
      }
    } catch (error: unknown) {
      setLoadError(error instanceof Error ? error.message : 'Falha ao carregar o Inova Mail.');
    }
  }, [updateNavState]);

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
    if (isPublicAuthRoute) return;
    const handlePopState = () => {
      const next = parseMailNavFromSearch(window.location.search) ?? { ...DEFAULT_MAIL_NAV };
      const isCalendarAllowed = bootstrap?.enabledFeatures
        ? bootstrap.enabledFeatures.includes('calendar')
        : true;
      const sanitized: MailNavState =
        !isCalendarAllowed && next.section === 'calendar' ? { ...next, section: 'mail' } : next;
      navStateRef.current = sanitized;
      setNavState(sanitized);
      persistMailNav(sanitized, 'storage-only');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [bootstrap?.enabledFeatures, isPublicAuthRoute]);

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
        onSelectSection={(section: NavSection) => {
          updateNavState(
            (prev) => ({
              ...prev,
              section,
            }),
            'push',
          );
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
          updateNavState((prev) => ({ ...prev, section: 'mail', threadId }), 'push');
          setExternalThreadId(threadId);
        }}
        onComposeTo={(email) => {
          updateNavState((prev) => ({ ...prev, section: 'mail' }), 'push');
          setComposeToAddress(email);
        }}
        onSelectSearchEvent={(startsAt) => {
          if (!calendarEnabled) return;
          const parsed = new Date(startsAt);
          const dateIso = !Number.isNaN(parsed.getTime())
            ? formatLocalIsoDate(parsed)
            : navStateRef.current.calendarDate;
          updateNavState(
            (prev) => ({ ...prev, section: 'calendar', calendarDate: dateIso }),
            'push',
          );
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
            initialNav={mailNavSlice}
            onNavChange={handleMailNavChange}
            externalSelectedThreadId={externalThreadId}
            composeToAddress={composeToAddress}
            onClearExternalCompose={() => setComposeToAddress(null)}
            onOpenStorageSettings={() => {
              updateNavState(
                (prev) => ({ ...prev, section: 'settings', settingsTab: 'storage' }),
                'push',
              );
            }}
            onUnreadCountChange={setUnreadCount}
            onShowToast={showToast}
          />
        )}

        {activeSection === 'calendar' && calendarEnabled && (
          <CalendarView
            settings={bootstrap.settings}
            focusDateIso={calendarFocusDate}
            initialViewMode={navState.calendarView}
            initialDateIso={navState.calendarDate}
            onNavChange={handleCalendarNavChange}
            onShowToast={showToast}
          />
        )}

        {activeSection === 'settings' && (
          <SettingsView
            initialTab={settingsTab}
            onTabChange={handleSettingsTabChange}
            user={bootstrap.user}
            settings={bootstrap.settings}
            storage={bootstrap.storage}
            domain={bootstrap.domain}
            teamDomain={bootstrap.teamDomain}
            localDev={bootstrap.localDev}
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
