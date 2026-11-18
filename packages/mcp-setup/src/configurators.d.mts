export type McpProvider =
  'antigravity' | 'cursor' | 'claude-code' | 'claude-desktop' | 'vscode' | 'windsurf' | 'codex';

export type ConfigScope = 'user' | 'project';

export interface ProviderContext {
  homeDir: string;
  cwd: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  scope?: ConfigScope;
}

export interface ApplyProviderOptions extends ProviderContext {
  serverName?: string;
  url?: string;
  token: string;
  dryRun?: boolean;
}

export interface ApplyProviderResult {
  provider: McpProvider;
  label: string;
  filePath: string;
  existed: boolean;
  written: boolean;
}

export interface VerifyMcpResult {
  ok: boolean;
  toolCount: number;
  toolNames: string[];
}

export const DEFAULT_MCP_URL: string;
export const LOCAL_MCP_URL: string;
export const DEFAULT_SERVER_NAME: string;
export const SUPPORTED_PROVIDERS: ReadonlyArray<McpProvider>;
export const PROVIDER_LABELS: Record<McpProvider, string>;

export function maskToken(token: string): string;
export function resolveProviderConfigPath(provider: McpProvider, context: ProviderContext): string;
export function isProviderDetected(provider: McpProvider, context: ProviderContext): boolean;
export function applyProviderConfig(
  provider: McpProvider,
  options: ApplyProviderOptions,
): ApplyProviderResult;
export function verifyMcpConnection(options: {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
}): Promise<VerifyMcpResult>;
