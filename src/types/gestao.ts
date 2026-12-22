import type { ResourceLinkSummary } from './resourceLinks';

export type GestaoUserRole = 'admin' | 'gerente' | 'supervisor' | 'operador';

export type GestaoSubTab = 'demandas' | 'kanban' | 'pops' | 'cronograma' | 'calendario';

export type DemandDifficulty = 'simples' | 'facil' | 'medio' | 'alta' | 'critica';

export type DemandPriority = 'procrastinar' | 'baixa' | 'medio' | 'alta' | 'critica';

export type DemandStatus =
  | 'aberta'
  | 'em_andamento'
  | 'em_revisao'
  | 'bloqueada'
  | 'concluida'
  | 'cancelada';

/** ID do quadro Kanban padrão (seed automático com as 5 colunas legadas). */
export const DEFAULT_KANBAN_BOARD_ID = 'default';

/** IDs das colunas legadas/padrão do Kanban. */
export type DefaultKanbanColumnId = 'backlog' | 'todo' | 'in_progress' | 'review' | 'done';

/**
 * ID de coluna do Kanban. Ampliado para `string` para suportar colunas customizadas,
 * mantendo compatibilidade com os IDs legados (`DefaultKanbanColumnId`).
 */
export type KanbanColumnId = string;

export const KANBAN_COLUMN_COLORS = [
  'slate',
  'blue',
  'amber',
  'purple',
  'emerald',
  'rose',
  'cyan',
  'indigo',
] as const;

export type KanbanColumnColor = (typeof KANBAN_COLUMN_COLORS)[number];

export const KANBAN_COLUMN_COLOR_LABELS: Record<KanbanColumnColor, string> = {
  slate: 'Cinza',
  blue: 'Azul',
  amber: 'Âmbar',
  purple: 'Roxo',
  emerald: 'Verde',
  rose: 'Rosa',
  cyan: 'Ciano',
  indigo: 'Índigo',
};

export type PopStepType =
  | 'inicio'
  | 'acao'
  | 'decisao'
  | 'espera'
  | 'alerta'
  | 'documento'
  | 'subpop'
  | 'fim';

export type PopStatus = 'rascunho' | 'ativo' | 'revisao' | 'arquivado';

export type ScheduleItemStatus =
  | 'pendente'
  | 'em_andamento'
  | 'concluida'
  | 'parcial'
  | 'reagendada'
  | 'cancelada';

export type ActivityQualification = 'excelente' | 'adequada' | 'parcial' | 'nao_atendida';

export type DailyMoodStatus = 'otimo' | 'estavel' | 'atencao' | 'critico';

export const DEMAND_DIFFICULTIES: readonly DemandDifficulty[] = [
  'simples',
  'facil',
  'medio',
  'alta',
  'critica',
] as const;

export const DEMAND_DIFFICULTY_LABELS: Record<DemandDifficulty, string> = {
  simples: 'Simples',
  facil: 'Fácil',
  medio: 'Médio',
  alta: 'Alta',
  critica: 'Crítica',
};

export const DEMAND_DIFFICULTY_WEIGHT: Record<DemandDifficulty, number> = {
  simples: 1,
  facil: 2,
  medio: 3,
  alta: 4,
  critica: 5,
};

export const DEMAND_PRIORITIES: readonly DemandPriority[] = [
  'procrastinar',
  'baixa',
  'medio',
  'alta',
  'critica',
] as const;

export const DEMAND_PRIORITY_LABELS: Record<DemandPriority, string> = {
  procrastinar: 'Procrastinar',
  baixa: 'Baixa',
  medio: 'Médio',
  alta: 'Alta',
  critica: 'Crítica',
};

export const DEMAND_PRIORITY_WEIGHT: Record<DemandPriority, number> = {
  procrastinar: 1,
  baixa: 2,
  medio: 3,
  alta: 4,
  critica: 5,
};

export const DEMAND_STATUSES: readonly DemandStatus[] = [
  'aberta',
  'em_andamento',
  'em_revisao',
  'bloqueada',
  'concluida',
  'cancelada',
] as const;

export const DEMAND_STATUS_LABELS: Record<DemandStatus, string> = {
  aberta: 'Aberta',
  em_andamento: 'Em Andamento',
  em_revisao: 'Em Revisão',
  bloqueada: 'Bloqueada',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
};

