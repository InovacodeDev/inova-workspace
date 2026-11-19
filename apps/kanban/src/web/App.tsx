import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChartBar,
  FolderPlus,
  Gear,
  GithubLogo,
  Kanban,
  List,
  ListDashes,
  MagnifyingGlass,
  Moon,
  Plus,
  Sun,
  X,
} from '@phosphor-icons/react';
import { apiFetch } from './components/api';
import { AppLauncherMenu } from './components/AppLauncherMenu';
import { BacklogAndSprintsView } from './components/BacklogAndSprintsView';
import { BoardView } from './components/BoardView';
import { BrandLogo } from './components/BrandLogo';
import {
  loadInitialFlowState,
  parseFlowUrlParams,
  readProjectBoardFilters,
  resolveEffectiveBoardScope,
  resolveIssueIdByIdentifier,
  resolveProjectByIdentifier,
  saveFlowState,
  syncFlowUrl,
  writeProjectBoardFilters,
} from './components/flowState';
import type { BoardScopeFilter, GithubKindFilter, GithubStateFilter } from './components/flowState';
import { GithubIntegrationView } from './components/GithubIntegrationView';
import { IssueDetailModal } from './components/IssueDetailModal';
import { MetricsView } from './components/MetricsView';
import { ProfileMenu } from './components/ProfileMenu';
import {
  CreateIssueModal,
  CreateProjectModal,
  ProjectSettingsPanel,
} from './components/ProjectModals';
import {
  applyThemePreference,
  getStoredThemePreference,
  resolveEffectiveTheme,
  toggleQuickTheme,
} from './components/theme';
import { Button, IconButton, LabelChip, SelectField, ToastBanner } from './components/UiPrimitives';
import type { ToastMessage } from './components/UiPrimitives';
import type {
  IssueStatus,
  KanbanIssueItem,
  KanbanMeResponse,
  KanbanProjectItem,
  KanbanSection,
  KanbanSprintItem,
  ThemePreference,
  ToastInput,
  UserSummary,
} from './components/types';

