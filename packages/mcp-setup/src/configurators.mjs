import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';

export const DEFAULT_MCP_URL = 'https://flow.inovacode.dev/api/v1/mcp';
export const LOCAL_MCP_URL = 'http://localhost:8791/api/v1/mcp';
export const DEFAULT_SERVER_NAME = 'inova-flow';

export const SUPPORTED_PROVIDERS = [
  'antigravity',
  'cursor',
  'claude-code',
  'claude-desktop',
  'vscode',
  'windsurf',
  'codex',
];

export const PROVIDER_LABELS = {
  antigravity: 'Google Antigravity',
  cursor: 'Cursor',
  'claude-code': 'Claude Code (CLI)',
  'claude-desktop': 'Claude Desktop',
  vscode: 'VS Code (Copilot MCP)',
  windsurf: 'Windsurf',
  codex: 'OpenAI Codex CLI',
};

export function maskToken(token) {
  const trimmed = token.trim();
  if (trimmed.length <= 14) {
    return `${trimmed.slice(0, 4)}...`;
  }
  return `${trimmed.slice(0, 12)}...${trimmed.slice(-4)}`;
}

function resolveAppSupportDir(homeDir, platform, env) {
  if (platform === 'darwin') {
    return join(homeDir, 'Library', 'Application Support');
  }
  if (platform === 'win32') {
    return env.APPDATA || join(homeDir, 'AppData', 'Roaming');
  }
  return env.XDG_CONFIG_HOME || join(homeDir, '.config');
}

export function resolveProviderConfigPath(
  provider,
  { homeDir, cwd, platform = process.platform, env = process.env, scope = 'user' },
) {
  const appSupport = resolveAppSupportDir(homeDir, platform, env);

  switch (provider) {
    case 'antigravity':
      return join(homeDir, '.gemini', 'antigravity', 'mcp_config.json');
    case 'cursor':
      return scope === 'project'
        ? join(cwd, '.cursor', 'mcp.json')
        : join(homeDir, '.cursor', 'mcp.json');
    case 'claude-code':
      return scope === 'project' ? join(cwd, '.mcp.json') : join(homeDir, '.claude.json');
    case 'claude-desktop':
      return join(appSupport, 'Claude', 'claude_desktop_config.json');
    case 'vscode':
      return scope === 'project'
        ? join(cwd, '.vscode', 'mcp.json')
        : join(appSupport, 'Code', 'User', 'mcp.json');
    case 'windsurf':
      return join(homeDir, '.codeium', 'windsurf', 'mcp_config.json');
    case 'codex':
      return join(homeDir, '.codex', 'config.toml');
    default:
      throw new Error(`Provedor desconhecido: ${provider}`);
  }
}

export function isProviderDetected(provider, context) {
  const targetPath = resolveProviderConfigPath(provider, context);
  return existsSync(targetPath) || existsSync(dirname(targetPath));
}

function buildJsonServerEntry(provider, { url, token }) {
  const authHeader = `Bearer ${token}`;
  switch (provider) {
    case 'antigravity':
    case 'windsurf':
      return {
        serverUrl: url,
        headers: {
          Authorization: authHeader,
        },
      };
    case 'cursor':
      return {
        url,
        headers: {
          Authorization: authHeader,
        },
      };
    case 'claude-code':
    case 'vscode':
      return {
        type: 'http',
        url,
        headers: {
          Authorization: authHeader,
        },
      };
    case 'claude-desktop':
      return {
        command: 'npx',
        args: ['-y', 'mcp-remote', url, '--header', `Authorization:${authHeader}`],
      };
    default:
      throw new Error(`Provedor JSON desconhecido: ${provider}`);
  }
}

function mergeJsonConfig(existingText, provider, { serverName, url, token }) {
  let parsed = {};
  if (existingText.trim().length > 0) {
    const raw = JSON.parse(existingText);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Arquivo JSON existente não é um objeto válido.');
    }
    parsed = raw;
  }

  const rootKey = provider === 'vscode' ? 'servers' : 'mcpServers';
  const currentGroup =
    parsed[rootKey] && typeof parsed[rootKey] === 'object' && !Array.isArray(parsed[rootKey])
      ? parsed[rootKey]
      : {};

  const next = {
    ...parsed,
    [rootKey]: {
      ...currentGroup,
      [serverName]: buildJsonServerEntry(provider, { url, token }),
    },
  };

  return `${JSON.stringify(next, null, 2)}\n`;
}

function escapeTomlString(value) {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

function mergeCodexToml(existingText, { serverName, url, token }) {
  const sectionHeader = `[mcp_servers.${serverName}]`;
  const block = [
    sectionHeader,
    `url = "${escapeTomlString(url)}"`,
    `http_headers = { "Authorization" = "Bearer ${escapeTomlString(token)}" }`,
  ].join('\n');

  const lines = existingText.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => line.trim() === sectionHeader);

  if (startIdx === -1) {
    const trimmed = existingText.trimEnd();
    return trimmed.length > 0 ? `${trimmed}\n\n${block}\n` : `${block}\n`;
  }

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (/^\s*\[/.test(lines[i] ?? '')) {
      endIdx = i;
      break;
    }
  }

  const before = lines.slice(0, startIdx);
  const after = lines.slice(endIdx);
  return [...before, block, ...after].join('\n').replace(/\n{3,}/g, '\n\n');
}

export function applyProviderConfig(
  provider,
  {
    homeDir,
    cwd,
    platform = process.platform,
    env = process.env,
    scope = 'user',
    serverName = DEFAULT_SERVER_NAME,
    url = DEFAULT_MCP_URL,
    token,
    dryRun = false,
  },
) {
  const filePath = resolveProviderConfigPath(provider, {
    homeDir,
    cwd,
    platform,
    env,
    scope,
  });

  const existed = existsSync(filePath);
  const currentContent = existed ? readFileSync(filePath, 'utf8') : '';

  const nextContent =
    provider === 'codex'
      ? mergeCodexToml(currentContent, { serverName, url, token })
      : mergeJsonConfig(currentContent, provider, { serverName, url, token });

  if (!dryRun) {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, nextContent, 'utf8');
  }

  return {
    provider,
    label: PROVIDER_LABELS[provider] ?? provider,
    filePath,
    existed,
    written: !dryRun,
  };
}

export async function verifyMcpConnection({ url, token, fetchImpl = globalThis.fetch }) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    }),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status} ao validar MCP${bodyText ? `: ${bodyText}` : ''}`);
  }

  const payload = await response.json();
  const tools = payload?.result?.tools;
  if (!Array.isArray(tools)) {
    throw new Error('Resposta MCP inválida: lista de ferramentas ausente.');
  }

  return {
    ok: true,
    toolCount: tools.length,
    toolNames: tools.map((t) => String(t.name ?? '')).filter(Boolean),
  };
}