export interface DefaultKanbanColumnTemplate {
  id: DefaultKanbanColumnId;
  label: string;
  description: string;
  mappedStatus: DemandStatus;
  color: KanbanColumnColor;
}

/** Template das colunas padrão (usado no seed do quadro padrão e em novos quadros com `useDefaultColumns`). */
export const KANBAN_COLUMNS: readonly DefaultKanbanColumnTemplate[] = [
  { id: 'backlog', label: 'Backlog', description: 'Mapeadas e aguardando priorização', mappedStatus: 'aberta', color: 'slate' },
  { id: 'todo', label: 'A Fazer', description: 'Prontas para iniciar', mappedStatus: 'aberta', color: 'blue' },
  { id: 'in_progress', label: 'Em Andamento', description: 'Em execução ativa', mappedStatus: 'em_andamento', color: 'amber' },
  { id: 'review', label: 'Em Revisão', description: 'Validação e conferência', mappedStatus: 'em_revisao', color: 'purple' },
  { id: 'done', label: 'Concluído', description: 'Finalizadas e entregues', mappedStatus: 'concluida', color: 'emerald' },
] as const;

export const KANBAN_COLUMN_IDS: readonly DefaultKanbanColumnId[] = [
  'backlog',
  'todo',
  'in_progress',
  'review',
  'done',
] as const;

export const POP_STATUSES: readonly PopStatus[] = [
  'rascunho',
  'ativo',
  'revisao',
  'arquivado',
] as const;

export const POP_STATUS_LABELS: Record<PopStatus, string> = {
  rascunho: 'Rascunho',
  ativo: 'Ativo',
  revisao: 'Em Revisão',
  arquivado: 'Arquivado',
};

export const POP_STEP_TYPES: readonly PopStepType[] = [
  'inicio',
  'acao',
  'decisao',
  'espera',
  'alerta',
  'documento',
  'subpop',
  'fim',
] as const;

export const POP_STEP_TYPE_LABELS: Record<PopStepType, string> = {
  inicio: 'Início',
  acao: 'Ação / Processo',
  decisao: 'Decisão',
  espera: 'Espera / Prazo',
  alerta: 'Alerta / Risco',
  documento: 'Documento / Registro',
  subpop: 'Subprocesso (POP)',
  fim: 'Fim',
};

export const SCHEDULE_STATUSES: readonly ScheduleItemStatus[] = [
  'pendente',
  'em_andamento',
  'concluida',
  'parcial',
  'reagendada',
  'cancelada',
] as const;

export const SCHEDULE_STATUS_LABELS: Record<ScheduleItemStatus, string> = {
  pendente: 'Pendente',
  em_andamento: 'Em Andamento',
  concluida: 'Concluída',
  parcial: 'Parcial',
  reagendada: 'Reagendada',
  cancelada: 'Cancelada',
};

export const ACTIVITY_QUALIFICATIONS: readonly ActivityQualification[] = [
  'excelente',
  'adequada',
  'parcial',
  'nao_atendida',
] as const;

export const ACTIVITY_QUALIFICATION_LABELS: Record<ActivityQualification, string> = {
  excelente: 'Excelente',
  adequada: 'Adequada',
  parcial: 'Parcial',
  nao_atendida: 'Não Atendida',
};

export const DAILY_MOOD_STATUSES: readonly DailyMoodStatus[] = [
  'otimo',
  'estavel',
  'atencao',
  'critico',
] as const;

export const DAILY_MOOD_LABELS: Record<DailyMoodStatus, string> = {
  otimo: 'Ótimo',
  estavel: 'Estável',
  atencao: 'Atenção',
  critico: 'Crítico',
};

export interface GestaoTeamUser {
  id: string;
  username: string;
  displayName: string;
  role: GestaoUserRole;
  supervisorId: string | null;
  supervisorName: string | null;
  active: boolean;
}

export interface KanbanChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface GestaoKanbanColumn {
  id: string;
  boardId: string;
  title: string;
  description: string;
  color: KanbanColumnColor | null;
  mappedStatus: DemandStatus;
  orderIndex: number;
  createdAt: string;
  updatedAt: string;
}

export interface GestaoKanbanBoard {
  id: string;
  title: string;
  description: string;
  ownerUserId: string | null;
  ownerName: string | null;
  ownerRole: GestaoUserRole | null;
  isShared: boolean;
  isDefault: boolean;
  orderIndex: number;
  columns: GestaoKanbanColumn[];
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
}

