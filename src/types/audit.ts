/**
 * Contratos compartilhados do Log Centralizado de Auditoria (Backend + Frontend).
 * Compatível com `tsc -b` e `node --experimental-strip-types` (sem enums ou imports externos).
 */

export const AUDIT_MODULES = [
  'auth',
  'users',
  'reports',
  'notes',
  'files',
  'tasks',
  'gestao',
  'resource_links',
  'share',
  'bases',
  'crachas',
  'escala',
  'ranking',
  'discadora',
  'whatsapp',
  'feriados',
  'novo_colaborador',
  'senhas',
  'integracoes',
  'audit',
  'security',
  'sistema',
] as const;

export type AuditModule = (typeof AUDIT_MODULES)[number];

export const AUDIT_MODULE_LABELS: Record<AuditModule, string> = {
  auth: 'Autenticação',
  users: 'Usuários',
  reports: 'Relatórios',
  notes: 'Anotações',
  files: 'Arquivos',
  tasks: 'Tarefas',
  gestao: 'Gestão',
  resource_links: 'Vínculos',
  share: 'Compartilhamento',
  bases: 'Bases',
  crachas: 'Crachás',
  escala: 'Escala',
  ranking: 'Ranking',
  discadora: 'Discadora',
  whatsapp: 'WhatsApp',
  feriados: 'Feriados',
  novo_colaborador: 'Novo Colaborador',
  senhas: 'Senhas',
  integracoes: 'Integrações',
  audit: 'Auditoria',
  security: 'Segurança',
  sistema: 'Sistema',
};

export const AUDIT_OUTCOMES = ['success', 'denied', 'error'] as const;

export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export const AUDIT_OUTCOME_LABELS: Record<AuditOutcome, string> = {
  success: 'Sucesso',
  denied: 'Negado',
  error: 'Erro',
};

export const AUDIT_EXPORT_FORMATS = ['csv', 'xlsx', 'json'] as const;

export type AuditExportFormat = (typeof AUDIT_EXPORT_FORMATS)[number];

export const AUDIT_EXPORT_MAX_ROWS = 10_000;
export const AUDIT_DEFAULT_PAGE_SIZE = 25;
export const AUDIT_MAX_PAGE_SIZE = 100;

export type AuditActorRole =
  | 'admin'
  | 'gerente'
  | 'supervisor'
  | 'operador'
  | 'system'
  | 'anonymous';

export const AUDIT_ACTOR_ROLE_LABELS: Record<AuditActorRole, string> = {
  admin: 'Admin',
  gerente: 'Gerente',
  supervisor: 'Supervisor',
  operador: 'Operador',
  system: 'Sistema',
  anonymous: 'Anônimo',
};

export interface AuditLogEntry {
  id: number;
  createdAt: string;
  actorUserId: string | null;
  actorUsername: string | null;
  actorDisplayName: string | null;
  actorRole: AuditActorRole | null;
  clientIp: string | null;
  userAgent: string | null;
  method: string;
  path: string;
  module: AuditModule;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  resourceLabel: string | null;
  statusCode: number;
  outcome: AuditOutcome;
  summary: string;
  metadata: Record<string, unknown>;
  durationMs: number;
}

export interface AuditQueryFilters {
  page?: number;
  pageSize?: number;
  search?: string;
  module?: AuditModule | '';
  action?: string;
  outcome?: AuditOutcome | '';
  actor?: string;
  method?: string;
  ip?: string;
  from?: string;
  to?: string;
}

export interface AuditSummaryStats {
  totalFiltered: number;
  successCount: number;
  deniedCount: number;
  errorCount: number;
  uniqueActors: number;
  last24hCount: number;
}

export interface AuditListResponse {
  items: AuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  stats: AuditSummaryStats;
}

export interface AuditModuleFacet {
  module: AuditModule;
  label: string;
  count: number;
}

export interface AuditActionFacet {
  action: string;
  module: AuditModule;
  count: number;
}

export interface AuditActorFacet {
  actorKey: string;
  userId: string | null;
  username: string | null;
  displayName: string;
  role: AuditActorRole | null;
  count: number;
}

export interface AuditMetaResponse {
  modules: AuditModuleFacet[];
  actions: AuditActionFacet[];
  actors: AuditActorFacet[];
  totalEvents: number;
  oldestEventAt: string | null;
  newestEventAt: string | null;
}

export interface AuditExportResult {
  format: AuditExportFormat;
  filename: string;
  exportedCount: number;
  totalMatching: number;
  truncated: boolean;
}

const AUDIT_MODULE_SET: ReadonlySet<string> = new Set(AUDIT_MODULES);
const AUDIT_OUTCOME_SET: ReadonlySet<string> = new Set(AUDIT_OUTCOMES);
const AUDIT_EXPORT_FORMAT_SET: ReadonlySet<string> = new Set(AUDIT_EXPORT_FORMATS);

export function isAuditModule(value: unknown): value is AuditModule {
  return typeof value === 'string' && AUDIT_MODULE_SET.has(value);
}

export function isAuditOutcome(value: unknown): value is AuditOutcome {
  return typeof value === 'string' && AUDIT_OUTCOME_SET.has(value);
}

export function isAuditExportFormat(value: unknown): value is AuditExportFormat {
  return typeof value === 'string' && AUDIT_EXPORT_FORMAT_SET.has(value);
}

export function getAuditModuleLabel(module: string): string {
  if (isAuditModule(module)) {
    return AUDIT_MODULE_LABELS[module];
  }
  return module || 'Sistema';
}

export function getAuditOutcomeLabel(outcome: string): string {
  if (isAuditOutcome(outcome)) {
    return AUDIT_OUTCOME_LABELS[outcome];
  }
  return outcome || 'Desconhecido';
}

export function getAuditActorRoleLabel(role: string | null | undefined): string {
  if (!role) return 'Anônimo';
  if (role in AUDIT_ACTOR_ROLE_LABELS) {
    return AUDIT_ACTOR_ROLE_LABELS[role as AuditActorRole];
  }
  return role;
}
