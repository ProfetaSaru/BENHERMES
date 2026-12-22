import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_SYNCED_TASK_DURATION_MINUTES,
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  type AssignedTask,
  type AssignedTaskKanbanColumnOption,
  type AssignedTaskKanbanMeta,
  type TaskStatus,
  type TaskUserRole,
} from '../src/types/assignedTask.ts';
import {
  DEFAULT_KANBAN_BOARD_ID,
  KANBAN_COLUMNS,
  resolveDemandStatusFromColumn,
  resolveKanbanColumnForStatus,
  type DemandStatus,
  type KanbanColumnColor,
  type KanbanColumnId,
} from '../src/types/gestao.ts';
import { migrateTaskResourceLinksToDemand } from './resourceLinks.ts';

export class TaskSyncError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'TaskSyncError';
    this.statusCode = statusCode;
  }
}

let savepointCounter = 0;

interface TableInfoRow {
  name: string;
}

interface UserSyncRow {
  id: string;
  display_name: string;
  role: TaskUserRole;
}

interface BackfillTaskRow {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  created_by_id: string;
  assignee_id: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface DemandSyncSource {
  id: string;
  title: string;
  description: string | null | undefined;
  status: DemandStatus;
  owner_user_id: string;
  assigned_user_id: string | null | undefined;
  created_at: string;
  updated_at: string;
  completed_at: string | null | undefined;
}

export interface CreateSyncedDemandParams {
  title: string;
  description: string;
  status: TaskStatus;
  ownerUserId: string;
  assignedUserId: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface SyncDemandFromTaskUpdateParams {
  demandId: string | null | undefined;
  title?: string;
  titleChanged: boolean;
  description?: string;
  descriptionChanged: boolean;
  assigneeId?: string;
  assigneeChanged: boolean;
  status?: TaskStatus;
  statusChanged: boolean;
  completedAt?: string | null;
  updatedAt: string;
}

interface ExistingDemandSyncRow {
  id: string;
  status: DemandStatus;
  kanban_board_id?: string;
  kanban_column: KanbanColumnId;
  completed_at: string | null;
}

interface ExistingTaskSyncRow {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  assignee_id: string;
  assignee_name: string;
  assignee_role: TaskUserRole;
  completed_at: string | null;
}

function hasTable(db: DatabaseSync, tableName: string): boolean {
  const row = db
    .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName);
  return Boolean(row);
}

function hasColumn(db: DatabaseSync, tableName: string, columnName: string): boolean {
  const cols = db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all() as unknown as TableInfoRow[];
  return cols.some((c) => c.name === columnName);
}

/**
 * Executa uma operação em transação atômica e reentrante via SQLite SAVEPOINT.
 */
export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const spName = `sp_task_demand_sync_${++savepointCounter}`;
  db.exec(`SAVEPOINT ${spName}`);
  try {
    const result = fn();
    db.exec(`RELEASE SAVEPOINT ${spName}`);
    return result;
  } catch (err) {
    try {
      db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
      db.exec(`RELEASE SAVEPOINT ${spName}`);
    } catch {
      // Preserva o erro original caso o rollback do savepoint falhe
    }
    throw err;
  }
}

/**
 * Garante a coluna `demand_id` e o índice único parcial em `assigned_tasks`
 * (compatível com bancos legados sem a coluna).
 */
