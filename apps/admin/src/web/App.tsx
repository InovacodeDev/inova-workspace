import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ChartBar,
  ClipboardText,
  List,
  Moon,
  PlugsConnected,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Tray,
  Users,
  X,
} from '@phosphor-icons/react';
import { AccountsPanel } from './components/AccountsPanel';
import {
  loadInitialAdminState,
  parseAdminUrlParams,
  saveAdminState,
  syncAdminUrl,
} from './components/adminState';
import type { AccountStatusFilter } from './components/adminState';
import { AiConnectorsPanel } from './components/AiConnectorsPanel';
import { apiFetch } from './components/api';
import { AppLauncherMenu } from './components/AppLauncherMenu';
import { AuditLogsPanel } from './components/AuditLogsPanel';
import type { AuditFilterValues } from './components/AuditLogsPanel';
import { BrandLogo } from './components/BrandLogo';
import { FeaturesPanel } from './components/FeaturesPanel';
import { OverviewPanel } from './components/OverviewPanel';
import { ProfileMenu } from './components/ProfileMenu';
import { SharedMailboxesPanel } from './components/SharedMailboxesPanel';
import { SsoClientsPanel } from './components/SsoClientsPanel';
import {
  applyThemePreference,
  getStoredThemePreference,
  resolveEffectiveTheme,
  toggleQuickTheme,
} from './components/theme';
import { Button, IconButton, LabelChip, ToastBanner } from './components/UiPrimitives';
import type { ToastMessage } from './components/UiPrimitives';
import type {
  AdminMeResponse,
  AdminSection,
  ThemePreference,
  ToastInput,
} from './components/types';

interface NavItem {
  id: AdminSection;
  label: string;
  description: string;
  icon: (active: boolean) => ReactNode;
}

const NAV_ITEMS: ReadonlyArray<NavItem> = [
  {
    id: 'overview',
    label: 'Visão geral',
    description: 'Métricas de contas, segurança, armazenamento e tráfego.',
    icon: (active) => <ChartBar size={20} weight={active ? 'fill' : 'regular'} />,
  },
  {
    id: 'accounts',
    label: 'Contas e acessos',
    description: 'Gerencie contas corporativas, passkeys, tokens e sessões SSO.',
    icon: (active) => <Users size={20} weight={active ? 'fill' : 'regular'} />,
  },
  {
    id: 'mailboxes',
    label: 'Caixas compartilhadas',
    description: 'Crie caixas de equipe e controle permissões de membros.',
    icon: (active) => <Tray size={20} weight={active ? 'fill' : 'regular'} />,
  },
  {
    id: 'sso',
    label: 'SSO e OIDC',
    description: 'Configure aplicações OpenID Connect e consulte endpoints.',
    icon: (active) => <ShieldCheck size={20} weight={active ? 'fill' : 'regular'} />,
  },
  {
    id: 'connectors',
    label: 'Conectores de IA',
    description: 'Conecte agentes de IA via MCP e API ao Kanban e módulos do workspace.',
    icon: (active) => <PlugsConnected size={20} weight={active ? 'fill' : 'regular'} />,
  },
  {
    id: 'features',
    label: 'Módulos e permissões',
    description: 'Ative módulos globais e defina exceções por conta.',
    icon: (active) => <SlidersHorizontal size={20} weight={active ? 'fill' : 'regular'} />,
  },
  {
    id: 'audit',
    label: 'Auditoria',
    description: 'Inspecione eventos administrativos, acessos negados e SSO.',
    icon: (active) => <ClipboardText size={20} weight={active ? 'fill' : 'regular'} />,
  },
];