export function App() {
  const initialStateRef = useRef(loadInitialFlowState());
  const pendingProjectRef = useRef(initialStateRef.current.state.project);
  const pendingIssueRef = useRef(initialStateRef.current.state.issue);
  const bootstrapReadyRef = useRef(false);
  const skipNextHistoryPushRef = useRef(true);
  const nextNavModeRef = useRef<'replace' | 'push'>('replace');

  const [me, setMe] = useState<KanbanMeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [section, setSection] = useState<KanbanSection>(
    () => initialStateRef.current.state.section,
  );
  const [projects, setProjects] = useState<KanbanProjectItem[]>([]);
  const [workspaceUsers, setWorkspaceUsers] = useState<UserSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState('');
  const [issues, setIssues] = useState<KanbanIssueItem[]>([]);
  const [sprints, setSprints] = useState<KanbanSprintItem[]>([]);

  const [searchQuery, setSearchQuery] = useState(() => initialStateRef.current.state.q);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [boardScope, setBoardScope] = useState<BoardScopeFilter | ''>(
    () => initialStateRef.current.state.scope,
  );
  const [boardOnlyMine, setBoardOnlyMine] = useState(() => initialStateRef.current.state.mine);
  const [boardEpicFilter, setBoardEpicFilter] = useState(() => initialStateRef.current.state.epic);
  const [githubKindFilter, setGithubKindFilter] = useState<GithubKindFilter>(
    () => initialStateRef.current.state.ghKind,
  );
  const [githubStateFilter, setGithubStateFilter] = useState<GithubStateFilter>(
    () => initialStateRef.current.state.ghState,
  );

  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [createIssueOpen, setCreateIssueOpen] = useState(false);
  const [createIssueStatus, setCreateIssueStatus] = useState<IssueStatus>('todo');
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);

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

  const loadProjectData = useCallback(async (projectId: string, queryText: string) => {
    if (!projectId) {
      setIssues([]);
      setSprints([]);
      return;
    }
    const querySuffix = queryText.trim() ? `?q=${encodeURIComponent(queryText.trim())}` : '';
    const [issuesRes, sprintsRes] = await Promise.all([
      apiFetch<{ issues: KanbanIssueItem[] }>(`/api/v1/projects/${projectId}/issues${querySuffix}`),
      apiFetch<{ sprints: KanbanSprintItem[] }>(`/api/v1/projects/${projectId}/sprints`),
    ]);
    setIssues(issuesRes.issues);
    setSprints(sprintsRes.sprints);
  }, []);

  const loadProjects = useCallback(async () => {
    const res = await apiFetch<{ projects: KanbanProjectItem[]; workspaceUsers: UserSummary[] }>(
      '/api/v1/projects',
    );
    setProjects(res.projects);
    setWorkspaceUsers(res.workspaceUsers);
    return res.projects;
  }, []);

  const refreshActiveProject = useCallback(async () => {
    const loadedProjects = await loadProjects();
    const targetId = activeProjectId || loadedProjects[0]?.id || '';
    if (targetId) {
      await loadProjectData(targetId, searchQuery);
    }
  }, [activeProjectId, loadProjectData, loadProjects, searchQuery]);

  const loadBootstrap = useCallback(async () => {
    setLoadError(null);
    try {
      const meRes = await apiFetch<KanbanMeResponse>('/api/v1/me');
      setMe(meRes);
      if (!meRes.enabledFeatures.includes('kanban')) {
        return;
      }
      const loadedProjects = await loadProjects();
      const targetProject = resolveProjectByIdentifier(loadedProjects, pendingProjectRef.current);
      if (targetProject) {
        if (initialStateRef.current.source !== 'url') {
          const projectFilters = readProjectBoardFilters(targetProject.id);
          if (projectFilters) {
            setBoardScope(projectFilters.scope);
            setBoardOnlyMine(projectFilters.mine);
            setBoardEpicFilter(projectFilters.epic);
          }
        }
        setActiveProjectId(targetProject.id);
        await loadProjectData(targetProject.id, initialStateRef.current.state.q);
      }
      bootstrapReadyRef.current = true;
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Falha ao iniciar o InovaFlow.');
    }
  }, [loadProjectData, loadProjects]);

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
    if (!activeProjectId || !me?.enabledFeatures.includes('kanban')) return;
    const timer = window.setTimeout(() => {
      void loadProjectData(activeProjectId, searchQuery);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [activeProjectId, loadProjectData, me?.enabledFeatures, searchQuery]);

  useEffect(() => {
    if (!pendingIssueRef.current || issues.length === 0) return;
    const resolved = resolveIssueIdByIdentifier(issues, pendingIssueRef.current);
    pendingIssueRef.current = '';
    if (resolved) {
      queueMicrotask(() => {
        setSelectedIssueId(resolved);
      });
    }
  }, [issues]);

  useEffect(() => {
    if (!bootstrapReadyRef.current || !activeProjectId) return;
    const currentProject = projects.find((p) => p.id === activeProjectId);
    if (!currentProject) return;

    const selectedIssue = selectedIssueId
      ? issues.find((item) => item.id === selectedIssueId)
      : undefined;
    const selectedEpic = boardEpicFilter
      ? issues.find(
          (item) =>
            item.type === 'epic' &&
            (item.id === boardEpicFilter ||
              item.issueKey.toLowerCase() === boardEpicFilter.toLowerCase()),
        )
      : undefined;

    const snapshot = {
      project: currentProject.key,
      section,
      q: searchQuery,
      issue: selectedIssue?.issueKey ?? selectedIssueId ?? '',
      scope: boardScope,
      mine: boardOnlyMine,
      epic: selectedEpic?.issueKey ?? boardEpicFilter,
      ghKind: githubKindFilter,
      ghState: githubStateFilter,
    };

    saveFlowState(snapshot);
    writeProjectBoardFilters(currentProject.id, {
      scope: boardScope,
      mine: boardOnlyMine,
      epic: selectedEpic?.issueKey ?? boardEpicFilter,
    });

    const mode = skipNextHistoryPushRef.current ? 'replace' : nextNavModeRef.current;
    skipNextHistoryPushRef.current = false;
    nextNavModeRef.current = 'replace';
    syncFlowUrl(snapshot, mode);
  }, [
    activeProjectId,
    boardEpicFilter,
    boardOnlyMine,
    boardScope,
    githubKindFilter,
    githubStateFilter,
    issues,
    projects,
    searchQuery,
    section,
    selectedIssueId,
  ]);

  useEffect(() => {
    const handlePopState = () => {
      const parsed = parseFlowUrlParams(new URLSearchParams(window.location.search));
      skipNextHistoryPushRef.current = true;
      if (parsed.project) {
        const nextProject = resolveProjectByIdentifier(projects, parsed.project);
        if (nextProject && nextProject.id !== activeProjectId) {
          setActiveProjectId(nextProject.id);
        }
      }
      setSection(parsed.section ?? 'board');
      setSearchQuery(parsed.q ?? '');
      setBoardScope(parsed.scope ?? '');
      setBoardOnlyMine(parsed.mine ?? false);
      setBoardEpicFilter(parsed.epic ?? '');
      setGithubKindFilter(parsed.ghKind ?? 'all');
      setGithubStateFilter(parsed.ghState ?? 'all');

      if (parsed.issue) {
        const resolved = resolveIssueIdByIdentifier(issues, parsed.issue);
        setSelectedIssueId(resolved);
        if (!resolved) {
          pendingIssueRef.current = parsed.issue;
        }
      } else {
        setSelectedIssueId(null);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [activeProjectId, issues, projects]);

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
      } else if (event.key.toLowerCase() === 'c') {
        event.preventDefault();
        setCreateIssueStatus('todo');
        setCreateIssueOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const effectiveTheme = resolveEffectiveTheme(themePreference);

  const handleToggleTheme = () => {
    const next = toggleQuickTheme(themePreference);
    setThemePreference(next);
  };

  if (loadError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg-canvas p-6">
        <div className="w-full max-w-[440px] space-y-4 rounded-[14px] border border-border-default bg-bg-surface p-6 shadow-e2">
          <BrandLogo />
          <h1 className="text-heading-md text-text-primary">Falha ao acessar InovaFlow</h1>
          <p className="text-body-md text-danger-fg">{loadError}</p>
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
        Carregando InovaFlow...
      </div>
    );
  }

  if (!me.enabledFeatures.includes('kanban')) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg-canvas p-6">
        <div className="w-full max-w-[460px] space-y-4 rounded-[14px] border border-border-default bg-bg-surface p-6 shadow-e2">
          <BrandLogo />
          <h1 className="text-heading-md text-text-primary">Módulo InovaFlow desativado</h1>
          <p className="text-body-sm text-text-secondary">
            O acesso ao InovaFlow está bloqueado para {me.user.email}. Solicite a liberação da flag{' '}
            <code className="text-mono-sm">kanban</code> no painel InovaAdmin.
          </p>
          <div className="flex gap-2">
            <a
              href={me.ecosystemUrls.mail}
              className="inline-flex h-9 items-center rounded-[10px] border border-border-default px-3 text-label-sm text-text-primary hover:bg-bg-hover"
            >
              Ir para InovaMail
            </a>
          </div>
        </div>
      </div>
    );
  }

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  const handleSelectProject = (projectId: string) => {
    nextNavModeRef.current = 'push';
    setSelectedIssueId(null);
    setActiveProjectId(projectId);
    const savedFilters = readProjectBoardFilters(projectId);
    setBoardScope(savedFilters?.scope ?? '');
    setBoardOnlyMine(savedFilters?.mine ?? false);
    setBoardEpicFilter(savedFilters?.epic ?? '');
    setMobileMenuOpen(false);
  };

  const handleOpenIssue = (issueId: string) => {
    nextNavModeRef.current = 'push';
    setSelectedIssueId(issueId);
  };

  const handleCloseIssue = () => {
    nextNavModeRef.current = 'push';
    setSelectedIssueId(null);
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

        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-overline text-text-tertiary">Projeto ativo</span>
            <IconButton
              label="Criar novo projeto"
              size="sm"
              onClick={() => setCreateProjectOpen(true)}
            >
              <FolderPlus size={16} />
            </IconButton>
          </div>
          {projects.length > 0 && (
            <SelectField
              size="sm"
              value={activeProject?.id ?? ''}
              options={projects.map((p) => ({ value: p.id, label: `${p.key} · ${p.name}` }))}
              onChange={handleSelectProject}
            />
          )}
        </div>

        <nav aria-label="Visões do InovaFlow" className="space-y-1">
          {(
            [
              { id: 'board', label: 'Quadro Ágil', icon: <Kanban size={19} /> },
              { id: 'backlog', label: 'Backlog & Sprints', icon: <ListDashes size={19} /> },
              { id: 'github', label: 'GitHub & PRs', icon: <GithubLogo size={19} /> },
              { id: 'metrics', label: 'Relatórios', icon: <ChartBar size={19} /> },
              { id: 'settings', label: 'Configurações', icon: <Gear size={19} /> },
            ] as const
          ).map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  nextNavModeRef.current = 'push';
                  setSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-left text-label-md transition-colors ${
                  active
                    ? 'bg-primary-subtle text-primary-subtle-text font-semibold'
                    : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );

  const handleOpenSettings = () => {
    window.location.href = `${me.ecosystemUrls.mail}?section=settings`;
  };

  const handleLogout = async () => {
    await fetch(`${me.ecosystemUrls.mail}/api/v1/public/logout`, {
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
          <aside className="relative z-10 h-full w-[272px] overflow-y-auto border-r border-border-subtle bg-bg-surface shadow-e4">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-border-subtle bg-bg-surface px-4 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="lg:hidden">
              <IconButton label="Abrir menu" onClick={() => setMobileMenuOpen(true)}>
                <List size={20} />
              </IconButton>
            </div>

            <div className="w-full max-w-[480px]">
              <div className="flex h-10 items-center gap-2 rounded-[10px] border border-border-default bg-bg-sunken px-3 focus-within:border-primary-fill focus-within:bg-bg-surface focus-within:ring-3 focus-within:ring-primary-subtle">
                <MagnifyingGlass size={17} className="shrink-0 text-text-tertiary" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar issues (ex.: status:in_progress priority:high assignee:me)"
                  aria-label="Buscar issues com sintaxe YouTrack"
                  className="w-full bg-transparent text-body-md text-text-primary placeholder:text-text-tertiary focus:outline-none"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    aria-label="Limpar busca"
                    onClick={() => setSearchQuery('')}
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
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {me.localDev && <LabelChip name="Local" tone="warning" />}
            {activeProject?.canEdit && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setCreateIssueStatus('todo');
                  setCreateIssueOpen(true);
                }}
              >
                <Plus size={15} />
                <span className="hidden sm:inline">Criar issue</span>
              </Button>
            )}
            <IconButton
              label={
                effectiveTheme === 'dark' ? 'Alternar para tema claro' : 'Alternar para tema escuro'
              }
              onClick={handleToggleTheme}
            >
              {effectiveTheme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
            </IconButton>
            <AppLauncherMenu
              currentApp="kanban"
              domain={me.domain}
              localDev={me.localDev}
              userRole={me.user.role}
              enabledFeatures={me.enabledFeatures}
            />
            <ProfileMenu
              name={me.user.name}
              email={me.user.email}
              role={me.user.role}
              onOpenSettings={handleOpenSettings}
              onLogout={handleLogout}
            />
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {!activeProject ? (
            <div className="rounded-[14px] border border-dashed border-border-default bg-bg-surface p-8 text-center space-y-3">
              <p className="text-body-md text-text-secondary">Nenhum projeto encontrado.</p>
              <Button variant="primary" onClick={() => setCreateProjectOpen(true)}>
                Criar primeiro projeto
              </Button>
            </div>
          ) : section === 'board' ? (
            <BoardView
              project={activeProject}
              issues={issues}
              currentUserId={me.user.id}
              scopeFilter={resolveEffectiveBoardScope(activeProject, boardScope)}
              onlyMine={boardOnlyMine}
              epicFilter={boardEpicFilter}
              onScopeFilterChange={setBoardScope}
              onOnlyMineChange={setBoardOnlyMine}
              onEpicFilterChange={setBoardEpicFilter}
              onMoveIssue={async (issueId, nextStatus) => {
                await apiFetch(`/api/v1/issues/${issueId}`, {
                  method: 'PATCH',
                  body: JSON.stringify({ status: nextStatus }),
                });
                await refreshActiveProject();
              }}
              onOpenIssue={handleOpenIssue}
              onOpenCreateIssue={(defaultStatus) => {
                setCreateIssueStatus(defaultStatus);
                setCreateIssueOpen(true);
              }}
            />
          ) : section === 'backlog' ? (
            <BacklogAndSprintsView
              project={activeProject}
              sprints={sprints}
              issues={issues}
              onRefresh={refreshActiveProject}
              onOpenIssue={handleOpenIssue}
              onOpenCreateIssue={() => {
                setCreateIssueStatus('backlog');
                setCreateIssueOpen(true);
              }}
              onShowToast={showToast}
            />
          ) : section === 'github' ? (
            <GithubIntegrationView
              project={activeProject}
              issues={issues}
              kindFilter={githubKindFilter}
              stateFilter={githubStateFilter}
              onKindFilterChange={setGithubKindFilter}
              onStateFilterChange={setGithubStateFilter}
              onOpenIssue={handleOpenIssue}
              onRefreshProject={refreshActiveProject}
              onShowToast={showToast}
            />
          ) : section === 'metrics' ? (
            <MetricsView project={activeProject} />
          ) : (
            <ProjectSettingsPanel
              project={activeProject}
              workspaceUsers={workspaceUsers}
              onRefresh={refreshActiveProject}
              onShowToast={showToast}
            />
          )}
        </main>
      </div>

      <CreateProjectModal
        open={createProjectOpen}
        onClose={() => setCreateProjectOpen(false)}
        onCreated={async (projectId) => {
          await loadProjects();
          setActiveProjectId(projectId);
          await loadProjectData(projectId, '');
        }}
        onShowToast={showToast}
      />

      {activeProject && (
        <CreateIssueModal
          open={createIssueOpen}
          project={activeProject}
          defaultStatus={createIssueStatus}
          sprints={sprints}
          epics={issues.filter((i) => i.type === 'epic')}
          workspaceUsers={workspaceUsers}
          onClose={() => setCreateIssueOpen(false)}
          onCreated={refreshActiveProject}
          onShowToast={showToast}
        />
      )}

      {activeProject && (
        <IssueDetailModal
          issueId={selectedIssueId}
          project={activeProject}
          allProjectIssues={issues}
          sprints={sprints}
          workspaceUsers={workspaceUsers}
          currentUser={me.user}
          onClose={handleCloseIssue}
          onChanged={refreshActiveProject}
          onSelectIssue={handleOpenIssue}
          onShowToast={showToast}
        />
      )}

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
