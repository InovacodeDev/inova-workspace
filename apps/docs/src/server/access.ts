import { and, eq } from 'drizzle-orm';
import type { AppDb } from '@inovamail/db';
import { docPageRevisions, docPages, docSpaceMembers, docSpaces } from '@inovamail/db';
import type { SpaceRole, UserRecord } from './types.ts';

export interface ResolvedSpaceAccess {
  space: typeof docSpaces.$inferSelect;
  membershipRole: SpaceRole | null;
  canView: boolean;
  canEdit: boolean;
  canAdmin: boolean;
}

export function serializeUserSummary(user: {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'member';
  status: 'pending' | 'active' | 'disabled';
}) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
  };
}

export function parseLabelsJson(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function slugifyTitle(title: string): string {
  const normalized = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized.slice(0, 64) || 'pagina';
}

export function buildExcerpt(markdown: string): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s*(\[![A-Z]+\])?\s*/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`~|>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= 180) return plain;
  return `${plain.slice(0, 177).trimEnd()}...`;
}

export async function resolveSpaceAccess(
  db: AppDb,
  spaceId: string,
  user: UserRecord,
): Promise<ResolvedSpaceAccess | null> {
  const space = await db.select().from(docSpaces).where(eq(docSpaces.id, spaceId)).get();
  if (!space) return null;

  const membership = await db
    .select()
    .from(docSpaceMembers)
    .where(and(eq(docSpaceMembers.spaceId, spaceId), eq(docSpaceMembers.userId, user.id)))
    .get();

  const membershipRole = membership?.role ?? null;
  if (user.role === 'admin') {
    return {
      space,
      membershipRole,
      canView: true,
      canEdit: true,
      canAdmin: true,
    };
  }

  if (space.visibility === 'restricted') {
    if (!membership) {
      return {
        space,
        membershipRole: null,
        canView: false,
        canEdit: false,
        canAdmin: false,
      };
    }
    return {
      space,
      membershipRole,
      canView: true,
      canEdit: membership.role === 'admin' || membership.role === 'editor',
      canAdmin: membership.role === 'admin' || space.createdBy === user.id,
    };
  }

  return {
    space,
    membershipRole,
    canView: true,
    canEdit: membershipRole !== 'viewer',
    canAdmin: membershipRole === 'admin' || space.createdBy === user.id,
  };
}

export async function hasCycleInPageTree(
  db: AppDb,
  spaceId: string,
  pageId: string,
  targetParentId: string,
): Promise<boolean> {
  if (targetParentId === pageId) {
    return true;
  }

  const visited = new Set<string>([pageId]);
  let cursor: string | null = targetParentId;

  while (cursor) {
    if (visited.has(cursor)) {
      return true;
    }
    visited.add(cursor);

    const parentRow = await db
      .select({ id: docPages.id, parentId: docPages.parentId, spaceId: docPages.spaceId })
      .from(docPages)
      .where(eq(docPages.id, cursor))
      .get();

    if (!parentRow || parentRow.spaceId !== spaceId) {
      return true;
    }
    cursor = parentRow.parentId;
  }

  return false;
}

export async function ensureInitialDocsSeed(db: AppDb, userId: string): Promise<void> {
  const existing = await db.select({ id: docSpaces.id }).from(docSpaces).limit(1).all();
  if (existing.length > 0) {
    return;
  }

  const now = new Date();
  const spaceId = 'space-geral';
  const homePageId = 'page-geral-inicio';
  const guidePageId = 'page-geral-arquitetura';

  const homeMarkdown = [
    '## Bem-vindo ao InovaAtlas',
    '',
    'Centralize decisões técnicas, runbooks operacionais, atas de reunião e guias internos do **InovaWorkspace**.',
    '',
    '> [!NOTE]',
    '> Use os espaços na barra lateral para organizar a base de conhecimento por equipe ou projeto.',
    '',
    '### Recursos disponíveis',
    '',
    '- Árvore hierárquica de páginas e subpáginas',
    '- Versionamento automático com histórico e restauração',
    '- Comentários com marcação de trecho e resolução',
    '- Anexos armazenados no Cloudflare R2',
    '',
  ].join('\n');

  const guideMarkdown = [
    '## Stack do InovaWorkspace',
    '',
    '| Aplicação | Domínio | Porta local |',
    '| --- | --- | --- |',
    '| InovaMail | `mail.inovacode.dev` | `8788` |',
    '| InovaAdmin | `admin.inovacode.dev` | `8789` |',
    '| InovaAtlas | `atlas.inovacode.dev` | `8790` |',
    '| InovaFlow | `flow.inovacode.dev` | `8791` |',
    '',
    '### Boas práticas de documentação',
    '',
    '1. Escolha um template adequado antes de iniciar uma nova especificação.',
    '2. Adicione labels para facilitar a busca transversal entre espaços.',
    '3. Registre o resumo da alteração ao publicar novas revisões.',
    '',
  ].join('\n');

  try {
    await db
      .insert(docSpaces)
      .values({
        id: spaceId,
        key: 'GERAL',
        name: 'Documentação Geral',
        description: 'Base de conhecimento compartilhada da organização Inovacode.',
        icon: 'BookOpen',
        tone: 'primary',
        visibility: 'workspace',
        createdBy: userId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(docSpaceMembers)
      .values({
        id: 'dsm-geral-seed',
        spaceId,
        userId,
        role: 'admin',
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(docPages)
      .values([
        {
          id: homePageId,
          spaceId,
          parentId: null,
          slug: 'boas-vindas-ao-inovadocs',
          title: 'Boas-vindas ao InovaAtlas',
          icon: 'BookOpen',
          coverTone: 'primary',
          contentMarkdown: homeMarkdown,
          excerpt: buildExcerpt(homeMarkdown),
          status: 'published',
          labelsJson: JSON.stringify(['inicio', 'guia']),
          position: 0,
          version: 1,
          isLocked: false,
          createdBy: userId,
          updatedBy: userId,
          publishedAt: now,
          trashedAt: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: guidePageId,
          spaceId,
          parentId: homePageId,
          slug: 'guia-de-arquitetura-e-padroes',
          title: 'Guia de Arquitetura e Padrões',
          icon: 'Compass',
          coverTone: 'secondary',
          contentMarkdown: guideMarkdown,
          excerpt: buildExcerpt(guideMarkdown),
          status: 'published',
          labelsJson: JSON.stringify(['arquitetura', 'padroes']),
          position: 1,
          version: 1,
          isLocked: false,
          createdBy: userId,
          updatedBy: userId,
          publishedAt: now,
          trashedAt: null,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();

    await db
      .insert(docPageRevisions)
      .values([
        {
          id: 'rev-geral-inicio-v1',
          pageId: homePageId,
          version: 1,
          title: 'Boas-vindas ao InovaAtlas',
          contentMarkdown: homeMarkdown,
          changeSummary: 'Página inicial do espaço',
          authorId: userId,
          createdAt: now,
        },
        {
          id: 'rev-geral-arquitetura-v1',
          pageId: guidePageId,
          version: 1,
          title: 'Guia de Arquitetura e Padrões',
          contentMarkdown: guideMarkdown,
          changeSummary: 'Guia inicial de arquitetura',
          authorId: userId,
          createdAt: now,
        },
      ])
      .onConflictDoNothing();
  } catch {
    return;
  }
}