export function App() {
  const initialStateRef = useRef(loadInitialAdminState());
  const skipNextHistoryPushRef = useRef(true);
  const nextNavModeRef = useRef<'replace' | 'push'>('replace');

  const [me, setMe] = useState<AdminMeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<AdminSection>(
    () => initialStateRef.current.state.section,
  );
  const [accountsSearch, setAccountsSearch] = useState(
    () => initialStateRef.current.state.accountsQ,
  );
  const [accountsStatusFilter, setAccountsStatusFilter] = useState<AccountStatusFilter>(
    () => initialStateRef.current.state.accountsStatus,
  );
  const [auditFilters, setAuditFilters] = useState<AuditFilterValues>(() => ({
    action: initialStateRef.current.state.auditAction,
    actor: initialStateRef.current.state.auditActor,
    target: initialStateRef.current.state.auditTarget,
    status: initialStateRef.current.state.auditStatus,
  }));
  const [auditSyncVersion, setAuditSyncVersion] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    getStoredThemePreference(),
  );
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((options: ToastInput) => {
    setToast({
      id: `${Date.now()}`,
      text: options.text,
      tone: options.tone,
    });
  }, []);

  const loadBootstrap = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await apiFetch<AdminMeResponse>('/api/v1/me');
      setMe(data);
    } catch (err: unknown) {
      setLoadError(
        err instanceof Error ? err.message : 'Falha ao autenticar sessão administrativa.',
      );
    }
  }, []);

  useEffect(() => {
    applyThemePreference(getStoredThemePreference());
    queueMicrotask(() => {
      void loadBootstrap();
    });
  }, [loadBootstrap]);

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
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!me) return;
    const snapshot = {
      section: activeSection,
      accountsQ: accountsSearch,
      accountsStatus: accountsStatusFilter,
      auditAction: auditFilters.action,
      auditActor: auditFilters.actor,
      auditTarget: auditFilters.target,
      auditStatus: auditFilters.status,
    };
    saveAdminState(snapshot);

    const mode = skipNextHistoryPushRef.current ? 'replace' : nextNavModeRef.current;
    skipNextHistoryPushRef.current = false;
    nextNavModeRef.current = 'replace';
    syncAdminUrl(snapshot, mode);
  }, [
    accountsSearch,
    accountsStatusFilter,
    activeSection,
    auditFilters.action,
    auditFilters.actor,
    auditFilters.status,
    auditFilters.target,
    me,
  ]);

  useEffect(() => {
    const handlePopState = () => {
      const parsed = parseAdminUrlParams(new URLSearchParams(window.location.search));
      skipNextHistoryPushRef.current = true;
      setActiveSection(parsed.section ?? 'overview');
      setAccountsSearch(parsed.accountsQ ?? '');
      setAccountsStatusFilter(parsed.accountsStatus ?? 'all');
      setAuditFilters({
        action: parsed.auditAction ?? '',
        actor: parsed.auditActor ?? '',
        target: parsed.auditTarget ?? '',
        status: parsed.auditStatus ?? 'all',
      });
      setAuditSyncVersion((prev) => prev + 1);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const effectiveTheme = resolveEffectiveTheme(themePreference);

  const handleToggleTheme = () => {
    const next = toggleQuickTheme(themePreference);
    setThemePreference(next);
  };

  if (loadError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg-canvas p-6">
        <div className="w-full max-w-[440px] rounded-[14px] border border-border-default bg-bg-surface p-6 shadow-e2 space-y-4">
          <BrandLogo />
          <h1 className="text-heading-md text-text-primary">Acesso administrativo restrito</h1>
          <p className="text-body-md text-danger-fg">{loadError}</p>
          <p className="text-body-sm text-text-secondary">
            Verifique a autenticação no Cloudflare Access e confirme se sua conta possui perfil
            administrador ativo.
          </p>
          <Button variant="primary" onClick={() => void loadBootstrap()}>
            Tentar novamente
          </Button>
        </div>
      </div>
    );
  }

  if (!me) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg-canvas text-body-md text-text-secondary">
        Carregando InovaAdmin...
      </div>
    );
  }

  const currentNav = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];

  const handleOpenSettings = () => {
    const mailUrl = me.localDev ? 'http://localhost:8788' : `https://mail.${me.domain}`;
    window.location.href = `${mailUrl}?section=settings`;
  };

  const handleLogout = async () => {
    const mailUrl = me.localDev ? 'http://localhost:8788' : `https://mail.${me.domain}`;
    await fetch(`${mailUrl}/api/v1/public/logout`, {
      method: 'POST',
      credentials: 'include',
    }).catch(() => {});
    const res = await apiFetch<{ ok: boolean; logoutUrl: string | null }>('/api/v1/auth/logout', {
      method: 'POST',
    });
    if (res.logoutUrl && window.location.hostname !== 'localhost') {
      window.location.href = res.logoutUrl;
      return;
    }
    showToast({ text: 'Sessão encerrada.' });
  };

  const renderPanel = () => {
    switch (activeSection) {
      case 'overview':
        return <OverviewPanel onShowToast={showToast} />;
      case 'accounts':
        return (
          <AccountsPanel
            domain={me.domain}
            currentAdminId={me.user.id}
            searchFilter={accountsSearch}
            statusFilter={accountsStatusFilter}
            onSearchFilterChange={setAccountsSearch}
            onStatusFilterChange={setAccountsStatusFilter}
            onShowToast={showToast}
          />
        );
      case 'mailboxes':
        return <SharedMailboxesPanel domain={me.domain} onShowToast={showToast} />;
      case 'sso':
        return <SsoClientsPanel teamDomain={me.teamDomain} onShowToast={showToast} />;
      case 'connectors':
        return (
          <AiConnectorsPanel domain={me.domain} localDev={me.localDev} onShowToast={showToast} />
        );
      case 'features':
        return (
          <FeaturesPanel onShowToast={showToast} onFeaturesUpdated={() => void loadBootstrap()} />
        );
      case 'audit':
        return (
          <AuditLogsPanel
            initialFilters={auditFilters}
            externalFilters={{ ...auditFilters, syncVersion: auditSyncVersion }}
            onFiltersChange={setAuditFilters}
            onShowToast={showToast}
          />
        );
    }
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <div className="flex items-center justify-between px-1">
          <BrandLogo />
          <div className="lg:hidden">
            <IconButton label="Fechar menu" size="sm" onClick={() => setMobileMenuOpen(false)}>
              <X size={18} />
            </IconButton>
          </div>
        </div>

        <nav aria-label="Seções do InovaAdmin" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const active = item.id === activeSection;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  nextNavModeRef.current = 'push';
                  setActiveSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2.5 text-left text-label-md transition-colors ${
                  active
                    ? 'bg-primary-subtle text-primary-subtle-text font-semibold'
                    : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
                }`}
              >
                <span className="shrink-0">{item.icon(active)}</span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-2 border-t border-border-subtle pt-4">
        <div className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3 space-y-1">
          <p className="text-overline text-text-tertiary">Domínio gerenciado</p>
          <p className="truncate text-mono-sm text-text-primary">{me.domain}</p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-bg-canvas text-text-primary">
      <aside className="hidden w-[256px] shrink-0 border-r border-border-subtle bg-bg-surface lg:block">
        <div className="sticky top-0 h-screen overflow-y-auto">{renderSidebarContent()}</div>
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <button
            type="button"
            aria-label="Fechar navegação"
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-black/50"
          />
          <aside className="relative z-10 h-full w-[272px] border-r border-border-subtle bg-bg-surface shadow-e4">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-border-subtle bg-bg-surface px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="lg:hidden">
              <IconButton label="Abrir menu" onClick={() => setMobileMenuOpen(true)}>
                <List size={20} />
              </IconButton>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-heading-md text-text-primary">
                  {currentNav?.label ?? 'InovaAdmin'}
                </h1>
              </div>
              <p className="hidden truncate text-body-sm text-text-secondary sm:block">
                {currentNav?.description ?? ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {me.localDev && <LabelChip name="Local" tone="warning" />}
            <IconButton
              label={
                effectiveTheme === 'dark' ? 'Alternar para tema claro' : 'Alternar para tema escuro'
              }
              onClick={handleToggleTheme}
            >
              {effectiveTheme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
            </IconButton>

            <AppLauncherMenu
              currentApp="admin"
              domain={me.domain}
              localDev={me.localDev}
              userRole={me.user.role}
              enabledFeatures={me.enabledFeatures}
            />

            <ProfileMenu
              name={me.user.name}
              email={me.user.email}
              role={me.user.role}
              showRoleBadge
              onOpenSettings={handleOpenSettings}
              onLogout={handleLogout}
            />
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1280px] flex-1 p-4 sm:p-6">{renderPanel()}</main>
      </div>

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
