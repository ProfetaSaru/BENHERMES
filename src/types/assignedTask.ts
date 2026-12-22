import type { DemandStatus, KanbanColumnColor } from './gestao';
import type { ResourceLinkSummary } from './resourceLinks';

export type TaskUserRole = 'admin' | 'gerente' | 'supervisor' | 'operador';

export type TaskStatus = 'pendente' | 'em_execucao' | 'completo';

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  pendente: 'Pendente',
  em_execucao: 'Em execução',
  completo: 'Completo',
};

export const VALID_TASK_STATUSES: readonly TaskStatus[] = [
  'pendente',
  'em_execucao',
  'completo',
] as const;

export const TASK_TITLE_MAX_LENGTH = 120;
export const TASK_DESCRIPTION_MAX_LENGTH = 2000;
export const TASK_DURATION_MIN_MINUTES = 1;
export const TASK_DURATION_MAX_MINUTES = 1440;
export const DEFAULT_SYNCED_TASK_DURATION_MINUTES = 30;

export interface TaskUserLike {
  id: string;
  role: TaskUserRole;
  supervisorId?: string | null;
  active?: boolean;
  displayName?: string;
}

export interface AssignedTaskKanbanColumnOption {
  id: string;
  title: string;
  mappedStatus: DemandStatus;
  color: KanbanColumnColor | null;
  orderIndex: number;
}

export interface AssignedTaskKanbanMeta {
  boardId: string;
  boardTitle: string;
  columnId: string;
  columnTitle: string;
  columns: AssignedTaskKanbanColumnOption[];
}

export interface AssignedTask {
  id: string;
  title: string;
  description: string;
  durationMinutes: number;
  status: TaskStatus;
  createdById: string;
  createdByName: string;
  createdByRole: TaskUserRole;
  assigneeId: string;
  assigneeName: string;
  assigneeRole: TaskUserRole;
  assigneeSupervisorId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  demandId?: string | null;
  kanban?: AssignedTaskKanbanMeta | null;
  resourceLinks?: ResourceLinkSummary[];
}

export interface CreateAssignedTaskInput {
  title: string;
  description?: string;
  durationMinutes: number;
  assigneeId: string;
}

export interface UpdateAssignedTaskInput {
  title?: string;
  description?: string;
  durationMinutes?: number;
  assigneeId?: string;
  status?: TaskStatus;
  kanbanColumn?: string;
}

export interface SanitizedTaskPayload {
  title?: string;
  description?: string;
  durationMinutes?: number;
  assigneeId?: string;
  status?: TaskStatus;
  kanbanColumn?: string;
}

export type TaskPayloadValidationResult =
  | { valid: true; sanitized: SanitizedTaskPayload }
  | { valid: false; error: string };

export function isValidTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && (VALID_TASK_STATUSES as readonly string[]).includes(value);
}

/**
 * Define quais perfis têm permissão para criar e atribuir tarefas.
 */
export function canCreateAssignedTasks(role: TaskUserRole): boolean {
  return role === 'admin' || role === 'gerente' || role === 'supervisor';
}

/**
 * Matriz de criação/atribuição de tarefas (fonte única de verdade para backend e frontend):
 * - admin: pode atribuir para qualquer usuário ativo (inclusive auto-atribuição).
 * - gerente: pode atribuir para supervisor e operador ativos (sem auto-atribuição).
 * - supervisor: pode atribuir apenas para operador ativo vinculado a ele (assignee.supervisorId === creator.id).
 * - operador: não pode criar nem atribuir tarefas.
 */
export function canAssignTask(creator: TaskUserLike, assignee: TaskUserLike): boolean {
  if (!creator || !assignee) return false;
  if (!creator.id || !assignee.id) return false;
  if (creator.active === false || assignee.active === false) return false;

  // Auto-atribuição permitida exclusivamente para admin
  if (creator.id === assignee.id) {
    return creator.role === 'admin';
  }

  switch (creator.role) {
    case 'admin':
      return (
        assignee.role === 'admin' ||
        assignee.role === 'gerente' ||
        assignee.role === 'supervisor' ||
        assignee.role === 'operador'
      );
    case 'gerente':
      return assignee.role === 'supervisor' || assignee.role === 'operador';
    case 'supervisor':
      return (
        assignee.role === 'operador' &&
        Boolean(assignee.supervisorId) &&
        assignee.supervisorId === creator.id
      );
    case 'operador':
    default:
      return false;
  }
}