export function ensureTaskDemandSyncSchema(db: DatabaseSync): void {
  if (!hasTable(db, 'assigned_tasks')) {
    return;
  }

  const cols = db
    .prepare(`PRAGMA table_info(assigned_tasks)`)
    .all() as unknown as TableInfoRow[];
  const colNames = new Set(cols.map((c) => c.name));

  if (!colNames.has('demand_id')) {
    db.exec(
      `ALTER TABLE assigned_tasks ADD COLUMN demand_id TEXT NULL REFERENCES gestao_demands(id) ON DELETE SET NULL`
    );
  }

  db.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_assigned_tasks_demand_id ON assigned_tasks(demand_id) WHERE demand_id IS NOT NULL`
  );
}

export function clampTaskTitle(title: string): string {
  const trimmed = String(title ?? '').trim();
  if (!trimmed) return 'Demanda';
  if (trimmed.length <= TASK_TITLE_MAX_LENGTH) return trimmed;
  const sliced = trimmed.slice(0, TASK_TITLE_MAX_LENGTH).trim();
  return sliced || 'Demanda';
}

export function clampTaskDescription(desc: string): string {
  const trimmed = String(desc ?? '').trim();
  if (trimmed.length <= TASK_DESCRIPTION_MAX_LENGTH) return trimmed;
  return trimmed.slice(0, TASK_DESCRIPTION_MAX_LENGTH).trimEnd();
}

export function mapTaskStatusToDemand(
  status: TaskStatus,
  currentKanbanColumn?: KanbanColumnId
): { status: DemandStatus; kanbanColumn: KanbanColumnId } {
  switch (status) {
    case 'em_execucao':
      return { status: 'em_andamento', kanbanColumn: 'in_progress' };
    case 'completo':
      return { status: 'concluida', kanbanColumn: 'done' };
    case 'pendente':
    default:
      return {
        status: 'aberta',
        kanbanColumn: currentKanbanColumn === 'backlog' ? 'backlog' : 'todo',
      };
  }
}

export function mapDemandStatusToTaskStatus(status: DemandStatus): TaskStatus {
  switch (status) {
    case 'em_andamento':
    case 'em_revisao':
      return 'em_execucao';
    case 'concluida':
      return 'completo';
    case 'aberta':
    case 'bloqueada':
    default:
      return 'pendente';
  }
}

/**
 * Migração retroativa idempotente em transação única:
 * - Passo 1: cria demandas para tarefas em `assigned_tasks` ainda sem `demand_id`.
 * - Passo 2: cria tarefas espelhadas para demandas com responsável (e não canceladas) ainda sem tarefa vinculada.
 */
export function backfillTaskDemandSync(db: DatabaseSync): void {
  if (!hasTable(db, 'assigned_tasks') || !hasTable(db, 'gestao_demands')) {
    return;
  }

  runInTransaction(db, () => {
    // Passo 1: assigned_tasks sem demand_id -> gestao_demands
    const unlinkedTasks = db
      .prepare(
        `SELECT id, title, description, status, created_by_id, assignee_id, created_at, updated_at, completed_at
         FROM assigned_tasks
         WHERE demand_id IS NULL`
      )
      .all() as unknown as BackfillTaskRow[];

    const hasBoardIdCol = hasColumn(db, 'gestao_demands', 'kanban_board_id');
    const insertDemandStmt = hasBoardIdCol
      ? db.prepare(
          `INSERT INTO gestao_demands (
            id, title, description, difficulty, priority, status,
            in_kanban, kanban_board_id, kanban_column, kanban_order, checklist_json, tags_json,
            start_date, due_date, completed_at, owner_user_id, assigned_user_id, pop_id,
            created_at, updated_at
          ) VALUES (?, ?, ?, 'medio', 'medio', ?, 0, ?, ?, 0, '[]', '[]', NULL, NULL, ?, ?, ?, NULL, ?, ?)`
        )
      : db.prepare(
          `INSERT INTO gestao_demands (
            id, title, description, difficulty, priority, status,
            in_kanban, kanban_column, kanban_order, checklist_json, tags_json,
            start_date, due_date, completed_at, owner_user_id, assigned_user_id, pop_id,
            created_at, updated_at
          ) VALUES (?, ?, ?, 'medio', 'medio', ?, 0, ?, 0, '[]', '[]', NULL, NULL, ?, ?, ?, NULL, ?, ?)`
        );

    const linkTaskStmt = db.prepare(`UPDATE assigned_tasks SET demand_id = ? WHERE id = ?`);

    for (const task of unlinkedTasks) {
      const demandId = crypto.randomUUID();
      const mapped = mapTaskStatusToDemand(task.status);
      const completedAt = task.status === 'completo' ? task.completed_at ?? null : null;

      if (hasBoardIdCol) {
        insertDemandStmt.run(
          demandId,
          task.title,
          task.description ?? '',
          mapped.status,
          DEFAULT_KANBAN_BOARD_ID,
          mapped.kanbanColumn,
          completedAt,
          task.created_by_id,
          task.assignee_id,
          task.created_at,
          task.updated_at
        );
      } else {
        insertDemandStmt.run(
          demandId,
          task.title,
          task.description ?? '',
          mapped.status,
          mapped.kanbanColumn,
          completedAt,
          task.created_by_id,
          task.assignee_id,
          task.created_at,
          task.updated_at
        );
      }
      linkTaskStmt.run(demandId, task.id);
      migrateTaskResourceLinksToDemand(db, task.id, demandId);
    }

    // Passo 2: gestao_demands elegíveis sem tarefa vinculada -> assigned_tasks
    const unlinkedDemands = db
      .prepare(
        `SELECT d.id, d.title, d.description, d.status, d.owner_user_id, d.assigned_user_id,
                d.created_at, d.updated_at, d.completed_at
         FROM gestao_demands d
         WHERE d.assigned_user_id IS NOT NULL
           AND d.status != 'cancelada'
           AND NOT EXISTS (
             SELECT 1 FROM assigned_tasks t WHERE t.demand_id = d.id
           )`
      )
      .all() as unknown as DemandSyncSource[];

    const lookupUserStmt = db.prepare(`SELECT id, display_name, role FROM users WHERE id = ?`);
    const insertTaskStmt = db.prepare(
      `INSERT INTO assigned_tasks (
         id, title, description, duration_minutes, status,
         created_by_id, created_by_name, created_by_role,
         assignee_id, assignee_name, assignee_role,
         created_at, updated_at, completed_at, demand_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const demand of unlinkedDemands) {
      if (!demand.assigned_user_id) continue;
      const owner = lookupUserStmt.get(demand.owner_user_id) as UserSyncRow | undefined;
      const assignee = lookupUserStmt.get(demand.assigned_user_id) as UserSyncRow | undefined;
      if (!owner || !assignee) continue;

      const taskId = crypto.randomUUID();
      const taskStatus = mapDemandStatusToTaskStatus(demand.status);
      const completedAt = taskStatus === 'completo' ? demand.completed_at ?? null : null;

      insertTaskStmt.run(
        taskId,
        clampTaskTitle(demand.title),
        clampTaskDescription(demand.description ?? ''),
        DEFAULT_SYNCED_TASK_DURATION_MINUTES,
        taskStatus,
        owner.id,
        owner.display_name,
        owner.role,
        assignee.id,
        assignee.display_name,
        assignee.role,
        demand.created_at,
        demand.updated_at,
        completedAt,
        demand.id
      );
    }
  });
}