export interface CreateKanbanColumnDraft {
  title: string;
  description?: string;
  color?: KanbanColumnColor | null;
  mappedStatus?: DemandStatus;
}

export interface CreateKanbanBoardInput {
  title: string;
  description?: string;
  isShared?: boolean;
  useDefaultColumns?: boolean;
  columns?: CreateKanbanColumnDraft[];
}

export interface UpdateKanbanBoardInput {
  title?: string;
  description?: string;
  isShared?: boolean;
  orderIndex?: number;
}

export interface DeleteKanbanBoardInput {
  cardAction?: 'unlink' | 'move';
  targetBoardId?: string | null;
}

export interface CreateKanbanColumnInput {
  title: string;
  description?: string;
  color?: KanbanColumnColor | null;
  mappedStatus?: DemandStatus;
  orderIndex?: number;
}

export interface UpdateKanbanColumnInput {
  title?: string;
  description?: string;
  color?: KanbanColumnColor | null;
  mappedStatus?: DemandStatus;
  orderIndex?: number;
}

export interface ReorderKanbanColumnsInput {
  columnIds: string[];
}

export interface DeleteKanbanColumnInput {
  targetColumnId?: string | null;
}

export interface GestaoDemand {
  id: string;
  title: string;
  description: string;
  difficulty: DemandDifficulty;
  priority: DemandPriority;
  status: DemandStatus;
  inKanban: boolean;
  kanbanBoardId: string;
  kanbanColumn: KanbanColumnId;
  kanbanOrder: number;
  checklist: KanbanChecklistItem[];
  tags: string[];
  startDate: string | null; // YYYY-MM-DD
  dueDate: string | null; // YYYY-MM-DD
  completedAt: string | null; // ISO
  ownerUserId: string;
  ownerName: string;
  ownerRole: GestaoUserRole;
  assignedUserId: string | null;
  assignedName: string | null;
  assignedRole: GestaoUserRole | null;
  popId: string | null;
  popCode: string | null;
  popTitle: string | null;
  taskId?: string | null;
  resourceLinks?: ResourceLinkSummary[];
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
}

export interface CreateDemandInput {
  title: string;
  description?: string;
  difficulty?: DemandDifficulty;
  priority?: DemandPriority;
  status?: DemandStatus;
  inKanban?: boolean;
  kanbanBoardId?: string;
  kanbanColumn?: KanbanColumnId;
  checklist?: KanbanChecklistItem[];
  tags?: string[];
  startDate?: string | null;
  dueDate?: string | null;
  assignedUserId?: string | null;
  popId?: string | null;
}

export interface UpdateDemandInput {
  title?: string;
  description?: string;
  difficulty?: DemandDifficulty;
  priority?: DemandPriority;
  status?: DemandStatus;
  inKanban?: boolean;
  kanbanBoardId?: string;
  kanbanColumn?: KanbanColumnId;
  kanbanOrder?: number;
  checklist?: KanbanChecklistItem[];
  tags?: string[];
  startDate?: string | null;
  dueDate?: string | null;
  assignedUserId?: string | null;
  popId?: string | null;
}

export interface UpdateKanbanInput {
  inKanban?: boolean;
  kanbanBoardId?: string;
  kanbanColumn?: KanbanColumnId;
  kanbanOrder?: number;
  checklist?: KanbanChecklistItem[];
}

export interface PopStepPosition {
  x: number;
  y: number;
}

export interface PopStep {
  id: string;
  order: number;
  type: PopStepType;
  title: string;
  description: string;
  responsibleRole: string;
  estimatedMinutes: number | null;
  conditionYesLabel?: string;
  conditionNoLabel?: string;
  nextStepId?: string | null;
  conditionYesStepId?: string | null;
  conditionNoStepId?: string | null;
  subPopId?: string | null;
  position?: PopStepPosition | null;
}

export interface GestaoPop {
  id: string;
  code: string;
  title: string;
  category: string;
  area: string;
  objective: string;
  ownerUserId: string;
  ownerName: string;
  ownerRole: GestaoUserRole;
  version: string;
  status: PopStatus;
  isShared: boolean;
  steps: PopStep[];
  resourceLinks?: ResourceLinkSummary[];
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
}

export interface CreatePopInput {
  code?: string;
  title: string;
  category?: string;
  area?: string;
  objective?: string;
  version?: string;
  status?: PopStatus;
  isShared?: boolean;
  steps?: PopStep[];
}