/**
 * Filtra uma lista de usuários mantendo apenas os alvos permitidos para o criador.
 */
export function getAssignableTargets<T extends TaskUserLike>(creator: TaskUserLike, users: T[]): T[] {
  return users.filter((u) => canAssignTask(creator, u));
}

/**
 * Regras de visibilidade de uma tarefa atribuível:
 * - admin: vê todas as tarefas.
 * - gerente: vê tarefas criadas por ele, atribuídas a ele ou atribuídas a supervisores/operadores.
 * - supervisor: vê tarefas atribuídas a ele, atribuídas a operadores atualmente sob sua supervisão,
 *   ou criadas por ele para não-operadores. Caso um operador seja transferido para outro supervisor,
 *   o antigo supervisor perde imediatamente a visibilidade das tarefas daquele operador.
 * - operador: vê estritamente as tarefas atribuídas a ele.
 */
export function canViewAssignedTask(
  viewer: TaskUserLike,
  task: Pick<AssignedTask, 'createdById' | 'assigneeId' | 'assigneeRole' | 'assigneeSupervisorId'>
): boolean {
  if (!viewer || !task || viewer.active === false) return false;

  switch (viewer.role) {
    case 'admin':
      return true;
    case 'gerente':
      return (
        task.createdById === viewer.id ||
        task.assigneeId === viewer.id ||
        task.assigneeRole === 'supervisor' ||
        task.assigneeRole === 'operador'
      );
    case 'supervisor':
      return (
        task.assigneeId === viewer.id ||
        (task.assigneeRole === 'operador' && task.assigneeSupervisorId === viewer.id) ||
        (task.createdById === viewer.id && task.assigneeRole !== 'operador')
      );
    case 'operador':
      return task.assigneeId === viewer.id;
    default:
      return false;
  }
}

/**
 * Máquina de transição de estados:
 * - admin e criador (com visibilidade sobre a tarefa): podem mover para qualquer estado válido,
 *   inclusive reabrir uma tarefa concluída.
 * - responsável pela execução: pode avançar estritamente em ordem progressiva:
 *   pendente -> em_execucao -> completo.
 * - demais usuários: sem permissão.
 */
export function canTransitionTaskStatus(
  actor: TaskUserLike,
  task: Pick<
    AssignedTask,
    'status' | 'createdById' | 'assigneeId' | 'assigneeRole' | 'assigneeSupervisorId'
  >,
  nextStatus: TaskStatus
): boolean {
  if (!actor || !task || actor.active === false) return false;
  if (!isValidTaskStatus(nextStatus)) return false;
  if (!canViewAssignedTask(actor, task)) return false;

  if (actor.role === 'admin' || actor.id === task.createdById) {
    return true;
  }

  if (actor.id === task.assigneeId) {
    if (task.status === 'pendente' && nextStatus === 'em_execucao') {
      return true;
    }
    if (task.status === 'em_execucao' && nextStatus === 'completo') {
      return true;
    }
    return false;
  }

  return false;
}

/**
 * Apenas o criador da tarefa (com visibilidade ativa) ou um Admin podem editar dados
 * estruturais (título, descrição, duração, responsável) ou excluir a tarefa.
 */
export function canEditOrDeleteAssignedTask(
  actor: TaskUserLike,
  task: Pick<AssignedTask, 'createdById' | 'assigneeId' | 'assigneeRole' | 'assigneeSupervisorId'>
): boolean {
  if (!actor || !task || actor.active === false) return false;
  if (actor.role === 'admin') return true;
  return actor.id === task.createdById && canViewAssignedTask(actor, task);
}

/**
 * Permite alterar a coluna Kanban de uma tarefa vinculada ao quadro:
 * - admin, criador ou responsável pela tarefa (inclusive Operador),
 *   desde que o ator esteja ativo e tenha visibilidade sobre a tarefa.
 */
export function canChangeTaskKanbanColumn(
  actor: TaskUserLike,
  task: Pick<AssignedTask, 'createdById' | 'assigneeId' | 'assigneeRole' | 'assigneeSupervisorId'>
): boolean {
  if (!actor || !task || actor.active === false) return false;
  if (!canViewAssignedTask(actor, task)) return false;
  return (
    actor.role === 'admin' ||
    actor.id === task.createdById ||
    actor.id === task.assigneeId
  );
}

