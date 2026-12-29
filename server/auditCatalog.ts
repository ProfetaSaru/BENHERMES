import {
  isAuditModule,
  type AuditModule,
  type AuditOutcome,
} from '../src/types/audit.ts';

export interface AuditClassificationInput {
  method: string;
  path: string;
  statusCode: number;
  ipBlocked?: boolean;
  autosaveExisted?: boolean | null;
  moduleOverride?: AuditModule | null;
  actionOverride?: string | null;
  resourceTypeOverride?: string | null;
  resourceIdOverride?: string | null;
  resourceLabelOverride?: string | null;
  summaryOverride?: string | null;
}

export interface AuditClassificationResult {
  shouldRecord: boolean;
  module: AuditModule;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  resourceLabel: string | null;
  summary: string;
  outcome: AuditOutcome;
}

interface CatalogMatch {
  module: AuditModule;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  summary: string;
  recordOnGet?: boolean;
}

interface CatalogRule {
  methods: readonly string[];
  match: (path: string, ctx: NormalizedInput) => CatalogMatch | null;
}

interface NormalizedInput {
  method: string;
  path: string;
  statusCode: number;
  is2xx: boolean;
  isMutation: boolean;
  autosaveExisted: boolean | null;
}

const MAX_PATH_LENGTH = 300;
const MAX_SUMMARY_LENGTH = 300;
const MAX_RESOURCE_ID_LENGTH = 128;
const MAX_RESOURCE_LABEL_LENGTH = 180;

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const SEGMENT_TO_MODULE: Record<string, AuditModule> = {
  auth: 'auth',
  users: 'users',
  reports: 'reports',
  drafts: 'reports',
  notes: 'notes',
  files: 'files',
  tasks: 'tasks',
  gestao: 'gestao',
  'resource-links': 'resource_links',
  resource_links: 'resource_links',
  'share-links': 'share',
  share: 'share',
  bases: 'bases',
  crachas: 'crachas',
  badges: 'crachas',
  escala: 'escala',
  ranking: 'ranking',
  'relatorio-ura': 'discadora',
  argus: 'discadora',
  discadora: 'discadora',
  whatsapp: 'whatsapp',
  feriados: 'feriados',
  'novo-colaborador': 'novo_colaborador',
  novo_colaborador: 'novo_colaborador',
  senhas: 'senhas',
  integracoes: 'integracoes',
  audit: 'audit',
  security: 'security',
  dashboard: 'sistema',
  health: 'sistema',
  sistema: 'sistema',
};

function clampText(value: string, maxLen: number): string {
  const cleaned = value.replace(/[\r\n\0]+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1))}…`;
}

function safeDecodeSegment(raw: string | undefined): string | null {
  if (!raw) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const trimmed = decoded.trim();
  if (!trimmed || trimmed === '[REDACTED]') return null;
  return clampText(trimmed, MAX_RESOURCE_ID_LENGTH);
}

/**
 * Sanitiza o caminho da requisição para gravação em `audit_logs.path`:
 * - remove querystring (`?...`) e fragmento (`#...`);
 * - normaliza barras duplicadas;
 * - mascara tokens de compartilhamento `/api/share/<token>` -> `/api/share/[REDACTED]`.
 */
export function sanitizeAuditPath(pathname: string): string {
  let working = String(pathname || '').trim();
  if (!working) return '/';

  if (/^https?:\/\//i.test(working)) {
    try {
      working = new URL(working).pathname;
    } catch {
      // fallback abaixo
    }
  }

  const hashIdx = working.indexOf('#');
  if (hashIdx !== -1) {
    working = working.slice(0, hashIdx);
  }
  const queryIdx = working.indexOf('?');
  if (queryIdx !== -1) {
    working = working.slice(0, queryIdx);
  }

  working = working.replace(/[\r\n\0]/g, '').trim();
  if (!working) return '/';
  if (!working.startsWith('/')) {
    working = `/${working}`;
  }

  const collapsed = working.replace(/\/{2,}/g, '/');
  const redacted = collapsed.replace(/^(\/api\/share\/)([^/]+)(.*)$/i, '$1[REDACTED]$3');
  return redacted.length > MAX_PATH_LENGTH
    ? `${redacted.slice(0, MAX_PATH_LENGTH - 1)}…`
    : redacted;
}

export function resolveAuditOutcome(
  statusCode: number,
  options?: { isAuditMutationBlocked?: boolean }
): AuditOutcome {
  if (options?.isAuditMutationBlocked) return 'denied';
  if (statusCode >= 200 && statusCode < 400) return 'success';
  if (statusCode === 401 || statusCode === 403 || statusCode === 429) return 'denied';
  return 'error';
}

export function deriveModuleFromPath(cleanPath: string): AuditModule {
  const match = cleanPath.match(/^\/api\/([^/]+)/i);
  if (!match) return 'sistema';
  const seg = match[1].toLowerCase();
  if (seg in SEGMENT_TO_MODULE) {
    return SEGMENT_TO_MODULE[seg];
  }
  if (isAuditModule(seg)) {
    return seg;
  }
  return 'sistema';
}

function buildOutcomeSummary(
  baseSummary: string,
  outcome: AuditOutcome,
  statusCode: number,
  resourceLabel: string | null,
  hasExplicitSummary: boolean
): string {
  if (hasExplicitSummary) {
    return clampText(baseSummary, MAX_SUMMARY_LENGTH);
  }
  const withLabel =
    resourceLabel && !baseSummary.includes(resourceLabel)
      ? `${baseSummary} (${resourceLabel})`
      : baseSummary;
  if (outcome === 'denied' && !/negad|bloquead|recusad|limite/i.test(withLabel)) {
    return clampText(`Acesso negado (${statusCode}): ${withLabel}`, MAX_SUMMARY_LENGTH);
  }
  if (outcome === 'error' && !/falh|erro|recusad/i.test(withLabel)) {
    return clampText(`Falha (${statusCode}): ${withLabel}`, MAX_SUMMARY_LENGTH);
  }
  return clampText(withLabel, MAX_SUMMARY_LENGTH);
}

