import { useState } from 'react';
import {
  ArrowCounterClockwise,
  BookOpen,
  FilePlus,
  FolderOpen,
  LockSimple,
  Notebook,
  Plus,
  Sparkle,
  Star,
  Trash,
} from '@phosphor-icons/react';
import { DocIcon } from './MarkdownRenderer';
import { formatDateTime } from './theme';
import { Button, ConfirmDialog, LabelChip } from './UiPrimitives';
import type {
  DocOverviewCard,
  DocSpaceItem,
  DocTemplateItem,
  DocsOverviewResponse,
  DocsSection,
} from './types';

interface HomeDashboardViewProps {
  section: Exclude<DocsSection, 'page'>;
  spaces: DocSpaceItem[];
  templates: DocTemplateItem[];
  overview: DocsOverviewResponse | null;
  loading: boolean;
  onOpenPage: (spaceId: string, pageId: string) => void;
  onSelectSpace: (spaceId: string) => void;
  onOpenCreateSpace: () => void;
  onOpenCreatePage: (templateKey?: string) => void;
  onRestorePage: (pageId: string) => Promise<void>;
  onDeletePermanentPage: (pageId: string) => Promise<void>;
}

function renderCardGrid(
  cards: DocOverviewCard[],
  emptyLabel: string,
  onOpenPage: (spaceId: string, pageId: string) => void,
) {
  if (cards.length === 0) {
    return (
      <div className="rounded-[14px] border border-dashed border-border-default bg-bg-surface p-6 text-center text-body-sm text-text-tertiary">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {cards.map((card) => (
        <button
          key={card.id}
          type="button"
          onClick={() => onOpenPage(card.spaceId, card.id)}
          className="flex cursor-pointer flex-col justify-between rounded-[14px] border border-border-default bg-bg-surface p-4 text-left shadow-e1 transition-colors hover:border-primary-fill/50 hover:bg-bg-hover/40"
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-primary-subtle text-primary-subtle-text">
                  <DocIcon name={card.icon} size={17} />
                </span>
                <span className="rounded-[6px] bg-bg-sunken px-2 py-0.5 text-mono-sm text-text-secondary">
                  {card.spaceKey}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {card.starred && <Star size={15} weight="fill" className="text-warning-fg" />}
                <LabelChip
                  name={card.status === 'draft' ? 'Rascunho' : `v${card.version}`}
                  tone={card.status === 'draft' ? 'warning' : 'secondary'}
                />
              </div>
            </div>
            <h3 className="line-clamp-1 text-heading-sm text-text-primary">{card.title}</h3>
            <p className="line-clamp-2 text-body-sm text-text-secondary">
              {card.excerpt || 'Sem resumo registrado.'}
            </p>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-border-subtle pt-2.5 text-label-sm text-text-tertiary">
            <span className="truncate">{card.updater?.name ?? card.spaceName}</span>
            <span className="shrink-0">{formatDateTime(card.updatedAt)}</span>
          </div>
        </button>
      ))}
    </div>
  );
}

export function HomeDashboardView({
  section,
  spaces,
  templates,
  overview,
  loading,
  onOpenPage,
  onSelectSpace,
  onOpenCreateSpace,
  onOpenCreatePage,
  onRestorePage,
  onDeletePermanentPage,
}: HomeDashboardViewProps) {
  const [confirmDeleteCard, setConfirmDeleteCard] = useState<DocOverviewCard | null>(null);
  const [busyPageId, setBusyPageId] = useState<string | null>(null);

  if (loading && !overview) {
    return (
      <div className="rounded-[14px] border border-border-default bg-bg-surface p-8 text-center text-body-md text-text-secondary">
        Carregando base de conhecimento...
      </div>
    );
  }

  if (section === 'starred') {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2.5">
          <Star size={22} weight="fill" className="text-warning-fg" />
          <div>
            <h2 className="text-heading-lg text-text-primary">Páginas favoritas</h2>
            <p className="text-body-sm text-text-secondary">
              Documentos marcados para consulta rápida no seu dia a dia.
            </p>
          </div>
        </div>
        {renderCardGrid(
          overview?.starredPages ?? [],
          'Nenhuma página favoritada ainda. Clique na estrela em qualquer página para fixá-la aqui.',
          onOpenPage,
        )}
      </div>
    );
  }

  if (section === 'drafts') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Notebook size={22} className="text-primary-fill" />
            <div>
              <h2 className="text-heading-lg text-text-primary">Meus rascunhos</h2>
              <p className="text-body-sm text-text-secondary">
                Páginas em andamento antes da publicação oficial no espaço.
              </p>
            </div>
          </div>
          <Button variant="primary" size="sm" onClick={() => onOpenCreatePage()}>
            <Plus size={16} />
            <span>Nova página</span>
          </Button>
        </div>
        {renderCardGrid(
          overview?.draftPages ?? [],
          'Você não possui rascunhos pendentes no momento.',
          onOpenPage,
        )}
      </div>
    );
  }

  if (section === 'templates') {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2.5">
          <Sparkle size={22} className="text-primary-fill" />
          <div>
            <h2 className="text-heading-lg text-text-primary">Galeria de templates</h2>
            <p className="text-body-sm text-text-secondary">
              Inicie especificações, decisões técnicas, atas e runbooks com estrutura padronizada.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {templates.map((tpl) => (
            <div
              key={tpl.key}
              className="flex flex-col justify-between rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-primary-subtle text-primary-subtle-text">
                    <DocIcon name={tpl.icon} size={20} />
                  </span>
                  <LabelChip name={tpl.category} tone="secondary" />
                </div>
                <h3 className="text-heading-sm text-text-primary">{tpl.name}</h3>
                <p className="text-body-sm text-text-secondary">{tpl.description}</p>
              </div>
              <Button variant="tonal" size="sm" onClick={() => onOpenCreatePage(tpl.key)}>
                <FilePlus size={16} />
                <span>Usar template</span>
              </Button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (section === 'trash') {
    const trashed = overview?.trashedPages ?? [];
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2.5">
          <Trash size={22} className="text-danger-fg" />
          <div>
            <h2 className="text-heading-lg text-text-primary">Lixeira</h2>
            <p className="text-body-sm text-text-secondary">
              Restaure páginas descartadas ou remova em definitivo do D1 e do R2.
            </p>
          </div>
        </div>

        {trashed.length === 0 ? (
          <div className="rounded-[14px] border border-dashed border-border-default bg-bg-surface p-6 text-center text-body-sm text-text-tertiary">
            Nenhuma página na lixeira.
          </div>
        ) : (
          <div className="divide-y divide-border-subtle rounded-[14px] border border-border-default bg-bg-surface shadow-e1">
            {trashed.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded-[6px] bg-bg-sunken px-2 py-0.5 text-mono-sm text-text-secondary">
                      {item.spaceKey}
                    </span>
                    <span className="truncate text-label-md text-text-primary">{item.title}</span>
                  </div>
                  <p className="text-body-sm text-text-tertiary">
                    Movida em {formatDateTime(item.trashedAt)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busyPageId === item.id}
                    onClick={() => {
                      setBusyPageId(item.id);
                      void onRestorePage(item.id).finally(() => setBusyPageId(null));
                    }}
                  >
                    <ArrowCounterClockwise size={15} />
                    <span>Restaurar</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busyPageId === item.id}
                    onClick={() => setConfirmDeleteCard(item)}
                  >
                    <Trash size={15} />
                    <span>Excluir definitivo</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        <ConfirmDialog
          open={Boolean(confirmDeleteCard)}
          onClose={() => setConfirmDeleteCard(null)}
          title="Excluir página permanentemente?"
          description={`A página "${confirmDeleteCard?.title ?? ''}", suas revisões, comentários e anexos no R2 serão removidos sem possibilidade de restauração.`}
          confirmLabel="Excluir definitivamente"
          busy={Boolean(busyPageId)}
          onConfirm={() => {
            if (!confirmDeleteCard) return;
            setBusyPageId(confirmDeleteCard.id);
            void onDeletePermanentPage(confirmDeleteCard.id)
              .then(() => setConfirmDeleteCard(null))
              .finally(() => setBusyPageId(null));
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-heading-lg text-text-primary">Central de conhecimento</h2>
          <p className="text-body-sm text-text-secondary">
            Explore espaços, documentos recentes e templates compartilhados da equipe.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={onOpenCreateSpace}>
            <FolderOpen size={16} />
            <span>Novo espaço</span>
          </Button>
          <Button variant="primary" size="sm" onClick={() => onOpenCreatePage()}>
            <Plus size={16} />
            <span>Nova página</span>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-1">
          <p className="text-label-sm text-text-secondary">Espaços acessíveis</p>
          <p className="text-heading-xl text-text-primary">
            {overview?.stats.spaces ?? spaces.length}
          </p>
        </div>
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-1">
          <p className="text-label-sm text-text-secondary">Páginas publicadas</p>
          <p className="text-heading-xl text-text-primary">{overview?.stats.publishedPages ?? 0}</p>
        </div>
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-1">
          <p className="text-label-sm text-text-secondary">Meus rascunhos</p>
          <p className="text-heading-xl text-text-primary">{overview?.stats.drafts ?? 0}</p>
        </div>
        <div className="rounded-[14px] border border-border-default bg-bg-surface p-4 shadow-e1 space-y-1">
          <p className="text-label-sm text-text-secondary">Favoritos</p>
          <p className="text-heading-xl text-text-primary">{overview?.stats.starred ?? 0}</p>
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-heading-sm text-text-primary">Espaços</h3>
          <Button variant="ghost" size="sm" onClick={onOpenCreateSpace}>
            <Plus size={15} />
            <span>Criar espaço</span>
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {spaces.map((space) => (
            <button
              key={space.id}
              type="button"
              onClick={() => onSelectSpace(space.id)}
              className="flex cursor-pointer flex-col justify-between rounded-[14px] border border-border-default bg-bg-surface p-4 text-left shadow-e1 transition-colors hover:border-primary-fill/50 hover:bg-bg-hover/40"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-primary-subtle text-primary-subtle-text">
                      <BookOpen size={17} />
                    </span>
                    <span className="rounded-[6px] bg-bg-sunken px-2 py-0.5 text-mono-sm text-text-secondary">
                      {space.key}
                    </span>
                  </span>
                  {space.visibility === 'restricted' && (
                    <LabelChip name="Restrito" tone="warning" />
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <h4 className="truncate text-heading-sm text-text-primary">{space.name}</h4>
                  {space.visibility === 'restricted' && (
                    <LockSimple size={14} className="shrink-0 text-warning-fg" />
                  )}
                </div>
                <p className="line-clamp-2 text-body-sm text-text-secondary">
                  {space.description || 'Espaço de documentação da equipe.'}
                </p>
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-border-subtle pt-2.5 text-label-sm text-text-tertiary">
                <span>{space.pageCount} página(s)</span>
                <span>{space.memberCount} membro(s)</span>
              </div>
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="text-heading-sm text-text-primary">Atualizadas recentemente</h3>
        {renderCardGrid(
          overview?.recentPages ?? [],
          'Nenhuma página cadastrada ainda.',
          onOpenPage,
        )}
      </section>
    </div>
  );
}
