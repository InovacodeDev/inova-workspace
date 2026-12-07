import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CaretDown,
  CaretRight,
  FolderOpen,
  Gear,
  House,
  List,
  MagnifyingGlass,
  Moon,
  Notebook,
  Plus,
  Sparkle,
  Star,
  Sun,
  Trash,
  X,
} from '@phosphor-icons/react';
import { apiFetch } from './components/api';
import { AppLauncherMenu } from './components/AppLauncherMenu';
import { BrandLogo } from './components/BrandLogo';
import { HomeDashboardView } from './components/HomeDashboardView';
import { DocIcon } from './components/MarkdownRenderer';
import {
  DOCS_POLL_INTERVAL_MS,
  parseDocsNavFromSearch,
  persistDocsNav,
  readDocsNavFromWindow,
  shouldApplyPolledPageDetail,
  shouldRunSilentPoll,
} from './components/navigation';
import { PageEditorAndViewer } from './components/PageEditorAndViewer';
import { ProfileMenu } from './components/ProfileMenu';
import {
  CreatePageModal,
  CreateSpaceModal,
  RevisionsModal,
  SpaceSettingsModal,
} from './components/SpaceAndRevisionModals';
import {
  applyThemePreference,
  getStoredThemePreference,
  resolveEffectiveTheme,
  toggleQuickTheme,
} from './components/theme';
import { Button, IconButton, LabelChip, SelectField, ToastBanner } from './components/UiPrimitives';
import type { ToastMessage } from './components/UiPrimitives';
import type {
  DocPageDetailResponse,
  DocPageItem,
  DocSearchResultItem,
  DocSpaceItem,
  DocTemplateItem,
  DocsMeResponse,
  DocsOverviewResponse,
  DocsSection,
  ThemePreference,
  ToastInput,
  UserSummary,
} from './components/types';

interface PageTreeNode {
  page: DocPageItem;
  children: PageTreeNode[];
}