/**
 * Permite vincular referências (Anotações, Arquivos, Pastas) a uma tarefa:
 * - admin, criador da tarefa ou responsável pela execução (inclusive Operador, restrito às suas próprias anotações),
 *   desde que o ator esteja ativo e tenha visibilidade sobre a tarefa.
 * - Em tarefas sincronizadas com Demanda (`demandId` presente), editores da demanda na Gestão
 *   (`gerente` ou `supervisor` do operador responsável) também podem vincular referências.
 */
export function canManageTaskResourceLinks(
  actor: TaskUserLike,
  task: Pick<
    AssignedTask,
    'createdById' | 'assigneeId' | 'assigneeRole' | 'assigneeSupervisorId' | 'demandId'
  >
): boolean {
  if (!actor || !task || actor.active === false) return false;
  if (!canViewAssignedTask(actor, task)) return false;
  if (
    actor.role === 'admin' ||
    actor.id === task.createdById ||
    actor.id === task.assigneeId
  ) {
    return true;
  }
  if (task.demandId) {
    if (actor.role === 'gerente') return true;
    if (
      actor.role === 'supervisor' &&
      task.assigneeRole === 'operador' &&
      task.assigneeSupervisorId === actor.id
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Valida e sanitiza o payload de criação ou atualização de uma tarefa atribuível.
 */
export function validateAssignedTaskPayload(
  input: Record<string, unknown>,
  mode: 'create' | 'update' = 'create'
): TaskPayloadValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Dados da tarefa inválidos.' };
  }

  const sanitized: SanitizedTaskPayload = {};

  if (mode === 'create' || input.title !== undefined) {
    if (typeof input.title !== 'string') {
      return { valid: false, error: 'O título da tarefa é obrigatório.' };
    }
    const trimmedTitle = input.title.trim();
    if (trimmedTitle.length === 0) {
      return { valid: false, error: 'O título da tarefa é obrigatório.' };
    }
    if (trimmedTitle.length > TASK_TITLE_MAX_LENGTH) {
      return {
        valid: false,
        error: `O título da tarefa deve ter no máximo ${TASK_TITLE_MAX_LENGTH} caracteres.`,
      };
    }
    sanitized.title = trimmedTitle;
  }

  if (input.description !== undefined) {
    if (typeof input.description !== 'string') {
      return { valid: false, error: 'A descrição da tarefa deve ser um texto.' };
    }
    const trimmedDescription = input.description.trim();
    if (trimmedDescription.length > TASK_DESCRIPTION_MAX_LENGTH) {
      return {
        valid: false,
        error: `A descrição da tarefa deve ter no máximo ${TASK_DESCRIPTION_MAX_LENGTH} caracteres.`,
      };
    }
    sanitized.description = trimmedDescription;
  } else if (mode === 'create') {
    sanitized.description = '';
  }

  if (mode === 'create' || input.durationMinutes !== undefined) {
    const rawDuration = input.durationMinutes;
    if (
      typeof rawDuration !== 'number' ||
      !Number.isFinite(rawDuration) ||
      !Number.isInteger(rawDuration) ||
      rawDuration < TASK_DURATION_MIN_MINUTES ||
      rawDuration > TASK_DURATION_MAX_MINUTES
    ) {
      return {
        valid: false,
        error: `A duração deve ser um número inteiro entre ${TASK_DURATION_MIN_MINUTES} e ${TASK_DURATION_MAX_MINUTES} minutos.`,
      };
    }
    sanitized.durationMinutes = rawDuration;
  }

  if (mode === 'create' || input.assigneeId !== undefined) {
    if (typeof input.assigneeId !== 'string' || input.assigneeId.trim().length === 0) {
      return { valid: false, error: 'Selecione um responsável válido para a tarefa.' };
    }
    sanitized.assigneeId = input.assigneeId.trim();
  }

  if (input.status !== undefined) {
    if (!isValidTaskStatus(input.status)) {
      return {
        valid: false,
        error: 'Estado da tarefa inválido. Use Pendente, Em execução ou Completo.',
      };
    }
    sanitized.status = input.status;
  }

  if (input.kanbanColumn !== undefined) {
    if (typeof input.kanbanColumn !== 'string' || input.kanbanColumn.trim().length === 0) {
      return {
        valid: false,
        error: 'Coluna Kanban inválida.',
      };
    }
    sanitized.kanbanColumn = input.kanbanColumn.trim();
  }

  return { valid: true, sanitized };
}

/**
 * Formata uma duração em minutos para exibição amigável (ex.: 90 -> "1h 30min").
 */
export function formatTaskDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0 min';
  const total = Math.floor(minutes);
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours === 0) return `${mins} min`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}min`;
}
