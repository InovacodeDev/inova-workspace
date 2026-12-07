import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowBendDoubleUpLeft,
  ArrowBendUpLeft,
  ArrowBendUpRight,
  ArrowsClockwise,
  At,
  CalendarCheck,
  CaretLeft,
  CaretRight,
  Check,
  Clock,
  DownloadSimple,
  EnvelopeSimple,
  FileText,
  FunnelSimple,
  Paperclip,
  PaperPlaneTilt,
  PencilSimple,
  Plus,
  Star,
  Tag,
  Trash,
  VideoCamera,
  WarningOctagon,
  X,
} from '@phosphor-icons/react';
import { ApiError, apiFetch } from './api';
import { SidebarPortal } from './AppShell';
import { prepareSafeEmailDocument, renderPlainTextEmail } from './sanitize';
import { formatBytes } from './theme';
import {
  Avatar,
  Button,
  Checkbox,
  IconButton,
  LabelChip,
  ModalDialog,
  TextAreaField,
  TextField,
} from './UiPrimitives';
import type {
  LabelItem,
  MailCategory,
  MailFolder,
  MessageItem,
  RsvpStatus,
  StorageSummary,
  ThreadDetailResponse,
  ThreadSummary,
  ToneKind,
  UserSettingsData,
  WorkspaceUser,
} from './types';

interface MailNavSlice {
  folder: MailFolder;
  category: MailCategory;
  labelId: string | null;
  threadId: string | null;
}

interface MailViewProps {
  user: WorkspaceUser;
  settings: UserSettingsData;
  storage: StorageSummary;
  searchQuery: string;
  initialNav?: MailNavSlice;
  onNavChange?: (next: MailNavSlice, mode: 'push' | 'replace') => void;
  externalSelectedThreadId: string | null;
  composeToAddress: string | null;
  onClearExternalCompose: () => void;
  onOpenStorageSettings: () => void;
  onUnreadCountChange: (count: number) => void;
  onShowToast: (options: { text: string; onUndo?: () => void }) => void;
}

interface ThreadListResponse {
  threads: ThreadSummary[];
  counts: {
    inboxUnread: number;
    primaryUnread: number;
    updatesUnread: number;
    promotionsUnread: number;
    snoozed: number;
    drafts: number;
    spam: number;
  };
  labels: LabelItem[];
}

interface ComposeState {
  open: boolean;
  draftId?: string;
  to: string;
  cc: string;
  subject: string;
  bodyText: string;
  inReplyTo?: string;
  threadId?: string;
}

interface MessageBodyProps {
  message: MessageItem;
  allowExternalImages: boolean;
}

