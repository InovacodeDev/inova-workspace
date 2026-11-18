import type { IssuePriority, IssueStatus, IssueType } from './types.ts';

const VALID_STATUSES: ReadonlySet<IssueStatus> = new Set([
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'done',
  'cancelled',
]);

const VALID_PRIORITIES: ReadonlySet<IssuePriority> = new Set([
  'lowest',
  'low',
  'medium',
  'high',
  'critical',
]);

const VALID_TYPES: ReadonlySet<IssueType> = new Set(['epic', 'story', 'task', 'bug', 'subtask']);

export interface ParsedIssueSearchQuery {
  statuses: IssueStatus[];
  priorities: IssuePriority[];
  types: IssueType[];
  assigneeTerms: string[];
  sprintFilter: string | null;
  labels: string[];
  textTerms: string[];
}

export interface ParsedYouTrackCommandPatch {
  status?: IssueStatus;
  priority?: IssuePriority;
  type?: IssueType;
  storyPoints?: number | null;
  assigneeTarget?: string;
  sprintTarget?: 'active' | 'backlog';
  addLabels: string[];
  removeLabels: string[];
}

export type YouTrackCommandParseResult =
  { ok: true; patch: ParsedYouTrackCommandPatch } | { ok: false; error: string };

function isIssueStatus(value: string): value is IssueStatus {
  return VALID_STATUSES.has(value as IssueStatus);
}

function isIssuePriority(value: string): value is IssuePriority {
  return VALID_PRIORITIES.has(value as IssuePriority);
}

function isIssueType(value: string): value is IssueType {
  return VALID_TYPES.has(value as IssueType);
}

export function parseIssueSearchQuery(rawQuery: string): ParsedIssueSearchQuery {
  const result: ParsedIssueSearchQuery = {
    statuses: [],
    priorities: [],
    types: [],
    assigneeTerms: [],
    sprintFilter: null,
    labels: [],
    textTerms: [],
  };

  const tokens = rawQuery.trim().split(/\s+/).filter(Boolean);

  for (const token of tokens) {
    const colonIdx = token.indexOf(':');
    if (colonIdx <= 0) {
      result.textTerms.push(token.toLowerCase());
      continue;
    }

    const field = token.slice(0, colonIdx).toLowerCase();
    const rawValue = token
      .slice(colonIdx + 1)
      .trim()
      .toLowerCase();
    if (!rawValue) continue;

    if (field === 'status' || field === 'estado') {
      if (isIssueStatus(rawValue)) result.statuses.push(rawValue);
    } else if (field === 'priority' || field === 'prioridade') {
      if (isIssuePriority(rawValue)) result.priorities.push(rawValue);
    } else if (field === 'type' || field === 'tipo') {
      if (isIssueType(rawValue)) result.types.push(rawValue);
    } else if (field === 'assignee' || field === 'responsavel') {
      result.assigneeTerms.push(rawValue);
    } else if (field === 'sprint') {
      result.sprintFilter = rawValue;
    } else if (field === 'label' || field === 'tag') {
      result.labels.push(rawValue);
    } else {
      result.textTerms.push(token.toLowerCase());
    }
  }

  return result;
}

export function parseYouTrackCommand(command: string): YouTrackCommandParseResult {
  const tokens = command.trim().split(/\s+/).filter(Boolean);

  if (tokens.length === 0) {
    return { ok: false, error: 'Informe um comando para executar.' };
  }

  const patch: ParsedYouTrackCommandPatch = {
    addLabels: [],
    removeLabels: [],
  };

  let idx = 0;
  let appliedAny = false;

  while (idx < tokens.length) {
    const token = (tokens[idx] ?? '').toLowerCase();

    if (token === 'unassign') {
      patch.assigneeTarget = 'unassigned';
      appliedAny = true;
      idx += 1;
      continue;
    }

    if (token.startsWith('+label:') || token.startsWith('+#')) {
      const label = token.replace(/^\+(?:label:|#)/, '').trim();
      if (!label) return { ok: false, error: 'Informe o nome da label após +label:.' };
      patch.addLabels.push(label);
      appliedAny = true;
      idx += 1;
      continue;
    }

    if (token.startsWith('-label:') || token.startsWith('-#')) {
      const label = token.replace(/^-(?:label:|#)/, '').trim();
      if (!label) return { ok: false, error: 'Informe o nome da label após -label:.' };
      patch.removeLabels.push(label);
      appliedAny = true;
      idx += 1;
      continue;
    }

    if (token === '+label' || token === '-label') {
      const next = (tokens[idx + 1] ?? '').trim().toLowerCase();
      if (!next) return { ok: false, error: `Informe a label após ${token}.` };
      if (token === '+label') {
        patch.addLabels.push(next);
      } else {
        patch.removeLabels.push(next);
      }
      appliedAny = true;
      idx += 2;
      continue;
    }

    const arg = (tokens[idx + 1] ?? '').trim().toLowerCase();
    if (!arg) {
      return { ok: false, error: `Comando incompleto próximo a "${tokens[idx] ?? ''}".` };
    }

    if (token === 'status') {
      if (!isIssueStatus(arg)) {
        return { ok: false, error: `Status inválido: "${arg}".` };
      }
      patch.status = arg;
      appliedAny = true;
      idx += 2;
      continue;
    }

    if (token === 'priority') {
      if (!isIssuePriority(arg)) {
        return { ok: false, error: `Prioridade inválida: "${arg}".` };
      }
      patch.priority = arg;
      appliedAny = true;
      idx += 2;
      continue;
    }

    if (token === 'type') {
      if (!isIssueType(arg)) {
        return { ok: false, error: `Tipo inválido: "${arg}".` };
      }
      patch.type = arg;
      appliedAny = true;
      idx += 2;
      continue;
    }

    if (token === 'points' || token === 'sp') {
      if (arg === 'none' || arg === 'clear') {
        patch.storyPoints = null;
      } else {
        const parsedNum = Number.parseInt(arg, 10);
        if (!Number.isFinite(parsedNum) || parsedNum < 0 || parsedNum > 100) {
          return { ok: false, error: `Story points inválidos: "${arg}".` };
        }
        patch.storyPoints = parsedNum;
      }
      appliedAny = true;
      idx += 2;
      continue;
    }

    if (token === 'assign') {
      patch.assigneeTarget = arg;
      appliedAny = true;
      idx += 2;
      continue;
    }

    if (token === 'sprint') {
      if (arg !== 'active' && arg !== 'backlog') {
        return { ok: false, error: 'Use "sprint active" ou "sprint backlog".' };
      }
      patch.sprintTarget = arg;
      appliedAny = true;
      idx += 2;
      continue;
    }

    return { ok: false, error: `Comando desconhecido: "${tokens[idx] ?? ''}".` };
  }

  if (!appliedAny) {
    return { ok: false, error: 'Nenhuma ação reconhecida no comando.' };
  }

  return { ok: true, patch };
}