export function createSyncedDemandForTask(
  db: DatabaseSync,
  params: CreateSyncedDemandParams
): string {
  const demandId = crypto.randomUUID();
  const mapped = mapTaskStatusToDemand(params.status);
  const completedAt = mapped.status === 'concluida' ? params.completedAt ?? params.updatedAt : null;
  const hasBoardIdCol = hasColumn(db, 'gestao_demands', 'kanban_board_id');

  if (hasBoardIdCol) {
    db.prepare(
      `INSERT INTO gestao_demands (
        id, title, description, difficulty, priority, status,
        in_kanban, kanban_board_id, kanban_column, kanban_order, checklist_json, tags_json,
        start_date, due_date, completed_at, owner_user_id, assigned_user_id, pop_id,
        created_at, updated_at
      ) VALUES (?, ?, ?, 'medio', 'medio', ?, 0, ?, ?, 0, '[]', '[]', NULL, NULL, ?, ?, ?, NULL, ?, ?)`
    ).run(
      demandId,
      params.title,
      params.description ?? '',
      mapped.status,
      DEFAULT_KANBAN_BOARD_ID,
      mapped.kanbanColumn,
      completedAt,
      params.ownerUserId,
      params.assignedUserId,
      params.createdAt,
      params.updatedAt
    );
  } else {
    db.prepare(
      `INSERT INTO gestao_demands (
        id, title, description, difficulty, priority, status,
        in_kanban, kanban_column, kanban_order, checklist_json, tags_json,
        start_date, due_date, completed_at, owner_user_id, assigned_user_id, pop_id,
        created_at, updated_at
      ) VALUES (?, ?, ?, 'medio', 'medio', ?, 0, ?, 0, '[]', '[]', NULL, NULL, ?, ?, ?, NULL, ?, ?)`
    ).run(
      demandId,
      params.title,
      params.description ?? '',
      mapped.status,
      mapped.kanbanColumn,
      completedAt,
      params.ownerUserId,
      params.assignedUserId,
      params.createdAt,
      params.updatedAt
    );
  }

  return demandId;
}