export interface UpdatePopInput {
  code?: string;
  title?: string;
  category?: string;
  area?: string;
  objective?: string;
  version?: string;
  status?: PopStatus;
  isShared?: boolean;
  steps?: PopStep[];
}

export interface GestaoScheduleItem {
  id: string;
  userId: string;
  userName: string;
  userRole: GestaoUserRole;
  createdByUserId: string | null;
  createdByName: string | null;
  createdByRole: GestaoUserRole | null;
  date: string; // YYYY-MM-DD
  title: string;
  notes: string;
  demandId: string | null;
  demandTitle: string | null;
  priority: DemandPriority;
  difficulty: DemandDifficulty;
  status: ScheduleItemStatus;
  startedAt: string | null; // YYYY-MM-DDTHH:mm or HH:mm
  completedAt: string | null; // YYYY-MM-DDTHH:mm or HH:mm
  qualification: ActivityQualification | null;
  qualificationScore: number | null; // 1..5
  qualificationNotes: string;
  orderIndex: number;
  resourceLinks?: ResourceLinkSummary[];
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
}

export interface CreateScheduleItemInput {
  userId?: string;
  date: string;
  title: string;
  notes?: string;
  demandId?: string | null;
  priority?: DemandPriority;
  difficulty?: DemandDifficulty;
  status?: ScheduleItemStatus;
  startedAt?: string | null;
  completedAt?: string | null;
  qualification?: ActivityQualification | null;
  qualificationScore?: number | null;
  qualificationNotes?: string;
  orderIndex?: number;
}

export interface UpdateScheduleItemInput {
  date?: string;
  title?: string;
  notes?: string;
  demandId?: string | null;
  priority?: DemandPriority;
  difficulty?: DemandDifficulty;
  status?: ScheduleItemStatus;
  startedAt?: string | null;
  completedAt?: string | null;
  qualification?: ActivityQualification | null;
  qualificationScore?: number | null;
  qualificationNotes?: string;
  orderIndex?: number;
}

export interface GestaoDailyReport {
  id: string;
  userId: string;
  userName: string;
  userRole: GestaoUserRole;
  date: string; // YYYY-MM-DD
  summary: string;
  accomplishments: string;
  blockers: string;
  nextSteps: string;
  moodStatus: DailyMoodStatus;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
}

export interface UpsertDailyReportInput {
  userId?: string;
  date: string;
  summary: string;
  accomplishments?: string;
  blockers?: string;
  nextSteps?: string;
  moodStatus?: DailyMoodStatus;
}

export interface GestaoOverviewResponse {
  demands: GestaoDemand[];
  pops: GestaoPop[];
  scheduleItems: GestaoScheduleItem[];
  dailyReports: GestaoDailyReport[];
  teamUsers: GestaoTeamUser[];
  assignableUsers: GestaoTeamUser[];
  kanbanBoards: GestaoKanbanBoard[];
}

export interface GestaoActorLike {
  id: string;
  role: GestaoUserRole;
  supervisorId?: string | null;
}

/**
 * Matriz de delegação de tarefas por hierarquia:
 * - Admin: pode atribuir para todos os usuários ativos (admin, gerente, supervisor, operador)
 * - Gerente: pode atribuir para si mesmo, supervisores e operadores
 * - Supervisor: pode atribuir para si mesmo e seus operadores vinculados (supervisorId === actor.id)
 * - Operador: sem acesso ao Hub de Gestão (não pode delegar ou atribuir demandas)
 */
export function canAssignTaskTo(actor: GestaoActorLike, target: GestaoActorLike & { active?: boolean }): boolean {
  if (target.active === false) return false;
  if (actor.role === 'operador') return false;
  if (actor.id === target.id) return true;

  switch (actor.role) {
    case 'admin':
      return true;
    case 'gerente':
      return target.role === 'supervisor' || target.role === 'operador';
    case 'supervisor':
      return target.role === 'operador' && target.supervisorId === actor.id;
    default:
      return false;
  }
}

export function getAssignableUsers(actor: GestaoActorLike, users: GestaoTeamUser[]): GestaoTeamUser[] {
  return users.filter((u) => canAssignTaskTo(actor, u));
}

export function syncDemandStatusFromKanban(column: KanbanColumnId): DemandStatus {
  switch (column) {
    case 'in_progress':
      return 'em_andamento';
    case 'review':
      return 'em_revisao';
    case 'done':
      return 'concluida';
    case 'backlog':
    case 'todo':
    default:
      return 'aberta';
  }
}