function buildPageTree(pages: DocPageItem[]): PageTreeNode[] {
  const byId = new Map<string, PageTreeNode>();
  for (const page of pages) {
    byId.set(page.id, { page, children: [] });
  }
  const roots: PageTreeNode[] = [];
  for (const page of pages) {
    const node = byId.get(page.id);
    if (!node) continue;
    const parentNode = page.parentId ? byId.get(page.parentId) : undefined;
    if (parentNode) {
      parentNode.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export function App() {
  const initialNav = useRef(readDocsNavFromWindow());
  const [me, setMe] = useState<DocsMeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [section, setSection] = useState<DocsSection>(initialNav.current.section);
  const [spaces, setSpaces] = useState<DocSpaceItem[]>([]);
  const [workspaceUsers, setWorkspaceUsers] = useState<UserSummary[]>([]);
  const [templates, setTemplates] = useState<DocTemplateItem[]>([]);
  const [overview, setOverview] = useState<DocsOverviewResponse | null>(null);
  const [activeSpaceId, setActiveSpaceId] = useState(initialNav.current.spaceId);
  const [spacePages, setSpacePages] = useState<DocPageItem[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(initialNav.current.pageId);
  const [pageDetail, setPageDetail] = useState<DocPageDetailResponse | null>(null);
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({});

  const sectionRef = useRef<DocsSection>(initialNav.current.section);
  const activeSpaceIdRef = useRef<string>(initialNav.current.spaceId);
  const activePageIdRef = useRef<string | null>(initialNav.current.pageId);
  const pageDetailRef = useRef<DocPageDetailResponse | null>(null);
  const isEditingPageRef = useRef(false);
  const syncInFlightRef = useRef(false);
  const lastSyncAtRef = useRef(0);

  const [loadingOverview, setLoadingOverview] = useState(false);
  const [loadingPage, setLoadingPage] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<DocSearchResultItem[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [createSpaceOpen, setCreateSpaceOpen] = useState(false);
  const [spaceSettingsOpen, setSpaceSettingsOpen] = useState(false);
  const [createPageOpen, setCreatePageOpen] = useState(false);
  const [createPageParentId, setCreatePageParentId] = useState<string | null>(null);
  const [createPageTemplateKey, setCreatePageTemplateKey] = useState('blank');
  const [revisionsOpen, setRevisionsOpen] = useState(false);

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

  const handleEditingChange = useCallback((editing: boolean) => {
    isEditingPageRef.current = editing;
  }, []);

  useEffect(() => {
    sectionRef.current = section;
  }, [section]);

  useEffect(() => {
    activeSpaceIdRef.current = activeSpaceId;
  }, [activeSpaceId]);

  useEffect(() => {
    activePageIdRef.current = activePageId;
  }, [activePageId]);

  useEffect(() => {
    pageDetailRef.current = pageDetail;
  }, [pageDetail]);

  const loadSpacePages = useCallback(async (spaceId: string): Promise<DocPageItem[]> => {
    if (!spaceId) {
      setSpacePages([]);
      return [];
    }
    const res = await apiFetch<{ pages: DocPageItem[] }>(`/api/v1/spaces/${spaceId}/pages`);
    setSpacePages(res.pages);
    return res.pages;
  }, []);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const res = await apiFetch<DocsOverviewResponse>('/api/v1/overview');
      setOverview(res);
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const loadSpacesAndTemplates = useCallback(async () => {
    const [spacesRes, tplRes] = await Promise.all([
      apiFetch<{ spaces: DocSpaceItem[]; workspaceUsers: UserSummary[] }>('/api/v1/spaces'),
      apiFetch<{ templates: DocTemplateItem[] }>('/api/v1/templates'),
    ]);
    setSpaces(spacesRes.spaces);
    setWorkspaceUsers(spacesRes.workspaceUsers);
    setTemplates(tplRes.templates);
    return spacesRes.spaces;
  }, []);

  const openPage = useCallback(
    async (
      spaceId: string,
      pageId: string,
      options?: { historyMode?: 'push' | 'replace' | 'storage-only' },
    ) => {
      setActiveSpaceId(spaceId);
      setActivePageId(pageId);
      setSection('page');
      setMobileMenuOpen(false);
      setLoadingPage(true);
      const historyMode = options?.historyMode ?? 'push';
      persistDocsNav({ section: 'page', spaceId, pageId }, historyMode);
      try {
        const detailRes = await apiFetch<DocPageDetailResponse>(`/api/v1/pages/${pageId}`);
        const resolvedSpaceId = detailRes.page.spaceId || spaceId;
        setActiveSpaceId(resolvedSpaceId);
        setPageDetail(detailRes);
        await loadSpacePages(resolvedSpaceId);
        persistDocsNav(
          { section: 'page', spaceId: resolvedSpaceId, pageId: detailRes.page.id },
          historyMode === 'storage-only' ? 'storage-only' : 'replace',
        );
      } catch (err: unknown) {
        showToast({
          text: err instanceof Error ? err.message : 'Erro ao abrir página.',
          tone: 'error',
        });
      } finally {
        setLoadingPage(false);
      }
    },
    [loadSpacePages, showToast],
  );

  const loadBootstrap = useCallback(async () => {
    setLoadError(null);
    try {
      const meRes = await apiFetch<DocsMeResponse>('/api/v1/me');
      setMe(meRes);
      if (!meRes.enabledFeatures.includes('docs')) {
        return;
      }
      const savedNav = readDocsNavFromWindow();
      const [loadedSpaces] = await Promise.all([loadSpacesAndTemplates(), loadOverview()]);
      const hasSavedSpace =
        savedNav.spaceId.length > 0 && loadedSpaces.some((item) => item.id === savedNav.spaceId);
      const fallbackSpaceId = hasSavedSpace ? savedNav.spaceId : (loadedSpaces[0]?.id ?? '');

      if (savedNav.section === 'page' && savedNav.pageId) {
        setLoadingPage(true);
        try {
          const detailRes = await apiFetch<DocPageDetailResponse>(
            `/api/v1/pages/${savedNav.pageId}`,
          );
          const resolvedSpaceId = detailRes.page.spaceId || fallbackSpaceId;
          setActiveSpaceId(resolvedSpaceId);
          setActivePageId(detailRes.page.id);
          setPageDetail(detailRes);
          setSection('page');
          if (resolvedSpaceId) {
            await loadSpacePages(resolvedSpaceId);
          }
          persistDocsNav(
            { section: 'page', spaceId: resolvedSpaceId, pageId: detailRes.page.id },
            'replace',
          );
          lastSyncAtRef.current = Date.now();
          return;
        } catch {
          setPageDetail(null);
          setActivePageId(null);
          setSection('home');
        } finally {
          setLoadingPage(false);
        }
      }

      const nextSection = savedNav.section === 'page' ? 'home' : savedNav.section;
      setSection(nextSection);
      setActivePageId(null);
      setPageDetail(null);
      setActiveSpaceId(fallbackSpaceId);
      if (fallbackSpaceId) {
        await loadSpacePages(fallbackSpaceId);
      }
      persistDocsNav({ section: nextSection, spaceId: fallbackSpaceId, pageId: null }, 'replace');
      lastSyncAtRef.current = Date.now();
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Falha ao iniciar o InovaAtlas.');
    }
  }, [loadOverview, loadSpacePages, loadSpacesAndTemplates]);

  const syncSilently = useCallback(async () => {
    if (
      !shouldRunSilentPoll({
        visible: document.visibilityState === 'visible',
        online: navigator.onLine,
        inFlight: syncInFlightRef.current,
        nowMs: Date.now(),
        lastSyncAtMs: lastSyncAtRef.current,
      })
    ) {
      return;
    }

    syncInFlightRef.current = true;
    try {
      const currentSpaceId = activeSpaceIdRef.current;
      const currentPageId = activePageIdRef.current;
      const currentSection = sectionRef.current;

      const [spacesRes, overviewRes] = await Promise.all([
        apiFetch<{ spaces: DocSpaceItem[]; workspaceUsers: UserSummary[] }>('/api/v1/spaces'),
        apiFetch<DocsOverviewResponse>('/api/v1/overview'),
      ]);

      setSpaces(spacesRes.spaces);
      setWorkspaceUsers(spacesRes.workspaceUsers);
      setOverview(overviewRes);

      const resolvedSpaceId =
        currentSpaceId && spacesRes.spaces.some((item) => item.id === currentSpaceId)
          ? currentSpaceId
          : (spacesRes.spaces[0]?.id ?? '');

      if (resolvedSpaceId !== currentSpaceId) {
        setActiveSpaceId(resolvedSpaceId);
        persistDocsNav(
          {
            section: currentSection === 'page' ? 'home' : currentSection,
            spaceId: resolvedSpaceId,
            pageId: null,
          },
          'replace',
        );
      }

      if (resolvedSpaceId) {
        const pagesRes = await apiFetch<{ pages: DocPageItem[] }>(
          `/api/v1/spaces/${resolvedSpaceId}/pages`,
        );
        if (activeSpaceIdRef.current === resolvedSpaceId || !activeSpaceIdRef.current) {
          setSpacePages(pagesRes.pages);
        }
      } else {
        setSpacePages([]);
      }

      if (currentSection === 'page' && currentPageId && !isEditingPageRef.current) {
        try {
          const detailRes = await apiFetch<DocPageDetailResponse>(`/api/v1/pages/${currentPageId}`);
          if (activePageIdRef.current === currentPageId && sectionRef.current === 'page') {
            const currentDetail = pageDetailRef.current;
            if (
              shouldApplyPolledPageDetail({
                isEditing: isEditingPageRef.current,
                currentPage: currentDetail?.page ?? null,
                incomingPage: detailRes.page,
                currentCommentCount: currentDetail?.comments.length ?? 0,
                incomingCommentCount: detailRes.comments.length,
                currentAttachmentCount: currentDetail?.attachments.length ?? 0,
                incomingAttachmentCount: detailRes.attachments.length,
              })
            ) {
              setPageDetail(detailRes);
            }
          }
        } catch {
          // NOTE: Keep current view intact if a single silent page refresh fails transiently.
        }
      }
      lastSyncAtRef.current = Date.now();
    } catch {
      return;
    } finally {
      syncInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    applyThemePreference(getStoredThemePreference());
    queueMicrotask(() => {
      void loadBootstrap();
    });
  }, [loadBootstrap]);

  useEffect(() => {
    if (!me?.enabledFeatures.includes('docs')) return;

    const handleTriggerSync = () => {
      void syncSilently();
    };

    const intervalId = window.setInterval(handleTriggerSync, DOCS_POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', handleTriggerSync);
    window.addEventListener('focus', handleTriggerSync);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleTriggerSync);
      window.removeEventListener('focus', handleTriggerSync);
    };
  }, [me?.enabledFeatures, syncSilently]);

  useEffect(() => {
    if (!me?.enabledFeatures.includes('docs')) return;

    const handlePopState = () => {
      const next = parseDocsNavFromSearch(window.location.search) ?? {
        section: 'home' as DocsSection,
        spaceId: activeSpaceIdRef.current,
        pageId: null,
      };
      if (next.section === 'page' && next.pageId) {
        void openPage(next.spaceId || activeSpaceIdRef.current, next.pageId, {
          historyMode: 'storage-only',
        });
        return;
      }
      const targetSpaceId = next.spaceId || activeSpaceIdRef.current;
      setSection(next.section);
      setActivePageId(null);
      setPageDetail(null);
      if (targetSpaceId && targetSpaceId !== activeSpaceIdRef.current) {
        setActiveSpaceId(targetSpaceId);
        void loadSpacePages(targetSpaceId);
      }
      persistDocsNav(
        { section: next.section, spaceId: targetSpaceId, pageId: null },
        'storage-only',
      );
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [loadSpacePages, me?.enabledFeatures, openPage]);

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
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      queueMicrotask(() => {
        setSearchResults([]);
        setSearching(false);
      });
      return;
    }

    let cancelled = false;
    queueMicrotask(() => setSearching(true));
    const timer = window.setTimeout(() => {
      void apiFetch<{ results: DocSearchResultItem[] }>(
        `/api/v1/search?q=${encodeURIComponent(trimmed)}`,
      )
        .then((res) => {
          if (!cancelled) setSearchResults(res.results);
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery]);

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

  const handleSelectSpace = async (spaceId: string) => {
    setActiveSpaceId(spaceId);
    const pages = await loadSpacePages(spaceId);
    if (pages[0]) {
      await openPage(spaceId, pages[0].id);
    } else {
      setPageDetail(null);
      setActivePageId(null);
      setSection('home');
      persistDocsNav({ section: 'home', spaceId, pageId: null }, 'push');
    }
  };

  const handleRefreshAfterPageChange = async (pageId: string) => {
    await Promise.all([
      apiFetch<DocPageDetailResponse>(`/api/v1/pages/${pageId}`).then(setPageDetail),
      activeSpaceId ? loadSpacePages(activeSpaceId) : Promise.resolve([]),
      loadSpacesAndTemplates(),
      loadOverview(),
    ]);
  };

  const handleOpenCreatePageModal = (parentId: string | null = null, templateKey = 'blank') => {
    setCreatePageParentId(parentId);
    setCreatePageTemplateKey(templateKey);
    setCreatePageOpen(true);
  };

  if (loadError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg-canvas p-6">
        <div className="w-full max-w-[440px] space-y-4 rounded-[14px] border border-border-default bg-bg-surface p-6 shadow-e2">
          <BrandLogo />
          <h1 className="text-heading-md text-text-primary">Falha ao acessar InovaAtlas</h1>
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
        Carregando InovaAtlas...
      </div>
    );
  }

  if (!me.enabledFeatures.includes('docs')) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg-canvas p-6">
        <div className="w-full max-w-[460px] space-y-4 rounded-[14px] border border-border-default bg-bg-surface p-6 shadow-e2">
          <BrandLogo />
          <h1 className="text-heading-md text-text-primary">Módulo InovaAtlas desativado</h1>
          <p className="text-body-sm text-text-secondary">
            O acesso ao InovaAtlas está bloqueado para a conta {me.user.email}. Solicite a liberação
            da flag <code className="text-mono-sm">docs</code> no painel administrativo InovaAdmin.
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

  const activeSpace = spaces.find((s) => s.id === activeSpaceId) ?? spaces[0] ?? null;
  const pageTree = buildPageTree(spacePages);

  const renderTreeNodes = (nodes: PageTreeNode[], depth = 0) => (
    <ul className="space-y-0.5">
      {nodes.map((node) => {
        const hasChildren = node.children.length > 0;
        const expanded = expandedNodes[node.page.id] ?? true;
        const selected = section === 'page' && activePageId === node.page.id;
        return (
          <li key={node.page.id}>
            <div
              style={{ paddingLeft: `${depth * 14 + 4}px` }}
              className={`group flex items-center justify-between gap-1 rounded-[8px] pr-1 py-1 transition-colors ${
                selected
                  ? 'bg-primary-subtle text-primary-subtle-text'
                  : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-1">
                {hasChildren ? (
                  <button
                    type="button"
                    aria-label={expanded ? 'Recolher subpáginas' : 'Expandir subpáginas'}
                    onClick={() =>
                      setExpandedNodes((prev) => ({
                        ...prev,
                        [node.page.id]: !expanded,
                      }))
                    }
                    className="flex h-6 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] hover:bg-bg-sunken"
                  >
                    {expanded ? <CaretDown size={13} /> : <CaretRight size={13} />}
                  </button>
                ) : (
                  <span className="w-5 shrink-0" />
                )}
                <button
                  type="button"
                  onClick={() => void openPage(node.page.spaceId, node.page.id)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-0.5 text-left text-body-sm"
                >
                  <span className="shrink-0">
                    <DocIcon name={node.page.icon} size={15} />
                  </span>
                  <span className="truncate font-medium">{node.page.title}</span>
                </button>
              </div>
              {activeSpace?.canEdit && (
                <button
                  type="button"
                  aria-label={`Nova subpágina em ${node.page.title}`}
                  onClick={() => handleOpenCreatePageModal(node.page.id)}
                  className="hidden h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-text-tertiary hover:bg-bg-surface hover:text-text-primary group-hover:inline-flex"
                >
                  <Plus size={13} />
                </button>
              )}
            </div>
            {hasChildren && expanded && renderTreeNodes(node.children, depth + 1)}
          </li>
        );
      })}
    </ul>
  );

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-5">
        <div className="flex items-center justify-between px-1">
          <BrandLogo />
          <div className="lg:hidden">
            <IconButton label="Fechar menu" size="sm" onClick={() => setMobileMenuOpen(false)}>
              <X size={18} />
            </IconButton>
          </div>
        </div>

        <nav aria-label="Navegação do InovaAtlas" className="space-y-1">
          {(
            [
              { id: 'home', label: 'Início', icon: <House size={18} /> },
              { id: 'starred', label: 'Favoritos', icon: <Star size={18} /> },
              { id: 'drafts', label: 'Rascunhos', icon: <Notebook size={18} /> },
              { id: 'templates', label: 'Templates', icon: <Sparkle size={18} /> },
              { id: 'trash', label: 'Lixeira', icon: <Trash size={18} /> },
            ] as const
          ).map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setActivePageId(null);
                  setPageDetail(null);
                  setMobileMenuOpen(false);
                  persistDocsNav(
                    { section: item.id, spaceId: activeSpaceId, pageId: null },
                    'push',
                  );
                }}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-label-md transition-colors ${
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

        <div className="space-y-3 border-t border-border-subtle pt-4">
          <div className="flex items-center justify-between px-1">
            <span className="text-overline text-text-tertiary">Espaço ativo</span>
            <div className="flex items-center gap-1">
              {activeSpace?.canAdmin && (
                <IconButton
                  label="Configurar espaço"
                  size="sm"
                  onClick={() => setSpaceSettingsOpen(true)}
                >
                  <Gear size={15} />
                </IconButton>
              )}
              <IconButton label="Novo espaço" size="sm" onClick={() => setCreateSpaceOpen(true)}>
                <FolderOpen size={15} />
              </IconButton>
            </div>
          </div>

          {spaces.length > 0 && (
            <SelectField
              size="sm"
              value={activeSpace?.id ?? ''}
              options={spaces.map((item) => ({
                value: item.id,
                label: `${item.key} · ${item.name}`,
              }))}
              onChange={(spaceId) => void handleSelectSpace(spaceId)}
            />
          )}

          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between px-1">
              <span className="text-overline text-text-tertiary">Páginas</span>
              {activeSpace?.canEdit && (
                <IconButton
                  label="Nova página no espaço"
                  size="sm"
                  onClick={() => handleOpenCreatePageModal(null)}
                >
                  <Plus size={15} />
                </IconButton>
              )}
            </div>
            {pageTree.length === 0 ? (
              <p className="px-2 py-2 text-body-sm text-text-tertiary">Sem páginas ainda.</p>
            ) : (
              renderTreeNodes(pageTree)
            )}
          </div>
        </div>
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

            <div className="relative w-full max-w-[460px]">
              <div className="flex h-10 items-center gap-2 rounded-[10px] border border-border-default bg-bg-sunken px-3 focus-within:border-primary-fill focus-within:bg-bg-surface focus-within:ring-3 focus-within:ring-primary-subtle">
                <MagnifyingGlass size={17} className="shrink-0 text-text-tertiary" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onBlur={() => window.setTimeout(() => setSearchOpen(false), 180)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                  }}
                  placeholder="Buscar páginas, conteúdo ou labels"
                  aria-label="Buscar páginas, conteúdo ou labels"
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

              {searchOpen && searchQuery.trim().length > 0 && (
                <div className="absolute left-0 right-0 top-12 z-40 max-h-[380px] overflow-y-auto rounded-[14px] border border-border-default bg-bg-raised p-2 shadow-e3">
                  {searching ? (
                    <p className="p-3 text-body-sm text-text-tertiary">Buscando...</p>
                  ) : searchResults.length === 0 ? (
                    <p className="p-3 text-body-sm text-text-tertiary">
                      Nenhuma página encontrada para "{searchQuery}".
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {searchResults.map((res) => (
                        <li key={res.id}>
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setSearchOpen(false);
                              void openPage(res.spaceId, res.id);
                            }}
                            className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[10px] px-3 py-2 text-left hover:bg-bg-hover"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="rounded-[5px] bg-bg-sunken px-1.5 py-0.5 text-mono-sm text-text-secondary">
                                  {res.spaceKey}
                                </span>
                                <span className="truncate text-label-md text-text-primary">
                                  {res.title}
                                </span>
                              </div>
                              <p className="truncate text-body-sm text-text-secondary">
                                {res.excerpt}
                              </p>
                            </div>
                            <LabelChip name={`v${res.version}`} tone="secondary" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {me.localDev && <LabelChip name="Local" tone="warning" />}
            {activeSpace?.canEdit && (
              <Button size="sm" variant="primary" onClick={() => handleOpenCreatePageModal(null)}>
                <Plus size={15} />
                <span className="hidden sm:inline">Nova página</span>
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
              currentApp="docs"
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

        <main className="mx-auto w-full max-w-[1320px] flex-1 p-4 sm:p-6">
          {section === 'page' ? (
            loadingPage && !pageDetail ? (
              <div className="rounded-[14px] border border-border-default bg-bg-surface p-8 text-center text-body-md text-text-secondary">
                Carregando página...
              </div>
            ) : pageDetail ? (
              <PageEditorAndViewer
                detail={pageDetail}
                spacePages={spacePages}
                currentUser={me.user}
                onRefreshPage={handleRefreshAfterPageChange}
                onNavigatePage={(pageId) => void openPage(pageDetail.page.spaceId, pageId)}
                onCreateSubpage={(parentId) => handleOpenCreatePageModal(parentId)}
                onOpenRevisions={() => setRevisionsOpen(true)}
                onTrashed={async () => {
                  setPageDetail(null);
                  setActivePageId(null);
                  setSection('home');
                  persistDocsNav(
                    { section: 'home', spaceId: activeSpaceId, pageId: null },
                    'replace',
                  );
                  if (activeSpaceId) {
                    await loadSpacePages(activeSpaceId);
                  }
                  await Promise.all([loadSpacesAndTemplates(), loadOverview()]);
                }}
                onShowToast={showToast}
                onEditingChange={handleEditingChange}
              />
            ) : null
          ) : (
            <HomeDashboardView
              section={section}
              spaces={spaces}
              templates={templates}
              overview={overview}
              loading={loadingOverview}
              onOpenPage={(spaceId, pageId) => void openPage(spaceId, pageId)}
              onSelectSpace={(spaceId) => void handleSelectSpace(spaceId)}
              onOpenCreateSpace={() => setCreateSpaceOpen(true)}
              onOpenCreatePage={(tplKey) => handleOpenCreatePageModal(null, tplKey ?? 'blank')}
              onRestorePage={async (pageId) => {
                await apiFetch(`/api/v1/pages/${pageId}/restore`, { method: 'POST' });
                await Promise.all([
                  loadOverview(),
                  loadSpacesAndTemplates(),
                  activeSpaceId ? loadSpacePages(activeSpaceId) : Promise.resolve([]),
                ]);
                showToast({ text: 'Página restaurada da lixeira.' });
              }}
              onDeletePermanentPage={async (pageId) => {
                await apiFetch(`/api/v1/pages/${pageId}`, { method: 'DELETE' });
                await Promise.all([
                  loadOverview(),
                  loadSpacesAndTemplates(),
                  activeSpaceId ? loadSpacePages(activeSpaceId) : Promise.resolve([]),
                ]);
                showToast({ text: 'Página excluída em definitivo.' });
              }}
            />
          )}
        </main>
      </div>

      <CreateSpaceModal
        open={createSpaceOpen}
        onClose={() => setCreateSpaceOpen(false)}
        onCreated={async (spaceId, homePageId) => {
          await Promise.all([loadSpacesAndTemplates(), loadOverview()]);
          await openPage(spaceId, homePageId);
        }}
        onShowToast={showToast}
      />

      <SpaceSettingsModal
        open={spaceSettingsOpen}
        space={activeSpace}
        workspaceUsers={workspaceUsers}
        onClose={() => setSpaceSettingsOpen(false)}
        onUpdated={async () => {
          await Promise.all([loadSpacesAndTemplates(), loadOverview()]);
        }}
        onShowToast={showToast}
      />

      <CreatePageModal
        open={createPageOpen}
        spaces={spaces}
        defaultSpaceId={activeSpace?.id ?? ''}
        defaultParentId={createPageParentId}
        defaultTemplateKey={createPageTemplateKey}
        templates={templates}
        spacePages={spacePages}
        onClose={() => setCreatePageOpen(false)}
        onCreated={async (spaceId, pageId) => {
          await Promise.all([loadSpacesAndTemplates(), loadOverview()]);
          await openPage(spaceId, pageId);
          showToast({ text: 'Página criada.' });
        }}
      />

      {pageDetail && (
        <RevisionsModal
          open={revisionsOpen}
          pageId={pageDetail.page.id}
          revisions={pageDetail.revisions}
          canEdit={pageDetail.canEdit}
          onClose={() => setRevisionsOpen(false)}
          onRestored={handleRefreshAfterPageChange}
          onShowToast={showToast}
        />
      )}

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