export function syncDemandFromTaskUpdate(
  db: DatabaseSync,
  params: SyncDemandFromTaskUpdateParams
): void {
  if (!params.demandId || !hasTable(db, 'gestao_demands')) {
    return;
  }

  const hasBoardIdCol = hasColumn(db, 'gestao_demands', 'kanban_board_id');
  const existing = db
    .prepare(
      hasBoardIdCol
        ? `SELECT id, status, kanban_board_id, kanban_column, completed_at
           FROM gestao_demands
           WHERE id = ?`
        : `SELECT id, status, kanban_column, completed_at
           FROM gestao_demands
           WHERE id = ?`
    )
    .get(params.demandId) as ExistingDemandSyncRow | undefined;

  if (!existing) {
    return;
  }

  const setClauses: string[] = [];
  const values: (string | null)[] = [];

  if (params.titleChanged && params.title !== undefined) {
    setClauses.push('title = ?');
    values.push(params.title);
  }

  if (params.descriptionChanged && params.description !== undefined) {
    setClauses.push('description = ?');
    values.push(params.description);
  }

  if (params.assigneeChanged && params.assigneeId !== undefined) {
    setClauses.push('assigned_user_id = ?');
    values.push(params.assigneeId);
  }

  if (params.statusChanged && params.status !== undefined) {
    const mapped = mapTaskStatusToDemand(params.status, existing.kanban_column);
    let nextKanbanColumn = mapped.kanbanColumn;
    const boardId = existing.kanban_board_id || DEFAULT_KANBAN_BOARD_ID;

    if (hasTable(db, 'gestao_kanban_columns')) {
      const boardColumns = db
        .prepare(
          `SELECT id, mapped_status
           FROM gestao_kanban_columns
           WHERE board_id = ?
           ORDER BY order_index ASC, created_at ASC`
        )
        .all(boardId) as Array<{ id: string; mapped_status: DemandStatus }>;

      if (boardColumns.length > 0) {
        nextKanbanColumn = resolveKanbanColumnForStatus(
          boardColumns.map((col) => ({ id: col.id, mappedStatus: col.mapped_status })),
          mapped.status,
          existing.kanban_column
        );
      }
    }

    const nextCompletedAt =
      mapped.status === 'concluida'
        ? params.completedAt || existing.completed_at || params.updatedAt
        : null;
    setClauses.push('status = ?', 'kanban_column = ?', 'completed_at = ?');
    values.push(mapped.status, nextKanbanColumn, nextCompletedAt);
  }

  if (setClauses.length === 0) {
    return;
  }

  setClauses.push('updated_at = ?');
  values.push(params.updatedAt);
  values.push(existing.id);

  db.prepare(`UPDATE gestao_demands SET ${setClauses.join(', ')} WHERE id = ?`).run(...values);
}

export function deleteSyncedDemandForTask(
  db: DatabaseSync,
  demandId: string | null | undefined
): void {
  if (!demandId || !hasTable(db, 'gestao_demands')) {
    return;
  }
  db.prepare(`DELETE FROM gestao_demands WHERE id = ?`).run(demandId);
}