export function syncKanbanColumnFromStatus(
  status: DemandStatus,
  currentColumn: KanbanColumnId = 'todo'
): KanbanColumnId {
  switch (status) {
    case 'concluida':
      return 'done';
    case 'em_andamento':
      return 'in_progress';
    case 'em_revisao':
      return 'review';
    case 'aberta':
      return currentColumn === 'backlog' ? 'backlog' : 'todo';
    case 'bloqueada':
    case 'cancelada':
    default:
      return currentColumn;
  }
}

/** Indica se o ID informado é uma das colunas legadas/padrão do Kanban. */
export function isDefaultKanbanColumnId(columnId: string | null | undefined): columnId is DefaultKanbanColumnId {
  return !!columnId && (KANBAN_COLUMN_IDS as readonly string[]).includes(columnId);
}

/**
 * Resolve a coluna de destino de um quadro a partir do status da demanda:
 * 1. Mantém a coluna atual se ela pertence ao quadro e já mapeia o status;
 * 2. Senão, primeira coluna do quadro com `mappedStatus === status`;
 * 3. Senão, mantém a coluna atual se ela pertence ao quadro (nunca perde o card);
 * 4. Senão, primeira coluna do quadro (ou `'todo'` se o quadro não tiver colunas).
 */
export function resolveKanbanColumnForStatus(
  columns: readonly Pick<GestaoKanbanColumn, 'id' | 'mappedStatus'>[],
  status: DemandStatus,
  currentColumnId?: string
): string {
  const current = currentColumnId ? columns.find((c) => c.id === currentColumnId) : undefined;
  if (current && current.mappedStatus === status) return current.id;
  const firstMatch = columns.find((c) => c.mappedStatus === status);
  if (firstMatch) return firstMatch.id;
  if (current) return current.id;
  return columns[0]?.id ?? 'todo';
}

/**
 * Resolve o status da demanda a partir da coluna do quadro:
 * 1. `mappedStatus` da coluna encontrada;
 * 2. Se for ID legado, `syncDemandStatusFromKanban(columnId)`;
 * 3. Senão, `fallbackStatus ?? 'aberta'`.
 */
export function resolveDemandStatusFromColumn(
  columns: readonly Pick<GestaoKanbanColumn, 'id' | 'mappedStatus'>[],
  columnId: string,
  fallbackStatus?: DemandStatus
): DemandStatus {
  const match = columns.find((c) => c.id === columnId);
  if (match) return match.mappedStatus;
  if (isDefaultKanbanColumnId(columnId)) return syncDemandStatusFromKanban(columnId);
  return fallbackStatus ?? 'aberta';
}

export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string | null | undefined): boolean {
  if (!value || !ISO_DATE_REGEX.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function validateDateRange(startDate?: string | null, dueDate?: string | null): string | null {
  if (startDate && !isValidIsoDate(startDate)) {
    return 'Data de início inválida. Use o formato AAAA-MM-DD.';
  }
  if (dueDate && !isValidIsoDate(dueDate)) {
    return 'Data de término inválida. Use o formato AAAA-MM-DD.';
  }
  if (startDate && dueDate && dueDate < startDate) {
    return 'O prazo de término não pode ser anterior ao prazo de início.';
  }
  return null;
}

function normalizeTimeComparable(value: string, fallbackDate: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{2}:\d{2}$/.test(trimmed)) {
    const [hh, mm] = trimmed.split(':').map(Number);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return `${fallbackDate}T${trimmed}`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const datePart = trimmed.slice(0, 10);
    const timePart = trimmed.slice(11, 16);
    if (!isValidIsoDate(datePart)) return null;
    const [hh, mm] = timePart.split(':').map(Number);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return `${datePart}T${timePart}`;
  }
  return null;
}

export function validateScheduleTimes(
  date: string,
  startedAt?: string | null,
  completedAt?: string | null
): string | null {
  const normStart = startedAt ? normalizeTimeComparable(startedAt, date) : null;
  const normEnd = completedAt ? normalizeTimeComparable(completedAt, date) : null;

  if (startedAt && !normStart) {
    return 'Data/hora de início inválida.';
  }
  if (completedAt && !normEnd) {
    return 'Data/hora de término inválida.';
  }
  if (normStart && normEnd && normEnd < normStart) {
    return 'O horário de término não pode ser anterior ao horário de início.';
  }
  return null;
}