const CATALOG_RULES: readonly CatalogRule[] = [
  // ==========================================
  // 1. Auth
  // ==========================================
  {
    methods: ['POST'],
    match: (p, ctx) =>
      p === '/api/auth/login'
        ? {
            module: 'auth',
            action: ctx.is2xx ? 'auth.login' : 'auth.login_failed',
            resourceType: 'session',
            resourceId: null,
            summary: ctx.is2xx
              ? 'Login realizado com sucesso'
              : 'Tentativa de login recusada',
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/auth/logout'
        ? {
            module: 'auth',
            action: 'auth.logout',
            resourceType: 'session',
            resourceId: null,
            summary: 'Encerrou a sessão (logout)',
          }
        : null,
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) =>
      p === '/api/auth/password'
        ? {
            module: 'auth',
            action: 'auth.password_change',
            resourceType: 'user',
            resourceId: null,
            summary: 'Alterou a própria senha de acesso',
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/auth/me'
        ? {
            module: 'auth',
            action: 'auth.session_check',
            resourceType: 'session',
            resourceId: null,
            summary: 'Verificação de sessão',
            recordOnGet: false,
          }
        : null,
  },

  // ==========================================
  // 2. Auditoria (/api/audit*)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/audit/export'
        ? {
            module: 'audit',
            action: 'audit.export',
            resourceType: 'audit_export',
            resourceId: null,
            summary: 'Exportou registros do Log Centralizado de Auditoria',
            recordOnGet: true,
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/audit/meta'
        ? {
            module: 'audit',
            action: 'audit.meta',
            resourceType: 'audit',
            resourceId: null,
            summary: 'Consultou metadados de auditoria',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/audit' || p.startsWith('/api/audit/')
        ? {
            module: 'audit',
            action: 'audit.list',
            resourceType: 'audit',
            resourceId: null,
            summary: 'Consultou o Log Centralizado de Auditoria',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['POST', 'PUT', 'PATCH', 'DELETE'],
    match: (p, ctx) => {
      if (p !== '/api/audit' && !p.startsWith('/api/audit/')) return null;
      const isDenied = ctx.statusCode === 401 || ctx.statusCode === 403;
      const itemMatch = p.match(/^\/api\/audit\/([^/]+)$/);
      return {
        module: 'audit',
        action: isDenied ? 'audit.access_denied' : 'audit.mutation_blocked',
        resourceType: 'audit',
        resourceId: itemMatch ? safeDecodeSegment(itemMatch[1]) : null,
        summary: isDenied
          ? `Acesso negado ao tentar ${ctx.method} em ${p}`
          : `Tentativa de alteração bloqueada no Log de Auditoria (${ctx.method} ${p})`,
      };
    },
  },

  // ==========================================
  // 3. Usuários (/api/users*)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/users'
        ? {
            module: 'users',
            action: 'users.list',
            resourceType: 'user',
            resourceId: null,
            summary: 'Listou usuários',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/users'
        ? {
            module: 'users',
            action: 'users.create',
            resourceType: 'user',
            resourceId: null,
            summary: 'Criou conta de usuário',
          }
        : null,
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/users\/([^/]+)$/);
      return m
        ? {
            module: 'users',
            action: 'users.update',
            resourceType: 'user',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Atualizou conta de usuário',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/users\/([^/]+)$/);
      return m
        ? {
            module: 'users',
            action: 'users.delete',
            resourceType: 'user',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu conta de usuário',
          }
        : null;
    },
  },

  // ==========================================
  // 4. Relatórios e Rascunhos (/api/reports*, /api/drafts)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/reports'
        ? {
            module: 'reports',
            action: 'reports.list',
            resourceType: 'report',
            resourceId: null,
            summary: 'Listou relatórios',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p, ctx) =>
      p === '/api/reports/autosave'
        ? {
            module: 'reports',
            action:
              ctx.autosaveExisted === true
                ? 'reports.autosave_update'
                : 'reports.autosave_create',
            resourceType: 'report',
            resourceId: null,
            summary:
              ctx.autosaveExisted === true
                ? 'Atualizou relatório via salvamento automático'
                : 'Criou relatório via salvamento automático',
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p, ctx) =>
      p === '/api/reports'
        ? {
            module: 'reports',
            action: ctx.autosaveExisted === true ? 'reports.update' : 'reports.create',
            resourceType: 'report',
            resourceId: null,
            summary:
              ctx.autosaveExisted === true ? 'Atualizou relatório' : 'Salvou novo relatório',
          }
        : null,
  },
  {
    methods: ['DELETE'],
    match: (p) =>
      p === '/api/reports'
        ? {
            module: 'reports',
            action: 'reports.clear_all',
            resourceType: 'report',
            resourceId: null,
            summary: 'Limpou todo o histórico de relatórios',
          }
        : null,
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/reports\/([^/]+)$/);
      return m
        ? {
            module: 'reports',
            action: 'reports.rename',
            resourceType: 'report',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Renomeou relatório',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/reports\/([^/]+)$/);
      return m
        ? {
            module: 'reports',
            action: 'reports.delete',
            resourceType: 'report',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu relatório do histórico',
          }
        : null;
    },
  },
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/drafts'
        ? {
            module: 'reports',
            action: 'reports.draft_read',
            resourceType: 'draft',
            resourceId: null,
            summary: 'Carregou rascunhos do gerador',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['PUT'],
    match: (p) =>
      p === '/api/drafts'
        ? {
            module: 'reports',
            action: 'reports.draft_save',
            resourceType: 'draft',
            resourceId: null,
            summary: 'Salvou rascunho do gerador',
          }
        : null,
  },

  // ==========================================
  // 5. Anotações (/api/notes*)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/notes/unread-count'
        ? {
            module: 'notes',
            action: 'notes.unread_count',
            resourceType: 'note',
            resourceId: null,
            summary: 'Consultou contador de anotações não lidas',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/notes'
        ? {
            module: 'notes',
            action: 'notes.list',
            resourceType: 'note',
            resourceId: null,
            summary: 'Listou anotações',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/notes'
        ? {
            module: 'notes',
            action: 'notes.create',
            resourceType: 'note',
            resourceId: null,
            summary: 'Criou anotação',
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) => {
      const m = p.match(/^\/api\/notes\/([^/]+)\/comments$/);
      return m
        ? {
            module: 'notes',
            action: 'notes.comment_create',
            resourceType: 'note_comment',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Adicionou comentário em anotação',
          }
        : null;
    },
  },
  {
    methods: ['GET'],
    match: (p) => {
      const m = p.match(/^\/api\/notes\/([^/]+)\/comments$/);
      return m
        ? {
            module: 'notes',
            action: 'notes.comments_list',
            resourceType: 'note',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Listou comentários da anotação',
            recordOnGet: false,
          }
        : null;
    },
  },
  {
    methods: ['POST'],
    match: (p) => {
      const m = p.match(/^\/api\/notes\/([^/]+)\/read$/);
      return m
        ? {
            module: 'notes',
            action: 'notes.mark_read',
            resourceType: 'note',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Marcou anotação como lida',
          }
        : null;
    },
  },
  {
    methods: ['GET'],
    match: (p) => {
      const m = p.match(/^\/api\/notes\/([^/]+)$/);
      return m
        ? {
            module: 'notes',
            action: 'notes.read',
            resourceType: 'note',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Consultou anotação',
            recordOnGet: false,
          }
        : null;
    },
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/notes\/([^/]+)$/);
      return m
        ? {
            module: 'notes',
            action: 'notes.update',
            resourceType: 'note',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Atualizou anotação',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/notes\/([^/]+)$/);
      return m
        ? {
            module: 'notes',
            action: 'notes.delete',
            resourceType: 'note',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu anotação',
          }
        : null;
    },
  },

  // ==========================================
  // 6. Arquivos e Pastas (/api/files*)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/files/items'
        ? {
            module: 'files',
            action: 'files.list',
            resourceType: 'file',
            resourceId: null,
            summary: 'Listou arquivos e pastas',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/files/folders'
        ? {
            module: 'files',
            action: 'files.folder_create',
            resourceType: 'folder',
            resourceId: null,
            summary: 'Criou pasta compartilhada',
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) => {
      const m = p.match(/^\/api\/files\/folders\/([^/]+)\/stats$/);
      return m
        ? {
            module: 'files',
            action: 'files.folder_stats',
            resourceType: 'folder',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Consultou estatísticas da pasta',
            recordOnGet: false,
          }
        : null;
    },
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/files\/folders\/([^/]+)\/note$/);
      return m
        ? {
            module: 'files',
            action: 'files.folder_note_update',
            resourceType: 'folder',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Atualizou observação da pasta',
          }
        : null;
    },
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/files\/folders\/([^/]+)$/);
      return m
        ? {
            module: 'files',
            action: 'files.folder_rename',
            resourceType: 'folder',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Renomeou pasta compartilhada',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/files\/folders\/([^/]+)$/);
      return m
        ? {
            module: 'files',
            action: 'files.folder_delete',
            resourceType: 'folder',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu pasta compartilhada',
          }
        : null;
    },
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/files/upload'
        ? {
            module: 'files',
            action: 'files.upload',
            resourceType: 'file',
            resourceId: null,
            summary: 'Enviou arquivo compartilhado',
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) => {
      const m = p.match(/^\/api\/files\/([^/]+)\/download$/);
      return m
        ? {
            module: 'files',
            action: 'files.download',
            resourceType: 'file',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Baixou arquivo compartilhado',
            recordOnGet: true,
          }
        : null;
    },
  },
  {
    methods: ['GET'],
    match: (p) => {
      const m = p.match(/^\/api\/files\/([^/]+)\/view$/);
      return m
        ? {
            module: 'files',
            action: 'files.view',
            resourceType: 'file',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Visualizou arquivo compartilhado',
            recordOnGet: true,
          }
        : null;
    },
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/files\/([^/]+)\/note$/);
      return m
        ? {
            module: 'files',
            action: 'files.note_update',
            resourceType: 'file',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Atualizou observação do arquivo',
          }
        : null;
    },
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/files\/([^/]+)$/);
      return m
        ? {
            module: 'files',
            action: 'files.rename',
            resourceType: 'file',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Renomeou arquivo compartilhado',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/files\/([^/]+)$/);
      return m
        ? {
            module: 'files',
            action: 'files.delete',
            resourceType: 'file',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu arquivo compartilhado',
          }
        : null;
    },
  },

  // ==========================================
  // 7. Tarefas (/api/tasks*)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/tasks/pending-count'
        ? {
            module: 'tasks',
            action: 'tasks.pending_count',
            resourceType: 'task',
            resourceId: null,
            summary: 'Consultou contador de tarefas pendentes',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/tasks'
        ? {
            module: 'tasks',
            action: 'tasks.list',
            resourceType: 'task',
            resourceId: null,
            summary: 'Listou tarefas atribuídas',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/tasks'
        ? {
            module: 'tasks',
            action: 'tasks.create_attempt',
            resourceType: 'task',
            resourceId: null,
            summary: 'Tentou criar tarefa diretamente em /api/tasks',
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) => {
      const m = p.match(/^\/api\/tasks\/([^/]+)$/);
      return m
        ? {
            module: 'tasks',
            action: 'tasks.read',
            resourceType: 'task',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Consultou tarefa atribuída',
            recordOnGet: false,
          }
        : null;
    },
  },
  {
    methods: ['PATCH', 'PUT'],
    match: (p) => {
      const m = p.match(/^\/api\/tasks\/([^/]+)$/);
      return m
        ? {
            module: 'tasks',
            action: 'tasks.update',
            resourceType: 'task',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Atualizou tarefa atribuída',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/tasks\/([^/]+)$/);
      return m
        ? {
            module: 'tasks',
            action: 'tasks.delete',
            resourceType: 'task',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu tarefa atribuída',
          }
        : null;
    },
  },

  // ==========================================
  // 8. Hub de Gestão (/api/gestao*)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/gestao' || p.startsWith('/api/gestao/')
        ? {
            module: 'gestao',
            action: 'gestao.read',
            resourceType: 'gestao',
            resourceId: null,
            summary: 'Consultou Hub de Gestão',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/gestao/demands'
        ? {
            module: 'gestao',
            action: 'gestao.demand_create',
            resourceType: 'demand',
            resourceId: null,
            summary: 'Criou demanda na Gestão',
          }
        : null,
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/demands\/([^/]+)\/kanban$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.demand_kanban_move',
            resourceType: 'demand',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Moveu demanda no Kanban',
          }
        : null;
    },
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/demands\/([^/]+)$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.demand_update',
            resourceType: 'demand',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Atualizou demanda na Gestão',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/demands\/([^/]+)$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.demand_delete',
            resourceType: 'demand',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu demanda na Gestão',
          }
        : null;
    },
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/gestao/kanban/boards'
        ? {
            module: 'gestao',
            action: 'gestao.board_create',
            resourceType: 'kanban_board',
            resourceId: null,
            summary: 'Criou quadro Kanban',
          }
        : null,
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/kanban\/boards\/([^/]+)\/columns\/reorder$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.column_reorder',
            resourceType: 'kanban_board',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Reordenou colunas do Kanban',
          }
        : null;
    },
  },
  {
    methods: ['POST'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/kanban\/boards\/([^/]+)\/columns$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.column_create',
            resourceType: 'kanban_column',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Criou coluna no Kanban',
          }
        : null;
    },
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/kanban\/boards\/([^/]+)\/columns\/([^/]+)$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.column_update',
            resourceType: 'kanban_column',
            resourceId: safeDecodeSegment(m[2]),
            summary: 'Atualizou coluna do Kanban',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/kanban\/boards\/([^/]+)\/columns\/([^/]+)$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.column_delete',
            resourceType: 'kanban_column',
            resourceId: safeDecodeSegment(m[2]),
            summary: 'Excluiu coluna do Kanban',
          }
        : null;
    },
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/kanban\/boards\/([^/]+)$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.board_update',
            resourceType: 'kanban_board',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Atualizou quadro Kanban',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/kanban\/boards\/([^/]+)$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.board_delete',
            resourceType: 'kanban_board',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu quadro Kanban',
          }
        : null;
    },
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/gestao/pops'
        ? {
            module: 'gestao',
            action: 'gestao.pop_create',
            resourceType: 'pop',
            resourceId: null,
            summary: 'Criou POP na Gestão',
          }
        : null,
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/pops\/([^/]+)$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.pop_update',
            resourceType: 'pop',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Atualizou POP na Gestão',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/pops\/([^/]+)$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.pop_delete',
            resourceType: 'pop',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu POP na Gestão',
          }
        : null;
    },
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/gestao/schedule'
        ? {
            module: 'gestao',
            action: 'gestao.schedule_create',
            resourceType: 'schedule_item',
            resourceId: null,
            summary: 'Criou atividade no cronograma',
          }
        : null,
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/schedule\/([^/]+)$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.schedule_update',
            resourceType: 'schedule_item',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Atualizou atividade do cronograma',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/schedule\/([^/]+)$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.schedule_delete',
            resourceType: 'schedule_item',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu atividade do cronograma',
          }
        : null;
    },
  },
  {
    methods: ['PUT', 'POST'],
    match: (p) =>
      p === '/api/gestao/daily-reports'
        ? {
            module: 'gestao',
            action: 'gestao.daily_report_upsert',
            resourceType: 'daily_report',
            resourceId: null,
            summary: 'Salvou registro no diário de gestão',
          }
        : null,
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/gestao\/daily-reports\/([^/]+)$/);
      return m
        ? {
            module: 'gestao',
            action: 'gestao.daily_report_delete',
            resourceType: 'daily_report',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu registro do diário de gestão',
          }
        : null;
    },
  },

  // ==========================================
  // 9. Vínculos de Recursos (/api/resource-links*)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) => {
      const m = p.match(/^\/api\/resource-links\/([^/]+)\/file\/(view|download)$/);
      if (m) {
        const isDownload = m[2] === 'download';
        return {
          module: 'resource_links',
          action: isDownload ? 'resource_links.file_download' : 'resource_links.file_view',
          resourceType: 'resource_link',
          resourceId: safeDecodeSegment(m[1]),
          summary: isDownload
            ? 'Baixou arquivo vinculado'
            : 'Visualizou arquivo vinculado',
          recordOnGet: true,
        };
      }
      // Alias defensivo /api/resource-links/file/...
      if (p.startsWith('/api/resource-links/file/')) {
        const isView = p.endsWith('/view');
        return {
          module: 'resource_links',
          action: isView ? 'resource_links.file_view' : 'resource_links.file_download',
          resourceType: 'resource_link',
          resourceId: null,
          summary: isView ? 'Visualizou arquivo vinculado' : 'Baixou arquivo vinculado',
          recordOnGet: true,
        };
      }
      return null;
    },
  },
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/resource-links' || p.startsWith('/api/resource-links/')
        ? {
            module: 'resource_links',
            action: 'resource_links.read',
            resourceType: 'resource_link',
            resourceId: null,
            summary: 'Consultou vínculos de recursos',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/resource-links'
        ? {
            module: 'resource_links',
            action: 'resource_links.create',
            resourceType: 'resource_link',
            resourceId: null,
            summary: 'Criou vínculo de recurso',
          }
        : null,
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/resource-links\/([^/]+)$/);
      return m
        ? {
            module: 'resource_links',
            action: 'resource_links.delete',
            resourceType: 'resource_link',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Removeu vínculo de recurso',
          }
        : null;
    },
  },

  // ==========================================
  // 10. Compartilhamento (/api/share-links* e /api/share/[REDACTED]*)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/share-links'
        ? {
            module: 'share',
            action: 'share.links_list',
            resourceType: 'share_link',
            resourceId: null,
            summary: 'Listou links de compartilhamento',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/share-links'
        ? {
            module: 'share',
            action: 'share.link_create',
            resourceType: 'share_link',
            resourceId: null,
            summary: 'Criou link de compartilhamento',
          }
        : null,
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/share-links\/([^/]+)$/);
      return m
        ? {
            module: 'share',
            action: 'share.link_revoke',
            resourceType: 'share_link',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Revogou link de compartilhamento',
          }
        : null;
    },
  },
  {
    methods: ['POST'],
    match: (p, ctx) =>
      p === '/api/share/[REDACTED]/unlock'
        ? {
            module: 'share',
            action: ctx.is2xx ? 'share.unlock' : 'share.unlock_failed',
            resourceType: 'share_link',
            resourceId: null,
            summary: ctx.is2xx
              ? 'Desbloqueou link compartilhado'
              : 'Falha ao desbloquear link compartilhado',
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) => {
      if (p === '/api/share/[REDACTED]/download' || p === '/api/share/[REDACTED]/file/download') {
        return {
          module: 'share',
          action: 'share.download',
          resourceType: 'share_link',
          resourceId: null,
          summary: 'Baixou conteúdo via link compartilhado',
          recordOnGet: true,
        };
      }
      if (p === '/api/share/[REDACTED]/view' || p === '/api/share/[REDACTED]/file/view') {
        return {
          module: 'share',
          action: 'share.view',
          resourceType: 'share_link',
          resourceId: null,
          summary: 'Visualizou conteúdo via link compartilhado',
          recordOnGet: true,
        };
      }
      if (p === '/api/share/[REDACTED]/file') {
        return {
          module: 'share',
          action: 'share.download',
          resourceType: 'share_link',
          resourceId: null,
          summary: 'Acessou arquivo via link compartilhado',
          recordOnGet: true,
        };
      }
      if (p === '/api/share/[REDACTED]/folder') {
        return {
          module: 'share',
          action: 'share.folder_view',
          resourceType: 'share_link',
          resourceId: null,
          summary: 'Visualizou pasta via link compartilhado',
          recordOnGet: true,
        };
      }
      if (p === '/api/share/[REDACTED]') {
        return {
          module: 'share',
          action: 'share.meta',
          resourceType: 'share_link',
          resourceId: null,
          summary: 'Consultou metadados de link compartilhado',
          recordOnGet: false,
        };
      }
      return null;
    },
  },

  // ==========================================
  // 11. Bases Consolidadas (/api/bases*)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/bases'
        ? {
            module: 'bases',
            action: 'bases.list',
            resourceType: 'base',
            resourceId: null,
            summary: 'Listou bases consolidadas',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/bases'
        ? {
            module: 'bases',
            action: 'bases.create',
            resourceType: 'base',
            resourceId: null,
            summary: 'Salvou base CSV consolidada',
          }
        : null,
  },
  {
    methods: ['PUT'],
    match: (p) =>
      p === '/api/bases/recent-names'
        ? {
            module: 'bases',
            action: 'bases.recent_names_update',
            resourceType: 'base_preferences',
            resourceId: null,
            summary: 'Atualizou nomes recentes de bases',
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) => {
      const m = p.match(/^\/api\/bases\/([^/]+)\/download$/);
      return m
        ? {
            module: 'bases',
            action: 'bases.download',
            resourceType: 'base',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Baixou base CSV consolidada',
            recordOnGet: true,
          }
        : null;
    },
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) => {
      const m = p.match(/^\/api\/bases\/([^/]+)$/);
      return m
        ? {
            module: 'bases',
            action: 'bases.rename',
            resourceType: 'base',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Renomeou base consolidada',
          }
        : null;
    },
  },
  {
    methods: ['DELETE'],
    match: (p) => {
      const m = p.match(/^\/api\/bases\/([^/]+)$/);
      return m
        ? {
            module: 'bases',
            action: 'bases.delete',
            resourceType: 'base',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Excluiu base consolidada',
          }
        : null;
    },
  },

  // ==========================================
  // 12. Crachás (/api/crachas/*, /api/badges/*)
  // ==========================================
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/crachas/save' || p === '/api/badges/save'
        ? {
            module: 'crachas',
            action: 'crachas.save',
            resourceType: 'cracha',
            resourceId: null,
            summary: 'Gerou e salvou crachá',
          }
        : null,
  },

  // ==========================================
  // 13. Escala de Bases (/api/escala)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/escala'
        ? {
            module: 'escala',
            action: 'escala.read',
            resourceType: 'escala',
            resourceId: null,
            summary: 'Consultou Escala de Bases',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['PUT', 'POST', 'PATCH'],
    match: (p) =>
      p === '/api/escala'
        ? {
            module: 'escala',
            action: 'escala.update',
            resourceType: 'escala',
            resourceId: null,
            summary: 'Atualizou Escala de Bases',
          }
        : null,
  },

  // ==========================================
  // 14. Ranking (/api/ranking/*)
  // ==========================================
  {
    methods: ['PUT', 'PATCH'],
    match: (p) =>
      p === '/api/ranking/config'
        ? {
            module: 'ranking',
            action: 'ranking.config_update',
            resourceType: 'ranking_config',
            resourceId: null,
            summary: 'Atualizou configurações do Ranking',
          }
        : null,
  },
  {
    methods: ['PUT', 'PATCH'],
    match: (p) =>
      p === '/api/ranking/historico'
        ? {
            module: 'ranking',
            action: 'ranking.history_update',
            resourceType: 'ranking_history',
            resourceId: null,
            summary: 'Atualizou histórico do Ranking',
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/ranking/comentarios'
        ? {
            module: 'ranking',
            action: 'ranking.comments_generate',
            resourceType: 'ranking',
            resourceId: null,
            summary: 'Gerou comentários com IA para o Ranking',
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) =>
      p.startsWith('/api/ranking/')
        ? {
            module: 'ranking',
            action: 'ranking.read',
            resourceType: 'ranking',
            resourceId: null,
            summary: 'Consultou dados do Ranking',
            recordOnGet: false,
          }
        : null,
  },

  // ==========================================
  // 15. Discadora / URA / Argus (/api/relatorio-ura, /api/argus)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/relatorio-ura'
        ? {
            module: 'discadora',
            action: 'discadora.ura_read',
            resourceType: 'relatorio_ura',
            resourceId: null,
            summary: 'Consultou Produtividade da Discadora (URA)',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['PUT', 'POST', 'PATCH'],
    match: (p) =>
      p === '/api/relatorio-ura'
        ? {
            module: 'discadora',
            action: 'discadora.ura_update',
            resourceType: 'relatorio_ura',
            resourceId: null,
            summary: 'Atualizou dados da Produtividade da Discadora (URA)',
          }
        : null,
  },
  {
    methods: ['POST', 'PUT', 'PATCH', 'DELETE'],
    match: (p) =>
      p === '/api/argus'
        ? {
            module: 'discadora',
            action: 'discadora.argus_query',
            resourceType: 'argus',
            resourceId: null,
            summary: 'Consultou API Argus da Discadora',
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/argus'
        ? {
            module: 'discadora',
            action: 'discadora.argus_query',
            resourceType: 'argus',
            resourceId: null,
            summary: 'Acessou rota da API Argus',
            recordOnGet: false,
          }
        : null,
  },

  // ==========================================
  // 16. WhatsApp (/api/whatsapp)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/whatsapp'
        ? {
            module: 'whatsapp',
            action: 'whatsapp.map_read',
            resourceType: 'whatsapp_map',
            resourceId: null,
            summary: 'Consultou mapa do Controle de WhatsApps',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['PUT', 'POST', 'PATCH'],
    match: (p) =>
      p === '/api/whatsapp'
        ? {
            module: 'whatsapp',
            action: 'whatsapp.map_update',
            resourceType: 'whatsapp_map',
            resourceId: null,
            summary: 'Atualizou mapa do Controle de WhatsApps',
          }
        : null,
  },

  // ==========================================
  // 17. Feriados (/api/feriados)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/feriados'
        ? {
            module: 'feriados',
            action: 'feriados.read',
            resourceType: 'feriados',
            resourceId: null,
            summary: 'Consultou feriados locais',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['PUT', 'POST', 'PATCH'],
    match: (p) =>
      p === '/api/feriados'
        ? {
            module: 'feriados',
            action: 'feriados.update',
            resourceType: 'feriados',
            resourceId: null,
            summary: 'Atualizou calendário de feriados locais',
          }
        : null,
  },

  // ==========================================
  // 18. Novo Colaborador (/api/novo-colaborador/*)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/novo-colaborador/sistemas'
        ? {
            module: 'novo_colaborador',
            action: 'novo_colaborador.catalog_read',
            resourceType: 'novo_colaborador_catalog',
            resourceId: null,
            summary: 'Consultou catálogo de sistemas do Novo Colaborador',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['PUT', 'POST', 'PATCH'],
    match: (p) =>
      p === '/api/novo-colaborador/sistemas'
        ? {
            module: 'novo_colaborador',
            action: 'novo_colaborador.catalog_update',
            resourceType: 'novo_colaborador_catalog',
            resourceId: null,
            summary: 'Atualizou catálogo de sistemas do Novo Colaborador',
          }
        : null,
  },

  // ==========================================
  // 19. Gerador de Senhas (/api/senhas/*)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/senhas/funcionarios'
        ? {
            module: 'senhas',
            action: 'senhas.view_list',
            resourceType: 'senhas_funcionario',
            resourceId: null,
            summary: 'Consultou lista de fichas do Gerador de Senhas',
            recordOnGet: true,
          }
        : null,
  },
  {
    methods: ['PUT'],
    match: (p) =>
      p === '/api/senhas/equipes'
        ? {
            module: 'senhas',
            action: 'senhas.teams_update',
            resourceType: 'senhas_equipe',
            resourceId: null,
            summary: 'Atualizou equipes do Gerador de Senhas',
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/senhas/funcionarios'
        ? {
            module: 'senhas',
            action: 'senhas.employee_create',
            resourceType: 'senhas_funcionario',
            resourceId: null,
            summary: 'Cadastrou funcionário e gerou senhas',
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) => {
      const m = p.match(/^\/api\/senhas\/funcionarios\/([^/]+)\/([^/]+)\/(gerar|status)$/);
      if (!m) return null;
      const isRegenerate = m[3] === 'gerar';
      return {
        module: 'senhas',
        action: isRegenerate ? 'senhas.password_regenerate' : 'senhas.status_update',
        resourceType: 'senhas_funcionario',
        resourceId: safeDecodeSegment(m[1]),
        summary: isRegenerate
          ? `Gerou nova senha (${m[2]})`
          : `Atualizou status de alteração de senha (${m[2]})`,
      };
    },
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/senhas/modelo/gerou'
        ? {
            module: 'senhas',
            action: 'senhas.template_generate',
            resourceType: 'senhas',
            resourceId: null,
            summary: 'Gerou senha no modelo Novo Colaborador',
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/senhas/copias'
        ? {
            module: 'senhas',
            action: 'senhas.password_copy',
            resourceType: 'senhas',
            resourceId: null,
            summary: 'Copiou credenciais no Gerador de Senhas',
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/senhas/encerrar-lote'
        ? {
            module: 'senhas',
            action: 'senhas.close_batch',
            resourceType: 'senhas',
            resourceId: null,
            summary: 'Encerrou lote de senhas concluídas',
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) =>
      p.startsWith('/api/senhas/')
        ? {
            module: 'senhas',
            action: 'senhas.read',
            resourceType: 'senhas',
            resourceId: null,
            summary: 'Consultou módulo de Senhas',
            recordOnGet: false,
          }
        : null,
  },

  // ==========================================
  // 20. Integrações (/api/integracoes/*)
  // ==========================================
  {
    methods: ['POST'],
    match: (p) =>
      p === '/api/integracoes/bencalls/eventos'
        ? {
            module: 'integracoes',
            action: 'integracoes.bencalls_webhook',
            resourceType: 'bencalls_event',
            resourceId: null,
            summary: 'Recebeu evento de webhook da integração BenCalls',
          }
        : null,
  },
  {
    methods: ['POST'],
    match: (p) => {
      const m = p.match(/^\/api\/integracoes\/bencalls\/chamados\/([^/]+)\/dispensar$/);
      return m
        ? {
            module: 'integracoes',
            action: 'integracoes.bencalls_dismiss',
            resourceType: 'bencalls_ticket',
            resourceId: safeDecodeSegment(m[1]),
            summary: 'Dispensou chamado da integração BenCalls',
          }
        : null;
    },
  },
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/integracoes/bencalls/status'
        ? {
            module: 'integracoes',
            action: 'integracoes.bencalls_status',
            resourceType: 'bencalls',
            resourceId: null,
            summary: 'Consultou status da integração BenCalls',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) =>
      p.startsWith('/api/integracoes/')
        ? {
            module: 'integracoes',
            action: 'integracoes.read',
            resourceType: 'integracoes',
            resourceId: null,
            summary: 'Consultou integrações',
            recordOnGet: false,
          }
        : null,
  },

  // ==========================================
  // 21. Sistema (/api/health, /api/dashboard/summary)
  // ==========================================
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/health'
        ? {
            module: 'sistema',
            action: 'sistema.health',
            resourceType: null,
            resourceId: null,
            summary: 'Verificação de integridade do servidor',
            recordOnGet: false,
          }
        : null,
  },
  {
    methods: ['GET'],
    match: (p) =>
      p === '/api/dashboard/summary'
        ? {
            module: 'sistema',
            action: 'sistema.dashboard_view',
            resourceType: 'dashboard',
            resourceId: null,
            summary: 'Consultou resumo do dashboard',
            recordOnGet: false,
          }
        : null,
  },
];

function extractFallbackResourceId(cleanPath: string): string | null {
  const parts = cleanPath.split('/').filter(Boolean);
  // /api/<module>/<id>
  if (parts.length >= 3 && parts[0] === 'api') {
    return safeDecodeSegment(parts[2]);
  }
  return null;
}

/**
 * Classifica uma requisição HTTP de API para o Log Centralizado de Auditoria.
 * Aplica regras de exclusão de ruído, catálogo completo dos 22 módulos e fallback genérico automático.
 */
export function classifyAuditRequest(input: AuditClassificationInput): AuditClassificationResult {
  const method = String(input.method || 'GET').toUpperCase().trim() || 'GET';
  const cleanPath = sanitizeAuditPath(input.path);
  const statusCode = Number.isFinite(input.statusCode) ? Math.trunc(input.statusCode) : 0;
  const is2xx = statusCode >= 200 && statusCode < 300;
  const isMutation = MUTATION_METHODS.has(method);
  const resourceLabel = input.resourceLabelOverride
    ? clampText(input.resourceLabelOverride, MAX_RESOURCE_LABEL_LENGTH)
    : null;
  const hasExplicitSummary = Boolean(input.summaryOverride && input.summaryOverride.trim());

  // 1. Bloqueio explícito por whitelist de IP (sempre registrado, inclusive em /api/health)
  if (input.ipBlocked) {
    return {
      shouldRecord: true,
      module: input.moduleOverride && isAuditModule(input.moduleOverride) ? input.moduleOverride : 'security',
      action: input.actionOverride || 'security.ip_blocked',
      resourceType: input.resourceTypeOverride ?? 'ip_whitelist',
      resourceId: input.resourceIdOverride ?? null,
      resourceLabel,
      summary: clampText(
        input.summaryOverride || `Acesso bloqueado pela whitelist de IP (${method} ${cleanPath})`,
        MAX_SUMMARY_LENGTH
      ),
      outcome: 'denied',
    };
  }

  // 2. Rate limit (HTTP 429) — sempre registrado
  if (statusCode === 429) {
    const inferredResourceType = cleanPath.startsWith('/api/share/') ? 'share_link' : null;
    return {
      shouldRecord: true,
      module: input.moduleOverride && isAuditModule(input.moduleOverride) ? input.moduleOverride : 'security',
      action: input.actionOverride || 'security.rate_limited',
      resourceType: input.resourceTypeOverride ?? inferredResourceType,
      resourceId: input.resourceIdOverride ?? null,
      resourceLabel,
      summary: clampText(
        input.summaryOverride || `Limite de tentativas excedido (${method} ${cleanPath})`,
        MAX_SUMMARY_LENGTH
      ),
      outcome: 'denied',
    };
  }

  // 3. Exclusões explícitas de ruído
  if (method === 'GET' && cleanPath === '/api/health' && is2xx) {
    return {
      shouldRecord: false,
      module: 'sistema',
      action: 'sistema.health',
      resourceType: null,
      resourceId: null,
      resourceLabel: null,
      summary: 'Verificação de integridade do servidor',
      outcome: 'success',
    };
  }

  if (method === 'GET' && cleanPath === '/api/auth/me' && (is2xx || statusCode === 401)) {
    return {
      shouldRecord: false,
      module: 'auth',
      action: 'auth.session_check',
      resourceType: 'session',
      resourceId: null,
      resourceLabel: null,
      summary: 'Verificação de sessão',
      outcome: resolveAuditOutcome(statusCode),
    };
  }

  if ((method === 'GET' || method === 'PUT') && cleanPath === '/api/drafts' && is2xx) {
    return {
      shouldRecord: false,
      module: 'reports',
      action: method === 'PUT' ? 'reports.draft_save' : 'reports.draft_read',
      resourceType: 'draft',
      resourceId: null,
      resourceLabel: null,
      summary: method === 'PUT' ? 'Salvou rascunho do gerador' : 'Carregou rascunhos do gerador',
      outcome: 'success',
    };
  }

  // 4. Lookup no catálogo ordenado
  const normCtx: NormalizedInput = {
    method,
    path: cleanPath,
    statusCode,
    is2xx,
    isMutation,
    autosaveExisted: input.autosaveExisted ?? null,
  };

  let matched: CatalogMatch | null = null;
  for (const rule of CATALOG_RULES) {
    if (!rule.methods.includes(method)) continue;
    const hit = rule.match(cleanPath, normCtx);
    if (hit) {
      matched = hit;
      break;
    }
  }

  const isAuditMutationBlocked =
    (cleanPath === '/api/audit' || cleanPath.startsWith('/api/audit/')) &&
    isMutation &&
    statusCode === 405;
  const outcome = resolveAuditOutcome(statusCode, { isAuditMutationBlocked });

  if (matched) {
    // Caso A: Mutação ou GET explicitamente auditado (downloads, views, senhas/funcionarios, audit/export)
    if (isMutation || matched.recordOnGet) {
      // GET /api/audit/export negado (401/403) vira audit.access_denied
      const isAuditDenied = matched.module === 'audit' && (statusCode === 401 || statusCode === 403);
      const finalModule =
        input.moduleOverride && isAuditModule(input.moduleOverride)
          ? input.moduleOverride
          : matched.module;
      const finalAction =
        input.actionOverride || (isAuditDenied ? 'audit.access_denied' : matched.action);
      const finalResourceType = input.resourceTypeOverride ?? matched.resourceType;
      const finalResourceId = input.resourceIdOverride ?? matched.resourceId;
      const baseSummary =
        input.summaryOverride ||
        (isAuditDenied
          ? `Acesso negado ao Log de Auditoria (${method} ${cleanPath})`
          : matched.summary);

      return {
        shouldRecord: true,
        module: finalModule,
        action: finalAction,
        resourceType: finalResourceType,
        resourceId: finalResourceId,
        resourceLabel,
        summary: buildOutcomeSummary(
          baseSummary,
          outcome,
          statusCode,
          resourceLabel,
          hasExplicitSummary
        ),
        outcome,
      };
    }

    // Caso B: GET comum / polling / listagem — grava somente em 401/403 (ou 5xx em drafts)
    if (statusCode === 401 || statusCode === 403) {
      let finalModule: AuditModule;
      let finalAction: string;
      let baseSummary: string;

      if (matched.module === 'audit') {
        finalModule = 'audit';
        finalAction = 'audit.access_denied';
        baseSummary = `Acesso negado ao Log de Auditoria (${method} ${cleanPath})`;
      } else if (statusCode === 401) {
        finalModule = 'security';
        finalAction = 'security.unauthorized';
        baseSummary = `Requisição não autenticada (${method} ${cleanPath})`;
      } else {
        finalModule = matched.module === 'sistema' ? 'security' : matched.module;
        finalAction =
          finalModule === 'security' ? 'security.forbidden' : `${finalModule}.access_denied`;
        baseSummary = `Acesso negado (${statusCode}) em ${method} ${cleanPath}`;
      }

      if (input.moduleOverride && isAuditModule(input.moduleOverride)) {
        finalModule = input.moduleOverride;
      }
      if (input.actionOverride) {
        finalAction = input.actionOverride;
      }

      return {
        shouldRecord: true,
        module: finalModule,
        action: finalAction,
        resourceType: input.resourceTypeOverride ?? matched.resourceType,
        resourceId: input.resourceIdOverride ?? matched.resourceId,
        resourceLabel,
        summary: clampText(input.summaryOverride || baseSummary, MAX_SUMMARY_LENGTH),
        outcome: 'denied',
      };
    }

    // Erro 5xx em /api/drafts ou /api/auth/me também deve ser auditado
    if (statusCode >= 500 && (cleanPath === '/api/drafts' || cleanPath === '/api/auth/me')) {
      return {
        shouldRecord: true,
        module:
          input.moduleOverride && isAuditModule(input.moduleOverride)
            ? input.moduleOverride
            : matched.module,
        action: input.actionOverride || matched.action,
        resourceType: input.resourceTypeOverride ?? matched.resourceType,
        resourceId: input.resourceIdOverride ?? matched.resourceId,
        resourceLabel,
        summary: buildOutcomeSummary(
          input.summaryOverride || matched.summary,
          'error',
          statusCode,
          resourceLabel,
          hasExplicitSummary
        ),
        outcome: 'error',
      };
    }

    return {
      shouldRecord: false,
      module: matched.module,
      action: matched.action,
      resourceType: matched.resourceType,
      resourceId: matched.resourceId,
      resourceLabel,
      summary: matched.summary,
      outcome,
    };
  }

  // 5. Fallback genérico automático para rotas futuras não catalogadas
  const derivedModule = deriveModuleFromPath(cleanPath);
  const fallbackResourceId =
    cleanPath.startsWith('/api/share/') ? null : extractFallbackResourceId(cleanPath);

  if (isMutation) {
    const finalModule =
      input.moduleOverride && isAuditModule(input.moduleOverride)
        ? input.moduleOverride
        : derivedModule;
    const finalAction = input.actionOverride || `${finalModule}.${method.toLowerCase()}`;
    const baseSummary = input.summaryOverride || `Executou ${method} em ${cleanPath}`;

    return {
      shouldRecord: true,
      module: finalModule,
      action: finalAction,
      resourceType: input.resourceTypeOverride ?? null,
      resourceId: input.resourceIdOverride ?? fallbackResourceId,
      resourceLabel,
      summary: buildOutcomeSummary(
        baseSummary,
        outcome,
        statusCode,
        resourceLabel,
        hasExplicitSummary
      ),
      outcome,
    };
  }

  // Fallback GET/HEAD/OPTIONS: grava apenas eventos de segurança (401/403)
  if (statusCode === 401 || statusCode === 403) {
    let finalModule: AuditModule;
    let finalAction: string;
    if (derivedModule === 'audit') {
      finalModule = 'audit';
      finalAction = 'audit.access_denied';
    } else if (statusCode === 401) {
      finalModule = 'security';
      finalAction = 'security.unauthorized';
    } else if (derivedModule === 'sistema') {
      finalModule = 'security';
      finalAction = 'security.forbidden';
    } else {
      finalModule = derivedModule;
      finalAction = `${derivedModule}.access_denied`;
    }

    if (input.moduleOverride && isAuditModule(input.moduleOverride)) {
      finalModule = input.moduleOverride;
    }
    if (input.actionOverride) {
      finalAction = input.actionOverride;
    }

    return {
      shouldRecord: true,
      module: finalModule,
      action: finalAction,
      resourceType: input.resourceTypeOverride ?? null,
      resourceId: input.resourceIdOverride ?? fallbackResourceId,
      resourceLabel,
      summary: clampText(
        input.summaryOverride ||
          (statusCode === 401
            ? `Requisição não autenticada (${method} ${cleanPath})`
            : `Acesso negado (${statusCode}) em ${method} ${cleanPath}`),
        MAX_SUMMARY_LENGTH
      ),
      outcome: 'denied',
    };
  }

  return {
    shouldRecord: false,
    module: derivedModule,
    action: `${derivedModule}.${method.toLowerCase()}`,
    resourceType: null,
    resourceId: fallbackResourceId,
    resourceLabel,
    summary: `${method} ${cleanPath}`,
    outcome,
  };
}

export type QuarantineAuditEventKind =
  | 'folder_create'
  | 'folder_rename'
  | 'folder_note'
  | 'folder_delete'
  | 'file_upload'
  | 'file_view'
  | 'file_download'
  | 'file_rename'
  | 'file_note'
  | 'file_delete'
  | 'share_link_create'
  | 'share_view'
  | 'share_download'
  | 'resource_link_create'
  | 'resource_link_view'
  | 'resource_link_download';

const QUARANTINE_AUDIT_SUMMARIES: Record<QuarantineAuditEventKind, string> = {
  folder_create: 'Criou pasta de quarentena',
  folder_rename: 'Renomeou pasta de quarentena',
  folder_note: 'Atualizou observação de pasta de quarentena',
  folder_delete: 'Excluiu pasta de quarentena',
  file_upload: 'Enviou arquivo para quarentena',
  file_view: 'Inspecionou arquivo em quarentena',
  file_download: 'Baixou arquivo em quarentena',
  file_rename: 'Renomeou arquivo em quarentena',
  file_note: 'Atualizou observação de arquivo em quarentena',
  file_delete: 'Excluiu arquivo em quarentena',
  share_link_create: 'Criou link externo com senha para item em quarentena',
  share_view: 'Inspecionou arquivo em quarentena via link compartilhado',
  share_download: 'Baixou arquivo em quarentena via link compartilhado',
  resource_link_create: 'Criou vínculo interno para item em quarentena',
  resource_link_view: 'Inspecionou arquivo em quarentena via vínculo interno',
  resource_link_download: 'Baixou arquivo em quarentena via vínculo interno',
};

/**
 * Monta resumo descritivo padronizado para eventos de auditoria envolvendo Quarentena.
 */
export function buildQuarantineAuditSummary(
  kind: QuarantineAuditEventKind,
  label?: string | null
): string {
  const base = QUARANTINE_AUDIT_SUMMARIES[kind];
  const cleanLabel = label ? clampText(label, MAX_RESOURCE_LABEL_LENGTH) : '';
  return clampText(cleanLabel ? `${base} (${cleanLabel})` : base, MAX_SUMMARY_LENGTH);
}

/**
 * Normaliza metadados de quarentena para registro no Log Centralizado de Auditoria.
 */
export function buildQuarantineAuditMetadata(params: {
  isQuarantine?: boolean;
  isQuarantined?: boolean;
  sha256?: string | null;
  originalExtension?: string | null;
  confirmQuarantine?: boolean;
  extra?: Record<string, unknown>;
}): Record<string, unknown> {
  const meta: Record<string, unknown> = { ...(params.extra || {}) };
  if (params.isQuarantine !== undefined) meta.isQuarantine = Boolean(params.isQuarantine);
  if (params.isQuarantined !== undefined) meta.isQuarantined = Boolean(params.isQuarantined);
  if (params.sha256) meta.sha256 = params.sha256;
  if (params.originalExtension) meta.originalExtension = params.originalExtension;
  if (params.confirmQuarantine !== undefined) {
    meta.confirmQuarantine = Boolean(params.confirmQuarantine);
  }
  return meta;
}