function SanitizedMessageBody({ message, allowExternalImages }: MessageBodyProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const plainRef = useRef<HTMLDivElement>(null);
  const cleanupObserverRef = useRef<(() => void) | null>(null);
  const [revealImages, setRevealImages] = useState(false);
  const [frameHeight, setFrameHeight] = useState(120);
  const [htmlDoc, setHtmlDoc] = useState<{ srcDoc: string; hasBlockedExternalImages: boolean }>({
    srcDoc: '',
    hasBlockedExternalImages: false,
  });

  const effectiveAllow = allowExternalImages || revealImages;
  const hasHtml = Boolean(message.bodyHtml.trim());

  useEffect(() => {
    if (!hasHtml) return;
    let cancelled = false;
    void prepareSafeEmailDocument({
      html: message.bodyHtml,
      allowExternalImages: effectiveAllow,
    }).then((result) => {
      if (!cancelled) {
        setHtmlDoc(result);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hasHtml, message.bodyHtml, effectiveAllow]);

  useEffect(() => {
    if (hasHtml) return;
    const el = plainRef.current;
    if (!el) return;
    renderPlainTextEmail(el, message.bodyText);
  }, [hasHtml, message.bodyText]);

  useEffect(() => {
    return () => {
      cleanupObserverRef.current?.();
      cleanupObserverRef.current = null;
    };
  }, []);

  const handleIframeLoad = useCallback(() => {
    cleanupObserverRef.current?.();
    cleanupObserverRef.current = null;

    const iframe = iframeRef.current;
    const doc = iframe?.contentDocument;
    if (!doc) return;

    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const updateHeight = () => {
      const target = doc.body ?? doc.documentElement;
      const bodyHeight = doc.body?.scrollHeight ?? 0;
      const measured = Math.max(target.scrollHeight, bodyHeight, 48);
      const nextHeight = Math.ceil(measured) + 2;
      setFrameHeight((prev) => (prev === nextHeight ? prev : nextHeight));
    };

    const scheduleHeightUpdate = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      timeoutId = setTimeout(updateHeight, 16);
    };

    updateHeight();

    const resizeObserver = new ResizeObserver(() => {
      scheduleHeightUpdate();
    });
    resizeObserver.observe(doc.body ?? doc.documentElement);
    window.addEventListener('resize', scheduleHeightUpdate);

    const images = Array.from(doc.querySelectorAll('img'));
    for (const img of images) {
      if (!img.complete) {
        img.addEventListener('load', scheduleHeightUpdate, { once: true });
        img.addEventListener('error', scheduleHeightUpdate, { once: true });
      }
    }

    cleanupObserverRef.current = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      resizeObserver.disconnect();
      window.removeEventListener('resize', scheduleHeightUpdate);
      for (const img of images) {
        img.removeEventListener('load', scheduleHeightUpdate);
        img.removeEventListener('error', scheduleHeightUpdate);
      }
    };
  }, []);

  return (
    <div className="space-y-3">
      {hasHtml && htmlDoc.hasBlockedExternalImages && !effectiveAllow && (
        <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border-default bg-bg-sunken px-3 py-2 text-body-sm text-text-secondary">
          <span>Imagens externas ocultadas por privacidade.</span>
          <Button size="sm" variant="secondary" onClick={() => setRevealImages(true)}>
            Exibir imagens
          </Button>
        </div>
      )}

      {hasHtml ? (
        <div className="overflow-hidden rounded-[12px] border border-border-default bg-white">
          <iframe
            ref={iframeRef}
            title={`Mensagem: ${message.subject}`}
            sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            srcDoc={htmlDoc.srcDoc}
            style={{ height: `${frameHeight}px` }}
            onLoad={handleIframeLoad}
            className="block w-full border-0 bg-white"
          />
        </div>
      ) : (
        <div
          ref={plainRef}
          className="break-words text-body-md leading-relaxed text-text-primary [&_a]:text-text-link [&_a]:underline [&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-border-default [&_blockquote]:pl-3 [&_blockquote]:text-text-secondary"
        />
      )}
    </div>
  );
}

const FOLDER_ITEMS: Array<{
  id: MailFolder;
  label: string;
  icon: typeof EnvelopeSimple;
}> = [
  { id: 'inbox', label: 'Caixa de entrada', icon: EnvelopeSimple },
  { id: 'starred', label: 'Com estrela', icon: Star },
  { id: 'snoozed', label: 'Adiados', icon: Clock },
  { id: 'sent', label: 'Enviados', icon: PaperPlaneTilt },
  { id: 'drafts', label: 'Rascunhos', icon: FileText },
  { id: 'archive', label: 'Arquivo', icon: Archive },
  { id: 'spam', label: 'Spam', icon: WarningOctagon },
  { id: 'trash', label: 'Lixeira', icon: Trash },
];

const LABEL_TONES: ToneKind[] = ['primary', 'secondary', 'accent', 'success', 'warning', 'danger'];

export function MailView({
  user,
  settings,
  storage,
  searchQuery,
  initialNav,
  onNavChange,
  externalSelectedThreadId,
  composeToAddress,
  onClearExternalCompose,
  onOpenStorageSettings,
  onUnreadCountChange,
  onShowToast,
}: MailViewProps) {
  const [activeFolder, setActiveFolder] = useState<MailFolder>(initialNav?.folder ?? 'inbox');
  const [activeCategory, setActiveCategory] = useState<MailCategory>(
    initialNav?.category ?? 'primary',
  );
  const [activeLabelId, setActiveLabelId] = useState<string | null>(initialNav?.labelId ?? null);
  const [filterUnread, setFilterUnread] = useState(false);
  const [filterAttachment, setFilterAttachment] = useState(false);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);

  const [threadsList, setThreadsList] = useState<ThreadSummary[]>([]);
  const [counts, setCounts] = useState<ThreadListResponse['counts']>({
    inboxUnread: 0,
    primaryUnread: 0,
    updatesUnread: 0,
    promotionsUnread: 0,
    snoozed: 0,
    drafts: 0,
    spam: 0,
  });
  const [labelsList, setLabelsList] = useState<LabelItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(
    initialNav?.threadId ?? null,
  );
  const [detail, setDetail] = useState<ThreadDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [collapsedMessageIds, setCollapsedMessageIds] = useState<string[]>([]);

  const [newLabelOpen, setNewLabelOpen] = useState(false);
  const [newLabelName, setNewLabelName] = useState('');
  const [newLabelTone, setNewLabelTone] = useState<ToneKind>('primary');

  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [labelsPopoverOpen, setLabelsPopoverOpen] = useState(false);

  const [compose, setCompose] = useState<ComposeState>({
    open: false,
    to: '',
    cc: '',
    subject: '',
    bodyText: '',
  });
  const [composeError, setComposeError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const selectedThreadIdRef = useRef<string | null>(initialNav?.threadId ?? null);
  const detailRef = useRef<ThreadDetailResponse | null>(null);
  const syncInFlightRef = useRef(false);
  const lastSyncAtRef = useRef(0);
  const knownInboxUnreadRef = useRef<number | null>(null);
  const knownTopThreadIdRef = useRef<string | null>(null);
  const pendingNavModeRef = useRef<'push' | 'replace'>('replace');
  const lastNavKeyRef = useRef(
    `${initialNav?.folder ?? 'inbox'}|${initialNav?.category ?? 'primary'}|${initialNav?.labelId ?? ''}|${initialNav?.threadId ?? ''}`,
  );

  useEffect(() => {
    if (!initialNav) return;
    const incomingKey = `${initialNav.folder}|${initialNav.category}|${initialNav.labelId ?? ''}|${initialNav.threadId ?? ''}`;
    if (incomingKey === lastNavKeyRef.current) return;
    lastNavKeyRef.current = incomingKey;
    queueMicrotask(() => {
      setActiveFolder(initialNav.folder);
      setActiveCategory(initialNav.category);
      setActiveLabelId(initialNav.labelId);
      setSelectedThreadId(initialNav.threadId);
    });
  }, [initialNav]);

  useEffect(() => {
    const nextKey = `${activeFolder}|${activeCategory}|${activeLabelId ?? ''}|${selectedThreadId ?? ''}`;
    if (nextKey === lastNavKeyRef.current) return;
    lastNavKeyRef.current = nextKey;
    const mode = pendingNavModeRef.current;
    pendingNavModeRef.current = 'replace';
    onNavChange?.(
      {
        folder: activeFolder,
        category: activeCategory,
        labelId: activeLabelId,
        threadId: selectedThreadId,
      },
      mode,
    );
  }, [activeCategory, activeFolder, activeLabelId, onNavChange, selectedThreadId]);

  useEffect(() => {
    selectedThreadIdRef.current = selectedThreadId;
  }, [selectedThreadId]);

  useEffect(() => {
    detailRef.current = detail;
  }, [detail]);

  const loadDetail = useCallback(
    async (threadId: string, options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setLoadingDetail(true);
      }
      try {
        const res = await apiFetch<ThreadDetailResponse>(`/api/v1/mail/threads/${threadId}`);
        setDetail(res);
        setCollapsedMessageIds((prev) => {
          if (options?.silent) {
            return prev;
          }
          return res.messages.length > 1
            ? res.messages
                .slice(0, -1)
                .filter((item) => item.isRead)
                .map((item) => item.id)
            : [];
        });
        if (settings.markReadOnOpen) {
          setThreadsList((prev) =>
            prev.map((item) => (item.id === threadId ? { ...item, isRead: true } : item)),
          );
        }
      } catch {
        if (!options?.silent) {
          setDetail(null);
        }
      } finally {
        if (!options?.silent) {
          setLoadingDetail(false);
        }
      }
    },
    [settings.markReadOnOpen],
  );

  const fetchThreads = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (silent && syncInFlightRef.current) {
        return;
      }
      if (!silent) {
        setLoadingList(true);
      }
      syncInFlightRef.current = true;

      const params = new URLSearchParams();
      if (activeLabelId) {
        params.set('labelId', activeLabelId);
      } else if (activeFolder === 'starred') {
        params.set('starred', 'true');
      } else {
        params.set('folder', activeFolder);
        if (activeFolder === 'inbox') {
          params.set('category', activeCategory);
        }
      }
      if (filterUnread) params.set('unread', 'true');
      if (filterAttachment) params.set('hasAttachment', 'true');
      if (searchQuery.trim()) params.set('q', searchQuery.trim());

      try {
        const data = await apiFetch<ThreadListResponse>(
          `/api/v1/mail/threads?${params.toString()}`,
        );
        lastSyncAtRef.current = Date.now();

        const topThread = data.threads[0];
        const prevUnread = knownInboxUnreadRef.current;
        const prevTopId = knownTopThreadIdRef.current;
        if (silent && prevUnread !== null) {
          const unreadIncreased = data.counts.inboxUnread > prevUnread;
          const newInboxTop =
            activeFolder === 'inbox' &&
            !activeLabelId &&
            topThread !== undefined &&
            topThread.id !== prevTopId &&
            !topThread.isRead;
          if (unreadIncreased || newInboxTop) {
            onShowToast({
              text: topThread
                ? `Novo e-mail de ${topThread.fromName}`
                : 'Novo e-mail recebido na caixa de entrada.',
            });
          }
        }
        knownInboxUnreadRef.current = data.counts.inboxUnread;
        knownTopThreadIdRef.current = topThread?.id ?? null;

        setThreadsList(data.threads);
        setCounts(data.counts);
        setLabelsList(data.labels);
        if (activeLabelId && !data.labels.some((item) => item.id === activeLabelId)) {
          pendingNavModeRef.current = 'replace';
          setActiveLabelId(null);
        }
        onUnreadCountChange(data.counts.inboxUnread);
        setSelectedThreadId((prev) => {
          if (prev && data.threads.some((item) => item.id === prev)) {
            return prev;
          }
          pendingNavModeRef.current = 'replace';
          return data.threads[0]?.id ?? null;
        });

        const currentThreadId = selectedThreadIdRef.current;
        const currentDetail = detailRef.current;
        if (silent && currentThreadId && currentDetail?.thread.id === currentThreadId) {
          const updatedSummary = data.threads.find((item) => item.id === currentThreadId);
          if (updatedSummary && updatedSummary.messageCount > currentDetail.messages.length) {
            void loadDetail(currentThreadId, { silent: true });
          }
        }
      } catch (error: unknown) {
        if (!silent) {
          throw error;
        }
      } finally {
        syncInFlightRef.current = false;
        if (!silent) {
          setLoadingList(false);
        }
      }
    },
    [
      activeFolder,
      activeCategory,
      activeLabelId,
      filterUnread,
      filterAttachment,
      searchQuery,
      loadDetail,
      onShowToast,
      onUnreadCountChange,
    ],
  );

  useEffect(() => {
    queueMicrotask(() => {
      void fetchThreads();
    });
  }, [fetchThreads]);

  useEffect(() => {
    const pollIfVisible = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) {
        return;
      }
      if (Date.now() - lastSyncAtRef.current < 10_000) {
        return;
      }
      void fetchThreads({ silent: true });
    };

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void fetchThreads({ silent: true });
      }
    }, 30_000);

    document.addEventListener('visibilitychange', pollIfVisible);
    window.addEventListener('focus', pollIfVisible);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', pollIfVisible);
      window.removeEventListener('focus', pollIfVisible);
    };
  }, [fetchThreads]);

  useEffect(() => {
    if (externalSelectedThreadId) {
      queueMicrotask(() => {
        setSelectedThreadId(externalSelectedThreadId);
      });
    }
  }, [externalSelectedThreadId]);

  useEffect(() => {
    if (composeToAddress) {
      queueMicrotask(() => {
        setComposeError(null);
        setCompose({
          open: true,
          to: composeToAddress,
          cc: '',
          subject: '',
          bodyText: settings.signature ? `\n\n${settings.signature}` : '',
        });
        onClearExternalCompose();
      });
    }
  }, [composeToAddress, settings.signature, onClearExternalCompose]);

  useEffect(() => {
    if (!selectedThreadId) {
      queueMicrotask(() => setDetail(null));
      return;
    }
    queueMicrotask(() => {
      void loadDetail(selectedThreadId);
    });
  }, [selectedThreadId, loadDetail]);

  const patchThread = useCallback(
    async (options: {
      threadId: string;
      payload: Record<string, unknown>;
      undoPayload?: Record<string, unknown>;
      toastText?: string;
    }) => {
      await apiFetch(`/api/v1/mail/threads/${options.threadId}`, {
        method: 'PATCH',
        body: JSON.stringify(options.payload),
      });
      await fetchThreads();
      if (selectedThreadId === options.threadId && options.payload.folder === undefined) {
        await loadDetail(options.threadId);
      }
      if (options.toastText) {
        onShowToast({
          text: options.toastText,
          onUndo: options.undoPayload
            ? () => {
                void apiFetch(`/api/v1/mail/threads/${options.threadId}`, {
                  method: 'PATCH',
                  body: JSON.stringify(options.undoPayload),
                }).then(() => fetchThreads());
              }
            : undefined,
        });
      }
    },
    [fetchThreads, loadDetail, onShowToast, selectedThreadId],
  );

  const openComposeNew = useCallback(() => {
    setComposeError(null);
    setCompose({
      open: true,
      to: '',
      cc: '',
      subject: '',
      bodyText: settings.signature ? `\n\n${settings.signature}` : '',
    });
  }, [settings.signature]);

  useEffect(() => {
    const handleShortcuts = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (isInput || compose.open) return;

      const key = event.key.toLowerCase();
      if (key === 'c') {
        event.preventDefault();
        openComposeNew();
        return;
      }
      if (!selectedThreadId) return;

      const currentSummary = threadsList.find((item) => item.id === selectedThreadId);
      if (!currentSummary) return;

      if (key === 'e') {
        event.preventDefault();
        void patchThread({
          threadId: selectedThreadId,
          payload: { folder: 'archive' },
          undoPayload: { folder: currentSummary.folder },
          toastText: 'Conversa arquivada.',
        });
      } else if (event.key === '#') {
        event.preventDefault();
        void patchThread({
          threadId: selectedThreadId,
          payload: { folder: 'trash' },
          undoPayload: { folder: currentSummary.folder },
          toastText: 'Conversa movida para a lixeira.',
        });
      } else if (key === 'u') {
        event.preventDefault();
        void patchThread({
          threadId: selectedThreadId,
          payload: { isRead: !currentSummary.isRead },
          toastText: currentSummary.isRead ? 'Marcada como não lida.' : 'Marcada como lida.',
        });
      } else if (key === 's') {
        event.preventDefault();
        void patchThread({
          threadId: selectedThreadId,
          payload: { isStarred: !currentSummary.isStarred },
        });
      }
    };

    window.addEventListener('keydown', handleShortcuts);
    return () => window.removeEventListener('keydown', handleShortcuts);
  }, [compose.open, openComposeNew, patchThread, selectedThreadId, threadsList]);

  const handleCreateLabel = async () => {
    if (!newLabelName.trim()) return;
    await apiFetch('/api/v1/labels', {
      method: 'POST',
      body: JSON.stringify({ name: newLabelName.trim(), tone: newLabelTone }),
    });
    setNewLabelName('');
    setNewLabelOpen(false);
    await fetchThreads();
    onShowToast({ text: 'Marcador criado.' });
  };

  const handleDeleteLabel = async (labelId: string) => {
    await apiFetch(`/api/v1/labels/${labelId}`, { method: 'DELETE' });
    if (activeLabelId === labelId) {
      setActiveLabelId(null);
    }
    await fetchThreads();
  };

  const handleRsvp = async (eventId: string, status: Exclude<RsvpStatus, 'pending'>) => {
    await apiFetch(`/api/v1/calendar/events/${eventId}/rsvp`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    if (selectedThreadId) {
      await loadDetail(selectedThreadId);
    }
    onShowToast({
      text:
        status === 'accepted'
          ? 'Convite aceito na Agenda.'
          : status === 'maybe'
            ? 'Resposta registrada como Talvez.'
            : 'Convite recusado.',
    });
  };

  const openReplyCompose = (mode: 'reply' | 'replyAll' | 'forward') => {
    if (!detail || detail.messages.length === 0) return;
    const lastMsg = detail.messages[detail.messages.length - 1];
    if (!lastMsg) return;

    setComposeError(null);
    const sig = settings.signature ? `\n\n${settings.signature}` : '';
    if (mode === 'forward') {
      setCompose({
        open: true,
        to: '',
        cc: '',
        subject: lastMsg.subject.startsWith('Enc:') ? lastMsg.subject : `Enc: ${lastMsg.subject}`,
        bodyText: `${sig}\n\n---------- Mensagem encaminhada ----------\nDe: ${lastMsg.fromName} <${lastMsg.fromAddr}>\n\n${lastMsg.bodyText}`,
      });
      return;
    }

    const ccList =
      mode === 'replyAll'
        ? Array.from(new Set([...lastMsg.to, ...lastMsg.cc])).filter(
            (addr) => addr.toLowerCase() !== user.email.toLowerCase() && addr !== lastMsg.fromAddr,
          )
        : [];

    setCompose({
      open: true,
      to: lastMsg.fromAddr,
      cc: ccList.join(', '),
      subject: lastMsg.subject.startsWith('Re:') ? lastMsg.subject : `Re: ${lastMsg.subject}`,
      bodyText: `${sig}\n\nEm resposta a ${lastMsg.fromName}:\n> ${lastMsg.bodyText.slice(0, 200)}`,
      inReplyTo: lastMsg.internetMessageId ?? undefined,
      threadId: detail.thread.id,
    });
  };

  const parseEmailsField = (raw: string): string[] =>
    raw
      .split(/[,;\s]+/)
      .map((item) => item.trim())
      .filter(Boolean);

  const handleSaveDraft = async () => {
    setComposeError(null);
    setSending(true);
    try {
      await apiFetch('/api/v1/mail/drafts', {
        method: 'POST',
        body: JSON.stringify({
          id: compose.draftId,
          to: parseEmailsField(compose.to),
          cc: parseEmailsField(compose.cc),
          subject: compose.subject || '(Sem assunto)',
          bodyText: compose.bodyText,
        }),
      });
      setCompose((prev) => ({ ...prev, open: false }));
      await fetchThreads();
      onShowToast({ text: 'Rascunho salvo em Rascunhos.' });
    } catch (error: unknown) {
      setComposeError(error instanceof Error ? error.message : 'Erro ao salvar rascunho.');
    } finally {
      setSending(false);
    }
  };

  const handleSendMail = async () => {
    const to = parseEmailsField(compose.to);
    const cc = parseEmailsField(compose.cc);
    if (to.length === 0 || !compose.subject.trim() || !compose.bodyText.trim()) {
      setComposeError('Informe pelo menos um destinatário, assunto e conteúdo.');
      return;
    }
    setComposeError(null);
    setSending(true);
    try {
      await apiFetch('/api/v1/mail/send', {
        method: 'POST',
        body: JSON.stringify({
          to,
          cc,
          subject: compose.subject.trim(),
          bodyText: compose.bodyText,
          inReplyTo: compose.inReplyTo,
          threadId: compose.threadId,
          draftId: compose.draftId,
        }),
      });
      setCompose((prev) => ({ ...prev, open: false }));
      await fetchThreads();
      onShowToast({ text: 'Mensagem interna entregue na caixa @inovacode.dev.' });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        setComposeError(error.message);
      } else {
        setComposeError('Falha ao enviar mensagem.');
      }
    } finally {
      setSending(false);
    }
  };

  const activeFolderLabel = activeLabelId
    ? (labelsList.find((item) => item.id === activeLabelId)?.name ?? 'Marcador')
    : (FOLDER_ITEMS.find((item) => item.id === activeFolder)?.label ?? 'Caixa de entrada');

  const selectedIndex = selectedThreadId
    ? threadsList.findIndex((item) => item.id === selectedThreadId)
    : -1;
  const currentThreadSummary = selectedIndex >= 0 ? threadsList[selectedIndex] : null;
  const storagePercent = Math.min(
    100,
    Math.round((storage.usedBytes / Math.max(storage.quotaBytes, 1)) * 100),
  );

  const visibleMessages =
    detail && !settings.groupConversations && detail.messages.length > 0
      ? [detail.messages[detail.messages.length - 1]!]
      : (detail?.messages ?? []);

  const currentThreadLabelIds = new Set(
    detail?.messages.flatMap((msg) => msg.labels.map((lbl) => lbl.id)) ?? [],
  );

  const sidebarNode = (
    <SidebarPortal>
      <div className="flex flex-1 flex-col justify-between gap-4">
        <div className="space-y-4">
          <Button variant="primary" className="w-full justify-center" onClick={openComposeNew}>
            <PencilSimple size={18} />
            <span>Escrever</span>
          </Button>

          <ul className="space-y-0.5">
            {FOLDER_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = !activeLabelId && activeFolder === item.id;
              const badge =
                item.id === 'inbox'
                  ? counts.inboxUnread
                  : item.id === 'snoozed'
                    ? counts.snoozed
                    : item.id === 'drafts'
                      ? counts.drafts
                      : item.id === 'spam'
                        ? counts.spam
                        : 0;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => {
                      pendingNavModeRef.current = 'push';
                      setActiveLabelId(null);
                      setActiveFolder(item.id);
                    }}
                    className={`flex h-9 w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 text-[14px] transition-colors ${
                      isActive
                        ? 'bg-bg-selected font-semibold text-primary-subtle-text'
                        : 'font-medium text-text-primary hover:bg-bg-hover'
                    }`}
                  >
                    <span className="flex items-center gap-3 truncate">
                      <Icon
                        size={20}
                        weight={isActive ? 'fill' : 'regular'}
                        className={isActive ? 'text-primary-fill' : 'text-text-secondary'}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {badge > 0 && (
                      <span
                        className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[12px] font-semibold ${
                          item.id === 'inbox'
                            ? 'bg-accent-fill text-accent-on'
                            : 'text-text-secondary'
                        }`}
                      >
                        {badge}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="border-t border-border-subtle pt-3">
            <div className="mb-1.5 flex items-center justify-between px-2.5">
              <span className="text-overline text-text-tertiary">Marcadores</span>
              <IconButton
                label="Novo marcador"
                size="sm"
                onClick={() => setNewLabelOpen((prev) => !prev)}
              >
                <Plus size={14} />
              </IconButton>
            </div>

            {newLabelOpen && (
              <div className="mb-2 space-y-2 rounded-[10px] border border-border-default bg-bg-sunken p-2.5">
                <TextField
                  value={newLabelName}
                  onChange={(event) => setNewLabelName(event.target.value)}
                  placeholder="Nome do marcador"
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex gap-1.5">
                    {LABEL_TONES.map((tone) => (
                      <button
                        key={tone}
                        type="button"
                        aria-label={`Cor ${tone}`}
                        onClick={() => setNewLabelTone(tone)}
                        className={`h-4 w-4 cursor-pointer rounded-full border ${
                          newLabelTone === tone ? 'ring-2 ring-focus-ring' : 'border-transparent'
                        } ${
                          tone === 'primary'
                            ? 'bg-primary-fill'
                            : tone === 'secondary'
                              ? 'bg-secondary-fill'
                              : tone === 'accent'
                                ? 'bg-accent-fill'
                                : tone === 'success'
                                  ? 'bg-success-fg'
                                  : tone === 'warning'
                                    ? 'bg-warning-fg'
                                    : 'bg-danger-fill'
                        }`}
                      />
                    ))}
                  </div>
                  <Button size="sm" variant="primary" onClick={() => void handleCreateLabel()}>
                    Criar
                  </Button>
                </div>
              </div>
            )}

            <ul className="space-y-0.5">
              {labelsList.map((label) => {
                const isActive = activeLabelId === label.id;
                return (
                  <li key={label.id} className="group flex items-center">
                    <button
                      type="button"
                      onClick={() => {
                        pendingNavModeRef.current = 'push';
                        setActiveLabelId(label.id);
                      }}
                      className={`flex h-9 flex-1 cursor-pointer items-center justify-between rounded-[10px] px-2.5 text-[14px] font-medium transition-colors ${
                        isActive
                          ? 'bg-bg-selected text-primary-subtle-text'
                          : 'text-text-primary hover:bg-bg-hover'
                      }`}
                    >
                      <LabelChip name={label.name} tone={label.tone} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Excluir ${label.name}`}
                      onClick={() => void handleDeleteLabel(label.id)}
                      className="hidden cursor-pointer rounded p-1 text-text-tertiary hover:text-danger-fg group-hover:inline-flex"
                    >
                      <X size={12} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenStorageSettings}
          className="mt-3 cursor-pointer rounded-[10px] border border-border-subtle bg-bg-sunken p-3 text-left hover:bg-bg-hover"
        >
          <div className="mb-1.5 flex items-center justify-between text-label-sm text-text-secondary">
            <span>Armazenamento</span>
            <span>{storagePercent}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-border-subtle">
            <div
              className="h-full rounded-full bg-primary-fill"
              style={{ width: `${Math.max(4, storagePercent)}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-text-tertiary">
            {formatBytes(storage.usedBytes)} de {formatBytes(storage.quotaBytes)}
          </p>
        </button>
      </div>
    </SidebarPortal>
  );

  return (
    <div className="flex h-full w-full overflow-hidden">
      {sidebarNode}

      <section className="flex w-[380px] shrink-0 flex-col border-r border-border-subtle bg-bg-surface">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border-subtle px-4">
          <h1 className="truncate text-heading-sm text-text-primary">{activeFolderLabel}</h1>
          <div className="relative flex items-center gap-1">
            <Button
              size="sm"
              variant={filterUnread || filterAttachment ? 'tonal' : 'ghost'}
              onClick={() => setFilterMenuOpen((prev) => !prev)}
            >
              <FunnelSimple size={16} />
              <span>Filtrar</span>
            </Button>
            <IconButton label="Atualizar" size="sm" onClick={() => void fetchThreads()}>
              <ArrowsClockwise size={16} className={loadingList ? 'animate-spin' : ''} />
            </IconButton>

            {filterMenuOpen && (
              <div className="absolute right-0 top-10 z-30 w-56 rounded-[10px] border border-border-default bg-bg-raised p-2 shadow-e3">
                <div className="px-2 py-1 hover:bg-bg-hover rounded-[8px]">
                  <Checkbox
                    checked={filterUnread}
                    onChange={setFilterUnread}
                    label="Somente não lidos"
                  />
                </div>
                <div className="px-2 py-1 hover:bg-bg-hover rounded-[8px]">
                  <Checkbox
                    checked={filterAttachment}
                    onChange={setFilterAttachment}
                    label="Com anexo"
                  />
                </div>
                {(filterUnread || filterAttachment) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterUnread(false);
                      setFilterAttachment(false);
                      setFilterMenuOpen(false);
                    }}
                    className="mt-1 w-full cursor-pointer rounded-[8px] px-2.5 py-1.5 text-left text-label-sm text-text-link hover:bg-bg-hover"
                  >
                    Limpar filtros
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {activeFolder === 'inbox' && !activeLabelId && (
          <nav
            role="tablist"
            aria-label="Categorias da caixa de entrada"
            className="grid shrink-0 grid-cols-3 border-b border-border-subtle bg-bg-surface px-3"
          >
            {(
              [
                { id: 'primary', label: 'Principal', count: counts.primaryUnread },
                { id: 'updates', label: 'Atualizações', count: counts.updatesUnread },
                { id: 'promotions', label: 'Promoções', count: counts.promotionsUnread },
              ] as const
            ).map((tab) => {
              const active = activeCategory === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    pendingNavModeRef.current = 'push';
                    setActiveCategory(tab.id);
                  }}
                  className={`flex h-10 cursor-pointer items-center justify-center gap-1.5 border-b-2 text-[13px] transition-colors ${
                    active
                      ? 'border-primary-fill font-semibold text-text-primary'
                      : 'border-transparent font-medium text-text-secondary hover:text-text-primary'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.count > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                        active
                          ? 'bg-primary-subtle text-primary-subtle-text'
                          : 'bg-bg-hover text-text-secondary'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        )}

        <div className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {threadsList.length === 0 && !loadingList && (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
              <EnvelopeSimple size={32} className="text-text-tertiary" />
              <p className="text-heading-sm text-text-primary">Nenhuma conversa aqui</p>
              <p className="text-body-sm text-text-secondary">
                {filterUnread || filterAttachment || searchQuery
                  ? 'Limpe os filtros ou a busca para ver suas mensagens.'
                  : 'As mensagens recebidas em @inovacode.dev aparecerão nesta pasta.'}
              </p>
            </div>
          )}

          {threadsList.map((thread) => {
            const isSelected = selectedThreadId === thread.id;
            const compact = settings.density === 'compact';
            return (
              <div
                key={thread.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (thread.folder === 'drafts') {
                    void apiFetch<ThreadDetailResponse>(`/api/v1/mail/threads/${thread.id}`).then(
                      (res) => {
                        const draftMsg = res.messages[0];
                        if (draftMsg) {
                          setCompose({
                            open: true,
                            draftId: draftMsg.id,
                            to: draftMsg.to.join(', '),
                            cc: draftMsg.cc.join(', '),
                            subject: draftMsg.subject,
                            bodyText: draftMsg.bodyText,
                          });
                        }
                      },
                    );
                  }
                  pendingNavModeRef.current = 'push';
                  setSelectedThreadId(thread.id);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    pendingNavModeRef.current = 'push';
                    setSelectedThreadId(thread.id);
                  }
                }}
                className={`cursor-pointer rounded-[10px] px-2.5 transition-colors ${
                  compact ? 'py-2' : 'py-3'
                } ${isSelected ? 'bg-bg-selected' : 'hover:bg-bg-hover'}`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="flex items-center gap-2 pt-1">
                    <span
                      aria-label={thread.isRead ? undefined : 'Não lido'}
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        thread.isRead ? 'bg-transparent' : 'bg-accent-fill'
                      }`}
                    />
                    {!compact && <Avatar name={thread.fromName} size="md" />}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`truncate text-[14px] ${
                            thread.isRead
                              ? 'font-medium text-text-primary'
                              : 'font-semibold text-text-primary'
                          }`}
                        >
                          {thread.fromName}
                        </span>
                        {thread.messageCount > 1 && (
                          <span className="rounded bg-bg-sunken px-1.5 text-[11px] font-medium text-text-tertiary">
                            {thread.messageCount}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {thread.attachmentCount > 0 && (
                          <Paperclip size={14} className="text-text-secondary" />
                        )}
                        <span
                          className={`text-[12px] tabular-nums ${
                            isSelected && !thread.isRead
                              ? 'font-semibold text-primary-subtle-text'
                              : 'text-text-secondary'
                          }`}
                        >
                          {new Date(thread.lastMessageAt).toLocaleDateString('pt-BR', {
                            day: '2-digit',
                            month: 'short',
                          })}
                        </span>
                        <button
                          type="button"
                          aria-label={thread.isStarred ? 'Remover estrela' : 'Adicionar estrela'}
                          onClick={(event) => {
                            event.stopPropagation();
                            void patchThread({
                              threadId: thread.id,
                              payload: { isStarred: !thread.isStarred },
                            });
                          }}
                          className="cursor-pointer p-0.5 text-text-tertiary hover:text-warning-fg"
                        >
                          <Star
                            size={14}
                            weight={thread.isStarred ? 'fill' : 'regular'}
                            className={thread.isStarred ? 'text-warning-fg' : ''}
                          />
                        </button>
                      </div>
                    </div>

                    <p
                      className={`truncate text-[14px] ${
                        thread.isRead
                          ? 'font-medium text-text-primary'
                          : 'font-semibold text-text-primary'
                      }`}
                    >
                      {thread.subject}
                    </p>

                    {settings.showPreview && !compact && (
                      <p className="truncate text-[13px] text-text-secondary">{thread.snippet}</p>
                    )}

                    {thread.labels.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {thread.labels.map((lbl) => (
                          <LabelChip key={lbl.id} name={lbl.name} tone={lbl.tone} />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="flex min-w-0 flex-1 flex-col bg-bg-canvas">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border-subtle bg-bg-surface px-4">
          <div className="relative flex items-center gap-1">
            <IconButton
              label="Arquivar (E)"
              size="sm"
              disabled={!currentThreadSummary}
              onClick={() => {
                if (!currentThreadSummary) return;
                void patchThread({
                  threadId: currentThreadSummary.id,
                  payload: { folder: 'archive' },
                  undoPayload: { folder: currentThreadSummary.folder },
                  toastText: 'Conversa arquivada.',
                });
              }}
            >
              <Archive size={18} />
            </IconButton>
            <IconButton
              label="Marcar como spam"
              size="sm"
              disabled={!currentThreadSummary}
              onClick={() => {
                if (!currentThreadSummary) return;
                void patchThread({
                  threadId: currentThreadSummary.id,
                  payload: { folder: 'spam' },
                  undoPayload: { folder: currentThreadSummary.folder },
                  toastText: 'Conversa movida para Spam.',
                });
              }}
            >
              <WarningOctagon size={18} />
            </IconButton>
            <IconButton
              label="Mover para a lixeira (#)"
              size="sm"
              disabled={!currentThreadSummary}
              onClick={() => {
                if (!currentThreadSummary) return;
                void patchThread({
                  threadId: currentThreadSummary.id,
                  payload: { folder: 'trash' },
                  undoPayload: { folder: currentThreadSummary.folder },
                  toastText: 'Conversa movida para a lixeira.',
                });
              }}
            >
              <Trash size={18} />
            </IconButton>

            <span className="mx-1 h-4 w-px bg-border-subtle" />

            <IconButton
              label={currentThreadSummary?.isRead ? 'Marcar como não lida (U)' : 'Marcar como lida'}
              size="sm"
              disabled={!currentThreadSummary}
              onClick={() => {
                if (!currentThreadSummary) return;
                void patchThread({
                  threadId: currentThreadSummary.id,
                  payload: { isRead: !currentThreadSummary.isRead },
                });
              }}
            >
              <EnvelopeSimple size={18} />
            </IconButton>

            <div className="relative">
              <IconButton
                label="Adiar conversa"
                size="sm"
                active={snoozeOpen}
                disabled={!currentThreadSummary}
                onClick={() => {
                  setLabelsPopoverOpen(false);
                  setSnoozeOpen((prev) => !prev);
                }}
              >
                <Clock size={18} />
              </IconButton>
              {snoozeOpen && currentThreadSummary && (
                <div className="absolute left-0 top-10 z-30 w-52 rounded-[10px] border border-border-default bg-bg-raised p-1.5 shadow-e3">
                  {[
                    {
                      label: 'Mais tarde (3 horas)',
                      ms: Date.now() + 3 * 3600_000,
                    },
                    {
                      label: 'Amanhã, 09:00',
                      ms: new Date(new Date().setHours(33, 0, 0, 0)).getTime(),
                    },
                    {
                      label: 'Próxima semana',
                      ms: Date.now() + 7 * 86_400_000,
                    },
                  ].map((option) => (
                    <button
                      key={option.label}
                      type="button"
                      onClick={() => {
                        setSnoozeOpen(false);
                        void patchThread({
                          threadId: currentThreadSummary.id,
                          payload: { folder: 'snoozed', snoozedUntil: option.ms },
                          undoPayload: { folder: currentThreadSummary.folder, snoozedUntil: null },
                          toastText: `Conversa adiada (${option.label}).`,
                        });
                      }}
                      className="flex h-9 w-full cursor-pointer items-center justify-between rounded-[8px] px-3 text-left text-body-sm hover:bg-bg-hover"
                    >
                      <span>{option.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="relative">
              <IconButton
                label="Aplicar marcadores"
                size="sm"
                active={labelsPopoverOpen}
                disabled={!currentThreadSummary}
                onClick={() => {
                  setSnoozeOpen(false);
                  setLabelsPopoverOpen((prev) => !prev);
                }}
              >
                <Tag size={18} />
              </IconButton>
              {labelsPopoverOpen && currentThreadSummary && (
                <div className="absolute left-0 top-10 z-30 w-56 rounded-[10px] border border-border-default bg-bg-raised p-2 shadow-e3">
                  <p className="px-2 pb-1.5 text-overline text-text-tertiary">Marcadores</p>
                  {labelsList.length === 0 && (
                    <p className="px-2 py-1.5 text-body-sm text-text-tertiary">
                      Crie marcadores na barra lateral.
                    </p>
                  )}
                  {labelsList.map((lbl) => {
                    const checked = currentThreadLabelIds.has(lbl.id);
                    return (
                      <button
                        key={lbl.id}
                        type="button"
                        onClick={() => {
                          void patchThread({
                            threadId: currentThreadSummary.id,
                            payload: checked ? { removeLabelId: lbl.id } : { addLabelId: lbl.id },
                          });
                        }}
                        className="flex h-9 w-full cursor-pointer items-center justify-between rounded-[8px] px-2.5 text-left hover:bg-bg-hover"
                      >
                        <LabelChip name={lbl.name} tone={lbl.tone} />
                        {checked && <Check size={14} className="text-primary-fill" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 text-body-sm text-text-secondary">
            <span>
              {threadsList.length > 0 && selectedIndex >= 0
                ? `${selectedIndex + 1} de ${threadsList.length}`
                : '0 de 0'}
            </span>
            <IconButton
              label="Conversa anterior"
              size="sm"
              disabled={selectedIndex <= 0}
              onClick={() => {
                const prev = threadsList[selectedIndex - 1];
                if (prev) {
                  pendingNavModeRef.current = 'push';
                  setSelectedThreadId(prev.id);
                }
              }}
            >
              <CaretLeft size={16} />
            </IconButton>
            <IconButton
              label="Próxima conversa"
              size="sm"
              disabled={selectedIndex < 0 || selectedIndex >= threadsList.length - 1}
              onClick={() => {
                const next = threadsList[selectedIndex + 1];
                if (next) {
                  pendingNavModeRef.current = 'push';
                  setSelectedThreadId(next.id);
                }
              }}
            >
              <CaretRight size={16} />
            </IconButton>
          </div>
        </div>

        {!detail && !loadingDetail && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-10 text-center">
            <EnvelopeSimple size={40} className="text-text-tertiary" />
            <p className="text-heading-sm text-text-primary">Selecione uma conversa</p>
            <p className="text-body-sm text-text-secondary">
              Escolha um e-mail na lista ao lado ou pressione{' '}
              <kbd className="rounded border border-border-default bg-bg-surface px-1.5 py-0.5 text-mono-sm">
                C
              </kbd>{' '}
              para escrever uma nova mensagem.
            </p>
          </div>
        )}

        {detail && (
          <div className="flex-1 overflow-y-auto p-6">
            <div className="mx-auto max-w-[780px] space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-2">
                  <h2 className="text-heading-lg text-text-primary">{detail.thread.subject}</h2>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {Array.from(
                      new Map(
                        detail.messages.flatMap((m) => m.labels.map((l) => [l.id, l] as const)),
                      ).values(),
                    ).map((lbl) => (
                      <LabelChip
                        key={lbl.id}
                        name={lbl.name}
                        tone={lbl.tone}
                        onRemove={() =>
                          void patchThread({
                            threadId: detail.thread.id,
                            payload: { removeLabelId: lbl.id },
                          })
                        }
                      />
                    ))}
                  </div>
                </div>
                {currentThreadSummary && (
                  <IconButton
                    label="Favoritar conversa"
                    onClick={() =>
                      void patchThread({
                        threadId: detail.thread.id,
                        payload: { isStarred: !currentThreadSummary.isStarred },
                      })
                    }
                  >
                    <Star
                      size={20}
                      weight={currentThreadSummary.isStarred ? 'fill' : 'regular'}
                      className={currentThreadSummary.isStarred ? 'text-warning-fg' : ''}
                    />
                  </IconButton>
                )}
              </div>

              {detail.inviteEvent && (
                <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                      <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-[10px] bg-secondary-subtle text-secondary-subtle-text">
                        <span className="text-[10px] font-semibold uppercase">
                          {new Date(detail.inviteEvent.startsAt).toLocaleDateString('pt-BR', {
                            weekday: 'short',
                          })}
                        </span>
                        <span className="text-[18px] font-bold leading-none">
                          {new Date(detail.inviteEvent.startsAt).getDate()}
                        </span>
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <CalendarCheck size={16} className="text-secondary-fill" />
                          <span className="text-heading-sm text-text-primary">
                            {detail.inviteEvent.title}
                          </span>
                        </div>
                        <p className="text-body-sm text-text-secondary">
                          {new Date(detail.inviteEvent.startsAt).toLocaleTimeString('pt-BR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          –{' '}
                          {new Date(detail.inviteEvent.endsAt).toLocaleTimeString('pt-BR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          {detail.inviteEvent.location ? ` · ${detail.inviteEvent.location}` : ''}
                        </p>
                        {detail.inviteEvent.meetingUrl && (
                          <a
                            href={detail.inviteEvent.meetingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-label-sm text-text-link hover:underline"
                          >
                            <VideoCamera size={14} />
                            <span>Entrar na chamada de vídeo</span>
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {(
                        [
                          { id: 'accepted', label: 'Aceitar' },
                          { id: 'maybe', label: 'Talvez' },
                          { id: 'declined', label: 'Recusar' },
                        ] as const
                      ).map((opt) => {
                        const selected = detail.inviteEvent?.myRsvp === opt.id;
                        return (
                          <Button
                            key={opt.id}
                            size="sm"
                            variant={selected ? 'tonal' : 'secondary'}
                            onClick={() => void handleRsvp(detail.inviteEvent!.id, opt.id)}
                          >
                            {selected && <Check size={14} weight="bold" />}
                            <span>{opt.label}</span>
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-3">
                {visibleMessages.map((msg) => {
                  const canCollapse = visibleMessages.length > 1;
                  const isCollapsed = canCollapse && collapsedMessageIds.includes(msg.id);
                  const visibleAttachments = msg.attachments.filter(
                    (att) => att.disposition !== 'inline',
                  );
                  const toggleCollapsed = () => {
                    if (!canCollapse) return;
                    setCollapsedMessageIds((prev) =>
                      prev.includes(msg.id)
                        ? prev.filter((id) => id !== msg.id)
                        : [...prev, msg.id],
                    );
                  };

                  if (isCollapsed) {
                    const snippetPreview = msg.bodyText.replace(/\s+/g, ' ').trim();
                    return (
                      <article
                        key={msg.id}
                        className="rounded-[14px] border border-border-default bg-bg-surface shadow-e1 transition-colors hover:bg-bg-hover/40"
                      >
                        <button
                          type="button"
                          onClick={toggleCollapsed}
                          className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-3 text-left"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar name={msg.fromName} size="sm" />
                            <span className="shrink-0 text-label-md text-text-primary">
                              {msg.fromName}
                            </span>
                            <span className="truncate text-body-sm text-text-tertiary">
                              {snippetPreview || '(Mensagem sem conteúdo de texto)'}
                            </span>
                          </div>
                          <span className="shrink-0 text-label-sm text-text-tertiary">
                            {new Date(msg.receivedAt).toLocaleString('pt-BR', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </button>
                      </article>
                    );
                  }

                  return (
                    <article
                      key={msg.id}
                      className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1"
                    >
                      <header
                        onClick={canCollapse ? toggleCollapsed : undefined}
                        className={`mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-4 ${
                          canCollapse ? 'cursor-pointer' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <Avatar name={msg.fromName} size="lg" />
                          <div>
                            <div className="flex flex-wrap items-baseline gap-2">
                              <span className="text-heading-sm text-text-primary">
                                {msg.fromName}
                              </span>
                              <span className="text-body-sm text-text-tertiary">
                                &lt;{msg.fromAddr}&gt;
                              </span>
                            </div>
                            <p className="text-body-sm text-text-secondary">
                              para {msg.to.join(', ')}
                              {msg.cc.length > 0 ? ` · cc ${msg.cc.join(', ')}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-label-sm text-text-tertiary">
                            {new Date(msg.receivedAt).toLocaleString('pt-BR', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <IconButton
                            label="Responder"
                            size="sm"
                            onClick={(event) => {
                              event.stopPropagation();
                              openReplyCompose('reply');
                            }}
                          >
                            <ArrowBendUpLeft size={16} />
                          </IconButton>
                        </div>
                      </header>

                      <SanitizedMessageBody
                        message={msg}
                        allowExternalImages={settings.loadExternalImages}
                      />

                      {visibleAttachments.length > 0 && (
                        <div className="mt-5 border-t border-border-subtle pt-4">
                          <p className="mb-2 text-overline text-text-tertiary">
                            Anexos ({visibleAttachments.length})
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {visibleAttachments.map((att) => (
                              <a
                                key={att.id}
                                href={`/api/v1/mail/attachments/${att.id}`}
                                download={att.filename}
                                className="inline-flex items-center gap-2.5 rounded-[10px] border border-border-default bg-bg-sunken px-3 py-2 text-body-sm text-text-primary no-underline hover:bg-bg-hover"
                              >
                                <Paperclip size={16} className="text-primary-fill" />
                                <span>{att.filename}</span>
                                <span className="text-label-sm text-text-tertiary">
                                  {formatBytes(att.sizeBytes)}
                                </span>
                                <DownloadSimple size={15} className="text-text-secondary" />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <Button variant="secondary" onClick={() => openReplyCompose('reply')}>
                  <ArrowBendUpLeft size={16} />
                  <span>Responder</span>
                </Button>
                <Button variant="secondary" onClick={() => openReplyCompose('replyAll')}>
                  <ArrowBendDoubleUpLeft size={16} />
                  <span>Responder a todos</span>
                </Button>
                <Button variant="secondary" onClick={() => openReplyCompose('forward')}>
                  <ArrowBendUpRight size={16} />
                  <span>Encaminhar</span>
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>

      <ModalDialog
        open={compose.open}
        onClose={() => setCompose((prev) => ({ ...prev, open: false }))}
        title={compose.threadId ? 'Responder conversa' : 'Nova mensagem'}
        widthClass="max-w-[640px]"
      >
        <div className="space-y-4">
          {composeError && (
            <div className="rounded-[10px] border border-danger-fill bg-danger-bg px-3.5 py-2.5 text-body-sm text-danger-fg">
              {composeError}
            </div>
          )}

          <TextField
            label={`Para (somente caixas @${user.email.split('@')[1] ?? 'inovacode.dev'} ativas nesta fase)`}
            leadingIcon={<At size={18} />}
            value={compose.to}
            onChange={(event) => setCompose((prev) => ({ ...prev, to: event.target.value }))}
            placeholder="nome@inovacode.dev"
          />

          <TextField
            label="Cc (opcional)"
            leadingIcon={<At size={18} />}
            value={compose.cc}
            onChange={(event) => setCompose((prev) => ({ ...prev, cc: event.target.value }))}
            placeholder="copia@inovacode.dev"
          />

          <TextField
            label="Assunto"
            value={compose.subject}
            onChange={(event) => setCompose((prev) => ({ ...prev, subject: event.target.value }))}
            placeholder="Assunto da mensagem"
          />

          <TextAreaField
            label="Mensagem"
            rows={8}
            value={compose.bodyText}
            onChange={(event) => setCompose((prev) => ({ ...prev, bodyText: event.target.value }))}
            placeholder="Escreva sua mensagem..."
          />

          <div className="flex items-center justify-between pt-2">
            <Button variant="secondary" disabled={sending} onClick={() => void handleSaveDraft()}>
              Salvar rascunho
            </Button>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                disabled={sending}
                onClick={() => setCompose((prev) => ({ ...prev, open: false }))}
              >
                Cancelar
              </Button>
              <Button variant="primary" disabled={sending} onClick={() => void handleSendMail()}>
                <PaperPlaneTilt size={16} />
                <span>Enviar</span>
              </Button>
            </div>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
