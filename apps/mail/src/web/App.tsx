import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from './components/api';
import { AppShell } from './components/AppShell';
import { AccountActivationView, SsoLoginView } from './components/AuthViews';
import { BrandLogo } from './components/BrandLogo';
import { CalendarView } from './components/CalendarView';
import { MailView } from './components/MailView';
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
  const [bootstrap, setBootstrap] = useState<WorkspaceBootstrap | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<NavSection>(() => {
    if (typeof window === 'undefined') return 'mail';
    const param = new URLSearchParams(window.location.search).get('section');
    if (param === 'calendar' || param === 'settings' || param === 'mail') {
      return param;
    }
    return 'mail';
  });
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [unreadCount, setUnreadCount] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [externalThreadId, setExternalThreadId] = useState<string | null>(null);
  const [composeToAddress, setComposeToAddress] = useState<string | null>(null);
  const [calendarFocusDate, setCalendarFocusDate] = useState<string | null>(null);
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    getStoredThemePreference(),
  );
  const [toast, setToast] = useState<ToastState | null>(null);
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const isActivationRoute = pathname === '/activate';
  const isSsoLoginRoute = pathname === '/sso/login';
  const isPublicAuthRoute = isActivationRoute || isSsoLoginRoute;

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
          if (section === 'settings') {
            setSettingsTab('appearance');
          }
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
            onClearExternalCompose={() => setComposeToAddress(null)}
            onOpenStorageSettings={() => {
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
