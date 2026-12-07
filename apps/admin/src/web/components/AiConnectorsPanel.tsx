import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ArrowsClockwise,
  Check,
  Copy,
  GitBranch,
  GithubLogo,
  Globe,
  Key,
  LinkSimple,
  PlugsConnected,
  Plus,
  Prohibit,
  Robot,
  TerminalWindow,
  Trash,
  UserPlus,
  X,
} from '@phosphor-icons/react';
import { apiFetch } from './api';
import { formatDateShort, formatDateTime } from './theme';
import {
  Button,
  ConfirmDialog,
  IconButton,
  LabelChip,
  ModalDialog,
  SegmentedControl,
  SelectField,
  TextField,
} from './UiPrimitives';
import type {
  AiConnectorItem,
  AiConnectorMode,
  AiConnectorProvider,
  AiConnectorScope,
  AiConnectorsListResponse,
  GithubConnectionItem,
  GithubConnectionsAdminResponse,
  ToastInput,
  ToneKind,
} from './types';

interface AiConnectorsPanelProps {
  domain: string;
  localDev: boolean;
  onShowToast: (toast: ToastInput) => void;
}

interface IssuedConnectorSecret {
  name: string;
  provider: AiConnectorProvider;
  mode: AiConnectorMode;
  userEmail: string | null;
  rawToken: string;
}

type UserSourceMode = 'create' | 'existing';
type ExpirationOption = 'never' | '30' | '90' | '365';

const PROVIDER_OPTIONS: ReadonlyArray<{ value: AiConnectorProvider; label: string }> = [
  { value: 'mcp', label: 'MCP Padrão (Claude / Antigravity / Cursor)' },
  { value: 'claude', label: 'Claude (Anthropic)' },
  { value: 'antigravity', label: 'Antigravity' },
  { value: 'cursor', label: 'Cursor' },
  { value: 'openai', label: 'ChatGPT / OpenAI' },
  { value: 'custom', label: 'API REST Customizada' },
];

const PROVIDER_LABELS: Record<AiConnectorProvider, string> = {
  mcp: 'MCP',
  claude: 'Claude',
  antigravity: 'Antigravity',
  cursor: 'Cursor',
  openai: 'OpenAI',
  custom: 'API REST',
};

const SCOPE_OPTIONS: ReadonlyArray<{
  scope: AiConnectorScope;
  label: string;
  description: string;
}> = [
  {
    scope: 'kanban:read',
    label: 'InovaFlow: Leitura',
    description: 'Listar projetos, sprints, tarefas e vínculos GitHub.',
  },
  {
    scope: 'kanban:write',
    label: 'InovaFlow: Escrita',
    description: 'Criar projetos, tarefas, comandos, comentários e PRs.',
  },
  {
    scope: 'docs:read',
    label: 'InovaAtlas: Leitura',
    description: 'Consultar páginas e espaços de documentação.',
  },
  {
    scope: 'docs:write',
    label: 'InovaAtlas: Escrita',
    description: 'Criar e atualizar páginas (e gerenciar espaços com token de administrador).',
  },
  {
    scope: 'mail:read',
    label: 'E-mail: Leitura',
    description: 'Consultar conversas da caixa vinculada.',
  },
  {
    scope: 'mail:write',
    label: 'E-mail: Escrita',
    description: 'Ações de organização em mensagens permitidas.',
  },
  {
    scope: 'calendar:read',
    label: 'Agenda: Leitura',
    description: 'Consultar eventos da agenda vinculada.',
  },
  {
    scope: 'calendar:write',
    label: 'Agenda: Escrita',
    description: 'Criar eventos na agenda vinculada.',
  },
  {
    scope: 'drive:read',
    label: 'Drive: Leitura',
    description: 'Listar arquivos e pastas do Drive.',
  },
  {
    scope: 'drive:write',
    label: 'Drive: Escrita',
    description: 'Gerenciar arquivos permitidos no Drive.',
  },
];

const SCOPE_LABELS: Record<AiConnectorScope, string> = {
  'kanban:read': 'InovaFlow (leitura)',
  'kanban:write': 'InovaFlow (escrita)',
  'docs:read': 'InovaAtlas (leitura)',
  'docs:write': 'InovaAtlas (escrita)',
  'mail:read': 'E-mail (leitura)',
  'mail:write': 'E-mail (escrita)',
  'calendar:read': 'Agenda (leitura)',
  'calendar:write': 'Agenda (escrita)',
  'drive:read': 'Drive (leitura)',
  'drive:write': 'Drive (escrita)',
};

const EXPIRATION_OPTIONS: ReadonlyArray<{ value: ExpirationOption; label: string }> = [
  { value: 'never', label: 'Sem expiração' },
  { value: '30', label: '30 dias' },
  { value: '90', label: '90 dias' },
  { value: '365', label: '365 dias' },
];