export function syncTaskFromDemand(db: DatabaseSync, demandRow: DemandSyncSource): void {
  if (!hasTable(db, 'assigned_tasks')) {
    return;
  }

  if (demandRow.status === 'cancelada' || !demandRow.assigned_user_id) {
    db.prepare(`DELETE FROM assigned_tasks WHERE demand_id = ?`).run(demandRow.id);
    return;
  }

  const lookupUserStmt = db.prepare(`SELECT id, display_name, role FROM users WHERE id = ?`);
  const owner = lookupUserStmt.get(demandRow.owner_user_id) as UserSyncRow | undefined;
  const assignee = lookupUserStmt.get(demandRow.assigned_user_id) as UserSyncRow | undefined;
  if (!owner || !assignee) {
    return;
  }

  const nextTitle = clampTaskTitle(demandRow.title);
  const nextDescription = clampTaskDescription(demandRow.description ?? '');
  const nextStatus = mapDemandStatusToTaskStatus(demandRow.status);

  const existingTask = db
    .prepare(
      `SELECT id, title, description, status, assignee_id, assignee_name, assignee_role, completed_at
       FROM assigned_tasks
       WHERE demand_id = ?`
    )
    .get(demandRow.id) as ExistingTaskSyncRow | undefined;

  if (existingTask) {
    const nextCompletedAt =
      nextStatus === 'completo'
        ? demandRow.completed_at || existingTask.completed_at || demandRow.updated_at
        : null;

    const unchanged =
      existingTask.title === nextTitle &&
      (existingTask.description ?? '') === nextDescription &&
      existingTask.status === nextStatus &&
      existingTask.assignee_id === assignee.id &&
      existingTask.assignee_name === assignee.display_name &&
      existingTask.assignee_role === assignee.role &&
      (existingTask.completed_at ?? null) === nextCompletedAt;

    if (unchanged) {
      return;
    }

    db.prepare(
      `UPDATE assigned_tasks
       SET title = ?,
           description = ?,
           status = ?,
           assignee_id = ?,
           assignee_name = ?,
           assignee_role = ?,
           completed_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      nextTitle,
      nextDescription,
      nextStatus,
      assignee.id,
      assignee.display_name,
      assignee.role,
      nextCompletedAt,
      demandRow.updated_at,
      existingTask.id
    );
    return;
  }

  const taskId = crypto.randomUUID();
  const completedAt =
    nextStatus === 'completo' ? demandRow.completed_at || demandRow.updated_at : null;

  db.prepare(
    `INSERT INTO assigned_tasks (
       id, title, description, duration_minutes, status,
       created_by_id, created_by_name, created_by_role,
       assignee_id, assignee_name, assignee_role,
       created_at, updated_at, completed_at, demand_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    taskId,
    nextTitle,
    nextDescription,
    DEFAULT_SYNCED_TASK_DURATION_MINUTES,
    nextStatus,
    owner.id,
    owner.display_name,
    owner.role,
    assignee.id,
    assignee.display_name,
    assignee.role,
    demandRow.created_at,
    demandRow.updated_at,
    completedAt,
    demandRow.id
  );
}

export function deleteSyncedTaskForDemand(db: DatabaseSync, demandId: string): void {
  if (!demandId || !hasTable(db, 'assigned_tasks')) {
    return;
  }
  db.prepare(`DELETE FROM assigned_tasks WHERE demand_id = ?`).run(demandId);
}

interface KanbanDemandLookupRow {
  demand_id: string;
  in_kanban: number;
  demand_status: DemandStatus;
  kanban_board_id: string | null;
  kanban_column: string;
  board_title: string | null;
}

interface KanbanColumnLookupRow {
  id: string;
  board_id: string;
  title: string;
  mapped_status: DemandStatus;
  color: string | null;
  order_index: number;
}

function getDefaultKanbanColumnOptions(): AssignedTaskKanbanColumnOption[] {
  return KANBAN_COLUMNS.map((col, idx) => ({
    id: col.id,
    title: col.label,
    mappedStatus: col.mappedStatus,
    color: col.color,
    orderIndex: idx,
  }));
}

/**
 * Carrega em lote (sem N+1) os metadados do quadro e colunas Kanban para tarefas vinculadas a demandas.
 */
export function attachKanbanMetaToTasks(
  db: DatabaseSync,
  tasks: AssignedTask[]
): AssignedTask[] {
  if (tasks.length === 0) {
    return tasks;
  }

  if (!hasTable(db, 'gestao_demands')) {
    return tasks.map((t) => ({ ...t, kanban: null }));
  }

  const demandIds = Array.from(
    new Set(tasks.map((t) => t.demandId).filter((id): id is string => Boolean(id)))
  );
  if (demandIds.length === 0) {
    return tasks.map((t) => ({ ...t, kanban: null }));
  }

  const hasBoardIdCol = hasColumn(db, 'gestao_demands', 'kanban_board_id');
  const hasBoardsTable = hasTable(db, 'gestao_kanban_boards');
  const hasColumnsTable = hasTable(db, 'gestao_kanban_columns');
  const demandPlaceholders = demandIds.map(() => '?').join(', ');

  const demandSelectSql =
    hasBoardIdCol && hasBoardsTable
      ? `SELECT d.id AS demand_id,
                d.in_kanban,
                d.status AS demand_status,
                d.kanban_board_id,
                d.kanban_column,
                b.title AS board_title
         FROM gestao_demands d
         LEFT JOIN gestao_kanban_boards b ON b.id = d.kanban_board_id
         WHERE d.id IN (${demandPlaceholders}) AND d.in_kanban = 1`
      : hasBoardIdCol
      ? `SELECT d.id AS demand_id,
                d.in_kanban,
                d.status AS demand_status,
                d.kanban_board_id,
                d.kanban_column,
                NULL AS board_title
         FROM gestao_demands d
         WHERE d.id IN (${demandPlaceholders}) AND d.in_kanban = 1`
      : `SELECT d.id AS demand_id,
                d.in_kanban,
                d.status AS demand_status,
                '${DEFAULT_KANBAN_BOARD_ID}' AS kanban_board_id,
                d.kanban_column,
                NULL AS board_title
         FROM gestao_demands d
         WHERE d.id IN (${demandPlaceholders}) AND d.in_kanban = 1`;

  const demandRows = db
    .prepare(demandSelectSql)
    .all(...demandIds) as unknown as KanbanDemandLookupRow[];

  if (demandRows.length === 0) {
    return tasks.map((t) => ({ ...t, kanban: null }));
  }

  const boardIds = Array.from(
    new Set(demandRows.map((row) => row.kanban_board_id || DEFAULT_KANBAN_BOARD_ID))
  );
  const columnsByBoardId = new Map<string, AssignedTaskKanbanColumnOption[]>();

  if (hasColumnsTable && boardIds.length > 0) {
    const boardPlaceholders = boardIds.map(() => '?').join(', ');
    const columnRows = db
      .prepare(
        `SELECT id, board_id, title, mapped_status, color, order_index
         FROM gestao_kanban_columns
         WHERE board_id IN (${boardPlaceholders})
         ORDER BY order_index ASC, created_at ASC`
      )
      .all(...boardIds) as unknown as KanbanColumnLookupRow[];

    for (const col of columnRows) {
      const list = columnsByBoardId.get(col.board_id) ?? [];
      list.push({
        id: col.id,
        title: col.title,
        mappedStatus: col.mapped_status,
        color: (col.color ?? null) as KanbanColumnColor | null,
        orderIndex: Number(col.order_index ?? list.length),
      });
      columnsByBoardId.set(col.board_id, list);
    }
  }

  const kanbanByDemandId = new Map<string, AssignedTaskKanbanMeta>();
  for (const row of demandRows) {
    const boardId = row.kanban_board_id || DEFAULT_KANBAN_BOARD_ID;
    let columns = columnsByBoardId.get(boardId) ?? [];

    if (columns.length === 0 && (!hasColumnsTable || boardId === DEFAULT_KANBAN_BOARD_ID)) {
      columns = getDefaultKanbanColumnOptions();
    }

    if (columns.length === 0) {
      continue;
    }

    let matchedCol = columns.find((c) => c.id === row.kanban_column);
    if (!matchedCol) {
      const resolvedColId = resolveKanbanColumnForStatus(
        columns,
        row.demand_status,
        row.kanban_column
      );
      matchedCol = columns.find((c) => c.id === resolvedColId) ?? columns[0];
    }

    const boardTitle =
      row.board_title?.trim() ||
      (boardId === DEFAULT_KANBAN_BOARD_ID ? 'Quadro Padrão' : 'Quadro Kanban');

    kanbanByDemandId.set(row.demand_id, {
      boardId,
      boardTitle,
      columnId: matchedCol.id,
      columnTitle: matchedCol.title,
      columns,
    });
  }

  return tasks.map((t) => ({
    ...t,
    kanban: t.demandId ? kanbanByDemandId.get(t.demandId) ?? null : null,
  }));
}

export interface SyncTaskAndDemandKanbanColumnParams {
  demandId: string | null | undefined;
  kanbanColumn: string;
  title?: string;
  titleChanged: boolean;
  description?: string;
  descriptionChanged: boolean;
  assigneeId?: string;
  assigneeChanged: boolean;
  updatedAt: string;
}

export interface SyncTaskAndDemandKanbanColumnResult {
  nextTaskStatus: TaskStatus;
  nextCompletedAt: string | null;
}

interface ExistingDemandKanbanRow {
  id: string;
  status: DemandStatus;
  in_kanban: number;
  kanban_board_id: string | null;
  kanban_column: string;
  completed_at: string | null;
}

/**
 * Valida e aplica a troca de coluna Kanban iniciada a partir de uma tarefa,
 * atualizando a demanda vinculada e retornando o status/conclusão derivados para `assigned_tasks`.
 */
export function syncTaskAndDemandKanbanColumn(
  db: DatabaseSync,
  params: SyncTaskAndDemandKanbanColumnParams
): SyncTaskAndDemandKanbanColumnResult {
  if (!params.demandId || !hasTable(db, 'gestao_demands')) {
    throw new TaskSyncError(400, 'Esta tarefa não está vinculada a um quadro Kanban.');
  }

  const hasBoardIdCol = hasColumn(db, 'gestao_demands', 'kanban_board_id');
  const existing = db
    .prepare(
      hasBoardIdCol
        ? `SELECT id, status, in_kanban, kanban_board_id, kanban_column, completed_at
           FROM gestao_demands
           WHERE id = ?`
        : `SELECT id, status, in_kanban, '${DEFAULT_KANBAN_BOARD_ID}' AS kanban_board_id, kanban_column, completed_at
           FROM gestao_demands
           WHERE id = ?`
    )
    .get(params.demandId) as ExistingDemandKanbanRow | undefined;

  if (!existing || !existing.in_kanban) {
    throw new TaskSyncError(400, 'Esta tarefa não está vinculada a um quadro Kanban.');
  }

  const boardId = existing.kanban_board_id || DEFAULT_KANBAN_BOARD_ID;
  const hasColumnsTable = hasTable(db, 'gestao_kanban_columns');
  let boardColumns: Array<{ id: string; mappedStatus: DemandStatus }> = [];

  if (hasColumnsTable) {
    const rows = db
      .prepare(
        `SELECT id, mapped_status
         FROM gestao_kanban_columns
         WHERE board_id = ?
         ORDER BY order_index ASC, created_at ASC`
      )
      .all(boardId) as Array<{ id: string; mapped_status: DemandStatus }>;
    boardColumns = rows.map((r) => ({ id: r.id, mappedStatus: r.mapped_status }));
  }

  if (boardColumns.length === 0 && (!hasColumnsTable || boardId === DEFAULT_KANBAN_BOARD_ID)) {
    boardColumns = KANBAN_COLUMNS.map((c) => ({ id: c.id, mappedStatus: c.mappedStatus }));
  }

  const matchedCol = boardColumns.find((c) => c.id === params.kanbanColumn);
  if (!matchedCol) {
    throw new TaskSyncError(400, 'Coluna Kanban inválida para este quadro.');
  }

  const nextDemandStatus = resolveDemandStatusFromColumn(
    boardColumns,
    matchedCol.id,
    existing.status
  );
  const nextTaskStatus = mapDemandStatusToTaskStatus(nextDemandStatus);
  const nextCompletedAt =
    nextDemandStatus === 'concluida'
      ? existing.completed_at || params.updatedAt
      : null;

  const setClauses: string[] = [
    'kanban_column = ?',
    'status = ?',
    'completed_at = ?',
    'updated_at = ?',
  ];
  const values: (string | null)[] = [
    matchedCol.id,
    nextDemandStatus,
    nextCompletedAt,
    params.updatedAt,
  ];

  if (params.titleChanged && params.title !== undefined) {
    setClauses.push('title = ?');
    values.push(params.title);
  }
  if (params.descriptionChanged && params.description !== undefined) {
    setClauses.push('description = ?');
    values.push(params.description);
  }
  if (params.assigneeChanged && params.assigneeId !== undefined) {
    setClauses.push('assigned_user_id = ?');
    values.push(params.assigneeId);
  }

  values.push(existing.id);
  db.prepare(`UPDATE gestao_demands SET ${setClauses.join(', ')} WHERE id = ?`).run(...values);

  return {
    nextTaskStatus,
    nextCompletedAt,
  };
}
