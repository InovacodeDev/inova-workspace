const REPO_FULL_NAME_PATTERN = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;

const ISSUE_KEY_PATTERN = /\b([A-Za-z][A-Za-z0-9]{1,9}-\d+)\b/g;

export type GithubItemKind = 'issue' | 'pull_request';
export type GithubItemState = 'open' | 'closed' | 'merged';

export function maskGithubToken(rawToken: string): string {
  const trimmed = rawToken.trim();
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}...`;
  }
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

export function normalizeRepoFullName(input: string): string | null {
  let cleaned = input.trim();
  cleaned = cleaned.replace(/^https?:\/\/(www\.)?github\.com\//i, '');
  cleaned = cleaned.replace(/\.git$/i, '');
  cleaned = cleaned.replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/');
  if (parts.length !== 2) {
    return null;
  }
  const normalized = `${parts[0] ?? ''}/${parts[1] ?? ''}`;
  if (!REPO_FULL_NAME_PATTERN.test(normalized)) {
    return null;
  }
  return normalized;
}

export function extractIssueKeysFromText(text: string, projectKey?: string): string[] {
  const matches = text.match(ISSUE_KEY_PATTERN) ?? [];
  const normalizedPrefix = projectKey ? `${projectKey.trim().toUpperCase()}-` : null;
  const unique = new Set<string>();
  for (const match of matches) {
    const upper = match.toUpperCase();
    if (normalizedPrefix && !upper.startsWith(normalizedPrefix)) {
      continue;
    }
    unique.add(upper);
  }
  return Array.from(unique);
}

export function buildGithubItemUrl(
  repoFullName: string,
  kind: GithubItemKind,
  number: number,
): string {
  const segment = kind === 'pull_request' ? 'pull' : 'issues';
  return `https://github.com/${repoFullName}/${segment}/${number}`;
}