const PROJECT_ROLE_OPTIONS: ReadonlyArray<{ value: 'member' | 'lead'; label: string }> = [
  { value: 'member', label: 'Membro (criar e mover tarefas)' },
  { value: 'lead', label: 'Líder (administrar projetos e sprints)' },
];

function getScopeTone(scope: AiConnectorScope): ToneKind {
  if (scope.startsWith('kanban:')) return 'primary';
  if (scope.startsWith('docs:')) return 'accent';
  if (scope.startsWith('calendar:')) return 'success';
  if (scope.startsWith('mail:')) return 'warning';
  return 'secondary';
}

export function AiConnectorsPanel({ domain, localDev, onShowToast }: AiConnectorsPanelProps) {
  const [data, setData] = useState<AiConnectorsListResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<AiConnectorProvider>('mcp');
  const [mode, setMode] = useState<AiConnectorMode>('global');
  const [userSource, setUserSource] = useState<UserSourceMode>('create');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [aiUserName, setAiUserName] = useState('');
  const [aiUserEmail, setAiUserEmail] = useState('');
  const [aiProjectRole, setAiProjectRole] = useState<'member' | 'lead'>('member');
  const [selectedScopes, setSelectedScopes] = useState<AiConnectorScope[]>([
    'kanban:read',
    'kanban:write',
    'docs:read',
  ]);
  const [restrictProjects, setRestrictProjects] = useState(false);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [expiration, setExpiration] = useState<ExpirationOption>('never');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [issuedSecret, setIssuedSecret] = useState<IssuedConnectorSecret | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<AiConnectorItem | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [githubData, setGithubData] = useState<GithubConnectionsAdminResponse | null>(null);
  const [ghCreateOpen, setGhCreateOpen] = useState(false);
  const [ghName, setGhName] = useState('');
  const [ghOwner, setGhOwner] = useState('');
  const [ghToken, setGhToken] = useState('');
  const [ghWebhookSecret, setGhWebhookSecret] = useState('');
  const [ghCreateError, setGhCreateError] = useState<string | null>(null);
  const [ghBusy, setGhBusy] = useState(false);

  const [repoLinkProjectId, setRepoLinkProjectId] = useState('');
  const [repoLinkConnectionId, setRepoLinkConnectionId] = useState('');
  const [repoFullNameInput, setRepoFullNameInput] = useState('');
  const [repoDefaultBranch, setRepoDefaultBranch] = useState('main');
  const [repoAutoLink, setRepoAutoLink] = useState(true);
  const [repoAutoMove, setRepoAutoMove] = useState(true);
  const [confirmDeleteGhConn, setConfirmDeleteGhConn] = useState<GithubConnectionItem | null>(null);

  const loadConnectors = useCallback(async () => {
    setLoading(true);
    try {
      const [res, ghRes] = await Promise.all([
        apiFetch<AiConnectorsListResponse>('/api/v1/ai-connectors'),
        apiFetch<GithubConnectionsAdminResponse>('/api/v1/github-connections'),
      ]);
      setData(res);
      setGithubData(ghRes);
      setSelectedUserId((prev) => prev || res.workspaceUsers[0]?.id || '');
      setRepoLinkProjectId((prev) => prev || ghRes.projects[0]?.id || '');
      setRepoLinkConnectionId((prev) => prev || ghRes.connections[0]?.id || '');
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao carregar conectores.',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadConnectors();
    });
  }, [loadConnectors]);

  const copyValue = (value: string, label: string) => {
    void navigator.clipboard
      .writeText(value)
      .then(() => {
        onShowToast({ text: `${label} copiado.` });
      })
      .catch(() => {
        onShowToast({ text: `Não foi possível copiar ${label}.`, tone: 'error' });
      });
  };

  const toggleScope = (scope: AiConnectorScope) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope],
    );
  };

  const toggleProjectId = (projectId: string) => {
    setSelectedProjectIds((prev) =>
      prev.includes(projectId) ? prev.filter((item) => item !== projectId) : [...prev, projectId],
    );
  };

  const resetCreateForm = () => {
    setName('');
    setProvider('mcp');
    setMode('global');
    setUserSource('create');
    setAiUserName('');
    setAiUserEmail('');
    setAiProjectRole('member');
    setSelectedScopes(['kanban:read', 'kanban:write', 'docs:read']);
    setRestrictProjects(false);
    setSelectedProjectIds([]);
    setExpiration('never');
    setCreateError(null);
  };

  const handleCreateConnector = async (event: FormEvent) => {
    event.preventDefault();
    setCreateError(null);

    if (!name.trim()) {
      setCreateError('Informe um nome para o conector.');
      return;
    }
    if (selectedScopes.length === 0) {
      setCreateError('Selecione ao menos um escopo de permissão.');
      return;
    }
    if (restrictProjects && selectedProjectIds.length === 0) {
      setCreateError('Selecione ao menos um projeto ou libere acesso a todos.');
      return;
    }

    const payload: Record<string, unknown> = {
      name: name.trim(),
      provider,
      mode,
      scopes: selectedScopes,
      projectIds: restrictProjects ? selectedProjectIds : [],
      expiresInDays: expiration === 'never' ? null : Number(expiration),
    };

    if (mode === 'user') {
      if (userSource === 'create') {
        const trimmedAiName = aiUserName.trim();
        const trimmedAiEmail = aiUserEmail.trim().toLowerCase();
        if (!trimmedAiName || !trimmedAiEmail) {
          setCreateError('Informe nome e e-mail para a conta dedicada da IA.');
          return;
        }
        const normalizedAiEmail = trimmedAiEmail.includes('@')
          ? trimmedAiEmail
          : `${trimmedAiEmail}@${domain}`;
        payload.createAiUser = {
          name: trimmedAiName,
          email: normalizedAiEmail,
          projectRole: aiProjectRole,
        };
      } else {
        if (!selectedUserId) {
          setCreateError('Selecione uma conta existente para vincular ao conector.');
          return;
        }
        payload.userId = selectedUserId;
      }
    }

    setCreating(true);
    try {
      const res = await apiFetch<{
        connector: AiConnectorItem;
        rawToken: string;
      }>('/api/v1/ai-connectors', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setCreateOpen(false);
      resetCreateForm();
      setIssuedSecret({
        name: res.connector.name,
        provider: res.connector.provider,
        mode: res.connector.mode,
        userEmail: res.connector.user?.email ?? null,
        rawToken: res.rawToken,
      });
      await loadConnectors();
      onShowToast({ text: 'Conector de IA criado. Copie a chave de acesso agora.' });
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Erro ao criar conector de IA.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleStatus = async (connector: AiConnectorItem) => {
    const nextStatus = connector.status === 'active' ? 'revoked' : 'active';
    setBusyId(connector.id);
    try {
      await apiFetch(`/api/v1/ai-connectors/${connector.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadConnectors();
      onShowToast({
        text: nextStatus === 'revoked' ? 'Conector revogado.' : 'Conector reativado.',
      });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao atualizar conector.',
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRotateKey = async (connector: AiConnectorItem) => {
    setBusyId(connector.id);
    try {
      const res = await apiFetch<{
        connector: AiConnectorItem;
        rawToken: string;
      }>(`/api/v1/ai-connectors/${connector.id}/rotate`, {
        method: 'POST',
      });
      setIssuedSecret({
        name: res.connector.name,
        provider: res.connector.provider,
        mode: res.connector.mode,
        userEmail: res.connector.user?.email ?? null,
        rawToken: res.rawToken,
      });
      await loadConnectors();
      onShowToast({ text: 'Chave do conector rotacionada.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao rotacionar chave.',
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteConnector = async (connector: AiConnectorItem) => {
    setConfirmError(null);
    setBusyId(connector.id);
    try {
      await apiFetch(`/api/v1/ai-connectors/${connector.id}`, { method: 'DELETE' });
      setConfirmDeleteTarget(null);
      await loadConnectors();
      onShowToast({ text: 'Conector excluído.' });
    } catch (err: unknown) {
      setConfirmError(err instanceof Error ? err.message : 'Erro ao excluir conector.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateGithubConnection = async (event: FormEvent) => {
    event.preventDefault();
    setGhCreateError(null);
    if (!ghName.trim() || !ghOwner.trim() || !ghToken.trim()) {
      setGhCreateError('Informe nome, organização/usuário e token do GitHub.');
      return;
    }
    setGhBusy(true);
    try {
      await apiFetch('/api/v1/github-connections', {
        method: 'POST',
        body: JSON.stringify({
          name: ghName.trim(),
          ownerLogin: ghOwner.trim(),
          accessToken: ghToken.trim(),
          webhookSecret: ghWebhookSecret.trim() || null,
        }),
      });
      setGhCreateOpen(false);
      setGhName('');
      setGhOwner('');
      setGhToken('');
      setGhWebhookSecret('');
      await loadConnectors();
      onShowToast({ text: 'Conexão GitHub salva.' });
    } catch (err: unknown) {
      setGhCreateError(err instanceof Error ? err.message : 'Erro ao salvar conexão GitHub.');
    } finally {
      setGhBusy(false);
    }
  };

  const handleToggleGithubConnection = async (conn: GithubConnectionItem) => {
    const nextStatus = conn.status === 'active' ? 'disabled' : 'active';
    setGhBusy(true);
    try {
      await apiFetch(`/api/v1/github-connections/${conn.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadConnectors();
      onShowToast({
        text: nextStatus === 'active' ? 'Conexão GitHub ativada.' : 'Conexão GitHub desativada.',
      });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao atualizar conexão GitHub.',
        tone: 'error',
      });
    } finally {
      setGhBusy(false);
    }
  };

  const handleDeleteGithubConnection = async (conn: GithubConnectionItem) => {
    setGhBusy(true);
    try {
      await apiFetch(`/api/v1/github-connections/${conn.id}`, { method: 'DELETE' });
      setConfirmDeleteGhConn(null);
      await loadConnectors();
      onShowToast({ text: 'Conexão GitHub removida.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao remover conexão GitHub.',
        tone: 'error',
      });
    } finally {
      setGhBusy(false);
    }
  };

  const handleLinkGithubRepo = async (event: FormEvent) => {
    event.preventDefault();
    if (!repoLinkProjectId || !repoFullNameInput.trim()) {
      onShowToast({ text: 'Selecione um projeto e informe o repositório.', tone: 'error' });
      return;
    }
    setGhBusy(true);
    try {
      await apiFetch('/api/v1/github-project-repos', {
        method: 'POST',
        body: JSON.stringify({
          projectId: repoLinkProjectId,
          connectionId: repoLinkConnectionId || null,
          repoFullName: repoFullNameInput.trim(),
          defaultBranch: repoDefaultBranch.trim() || 'main',
          autoLinkByKey: repoAutoLink,
          autoMoveStatus: repoAutoMove,
        }),
      });
      setRepoFullNameInput('');
      await loadConnectors();
      onShowToast({ text: 'Repositório GitHub vinculado ao projeto.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao vincular repositório.',
        tone: 'error',
      });
    } finally {
      setGhBusy(false);
    }
  };

  const handleUnlinkGithubRepo = async (repoId: string) => {
    setGhBusy(true);
    try {
      await apiFetch(`/api/v1/github-project-repos/${repoId}`, { method: 'DELETE' });
      await loadConnectors();
      onShowToast({ text: 'Vínculo de repositório removido.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao desvincular repositório.',
        tone: 'error',
      });
    } finally {
      setGhBusy(false);
    }
  };

  const mcpUrl =
    data?.endpoints.mcpUrl ??
    (localDev ? 'http://localhost:8791/api/v1/mcp' : `https://flow.${domain}/api/v1/mcp`);
  const kanbanApiUrl =
    data?.endpoints.kanbanApiUrl ??
    (localDev ? 'http://localhost:8791/api/v1' : `https://flow.${domain}/api/v1`);
  const projectKeyById = new Map((data?.projects ?? []).map((p) => [p.id, p.key]));

  const buildMcpConfigJson = (token: string) =>
    JSON.stringify(
      {
        mcpServers: {
          'inova-workspace': {
            url: mcpUrl,
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        },
      },
      null,
      2,
    );

  const buildCurlExample = (token: string) =>
    `curl -X POST "${kanbanApiUrl}/projects" \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"key":"APP","name":"Minha Aplicação","boardType":"kanban"}'`;

  return (
    <div className="space-y-5">
      {issuedSecret && (
        <div className="rounded-[14px] border border-primary-fill bg-primary-subtle p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-label-md text-primary-subtle-text">
              <Check size={16} weight="bold" />
              <span>
                Chave gerada para {issuedSecret.name} (
                {issuedSecret.mode === 'global'
                  ? 'Conector Global'
                  : `Usuário IA: ${issuedSecret.userEmail ?? 'conta vinculada'}`}
                )
              </span>
            </span>
            <IconButton
              label="Fechar aviso de chave"
              size="sm"
              onClick={() => setIssuedSecret(null)}
            >
              <X size={16} />
            </IconButton>
          </div>
          <p className="text-body-sm text-text-secondary">
            Copie o token agora. Por segurança, apenas o hash SHA-256 permanece armazenado e a chave
            completa não pode ser exibida novamente.
          </p>

          <div className="flex items-center justify-between gap-2 rounded-[10px] border border-border-default bg-bg-surface px-3 py-2">
            <div className="min-w-0">
              <p className="text-overline text-text-tertiary">Bearer Token</p>
              <p className="truncate text-mono-sm text-text-primary">{issuedSecret.rawToken}</p>
            </div>
            <Button
              size="sm"
              variant="primary"
              onClick={() => copyValue(issuedSecret.rawToken, 'Bearer Token')}
            >
              <Copy size={14} />
              <span>Copiar token</span>
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="rounded-[10px] border border-border-default bg-bg-surface p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-label-sm text-text-primary">
                  <PlugsConnected size={15} />
                  <span>Configuração MCP (Claude / Antigravity / Cursor)</span>
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => copyValue(buildMcpConfigJson(issuedSecret.rawToken), 'JSON MCP')}
                >
                  <Copy size={14} />
                  <span>Copiar JSON</span>
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-[8px] bg-bg-sunken p-2.5 text-mono-sm text-text-secondary">
                {buildMcpConfigJson(issuedSecret.rawToken)}
              </pre>
            </div>

            <div className="rounded-[10px] border border-border-default bg-bg-surface p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-label-sm text-text-primary">
                  <TerminalWindow size={15} />
                  <span>Exemplo API REST (Criar projeto no Kanban)</span>
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => copyValue(buildCurlExample(issuedSecret.rawToken), 'Exemplo cURL')}
                >
                  <Copy size={14} />
                  <span>Copiar cURL</span>
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-[8px] bg-bg-sunken p-2.5 text-mono-sm text-text-secondary">
                {buildCurlExample(issuedSecret.rawToken)}
              </pre>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <PlugsConnected size={20} className="text-primary-fill" />
            <div>
              <h2 className="text-heading-sm text-text-primary">Conectores de IA e MCP</h2>
              <p className="text-body-sm text-text-secondary">
                Crie conectores globais ou usuários dedicados para conectar sua IA ao InovaFlow e
                módulos do ecossistema.
              </p>
            </div>
          </div>
          <Button
            variant="primary"
            onClick={() => {
              resetCreateForm();
              setCreateOpen(true);
            }}
          >
            <Plus size={16} />
            <span>Novo conector de IA</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border-subtle bg-bg-sunken px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-overline text-text-tertiary">Servidor MCP (JSON-RPC 2.0)</p>
              <p className="truncate text-mono-sm text-text-primary">{mcpUrl}</p>
            </div>
            <IconButton
              label="Copiar URL do servidor MCP"
              size="sm"
              onClick={() => copyValue(mcpUrl, 'URL do servidor MCP')}
            >
              <Copy size={14} />
            </IconButton>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border-subtle bg-bg-sunken px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-overline text-text-tertiary">API REST InovaFlow</p>
              <p className="truncate text-mono-sm text-text-primary">{kanbanApiUrl}</p>
            </div>
            <IconButton
              label="Copiar URL da API REST"
              size="sm"
              onClick={() => copyValue(kanbanApiUrl, 'URL da API REST')}
            >
              <Copy size={14} />
            </IconButton>
          </div>
        </div>

        {loading && !data ? (
          <p className="py-4 text-body-sm text-text-secondary">Carregando conectores de IA...</p>
        ) : !data || data.connectors.length === 0 ? (
          <div className="rounded-[12px] border border-dashed border-border-default bg-bg-sunken p-6 text-center space-y-2">
            <p className="text-label-md text-text-primary">Nenhum conector de IA configurado</p>
            <p className="text-body-sm text-text-secondary">
              Crie um conector global ou um usuário exclusivo para a IA gerenciar seus projetos e
              tarefas no Kanban.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {data.connectors.map((connector) => {
              const isBusy = busyId === connector.id;
              const isActive = connector.status === 'active';
              const projectSummary =
                connector.projectIds.length === 0
                  ? 'Todos os projetos acessíveis'
                  : connector.projectIds.map((id) => projectKeyById.get(id) ?? id).join(', ');

              return (
                <li
                  key={connector.id}
                  className="flex flex-wrap items-start justify-between gap-4 py-4"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-primary-subtle text-primary-subtle-text">
                        {connector.mode === 'global' ? (
                          <Globe size={16} weight="bold" />
                        ) : (
                          <Robot size={16} weight="bold" />
                        )}
                      </span>
                      <span className="text-label-md text-text-primary">{connector.name}</span>
                      <LabelChip name={PROVIDER_LABELS[connector.provider]} tone="secondary" />
                      <LabelChip
                        name={
                          connector.mode === 'global'
                            ? 'Conector Global'
                            : `Usuário IA: ${connector.user?.email ?? connector.userId}`
                        }
                        tone={connector.mode === 'global' ? 'primary' : 'accent'}
                      />
                      <LabelChip
                        name={isActive ? 'Ativo' : 'Revogado'}
                        tone={isActive ? 'success' : 'danger'}
                      />
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {connector.scopes.map((scope) => (
                        <LabelChip
                          key={scope}
                          name={SCOPE_LABELS[scope]}
                          tone={getScopeTone(scope)}
                        />
                      ))}
                    </div>

                    <p className="text-body-sm text-text-secondary">
                      <span className="text-mono-sm text-text-primary">
                        {connector.tokenPrefix}...
                      </span>{' '}
                      · Projetos: {projectSummary} · Último uso:{' '}
                      {formatDateTime(connector.lastUsedAt)} · Criado em{' '}
                      {formatDateShort(connector.createdAt)}
                      {connector.expiresAt
                        ? ` · Expira em ${formatDateShort(connector.expiresAt)}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isBusy}
                      onClick={() => void handleRotateKey(connector)}
                    >
                      <ArrowsClockwise size={14} />
                      <span>Rotacionar chave</span>
                    </Button>
                    <Button
                      size="sm"
                      variant={isActive ? 'ghost' : 'tonal'}
                      disabled={isBusy}
                      onClick={() => void handleToggleStatus(connector)}
                    >
                      <Prohibit size={14} />
                      <span>{isActive ? 'Revogar' : 'Reativar'}</span>
                    </Button>
                    <IconButton
                      label={`Excluir conector ${connector.name}`}
                      size="sm"
                      disabled={isBusy}
                      onClick={() => {
                        setConfirmError(null);
                        setConfirmDeleteTarget(connector);
                      }}
                    >
                      <Trash size={16} className="text-danger-fg" />
                    </IconButton>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <GithubLogo size={20} className="text-text-primary" weight="fill" />
            <div>
              <h2 className="text-heading-sm text-text-primary">
                GitHub & Repositórios do InovaFlow
              </h2>
              <p className="text-body-sm text-text-secondary">
                Cadastre tokens GitHub e vincule repositórios aos projetos do InovaFlow para
                sincronizar Issues e Pull Requests.
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            onClick={() => {
              setGhCreateError(null);
              setGhCreateOpen(true);
            }}
          >
            <Plus size={16} />
            <span>Nova conexão GitHub</span>
          </Button>
        </div>

        {githubData && githubData.connections.length === 0 ? (
          <div className="rounded-[10px] border border-dashed border-border-default bg-bg-sunken p-4 text-body-sm text-text-secondary">
            Nenhuma conexão GitHub cadastrada. Adicione um Personal Access Token (PAT) ou vincule
            repositórios manualmente abaixo.
          </div>
        ) : (
          <ul className="divide-y divide-border-subtle rounded-[12px] border border-border-subtle px-4">
            {(githubData?.connections ?? []).map((conn) => (
              <li key={conn.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-label-md text-text-primary">{conn.name}</span>
                    <LabelChip name={`@${conn.ownerLogin}`} tone="secondary" />
                    <LabelChip
                      name={conn.status === 'active' ? 'Ativa' : 'Desativada'}
                      tone={conn.status === 'active' ? 'success' : 'danger'}
                    />
                    {conn.hasWebhookSecret && <LabelChip name="Webhook" tone="accent" />}
                  </div>
                  <p className="text-body-sm text-text-secondary">
                    <span className="text-mono-sm text-text-primary">{conn.tokenMask}</span> ·
                    Criada em {formatDateShort(conn.createdAt)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant={conn.status === 'active' ? 'ghost' : 'tonal'}
                    disabled={ghBusy}
                    onClick={() => void handleToggleGithubConnection(conn)}
                  >
                    {conn.status === 'active' ? 'Desativar' : 'Ativar'}
                  </Button>
                  <IconButton
                    label={`Excluir conexão ${conn.name}`}
                    size="sm"
                    disabled={ghBusy}
                    onClick={() => setConfirmDeleteGhConn(conn)}
                  >
                    <Trash size={15} className="text-danger-fg" />
                  </IconButton>
                </div>
              </li>
            ))}
          </ul>
        )}

        <form
          onSubmit={(event) => void handleLinkGithubRepo(event)}
          className="rounded-[12px] border border-border-subtle bg-bg-sunken p-4 space-y-3"
        >
          <div className="flex items-center gap-2 text-label-md text-text-primary">
            <LinkSimple size={16} className="text-primary-fill" />
            <span>Vincular repositório a um projeto do InovaFlow</span>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <SelectField
              label="Projeto InovaFlow"
              value={repoLinkProjectId}
              options={(githubData?.projects ?? []).map((p) => ({
                value: p.id,
                label: `${p.key} · ${p.name}`,
              }))}
              onChange={setRepoLinkProjectId}
            />
            <TextField
              label="Repositório (owner/repo)"
              value={repoFullNameInput}
              onChange={(e) => setRepoFullNameInput(e.target.value)}
              placeholder="inovacode/minha-app"
            />
            <TextField
              label="Branch padrão"
              value={repoDefaultBranch}
              onChange={(e) => setRepoDefaultBranch(e.target.value)}
              placeholder="main"
            />
            <SelectField
              label="Conexão GitHub"
              value={repoLinkConnectionId}
              options={[
                { value: '', label: 'Automática / Manual' },
                ...(githubData?.connections ?? []).map((c) => ({
                  value: c.id,
                  label: `${c.name} (@${c.ownerLogin})`,
                })),
              ]}
              onChange={setRepoLinkConnectionId}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4 text-body-sm text-text-secondary">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={repoAutoLink}
                  onChange={(e) => setRepoAutoLink(e.target.checked)}
                  className="h-4 w-4 accent-primary-fill"
                />
                <span>Auto-vincular por chave (KEY-N)</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={repoAutoMove}
                  onChange={(e) => setRepoAutoMove(e.target.checked)}
                  className="h-4 w-4 accent-primary-fill"
                />
                <span>Mover status automático no PR/Merge</span>
              </label>
            </div>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={ghBusy || !repoLinkProjectId || !repoFullNameInput.trim()}
            >
              <LinkSimple size={15} />
              <span>Vincular repositório</span>
            </Button>
          </div>
        </form>

        {(githubData?.projectRepos.length ?? 0) > 0 && (
          <ul className="divide-y divide-border-subtle rounded-[12px] border border-border-subtle px-4">
            {(githubData?.projectRepos ?? []).map((repo) => (
              <li key={repo.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <LabelChip name={repo.projectKey || 'PROJETO'} tone="primary" />
                    <a
                      href={repo.repoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-mono-sm font-semibold text-text-link hover:underline"
                    >
                      {repo.repoFullName}
                    </a>
                    <span className="inline-flex items-center gap-1 text-body-sm text-text-secondary">
                      <GitBranch size={13} />
                      <span>{repo.defaultBranch}</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {repo.autoLinkByKey && <LabelChip name="Auto-link KEY-N" tone="accent" />}
                    {repo.autoMoveStatus && <LabelChip name="Auto-status PR" tone="success" />}
                  </div>
                </div>
                <IconButton
                  label={`Desvincular ${repo.repoFullName}`}
                  size="sm"
                  disabled={ghBusy}
                  onClick={() => void handleUnlinkGithubRepo(repo.id)}
                >
                  <Trash size={15} className="text-danger-fg" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ModalDialog
        open={ghCreateOpen}
        onClose={() => {
          setGhCreateOpen(false);
          setGhCreateError(null);
        }}
        title="Nova conexão GitHub"
      >
        <form onSubmit={(event) => void handleCreateGithubConnection(event)} className="space-y-4">
          {ghCreateError && (
            <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
              {ghCreateError}
            </div>
          )}
          <TextField
            label="Nome da conexão"
            required
            value={ghName}
            onChange={(e) => setGhName(e.target.value)}
            placeholder="Ex.: Inovacode GitHub Org"
          />
          <TextField
            label="Organização ou usuário GitHub"
            required
            value={ghOwner}
            onChange={(e) => setGhOwner(e.target.value)}
            placeholder="inovacode"
          />
          <TextField
            label="Token GitHub (PAT / Fine-grained)"
            type="password"
            required
            value={ghToken}
            onChange={(e) => setGhToken(e.target.value)}
            placeholder="ghp_..."
          />
          <TextField
            label="Webhook Secret (opcional)"
            type="password"
            value={ghWebhookSecret}
            onChange={(e) => setGhWebhookSecret(e.target.value)}
            placeholder="Segredo para validar webhooks"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="ghost"
              disabled={ghBusy}
              onClick={() => {
                setGhCreateOpen(false);
                setGhCreateError(null);
              }}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={ghBusy}>
              Salvar conexão
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(confirmDeleteGhConn)}
        onClose={() => setConfirmDeleteGhConn(null)}
        onConfirm={() => {
          if (confirmDeleteGhConn) {
            void handleDeleteGithubConnection(confirmDeleteGhConn);
          }
        }}
        title="Excluir conexão GitHub"
        description={
          confirmDeleteGhConn
            ? `Remover a conexão ${confirmDeleteGhConn.name} (@${confirmDeleteGhConn.ownerLogin})?`
            : ''
        }
        confirmLabel="Excluir conexão"
        busy={ghBusy}
      />

      <ModalDialog
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setCreateError(null);
        }}
        title="Novo Conector de IA"
        widthClass="max-w-[640px]"
      >
        <form onSubmit={(event) => void handleCreateConnector(event)} className="space-y-4">
          {createError && (
            <div className="rounded-[10px] bg-danger-bg p-3 text-body-sm text-danger-fg">
              {createError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              label="Nome do conector"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Ex.: Claude Code ou Antigravity"
            />
            <SelectField
              label="Cliente / Provedor"
              value={provider}
              options={PROVIDER_OPTIONS}
              onChange={setProvider}
            />
          </div>

          <div className="space-y-2">
            <span className="text-label-md text-text-primary">Identidade e modo de acesso</span>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setMode('global')}
                className={`flex cursor-pointer items-start gap-3 rounded-[10px] border p-3 text-left transition-colors ${
                  mode === 'global'
                    ? 'border-primary-fill bg-primary-subtle'
                    : 'border-border-default bg-bg-surface hover:bg-bg-hover'
                }`}
              >
                <Globe size={20} className="mt-0.5 shrink-0 text-primary-fill" />
                <div>
                  <p className="text-label-md text-text-primary">Conector Global</p>
                  <p className="text-body-sm text-text-secondary">
                    Acesso transversal a todos os projetos e módulos permitidos.
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setMode('user')}
                className={`flex cursor-pointer items-start gap-3 rounded-[10px] border p-3 text-left transition-colors ${
                  mode === 'user'
                    ? 'border-primary-fill bg-primary-subtle'
                    : 'border-border-default bg-bg-surface hover:bg-bg-hover'
                }`}
              >
                <Robot size={20} className="mt-0.5 shrink-0 text-primary-fill" />
                <div>
                  <p className="text-label-md text-text-primary">Usuário para a IA</p>
                  <p className="text-body-sm text-text-secondary">
                    Cria ou vincula uma conta que assina tarefas e comentários no Kanban.
                  </p>
                </div>
              </button>
            </div>
          </div>

          {mode === 'user' && (
            <div className="rounded-[12px] border border-border-subtle bg-bg-sunken p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-label-md text-text-primary">
                  <UserPlus size={16} />
                  <span>Conta vinculada à IA</span>
                </span>
                <SegmentedControl
                  ariaLabel="Origem da conta da IA"
                  value={userSource}
                  options={[
                    { value: 'create', label: 'Criar conta IA' },
                    { value: 'existing', label: 'Conta existente' },
                  ]}
                  onChange={setUserSource}
                />
              </div>

              {userSource === 'create' ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <TextField
                      label="Nome da conta IA"
                      required
                      value={aiUserName}
                      onChange={(event) => setAiUserName(event.target.value)}
                      placeholder="Agente Claude"
                    />
                    <TextField
                      label={`E-mail da IA (@${domain})`}
                      required
                      value={aiUserEmail}
                      onChange={(event) => setAiUserEmail(event.target.value)}
                      placeholder={`claude@${domain}`}
                    />
                  </div>
                  <SelectField
                    label="Papel nos projetos Kanban"
                    value={aiProjectRole}
                    options={PROJECT_ROLE_OPTIONS}
                    onChange={setAiProjectRole}
                  />
                </div>
              ) : (
                <SelectField
                  label="Selecionar usuário existente"
                  value={selectedUserId}
                  options={(data?.workspaceUsers ?? []).map((u) => ({
                    value: u.id,
                    label: `${u.name} (${u.email})`,
                  }))}
                  onChange={setSelectedUserId}
                />
              )}
            </div>
          )}

          <div className="space-y-2">
            <span className="text-label-md text-text-primary">Escopos e integrações</span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {SCOPE_OPTIONS.map((item) => {
                const checked = selectedScopes.includes(item.scope);
                return (
                  <label
                    key={item.scope}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-[10px] border p-2.5 transition-colors ${
                      checked
                        ? 'border-primary-fill bg-primary-subtle'
                        : 'border-border-default bg-bg-surface hover:bg-bg-hover'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleScope(item.scope)}
                      className="mt-1 h-4 w-4 accent-primary-fill"
                    />
                    <div className="min-w-0">
                      <p className="text-label-sm text-text-primary">{item.label}</p>
                      <p className="text-body-sm text-text-secondary">{item.description}</p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-label-md text-text-primary">Escopo de projetos Kanban</span>
              <SegmentedControl
                ariaLabel="Escopo de projetos"
                value={restrictProjects ? 'selected' : 'all'}
                options={[
                  { value: 'all', label: 'Todos os projetos' },
                  { value: 'selected', label: 'Selecionar projetos' },
                ]}
                onChange={(val) => setRestrictProjects(val === 'selected')}
              />
            </div>

            {restrictProjects && (
              <div className="rounded-[10px] border border-border-subtle bg-bg-sunken p-3">
                {!data || data.projects.length === 0 ? (
                  <p className="text-body-sm text-text-tertiary">
                    Nenhum projeto Kanban cadastrado ainda.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {data.projects.map((proj) => {
                      const checked = selectedProjectIds.includes(proj.id);
                      return (
                        <label
                          key={proj.id}
                          className="flex cursor-pointer items-center gap-2 rounded-[8px] border border-border-default bg-bg-surface px-2.5 py-2"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleProjectId(proj.id)}
                            className="h-4 w-4 accent-primary-fill"
                          />
                          <span className="text-mono-sm font-semibold text-text-primary">
                            {proj.key}
                          </span>
                          <span className="truncate text-body-sm text-text-secondary">
                            {proj.name}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <SelectField
            label="Validade da chave"
            value={expiration}
            options={EXPIRATION_OPTIONS}
            onChange={setExpiration}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="ghost"
              disabled={creating}
              onClick={() => {
                setCreateOpen(false);
                setCreateError(null);
              }}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={creating}>
              <Key size={16} />
              <span>Gerar conector e chave</span>
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(confirmDeleteTarget)}
        onClose={() => {
          setConfirmDeleteTarget(null);
          setConfirmError(null);
        }}
        onConfirm={() => {
          if (confirmDeleteTarget) {
            void handleDeleteConnector(confirmDeleteTarget);
          }
        }}
        title="Excluir conector de IA"
        description={
          confirmDeleteTarget
            ? `Excluir permanentemente o conector ${confirmDeleteTarget.name}? As integrações que usam a chave ${confirmDeleteTarget.tokenPrefix}... perderão acesso imediatamente.`
            : ''
        }
        confirmLabel="Excluir conector"
        error={confirmError}
        busy={Boolean(busyId)}
      />
    </div>
  );
}
