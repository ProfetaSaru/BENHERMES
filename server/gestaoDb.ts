import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import type { PublicUser } from './db.ts';
import { canAccessGestao } from '../src/types/auth.ts';
import {
  backfillTaskDemandSync,
  deleteSyncedTaskForDemand,
  ensureTaskDemandSyncSchema,
  runInTransaction,
  syncTaskFromDemand,
} from './taskDemandSync.ts';
import {
  attachResourceLinksToDemands,
  attachResourceLinksToPops,
  attachResourceLinksToScheduleItems,
  deleteResourceLinksForEntity,
  ensureResourceLinksSchema,
} from './resourceLinks.ts';
import {
  ACTIVITY_QUALIFICATIONS,
  DAILY_MOOD_STATUSES,
  DEFAULT_KANBAN_BOARD_ID,
  DEMAND_DIFFICULTIES,
  DEMAND_PRIORITIES,
  DEMAND_STATUSES,
  KANBAN_COLUMNS,
  KANBAN_COLUMN_COLORS,
  POP_STATUSES,
  POP_STEP_TYPES,
  SCHEDULE_STATUSES,
  canAssignTaskTo,
  getAssignableUsers,
  isValidIsoDate,
  resolveDemandStatusFromColumn,
  resolveKanbanColumnForStatus,
  validateDateRange,
  validateScheduleTimes,
  type ActivityQualification,
  type CreateDemandInput,
  type CreateKanbanBoardInput,
  type CreateKanbanColumnInput,
  type CreatePopInput,
  type CreateScheduleItemInput,
  type DailyMoodStatus,
  type DeleteKanbanBoardInput,
  type DeleteKanbanColumnInput,
  type DemandDifficulty,
  type DemandPriority,
  type DemandStatus,
  type GestaoDailyReport,
  type GestaoDemand,
  type GestaoKanbanBoard,
  type GestaoKanbanColumn,
  type GestaoOverviewResponse,
  type GestaoPop,
  type GestaoScheduleItem,
  type GestaoTeamUser,
  type GestaoUserRole,
  type KanbanChecklistItem,
  type KanbanColumnColor,
  type KanbanColumnId,
  type PopStatus,
  type PopStep,
  type PopStepPosition,
  type PopStepType,
  type ReorderKanbanColumnsInput,
  type ScheduleItemStatus,
  type UpdateDemandInput,
  type UpdateKanbanBoardInput,
  type UpdateKanbanColumnInput,
  type UpdateKanbanInput,
  type UpdatePopInput,
  type UpdateScheduleItemInput,
  type UpsertDailyReportInput,
} from '../src/types/gestao.ts';

export class GestaoOperationError extends Error {
  public status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'GestaoOperationError';
    this.status = status;
  }
}

interface UserLookupRow {
  id: string;
  username: string;
  display_name: string;
  role: GestaoUserRole;
  supervisor_id: string | null;
  supervisor_name: string | null;
  active: number;
}

const MONTH_KEY_REGEX = /^\d{4}-\d{2}$/;

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function assertEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fieldLabel: string
): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new GestaoOperationError(400, `${fieldLabel} inválido.`);
  }
  return value as T;
}

function normalizeRequiredTitle(value: unknown, fieldLabel = 'Título'): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new GestaoOperationError(400, `${fieldLabel} é obrigatório.`);
  }
  return value.trim();
}

function normalizeOptionalText(value: unknown, fallback = ''): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string') {
    throw new GestaoOperationError(400, 'Formato de texto inválido.');
  }
  return value.trim();
}

function normalizeOptionalNullableDate(value: unknown, fieldLabel: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new GestaoOperationError(400, `${fieldLabel} inválida.`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!isValidIsoDate(trimmed)) {
    throw new GestaoOperationError(400, `${fieldLabel} inválida. Use o formato AAAA-MM-DD.`);
  }
  return trimmed;
}

function normalizeOptionalNullableTime(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new GestaoOperationError(400, 'Formato de data/hora inválido.');
  }
  const trimmed = value.trim();
  return trimmed || null;
}

function normalizeChecklist(raw: unknown): KanbanChecklistItem[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new GestaoOperationError(400, 'Checklist deve ser uma lista de itens.');
  }
  return raw.map((item) => {
    if (!item || typeof item !== 'object') {
      throw new GestaoOperationError(400, 'Item de checklist inválido.');
    }
    const text = typeof (item as any).text === 'string' ? (item as any).text.trim() : '';
    if (!text) {
      throw new GestaoOperationError(400, 'Texto do item de checklist é obrigatório.');
    }
    const id =
      typeof (item as any).id === 'string' && (item as any).id.trim()
        ? (item as any).id.trim()
        : crypto.randomUUID();
    return {
      id,
      text,
      done: Boolean((item as any).done),
    };
  });
}

function normalizeTags(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new GestaoOperationError(400, 'Tags devem ser uma lista de textos.');
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of raw) {
    if (typeof tag !== 'string') {
      throw new GestaoOperationError(400, 'Tag inválida.');
    }
    const trimmed = tag.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

function normalizePopStepCoordinate(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizePopStepPosition(raw: unknown): PopStepPosition | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const candidate = raw as Record<string, unknown>;
  const x = normalizePopStepCoordinate(candidate.x);
  const y = normalizePopStepCoordinate(candidate.y);
  if (x === null || y === null) {
    return undefined;
  }
  return {
    x: Math.round(x) || 0,
    y: Math.round(y) || 0,
  };
}

function normalizePopSteps(raw: unknown, currentPopId?: string): PopStep[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new GestaoOperationError(400, 'Etapas do POP devem ser uma lista.');
  }

  // Passagem 1: validar campos, gerar/preservar IDs, ordenar e reindexar 1..N
  const firstPass = raw.map((step, index) => {
    if (!step || typeof step !== 'object') {
      throw new GestaoOperationError(400, 'Etapa do POP inválida.');
    }
    const rawStep = step as Record<string, unknown>;
    const type: PopStepType =
      rawStep.type !== undefined
        ? assertEnum(rawStep.type, POP_STEP_TYPES, 'Tipo de etapa do POP')
        : 'acao';
    const title = normalizeRequiredTitle(rawStep.title, `Título da etapa ${index + 1}`);
    const description = normalizeOptionalText(rawStep.description, '');
    const responsibleRole = normalizeOptionalText(rawStep.responsibleRole, '');

    let estimatedMinutes: number | null = null;
    if (rawStep.estimatedMinutes !== undefined && rawStep.estimatedMinutes !== null && rawStep.estimatedMinutes !== '') {
      const n = Number(rawStep.estimatedMinutes);
      if (!Number.isFinite(n) || n < 0) {
        throw new GestaoOperationError(400, 'Tempo estimado da etapa inválido.');
      }
      estimatedMinutes = Math.round(n);
    }

    const orderNum =
      typeof rawStep.order === 'number' && Number.isFinite(rawStep.order)
        ? rawStep.order
        : index + 1;

    const position = normalizePopStepPosition(rawStep.position);

    const normalized: PopStep = {
      id: typeof rawStep.id === 'string' && rawStep.id.trim() ? rawStep.id.trim() : crypto.randomUUID(),
      order: orderNum,
      type,
      title,
      description,
      responsibleRole,
      estimatedMinutes,
      ...(position ? { position } : {}),
    };

    return { normalized, rawStep };
  });

  firstPass.sort((a, b) => a.normalized.order - b.normalized.order);
  const reindexed = firstPass.map((entry, idx) => ({
    step: { ...entry.normalized, order: idx + 1 },
    rawStep: entry.rawStep,
  }));

  const validStepIds = new Set(reindexed.map((entry) => entry.step.id));

  const sanitizeTargetStepId = (rawId: unknown, selfId: string): string | undefined => {
    if (typeof rawId !== 'string') return undefined;
    const trimmed = rawId.trim();
    if (!trimmed || trimmed === selfId || !validStepIds.has(trimmed)) {
      return undefined;
    }
    return trimmed;
  };

  // Passagem 2: sanitizar ponteiros de saída e campos específicos por tipo
  return reindexed.map(({ step, rawStep }) => {
    if (step.type === 'fim') {
      return step;
    }

    if (step.type === 'decisao') {
      if (typeof rawStep.conditionYesLabel === 'string' && rawStep.conditionYesLabel.trim()) {
        step.conditionYesLabel = rawStep.conditionYesLabel.trim();
      }
      if (typeof rawStep.conditionNoLabel === 'string' && rawStep.conditionNoLabel.trim()) {
        step.conditionNoLabel = rawStep.conditionNoLabel.trim();
      }
      const yesTarget = sanitizeTargetStepId(rawStep.conditionYesStepId, step.id);
      if (yesTarget) {
        step.conditionYesStepId = yesTarget;
      }
      const noTarget = sanitizeTargetStepId(rawStep.conditionNoStepId, step.id);
      if (noTarget) {
        step.conditionNoStepId = noTarget;
      }
      return step;
    }

    const nextTarget = sanitizeTargetStepId(rawStep.nextStepId, step.id);
    if (nextTarget) {
      step.nextStepId = nextTarget;
    }

    if (step.type === 'subpop' && typeof rawStep.subPopId === 'string') {
      const trimmedSubPopId = rawStep.subPopId.trim();
      if (trimmedSubPopId && trimmedSubPopId !== currentPopId) {
        step.subPopId = trimmedSubPopId;
      }
    }

    return step;
  });
}

function normalizeKanbanColumnColor(raw: unknown): KanbanColumnColor | null {
  if (raw === undefined || raw === null || raw === '') return null;
  return assertEnum(raw, KANBAN_COLUMN_COLORS, 'Cor da coluna');
}

function normalizeQualificationScore(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 5) {
    throw new GestaoOperationError(400, 'Nota de qualificação deve ser um número inteiro de 1 a 5.');
  }
  return num;
}

export class GestaoDb {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.initSchema();
    const hasAssignedTasks = Boolean(
      this.db
        .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'assigned_tasks'`)
        .get()
    );
    if (hasAssignedTasks) {
      ensureTaskDemandSyncSchema(this.db);
      backfillTaskDemandSync(this.db);
    }
  }

  private assertGestaoAccess(actor: PublicUser): void {
    if (!actor || !canAccessGestao(actor.role)) {
      throw new GestaoOperationError(403, 'Acesso restrito à equipe de gestão.');
    }
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS gestao_pops (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Geral',
        area TEXT NOT NULL DEFAULT 'Operações',
        objective TEXT NOT NULL DEFAULT '',
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        version TEXT NOT NULL DEFAULT '1.0',
        status TEXT NOT NULL CHECK (status IN ('rascunho', 'ativo', 'revisao', 'arquivado')) DEFAULT 'ativo',
        is_shared INTEGER NOT NULL DEFAULT 1,
        steps_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_gestao_pops_owner ON gestao_pops(owner_user_id);
      CREATE INDEX IF NOT EXISTS idx_gestao_pops_status ON gestao_pops(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS gestao_kanban_boards (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        owner_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
        is_shared INTEGER NOT NULL DEFAULT 1,
        is_default INTEGER NOT NULL DEFAULT 0,
        order_index INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_gestao_kanban_boards_owner ON gestao_kanban_boards(owner_user_id);
      CREATE INDEX IF NOT EXISTS idx_gestao_kanban_boards_order ON gestao_kanban_boards(order_index);

      CREATE TABLE IF NOT EXISTS gestao_kanban_columns (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES gestao_kanban_boards(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        color TEXT NULL,
        mapped_status TEXT NOT NULL CHECK (mapped_status IN ('aberta', 'em_andamento', 'em_revisao', 'bloqueada', 'concluida', 'cancelada')) DEFAULT 'aberta',
        order_index INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_gestao_kanban_columns_board_order ON gestao_kanban_columns(board_id, order_index);

      CREATE TABLE IF NOT EXISTS gestao_demands (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        difficulty TEXT NOT NULL CHECK (difficulty IN ('simples', 'facil', 'medio', 'alta', 'critica')) DEFAULT 'medio',
        priority TEXT NOT NULL CHECK (priority IN ('procrastinar', 'baixa', 'medio', 'alta', 'critica')) DEFAULT 'medio',
        status TEXT NOT NULL CHECK (status IN ('aberta', 'em_andamento', 'em_revisao', 'bloqueada', 'concluida', 'cancelada')) DEFAULT 'aberta',
        in_kanban INTEGER NOT NULL DEFAULT 0,
        kanban_board_id TEXT NOT NULL DEFAULT 'default',
        kanban_column TEXT NOT NULL DEFAULT 'todo',
        kanban_order INTEGER NOT NULL DEFAULT 0,
        checklist_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        start_date TEXT NULL,
        due_date TEXT NULL,
        completed_at TEXT NULL,
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        assigned_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
        pop_id TEXT NULL REFERENCES gestao_pops(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_gestao_demands_owner ON gestao_demands(owner_user_id);
      CREATE INDEX IF NOT EXISTS idx_gestao_demands_assigned ON gestao_demands(assigned_user_id);
      CREATE INDEX IF NOT EXISTS idx_gestao_demands_due ON gestao_demands(due_date);

      CREATE TABLE IF NOT EXISTS gestao_schedule_items (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_by_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
        date TEXT NOT NULL,
        title TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        demand_id TEXT NULL REFERENCES gestao_demands(id) ON DELETE SET NULL,
        priority TEXT NOT NULL CHECK (priority IN ('procrastinar', 'baixa', 'medio', 'alta', 'critica')) DEFAULT 'medio',
        difficulty TEXT NOT NULL CHECK (difficulty IN ('simples', 'facil', 'medio', 'alta', 'critica')) DEFAULT 'medio',
        status TEXT NOT NULL CHECK (status IN ('pendente', 'em_andamento', 'concluida', 'parcial', 'reagendada', 'cancelada')) DEFAULT 'pendente',
        started_at TEXT NULL,
        completed_at TEXT NULL,
        qualification TEXT NULL CHECK (qualification IS NULL OR qualification IN ('excelente', 'adequada', 'parcial', 'nao_atendida')),
        qualification_score INTEGER NULL CHECK (qualification_score IS NULL OR (qualification_score >= 1 AND qualification_score <= 5)),
        qualification_notes TEXT NOT NULL DEFAULT '',
        order_index INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_gestao_schedule_user_date ON gestao_schedule_items(user_id, date, order_index);
      CREATE INDEX IF NOT EXISTS idx_gestao_schedule_demand ON gestao_schedule_items(demand_id);

      CREATE TABLE IF NOT EXISTS gestao_daily_reports (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        accomplishments TEXT NOT NULL DEFAULT '',
        blockers TEXT NOT NULL DEFAULT '',
        next_steps TEXT NOT NULL DEFAULT '',
        mood_status TEXT NOT NULL CHECK (mood_status IN ('otimo', 'estavel', 'atencao', 'critico')) DEFAULT 'estavel',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, date)
      );

      CREATE INDEX IF NOT EXISTS idx_gestao_daily_reports_date ON gestao_daily_reports(date);
    `);

    this.migrateGestaoDemandsIfNeeded();
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_gestao_demands_kanban
        ON gestao_demands(in_kanban, kanban_board_id, kanban_column, kanban_order);
    `);
    this.seedDefaultKanbanBoard();
    ensureResourceLinksSchema(this.db);
  }

  private migrateGestaoDemandsIfNeeded(): void {
    const tableRow = this.db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'gestao_demands'`)
      .get() as { sql?: string } | undefined;

    if (!tableRow?.sql) return;

    const cols = this.db
      .prepare(`PRAGMA table_info(gestao_demands)`)
      .all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    const hasBoardId = colNames.has('kanban_board_id');
    const hasLegacyCheck = /CHECK\s*\(\s*kanban_column\s+IN\s*\(/i.test(tableRow.sql);

    if (hasBoardId && !hasLegacyCheck) {
      return;
    }

    const boardIdSelectExpr = hasBoardId
      ? `COALESCE(NULLIF(TRIM(kanban_board_id), ''), '${DEFAULT_KANBAN_BOARD_ID}')`
      : `'${DEFAULT_KANBAN_BOARD_ID}'`;

    this.db.exec('PRAGMA foreign_keys = OFF;');
    try {
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(`
          DROP TABLE IF EXISTS gestao_demands_migrated;

          CREATE TABLE gestao_demands_migrated (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            difficulty TEXT NOT NULL CHECK (difficulty IN ('simples', 'facil', 'medio', 'alta', 'critica')) DEFAULT 'medio',
            priority TEXT NOT NULL CHECK (priority IN ('procrastinar', 'baixa', 'medio', 'alta', 'critica')) DEFAULT 'medio',
            status TEXT NOT NULL CHECK (status IN ('aberta', 'em_andamento', 'em_revisao', 'bloqueada', 'concluida', 'cancelada')) DEFAULT 'aberta',
            in_kanban INTEGER NOT NULL DEFAULT 0,
            kanban_board_id TEXT NOT NULL DEFAULT 'default',
            kanban_column TEXT NOT NULL DEFAULT 'todo',
            kanban_order INTEGER NOT NULL DEFAULT 0,
            checklist_json TEXT NOT NULL DEFAULT '[]',
            tags_json TEXT NOT NULL DEFAULT '[]',
            start_date TEXT NULL,
            due_date TEXT NULL,
            completed_at TEXT NULL,
            owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            assigned_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
            pop_id TEXT NULL REFERENCES gestao_pops(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          INSERT INTO gestao_demands_migrated (
            id, title, description, difficulty, priority, status,
            in_kanban, kanban_board_id, kanban_column, kanban_order,
            checklist_json, tags_json, start_date, due_date, completed_at,
            owner_user_id, assigned_user_id, pop_id, created_at, updated_at
          )
          SELECT
            id, title, description, difficulty, priority, status,
            in_kanban, ${boardIdSelectExpr}, kanban_column, kanban_order,
            checklist_json, tags_json, start_date, due_date, completed_at,
            owner_user_id, assigned_user_id, pop_id, created_at, updated_at
          FROM gestao_demands;

          DROP TABLE gestao_demands;
          ALTER TABLE gestao_demands_migrated RENAME TO gestao_demands;

          CREATE INDEX IF NOT EXISTS idx_gestao_demands_owner ON gestao_demands(owner_user_id);
          CREATE INDEX IF NOT EXISTS idx_gestao_demands_assigned ON gestao_demands(assigned_user_id);
          CREATE INDEX IF NOT EXISTS idx_gestao_demands_kanban ON gestao_demands(in_kanban, kanban_board_id, kanban_column, kanban_order);
          CREATE INDEX IF NOT EXISTS idx_gestao_demands_due ON gestao_demands(due_date);
        `);
        this.db.exec('COMMIT;');
      } catch (err) {
        try {
          this.db.exec('ROLLBACK;');
        } catch {
          // Preserva o erro original
        }
        throw err;
      }
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON;');
    }

    const fkErrors = this.db.prepare('PRAGMA foreign_key_check').all();
    if (fkErrors.length > 0) {
      throw new Error('Falha de integridade referencial após migração de gestao_demands.');
    }
  }

  private seedDefaultKanbanBoard(): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO gestao_kanban_boards (
          id, title, description, owner_user_id, is_shared, is_default, order_index, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, 1, 1, 0, ?, ?)`
      )
      .run(
        DEFAULT_KANBAN_BOARD_ID,
        'Quadro Padrão',
        'Quadro principal de tarefas complexas',
        now,
        now
      );

    const existingCols = this.db
      .prepare(`SELECT COUNT(*) AS total FROM gestao_kanban_columns WHERE board_id = ?`)
      .get(DEFAULT_KANBAN_BOARD_ID) as { total: number };

    if (Number(existingCols?.total ?? 0) === 0) {
      const insertCol = this.db.prepare(
        `INSERT INTO gestao_kanban_columns (
          id, board_id, title, description, color, mapped_status, order_index, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      KANBAN_COLUMNS.forEach((col, index) => {
        insertCol.run(
          col.id,
          DEFAULT_KANBAN_BOARD_ID,
          col.label,
          col.description,
          col.color,
          col.mappedStatus,
          index,
          now,
          now
        );
      });
    }
  }

  private getUserRowById(userId: string): UserLookupRow | null {
    const row = this.db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.role, u.supervisor_id, sup.display_name AS supervisor_name, u.active
         FROM users u
         LEFT JOIN users sup ON u.supervisor_id = sup.id
         WHERE u.id = ?`
      )
      .get(userId) as UserLookupRow | undefined;
    return row ?? null;
  }

  private listAllActiveTeamUsers(): GestaoTeamUser[] {
    const rows = this.db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.role, u.supervisor_id, sup.display_name AS supervisor_name, u.active
         FROM users u
         LEFT JOIN users sup ON u.supervisor_id = sup.id
         WHERE u.active = 1
         ORDER BY
           CASE u.role
             WHEN 'admin' THEN 1
             WHEN 'gerente' THEN 2
             WHEN 'supervisor' THEN 3
             ELSE 4
           END,
           u.display_name ASC`
      )
      .all() as unknown as UserLookupRow[];

    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      role: r.role,
      supervisorId: r.supervisor_id || null,
      supervisorName: r.supervisor_name || null,
      active: Boolean(r.active),
    }));
  }

  private canManageUser(
    actor: PublicUser,
    targetUserId: string,
    targetRole: GestaoUserRole,
    targetSupervisorId: string | null
  ): boolean {
    if (actor.role === 'admin' || actor.role === 'gerente') return true;
    if (targetUserId === actor.id) return true;
    if (actor.role === 'supervisor') {
      return targetRole === 'operador' && targetSupervisorId === actor.id;
    }
    return false;
  }

  private getTeamUsersForActor(actor: PublicUser, allActiveUsers: GestaoTeamUser[]): GestaoTeamUser[] {
    if (actor.role === 'admin' || actor.role === 'gerente') {
      return allActiveUsers;
    }
    if (actor.role === 'supervisor') {
      return allActiveUsers.filter(
        (u) => u.id === actor.id || (u.role === 'operador' && u.supervisorId === actor.id)
      );
    }
    return allActiveUsers.filter((u) => u.id === actor.id);
  }

  // ==================== DEMANDS ====================

  private getDemandPermissions(actor: PublicUser, row: any): {
    canView: boolean;
    canEdit: boolean;
    canDelete: boolean;
  } {
    const isAdminOrGerente = actor.role === 'admin' || actor.role === 'gerente';
    const isOwner = row.owner_user_id === actor.id;
    const isAssigned = row.assigned_user_id === actor.id;
    const isSupervisorOfOwner =
      actor.role === 'supervisor' &&
      row.owner_role === 'operador' &&
      row.owner_supervisor_id === actor.id;
    const isSupervisorOfAssigned =
      actor.role === 'supervisor' &&
      row.assigned_role === 'operador' &&
      row.assigned_supervisor_id === actor.id;

    const canView = isAdminOrGerente || isOwner || isAssigned || isSupervisorOfOwner || isSupervisorOfAssigned;
    const canEdit = canView;
    const canDelete = isAdminOrGerente || isOwner || isSupervisorOfOwner;

    return { canView, canEdit, canDelete };
  }

  private mapDemandRow(actor: PublicUser, row: any): GestaoDemand {
    const { canEdit, canDelete } = this.getDemandPermissions(actor, row);
    return {
      id: row.id,
      title: row.title,
      description: row.description || '',
      difficulty: row.difficulty as DemandDifficulty,
      priority: row.priority as DemandPriority,
      status: row.status as DemandStatus,
      inKanban: Boolean(row.in_kanban),
      kanbanBoardId: row.kanban_board_id || DEFAULT_KANBAN_BOARD_ID,
      kanbanColumn: row.kanban_column as KanbanColumnId,
      kanbanOrder: Number(row.kanban_order ?? 0),
      checklist: safeJsonParse<KanbanChecklistItem[]>(row.checklist_json, []),
      tags: safeJsonParse<string[]>(row.tags_json, []),
      startDate: row.start_date || null,
      dueDate: row.due_date || null,
      completedAt: row.completed_at || null,
      ownerUserId: row.owner_user_id,
      ownerName: row.owner_name,
      ownerRole: row.owner_role as GestaoUserRole,
      assignedUserId: row.assigned_user_id || null,
      assignedName: row.assigned_name || null,
      assignedRole: (row.assigned_role as GestaoUserRole | null) || null,
      popId: row.pop_id || null,
      popCode: row.pop_code || null,
      popTitle: row.pop_title || null,
      taskId: row.task_id || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      canEdit,
      canDelete,
    };
  }

  private getDemandRowById(id: string): any | null {
    const row = this.db
      .prepare(
        `SELECT
           d.*,
           o.display_name AS owner_name,
           o.role AS owner_role,
           o.supervisor_id AS owner_supervisor_id,
           a.display_name AS assigned_name,
           a.role AS assigned_role,
           a.supervisor_id AS assigned_supervisor_id,
           p.code AS pop_code,
           p.title AS pop_title,
           t.id AS task_id
         FROM gestao_demands d
         JOIN users o ON d.owner_user_id = o.id
         LEFT JOIN users a ON d.assigned_user_id = a.id
         LEFT JOIN gestao_pops p ON d.pop_id = p.id
         LEFT JOIN assigned_tasks t ON t.demand_id = d.id
         WHERE d.id = ?`
      )
      .get(id);
    return row ?? null;
  }

  private assertPopExists(popId: string): void {
    const row = this.db.prepare(`SELECT id FROM gestao_pops WHERE id = ?`).get(popId);
    if (!row) {
      throw new GestaoOperationError(400, 'POP vinculado não encontrado.');
    }
  }

  private assertDemandExists(demandId: string): void {
    const row = this.db.prepare(`SELECT id FROM gestao_demands WHERE id = ?`).get(demandId);
    if (!row) {
      throw new GestaoOperationError(400, 'Demanda vinculada não encontrada.');
    }
  }

  private assertAssignableTarget(actor: PublicUser, targetUserId: string, errorMessage: string): void {
    const target = this.getUserRowById(targetUserId);
    if (!target) {
      throw new GestaoOperationError(400, 'Usuário de destino não encontrado.');
    }
    const allowed = canAssignTaskTo(
      { id: actor.id, role: actor.role, supervisorId: actor.supervisorId },
      {
        id: target.id,
        role: target.role,
        supervisorId: target.supervisor_id,
        active: Boolean(target.active),
      }
    );
    if (!allowed) {
      throw new GestaoOperationError(403, errorMessage);
    }
  }

  public listDemands(actor: PublicUser, filters?: { userId?: string }): GestaoDemand[] {
    this.assertGestaoAccess(actor);
    let sql = `
      SELECT
        d.*,
        o.display_name AS owner_name,
        o.role AS owner_role,
        o.supervisor_id AS owner_supervisor_id,
        a.display_name AS assigned_name,
        a.role AS assigned_role,
        a.supervisor_id AS assigned_supervisor_id,
        p.code AS pop_code,
        p.title AS pop_title,
        t.id AS task_id
      FROM gestao_demands d
      JOIN users o ON d.owner_user_id = o.id
      LEFT JOIN users a ON d.assigned_user_id = a.id
      LEFT JOIN gestao_pops p ON d.pop_id = p.id
      LEFT JOIN assigned_tasks t ON t.demand_id = d.id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (actor.role === 'supervisor') {
      sql += ` AND (
        d.owner_user_id = ?
        OR d.assigned_user_id = ?
        OR (o.role = 'operador' AND o.supervisor_id = ?)
        OR (a.role = 'operador' AND a.supervisor_id = ?)
      )`;
      params.push(actor.id, actor.id, actor.id, actor.id);
    } else if (actor.role === 'operador') {
      sql += ` AND (d.owner_user_id = ? OR d.assigned_user_id = ?)`;
      params.push(actor.id, actor.id);
    }

    if (filters?.userId && filters.userId !== 'all') {
      sql += ` AND (d.owner_user_id = ? OR d.assigned_user_id = ?)`;
      params.push(filters.userId, filters.userId);
    }

    sql += ` ORDER BY d.updated_at DESC, d.created_at DESC`;

    const rows = this.db.prepare(sql).all(...params) as any[];
    const mapped = rows.map((r) => this.mapDemandRow(actor, r));
    return attachResourceLinksToDemands(this.db, actor, mapped);
  }

  public createDemand(actor: PublicUser, input: CreateDemandInput): GestaoDemand {
    this.assertGestaoAccess(actor);
    const title = normalizeRequiredTitle(input?.title, 'Título da demanda');
    const description = normalizeOptionalText(input?.description, '');
    const difficulty =
      input?.difficulty !== undefined
        ? assertEnum(input.difficulty, DEMAND_DIFFICULTIES, 'Dificuldade')
        : 'medio';
    const priority =
      input?.priority !== undefined
        ? assertEnum(input.priority, DEMAND_PRIORITIES, 'Prioridade')
        : 'medio';

    let kanbanBoardId = DEFAULT_KANBAN_BOARD_ID;
    if (input?.kanbanBoardId !== undefined && input?.kanbanBoardId !== null && input?.kanbanBoardId !== '') {
      if (typeof input.kanbanBoardId !== 'string') {
        throw new GestaoOperationError(400, 'Quadro Kanban inválido.');
      }
      kanbanBoardId = input.kanbanBoardId.trim() || DEFAULT_KANBAN_BOARD_ID;
    }
    const { columns: boardColumns } = this.resolveBoardAndColumnsForActor(kanbanBoardId, actor);

    const hasExplicitStatus = input?.status !== undefined;
    const hasExplicitColumn =
      input?.kanbanColumn !== undefined && input?.kanbanColumn !== null && input?.kanbanColumn !== '';

    let status: DemandStatus = hasExplicitStatus
      ? assertEnum(input.status, DEMAND_STATUSES, 'Status')
      : 'aberta';
    let kanbanColumn: KanbanColumnId;

    if (hasExplicitColumn) {
      if (typeof input.kanbanColumn !== 'string') {
        throw new GestaoOperationError(400, 'Coluna Kanban inválida.');
      }
      const trimmedCol = input.kanbanColumn.trim();
      const matchedCol = boardColumns.find((c) => c.id === trimmedCol);
      if (!matchedCol) {
        throw new GestaoOperationError(400, 'Coluna Kanban inválida para este quadro.');
      }
      kanbanColumn = matchedCol.id;
      if (!hasExplicitStatus) {
        status = resolveDemandStatusFromColumn(boardColumns, kanbanColumn, status);
      }
    } else {
      kanbanColumn = resolveKanbanColumnForStatus(boardColumns, status, 'todo');
    }

    const inKanban = Boolean(input?.inKanban);
    const checklist = normalizeChecklist(input?.checklist);
    const tags = normalizeTags(input?.tags);
    const startDate = normalizeOptionalNullableDate(input?.startDate, 'Data de início');
    const dueDate = normalizeOptionalNullableDate(input?.dueDate, 'Data de término');
    const rangeError = validateDateRange(startDate, dueDate);
    if (rangeError) {
      throw new GestaoOperationError(400, rangeError);
    }

    let assignedUserId: string | null = null;
    if (input?.assignedUserId !== undefined && input.assignedUserId !== null && input.assignedUserId !== '') {
      if (typeof input.assignedUserId !== 'string') {
        throw new GestaoOperationError(400, 'Responsável inválido.');
      }
      assignedUserId = input.assignedUserId.trim();
      if (assignedUserId) {
        this.assertAssignableTarget(
          actor,
          assignedUserId,
          'Você não tem permissão para atribuir demandas para este usuário.'
        );
      } else {
        assignedUserId = null;
      }
    }

    let popId: string | null = null;
    if (input?.popId !== undefined && input.popId !== null && input.popId !== '') {
      if (typeof input.popId !== 'string') {
        throw new GestaoOperationError(400, 'POP inválido.');
      }
      popId = input.popId.trim() || null;
      if (popId) {
        this.assertPopExists(popId);
      }
    }

    const now = new Date().toISOString();
    const completedAt = status === 'concluida' ? now : null;
    const id = crypto.randomUUID();

    return runInTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO gestao_demands (
            id, title, description, difficulty, priority, status,
            in_kanban, kanban_board_id, kanban_column, kanban_order, checklist_json, tags_json,
            start_date, due_date, completed_at, owner_user_id, assigned_user_id, pop_id,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          title,
          description,
          difficulty,
          priority,
          status,
          inKanban ? 1 : 0,
          kanbanBoardId,
          kanbanColumn,
          0,
          JSON.stringify(checklist),
          JSON.stringify(tags),
          startDate,
          dueDate,
          completedAt,
          actor.id,
          assignedUserId,
          popId,
          now,
          now
        );

      const inserted = this.getDemandRowById(id)!;
      syncTaskFromDemand(this.db, inserted);
      const demand = this.mapDemandRow(actor, this.getDemandRowById(id)!);
      return attachResourceLinksToDemands(this.db, actor, [demand])[0];
    });
  }

  public updateDemand(id: string, actor: PublicUser, input: UpdateDemandInput): GestaoDemand {
    this.assertGestaoAccess(actor);
    const existing = this.getDemandRowById(id);
    if (!existing) {
      throw new GestaoOperationError(404, 'Demanda não encontrada.');
    }
    const perms = this.getDemandPermissions(actor, existing);
    if (!perms.canEdit) {
      throw new GestaoOperationError(403, 'Você não tem permissão para editar esta demanda.');
    }

    const nextTitle =
      input?.title !== undefined ? normalizeRequiredTitle(input.title, 'Título da demanda') : existing.title;
    const nextDescription =
      input?.description !== undefined
        ? normalizeOptionalText(input.description, '')
        : existing.description || '';
    const nextDifficulty =
      input?.difficulty !== undefined
        ? assertEnum(input.difficulty, DEMAND_DIFFICULTIES, 'Dificuldade')
        : (existing.difficulty as DemandDifficulty);
    const nextPriority =
      input?.priority !== undefined
        ? assertEnum(input.priority, DEMAND_PRIORITIES, 'Prioridade')
        : (existing.priority as DemandPriority);

    const existingBoardId = existing.kanban_board_id || DEFAULT_KANBAN_BOARD_ID;
    const hasBoard = input?.kanbanBoardId !== undefined;
    let nextBoardId = existingBoardId;
    let boardColumns: GestaoKanbanColumn[];

    if (hasBoard) {
      if (typeof input.kanbanBoardId !== 'string' || !input.kanbanBoardId.trim()) {
        throw new GestaoOperationError(400, 'Quadro Kanban inválido.');
      }
      nextBoardId = input.kanbanBoardId.trim();
      boardColumns = this.resolveBoardAndColumnsForActor(nextBoardId, actor).columns;
    } else {
      boardColumns = this.getKanbanColumnsForBoard(nextBoardId);
      if (boardColumns.length === 0) {
        boardColumns = this.getKanbanColumnsForBoard(DEFAULT_KANBAN_BOARD_ID);
      }
    }

    const hasStatus = input?.status !== undefined;
    const hasColumn = input?.kanbanColumn !== undefined;

    let nextStatus = hasStatus
      ? assertEnum(input.status, DEMAND_STATUSES, 'Status')
      : (existing.status as DemandStatus);
    let nextKanbanColumn: KanbanColumnId;

    if (hasColumn) {
      if (typeof input.kanbanColumn !== 'string' || !input.kanbanColumn.trim()) {
        throw new GestaoOperationError(400, 'Coluna Kanban inválida.');
      }
      const trimmedCol = input.kanbanColumn.trim();
      const matchedCol = boardColumns.find((c) => c.id === trimmedCol);
      if (!matchedCol) {
        throw new GestaoOperationError(400, 'Coluna Kanban inválida para este quadro.');
      }
      nextKanbanColumn = matchedCol.id;
    } else if (nextBoardId !== existingBoardId) {
      nextKanbanColumn = resolveKanbanColumnForStatus(
        boardColumns,
        nextStatus,
        existing.kanban_column as KanbanColumnId
      );
    } else {
      nextKanbanColumn = existing.kanban_column as KanbanColumnId;
    }

    if (hasColumn && !hasStatus) {
      nextStatus = resolveDemandStatusFromColumn(boardColumns, nextKanbanColumn, nextStatus);
    } else if (hasStatus && !hasColumn) {
      nextKanbanColumn = resolveKanbanColumnForStatus(boardColumns, nextStatus, nextKanbanColumn);
    } else if (hasColumn && hasStatus) {
      if (
        (nextKanbanColumn !== existing.kanban_column || nextBoardId !== existingBoardId) &&
        nextStatus === existing.status
      ) {
        nextStatus = resolveDemandStatusFromColumn(boardColumns, nextKanbanColumn, nextStatus);
      } else if (
        nextStatus !== existing.status &&
        nextKanbanColumn === existing.kanban_column &&
        nextBoardId === existingBoardId
      ) {
        nextKanbanColumn = resolveKanbanColumnForStatus(boardColumns, nextStatus, nextKanbanColumn);
      }
    }

    const nextInKanban =
      input?.inKanban !== undefined ? Boolean(input.inKanban) : Boolean(existing.in_kanban);

    let nextKanbanOrder = Number(existing.kanban_order ?? 0);
    if (input?.kanbanOrder !== undefined) {
      const n = Number(input.kanbanOrder);
      if (!Number.isFinite(n)) {
        throw new GestaoOperationError(400, 'Ordem do Kanban inválida.');
      }
      nextKanbanOrder = Math.trunc(n);
    }

    const nextChecklist =
      input?.checklist !== undefined
        ? normalizeChecklist(input.checklist)
        : safeJsonParse<KanbanChecklistItem[]>(existing.checklist_json, []);
    const nextTags =
      input?.tags !== undefined
        ? normalizeTags(input.tags)
        : safeJsonParse<string[]>(existing.tags_json, []);

    const nextStartDate =
      input?.startDate !== undefined
        ? normalizeOptionalNullableDate(input.startDate, 'Data de início')
        : (existing.start_date || null);
    const nextDueDate =
      input?.dueDate !== undefined
        ? normalizeOptionalNullableDate(input.dueDate, 'Data de término')
        : (existing.due_date || null);

    const rangeError = validateDateRange(nextStartDate, nextDueDate);
    if (rangeError) {
      throw new GestaoOperationError(400, rangeError);
    }

    let nextAssignedUserId: string | null = existing.assigned_user_id || null;
    if ('assignedUserId' in (input || {})) {
      const rawAssigned = input.assignedUserId;
      const requestedAssigned =
        rawAssigned === null || rawAssigned === undefined || rawAssigned === ''
          ? null
          : typeof rawAssigned === 'string'
            ? rawAssigned.trim() || null
            : (() => {
                throw new GestaoOperationError(400, 'Responsável inválido.');
              })();

      if (requestedAssigned !== nextAssignedUserId) {
        if (requestedAssigned !== null) {
          this.assertAssignableTarget(
            actor,
            requestedAssigned,
            'Você não tem permissão para atribuir demandas para este usuário.'
          );
        } else if (!perms.canDelete) {
          throw new GestaoOperationError(403, 'Você não tem permissão para remover o responsável desta demanda.');
        }
        nextAssignedUserId = requestedAssigned;
      }
    }

    let nextPopId: string | null = existing.pop_id || null;
    if ('popId' in (input || {})) {
      const rawPop = input.popId;
      if (rawPop === null || rawPop === undefined || rawPop === '') {
        nextPopId = null;
      } else if (typeof rawPop === 'string') {
        const trimmed = rawPop.trim();
        if (!trimmed) {
          nextPopId = null;
        } else {
          this.assertPopExists(trimmed);
          nextPopId = trimmed;
        }
      } else {
        throw new GestaoOperationError(400, 'POP inválido.');
      }
    }

    const now = new Date().toISOString();
    const nextCompletedAt =
      nextStatus === 'concluida' ? existing.completed_at || now : null;

    return runInTransaction(this.db, () => {
      this.db
        .prepare(
          `UPDATE gestao_demands SET
             title = ?,
             description = ?,
             difficulty = ?,
             priority = ?,
             status = ?,
             in_kanban = ?,
             kanban_board_id = ?,
             kanban_column = ?,
             kanban_order = ?,
             checklist_json = ?,
             tags_json = ?,
             start_date = ?,
             due_date = ?,
             completed_at = ?,
             assigned_user_id = ?,
             pop_id = ?,
             updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextTitle,
          nextDescription,
          nextDifficulty,
          nextPriority,
          nextStatus,
          nextInKanban ? 1 : 0,
          nextBoardId,
          nextKanbanColumn,
          nextKanbanOrder,
          JSON.stringify(nextChecklist),
          JSON.stringify(nextTags),
          nextStartDate,
          nextDueDate,
          nextCompletedAt,
          nextAssignedUserId,
          nextPopId,
          now,
          id
        );

      const updated = this.getDemandRowById(id)!;
      syncTaskFromDemand(this.db, updated);
      const demand = this.mapDemandRow(actor, this.getDemandRowById(id)!);
      return attachResourceLinksToDemands(this.db, actor, [demand])[0];
    });
  }

  public updateDemandKanban(id: string, actor: PublicUser, input: UpdateKanbanInput): GestaoDemand {
    this.assertGestaoAccess(actor);
    const existing = this.getDemandRowById(id);
    if (!existing) {
      throw new GestaoOperationError(404, 'Demanda não encontrada.');
    }
    const perms = this.getDemandPermissions(actor, existing);
    if (!perms.canEdit) {
      throw new GestaoOperationError(403, 'Você não tem permissão para movimentar este card no Kanban.');
    }

    const existingBoardId = existing.kanban_board_id || DEFAULT_KANBAN_BOARD_ID;
    const hasBoard = input?.kanbanBoardId !== undefined;
    let nextBoardId = existingBoardId;
    let boardColumns: GestaoKanbanColumn[];

    if (hasBoard) {
      if (typeof input.kanbanBoardId !== 'string' || !input.kanbanBoardId.trim()) {
        throw new GestaoOperationError(400, 'Quadro Kanban inválido.');
      }
      nextBoardId = input.kanbanBoardId.trim();
      boardColumns = this.resolveBoardAndColumnsForActor(nextBoardId, actor).columns;
    } else {
      boardColumns = this.getKanbanColumnsForBoard(nextBoardId);
      if (boardColumns.length === 0) {
        boardColumns = this.getKanbanColumnsForBoard(DEFAULT_KANBAN_BOARD_ID);
      }
    }

    const nextInKanban =
      input?.inKanban !== undefined ? Boolean(input.inKanban) : Boolean(existing.in_kanban);
    const hasColumn = input?.kanbanColumn !== undefined;
    let nextKanbanColumn: KanbanColumnId;

    if (hasColumn) {
      if (typeof input.kanbanColumn !== 'string' || !input.kanbanColumn.trim()) {
        throw new GestaoOperationError(400, 'Coluna Kanban inválida.');
      }
      const trimmedCol = input.kanbanColumn.trim();
      const matchedCol = boardColumns.find((c) => c.id === trimmedCol);
      if (!matchedCol) {
        throw new GestaoOperationError(400, 'Coluna Kanban inválida para este quadro.');
      }
      nextKanbanColumn = matchedCol.id;
    } else if (nextBoardId !== existingBoardId) {
      nextKanbanColumn = resolveKanbanColumnForStatus(
        boardColumns,
        existing.status as DemandStatus,
        existing.kanban_column as KanbanColumnId
      );
    } else {
      nextKanbanColumn = existing.kanban_column as KanbanColumnId;
    }

    const nextStatus = hasColumn
      ? resolveDemandStatusFromColumn(boardColumns, nextKanbanColumn, existing.status as DemandStatus)
      : (existing.status as DemandStatus);

    let nextKanbanOrder = Number(existing.kanban_order ?? 0);
    if (input?.kanbanOrder !== undefined) {
      const n = Number(input.kanbanOrder);
      if (!Number.isFinite(n)) {
        throw new GestaoOperationError(400, 'Ordem do Kanban inválida.');
      }
      nextKanbanOrder = Math.trunc(n);
    }

    const nextChecklist =
      input?.checklist !== undefined
        ? normalizeChecklist(input.checklist)
        : safeJsonParse<KanbanChecklistItem[]>(existing.checklist_json, []);

    const now = new Date().toISOString();
    const nextCompletedAt =
      nextStatus === 'concluida' ? existing.completed_at || now : null;

    return runInTransaction(this.db, () => {
      this.db
        .prepare(
          `UPDATE gestao_demands SET
             in_kanban = ?,
             kanban_board_id = ?,
             kanban_column = ?,
             kanban_order = ?,
             checklist_json = ?,
             status = ?,
             completed_at = ?,
             updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextInKanban ? 1 : 0,
          nextBoardId,
          nextKanbanColumn,
          nextKanbanOrder,
          JSON.stringify(nextChecklist),
          nextStatus,
          nextCompletedAt,
          now,
          id
        );

      const updated = this.getDemandRowById(id)!;
      syncTaskFromDemand(this.db, updated);
      const demand = this.mapDemandRow(actor, this.getDemandRowById(id)!);
      return attachResourceLinksToDemands(this.db, actor, [demand])[0];
    });
  }

  public deleteDemand(id: string, actor: PublicUser): void {
    this.assertGestaoAccess(actor);
    const existing = this.getDemandRowById(id);
    if (!existing) {
      throw new GestaoOperationError(404, 'Demanda não encontrada.');
    }
    const perms = this.getDemandPermissions(actor, existing);
    if (!perms.canDelete) {
      throw new GestaoOperationError(403, 'Você não tem permissão para excluir esta demanda.');
    }
    runInTransaction(this.db, () => {
      deleteResourceLinksForEntity(this.db, 'demand', id);
      if (existing.task_id) {
        deleteResourceLinksForEntity(this.db, 'task', existing.task_id);
      }
      deleteSyncedTaskForDemand(this.db, id);
      this.db.prepare(`DELETE FROM gestao_demands WHERE id = ?`).run(id);
    });
  }

  // ==================== POPS ====================

  private getPopPermissions(actor: PublicUser, row: any): {
    canView: boolean;
    canEdit: boolean;
    canDelete: boolean;
  } {
    const isAdminOrGerente = actor.role === 'admin' || actor.role === 'gerente';
    const isOwner = row.owner_user_id === actor.id;
    const isSupervisorOfOwner =
      actor.role === 'supervisor' &&
      row.owner_role === 'operador' &&
      row.owner_supervisor_id === actor.id;
    const isPublicActive = Boolean(row.is_shared) && row.status !== 'arquivado';

    const canView = isAdminOrGerente || isOwner || isSupervisorOfOwner || isPublicActive;
    const canManage = isAdminOrGerente || isOwner || isSupervisorOfOwner;

    return { canView, canEdit: canManage, canDelete: canManage };
  }

  private mapPopRow(actor: PublicUser, row: any): GestaoPop {
    const { canEdit, canDelete } = this.getPopPermissions(actor, row);
    return {
      id: row.id,
      code: row.code,
      title: row.title,
      category: row.category || 'Geral',
      area: row.area || 'Operações',
      objective: row.objective || '',
      ownerUserId: row.owner_user_id,
      ownerName: row.owner_name,
      ownerRole: row.owner_role as GestaoUserRole,
      version: row.version || '1.0',
      status: row.status as PopStatus,
      isShared: Boolean(row.is_shared),
      steps: safeJsonParse<PopStep[]>(row.steps_json, []),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      canEdit,
      canDelete,
    };
  }

  private getPopRowById(id: string): any | null {
    const row = this.db
      .prepare(
        `SELECT
           p.*,
           o.display_name AS owner_name,
           o.role AS owner_role,
           o.supervisor_id AS owner_supervisor_id
         FROM gestao_pops p
         JOIN users o ON p.owner_user_id = o.id
         WHERE p.id = ?`
      )
      .get(id);
    return row ?? null;
  }

  private generatePopCode(): string {
    const countRow = this.db.prepare(`SELECT COUNT(*) AS total FROM gestao_pops`).get() as {
      total: number;
    };
    const nextNum = Number(countRow?.total ?? 0) + 1;
    return `POP-${String(nextNum).padStart(3, '0')}`;
  }

  public listPops(actor: PublicUser): GestaoPop[] {
    this.assertGestaoAccess(actor);
    let sql = `
      SELECT
        p.*,
        o.display_name AS owner_name,
        o.role AS owner_role,
        o.supervisor_id AS owner_supervisor_id
      FROM gestao_pops p
      JOIN users o ON p.owner_user_id = o.id
    `;
    const params: any[] = [];

    if (actor.role === 'supervisor') {
      sql += ` WHERE (
        (p.is_shared = 1 AND p.status != 'arquivado')
        OR p.owner_user_id = ?
        OR (o.role = 'operador' AND o.supervisor_id = ?)
      )`;
      params.push(actor.id, actor.id);
    } else if (actor.role === 'operador') {
      sql += ` WHERE (
        (p.is_shared = 1 AND p.status != 'arquivado')
        OR p.owner_user_id = ?
      )`;
      params.push(actor.id);
    }

    sql += ` ORDER BY p.updated_at DESC, p.created_at DESC`;

    const rows = this.db.prepare(sql).all(...params) as any[];
    const mapped = rows.map((r) => this.mapPopRow(actor, r));
    return attachResourceLinksToPops(this.db, actor, mapped);
  }

  public createPop(actor: PublicUser, input: CreatePopInput): GestaoPop {
    this.assertGestaoAccess(actor);
    const title = normalizeRequiredTitle(input?.title, 'Título do POP');
    const rawCode = normalizeOptionalText(input?.code, '');
    const code = rawCode || this.generatePopCode();
    const category = normalizeOptionalText(input?.category, '') || 'Geral';
    const area = normalizeOptionalText(input?.area, '') || 'Operações';
    const objective = normalizeOptionalText(input?.objective, '');
    const version = normalizeOptionalText(input?.version, '') || '1.0';
    const status: PopStatus =
      input?.status !== undefined
        ? assertEnum(input.status, POP_STATUSES, 'Status do POP')
        : 'ativo';
    const isShared = input?.isShared !== undefined ? Boolean(input.isShared) : true;
    const steps = normalizePopSteps(input?.steps, undefined);

    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    this.db
      .prepare(
        `INSERT INTO gestao_pops (
          id, code, title, category, area, objective, owner_user_id,
          version, status, is_shared, steps_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        code,
        title,
        category,
        area,
        objective,
        actor.id,
        version,
        status,
        isShared ? 1 : 0,
        JSON.stringify(steps),
        now,
        now
      );

    const pop = this.mapPopRow(actor, this.getPopRowById(id)!);
    return attachResourceLinksToPops(this.db, actor, [pop])[0];
  }

  public updatePop(id: string, actor: PublicUser, input: UpdatePopInput): GestaoPop {
    this.assertGestaoAccess(actor);
    const existing = this.getPopRowById(id);
    if (!existing) {
      throw new GestaoOperationError(404, 'POP não encontrado.');
    }
    const perms = this.getPopPermissions(actor, existing);
    if (!perms.canEdit) {
      throw new GestaoOperationError(403, 'Você não tem permissão para editar este POP.');
    }

    const nextTitle =
      input?.title !== undefined ? normalizeRequiredTitle(input.title, 'Título do POP') : existing.title;
    const nextCode =
      input?.code !== undefined
        ? normalizeOptionalText(input.code, '') || existing.code
        : existing.code;
    const nextCategory =
      input?.category !== undefined
        ? normalizeOptionalText(input.category, '') || 'Geral'
        : existing.category;
    const nextArea =
      input?.area !== undefined
        ? normalizeOptionalText(input.area, '') || 'Operações'
        : existing.area;
    const nextObjective =
      input?.objective !== undefined
        ? normalizeOptionalText(input.objective, '')
        : existing.objective;
    const nextVersion =
      input?.version !== undefined
        ? normalizeOptionalText(input.version, '') || '1.0'
        : existing.version;
    const nextStatus =
      input?.status !== undefined
        ? assertEnum(input.status, POP_STATUSES, 'Status do POP')
        : (existing.status as PopStatus);
    const nextIsShared =
      input?.isShared !== undefined ? Boolean(input.isShared) : Boolean(existing.is_shared);
    const nextSteps =
      input?.steps !== undefined
        ? normalizePopSteps(input.steps, id)
        : safeJsonParse<PopStep[]>(existing.steps_json, []);

    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE gestao_pops SET
           code = ?,
           title = ?,
           category = ?,
           area = ?,
           objective = ?,
           version = ?,
           status = ?,
           is_shared = ?,
           steps_json = ?,
           updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextCode,
        nextTitle,
        nextCategory,
        nextArea,
        nextObjective,
        nextVersion,
        nextStatus,
        nextIsShared ? 1 : 0,
        JSON.stringify(nextSteps),
        now,
        id
      );

    const pop = this.mapPopRow(actor, this.getPopRowById(id)!);
    return attachResourceLinksToPops(this.db, actor, [pop])[0];
  }

  public deletePop(id: string, actor: PublicUser): void {
    this.assertGestaoAccess(actor);
    const existing = this.getPopRowById(id);
    if (!existing) {
      throw new GestaoOperationError(404, 'POP não encontrado.');
    }
    const perms = this.getPopPermissions(actor, existing);
    if (!perms.canDelete) {
      throw new GestaoOperationError(403, 'Você não tem permissão para excluir este POP.');
    }
    runInTransaction(this.db, () => {
      deleteResourceLinksForEntity(this.db, 'pop', id);
      this.db.prepare(`DELETE FROM gestao_pops WHERE id = ?`).run(id);
    });
  }

  // ==================== SCHEDULE ITEMS ====================

  private getSchedulePermissions(actor: PublicUser, row: any): {
    canView: boolean;
    canEdit: boolean;
    canDelete: boolean;
  } {
    const isAdminOrGerente = actor.role === 'admin' || actor.role === 'gerente';
    const isExecutor = row.user_id === actor.id;
    const isCreator = row.created_by_user_id === actor.id;
    const isSupervisorOfExecutor =
      actor.role === 'supervisor' &&
      row.user_role === 'operador' &&
      row.user_supervisor_id === actor.id;

    const canView = isAdminOrGerente || isExecutor || isSupervisorOfExecutor;
    const canEdit = isAdminOrGerente || isExecutor || isCreator || isSupervisorOfExecutor;
    const canDelete =
      isAdminOrGerente ||
      isCreator ||
      (row.created_by_user_id === null && isExecutor) ||
      isSupervisorOfExecutor;

    return { canView, canEdit, canDelete };
  }

  private mapScheduleRow(actor: PublicUser, row: any): GestaoScheduleItem {
    const { canEdit, canDelete } = this.getSchedulePermissions(actor, row);
    return {
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      userRole: row.user_role as GestaoUserRole,
      createdByUserId: row.created_by_user_id || null,
      createdByName: row.created_by_name || null,
      createdByRole: (row.created_by_role as GestaoUserRole | null) || null,
      date: row.date,
      title: row.title,
      notes: row.notes || '',
      demandId: row.demand_id || null,
      demandTitle: row.demand_title || null,
      priority: row.priority as DemandPriority,
      difficulty: row.difficulty as DemandDifficulty,
      status: row.status as ScheduleItemStatus,
      startedAt: row.started_at || null,
      completedAt: row.completed_at || null,
      qualification: (row.qualification as ActivityQualification | null) || null,
      qualificationScore:
        row.qualification_score !== null && row.qualification_score !== undefined
          ? Number(row.qualification_score)
          : null,
      qualificationNotes: row.qualification_notes || '',
      orderIndex: Number(row.order_index ?? 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      canEdit,
      canDelete,
    };
  }

  private getScheduleRowById(id: string): any | null {
    const row = this.db
      .prepare(
        `SELECT
           s.*,
           u.display_name AS user_name,
           u.role AS user_role,
           u.supervisor_id AS user_supervisor_id,
           cb.display_name AS created_by_name,
           cb.role AS created_by_role,
           d.title AS demand_title
         FROM gestao_schedule_items s
         JOIN users u ON s.user_id = u.id
         LEFT JOIN users cb ON s.created_by_user_id = cb.id
         LEFT JOIN gestao_demands d ON s.demand_id = d.id
         WHERE s.id = ?`
      )
      .get(id);
    return row ?? null;
  }

  public listScheduleItems(
    actor: PublicUser,
    filters?: { date?: string; month?: string; userId?: string }
  ): GestaoScheduleItem[] {
    this.assertGestaoAccess(actor);
    let sql = `
      SELECT
        s.*,
        u.display_name AS user_name,
        u.role AS user_role,
        u.supervisor_id AS user_supervisor_id,
        cb.display_name AS created_by_name,
        cb.role AS created_by_role,
        d.title AS demand_title
      FROM gestao_schedule_items s
      JOIN users u ON s.user_id = u.id
      LEFT JOIN users cb ON s.created_by_user_id = cb.id
      LEFT JOIN gestao_demands d ON s.demand_id = d.id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (actor.role === 'supervisor') {
      sql += ` AND (s.user_id = ? OR (u.role = 'operador' AND u.supervisor_id = ?))`;
      params.push(actor.id, actor.id);
    } else if (actor.role === 'operador') {
      sql += ` AND s.user_id = ?`;
      params.push(actor.id);
    }

    if (filters?.date && isValidIsoDate(filters.date)) {
      sql += ` AND s.date = ?`;
      params.push(filters.date);
    } else if (filters?.month && MONTH_KEY_REGEX.test(filters.month)) {
      sql += ` AND s.date LIKE ?`;
      params.push(`${filters.month}-%`);
    }

    if (filters?.userId && filters.userId !== 'all') {
      sql += ` AND s.user_id = ?`;
      params.push(filters.userId);
    }

    sql += ` ORDER BY s.date ASC, s.order_index ASC, s.created_at ASC`;

    const rows = this.db.prepare(sql).all(...params) as any[];
    const mapped = rows.map((r) => this.mapScheduleRow(actor, r));
    return attachResourceLinksToScheduleItems(this.db, actor, mapped);
  }

  public createScheduleItem(actor: PublicUser, input: CreateScheduleItemInput): GestaoScheduleItem {
    this.assertGestaoAccess(actor);
    const targetUserId =
      typeof input?.userId === 'string' && input.userId.trim() ? input.userId.trim() : actor.id;

    this.assertAssignableTarget(
      actor,
      targetUserId,
      'Você não tem permissão para criar atividades no cronograma deste usuário.'
    );

    if (!input?.date || typeof input.date !== 'string' || !isValidIsoDate(input.date.trim())) {
      throw new GestaoOperationError(400, 'Data da atividade inválida. Use o formato AAAA-MM-DD.');
    }
    const date = input.date.trim();
    const title = normalizeRequiredTitle(input?.title, 'Título da atividade');
    const notes = normalizeOptionalText(input?.notes, '');

    let demandId: string | null = null;
    if (input?.demandId !== undefined && input.demandId !== null && input.demandId !== '') {
      if (typeof input.demandId !== 'string') {
        throw new GestaoOperationError(400, 'Demanda vinculada inválida.');
      }
      demandId = input.demandId.trim() || null;
      if (demandId) {
        this.assertDemandExists(demandId);
      }
    }

    const priority =
      input?.priority !== undefined
        ? assertEnum(input.priority, DEMAND_PRIORITIES, 'Prioridade')
        : 'medio';
    const difficulty =
      input?.difficulty !== undefined
        ? assertEnum(input.difficulty, DEMAND_DIFFICULTIES, 'Dificuldade')
        : 'medio';
    const status =
      input?.status !== undefined
        ? assertEnum(input.status, SCHEDULE_STATUSES, 'Status')
        : 'pendente';

    const startedAt = normalizeOptionalNullableTime(input?.startedAt);
    const completedAt = normalizeOptionalNullableTime(input?.completedAt);
    const timeError = validateScheduleTimes(date, startedAt, completedAt);
    if (timeError) {
      throw new GestaoOperationError(400, timeError);
    }

    const qualification =
      input?.qualification !== undefined && input.qualification !== null
        ? assertEnum(input.qualification, ACTIVITY_QUALIFICATIONS, 'Qualificação')
        : null;
    const qualificationScore = normalizeQualificationScore(input?.qualificationScore);
    const qualificationNotes = normalizeOptionalText(input?.qualificationNotes, '');

    let orderIndex = 0;
    if (input?.orderIndex !== undefined) {
      const n = Number(input.orderIndex);
      if (!Number.isFinite(n)) {
        throw new GestaoOperationError(400, 'Ordem do cronograma inválida.');
      }
      orderIndex = Math.trunc(n);
    } else {
      const maxRow = this.db
        .prepare(
          `SELECT COALESCE(MAX(order_index), -1) AS max_order
           FROM gestao_schedule_items
           WHERE user_id = ? AND date = ?`
        )
        .get(targetUserId, date) as { max_order: number };
      orderIndex = Number(maxRow?.max_order ?? -1) + 1;
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    this.db
      .prepare(
        `INSERT INTO gestao_schedule_items (
          id, user_id, created_by_user_id, date, title, notes, demand_id,
          priority, difficulty, status, started_at, completed_at,
          qualification, qualification_score, qualification_notes,
          order_index, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        targetUserId,
        actor.id,
        date,
        title,
        notes,
        demandId,
        priority,
        difficulty,
        status,
        startedAt,
        completedAt,
        qualification,
        qualificationScore,
        qualificationNotes,
        orderIndex,
        now,
        now
      );

    const item = this.mapScheduleRow(actor, this.getScheduleRowById(id)!);
    return attachResourceLinksToScheduleItems(this.db, actor, [item])[0];
  }

  public updateScheduleItem(
    id: string,
    actor: PublicUser,
    input: UpdateScheduleItemInput
  ): GestaoScheduleItem {
    this.assertGestaoAccess(actor);
    const existing = this.getScheduleRowById(id);
    if (!existing) {
      throw new GestaoOperationError(404, 'Atividade do cronograma não encontrada.');
    }
    const perms = this.getSchedulePermissions(actor, existing);
    if (!perms.canEdit) {
      throw new GestaoOperationError(403, 'Você não tem permissão para editar esta atividade.');
    }

    let nextDate = existing.date as string;
    if (input?.date !== undefined) {
      if (typeof input.date !== 'string' || !isValidIsoDate(input.date.trim())) {
        throw new GestaoOperationError(400, 'Data da atividade inválida. Use o formato AAAA-MM-DD.');
      }
      nextDate = input.date.trim();
    }

    const nextTitle =
      input?.title !== undefined
        ? normalizeRequiredTitle(input.title, 'Título da atividade')
        : existing.title;
    const nextNotes =
      input?.notes !== undefined ? normalizeOptionalText(input.notes, '') : existing.notes || '';

    let nextDemandId: string | null = existing.demand_id || null;
    if ('demandId' in (input || {})) {
      const rawDemand = input.demandId;
      if (rawDemand === null || rawDemand === undefined || rawDemand === '') {
        nextDemandId = null;
      } else if (typeof rawDemand === 'string') {
        const trimmed = rawDemand.trim();
        if (!trimmed) {
          nextDemandId = null;
        } else {
          this.assertDemandExists(trimmed);
          nextDemandId = trimmed;
        }
      } else {
        throw new GestaoOperationError(400, 'Demanda vinculada inválida.');
      }
    }

    const nextPriority =
      input?.priority !== undefined
        ? assertEnum(input.priority, DEMAND_PRIORITIES, 'Prioridade')
        : (existing.priority as DemandPriority);
    const nextDifficulty =
      input?.difficulty !== undefined
        ? assertEnum(input.difficulty, DEMAND_DIFFICULTIES, 'Dificuldade')
        : (existing.difficulty as DemandDifficulty);
    const nextStatus =
      input?.status !== undefined
        ? assertEnum(input.status, SCHEDULE_STATUSES, 'Status')
        : (existing.status as ScheduleItemStatus);

    const nextStartedAt =
      'startedAt' in (input || {})
        ? normalizeOptionalNullableTime(input.startedAt)
        : (existing.started_at || null);
    const nextCompletedAt =
      'completedAt' in (input || {})
        ? normalizeOptionalNullableTime(input.completedAt)
        : (existing.completed_at || null);

    const timeError = validateScheduleTimes(nextDate, nextStartedAt, nextCompletedAt);
    if (timeError) {
      throw new GestaoOperationError(400, timeError);
    }

    let nextQualification: ActivityQualification | null =
      (existing.qualification as ActivityQualification | null) || null;
    if ('qualification' in (input || {})) {
      if (input.qualification === null || input.qualification === undefined || input.qualification === ('' as any)) {
        nextQualification = null;
      } else {
        nextQualification = assertEnum(input.qualification, ACTIVITY_QUALIFICATIONS, 'Qualificação');
      }
    }

    const nextQualificationScore =
      'qualificationScore' in (input || {})
        ? normalizeQualificationScore(input.qualificationScore)
        : existing.qualification_score !== null && existing.qualification_score !== undefined
          ? Number(existing.qualification_score)
          : null;

    const nextQualificationNotes =
      input?.qualificationNotes !== undefined
        ? normalizeOptionalText(input.qualificationNotes, '')
        : existing.qualification_notes || '';

    let nextOrderIndex = Number(existing.order_index ?? 0);
    if (input?.orderIndex !== undefined) {
      const n = Number(input.orderIndex);
      if (!Number.isFinite(n)) {
        throw new GestaoOperationError(400, 'Ordem do cronograma inválida.');
      }
      nextOrderIndex = Math.trunc(n);
    }

    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE gestao_schedule_items SET
           date = ?,
           title = ?,
           notes = ?,
           demand_id = ?,
           priority = ?,
           difficulty = ?,
           status = ?,
           started_at = ?,
           completed_at = ?,
           qualification = ?,
           qualification_score = ?,
           qualification_notes = ?,
           order_index = ?,
           updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextDate,
        nextTitle,
        nextNotes,
        nextDemandId,
        nextPriority,
        nextDifficulty,
        nextStatus,
        nextStartedAt,
        nextCompletedAt,
        nextQualification,
        nextQualificationScore,
        nextQualificationNotes,
        nextOrderIndex,
        now,
        id
      );

    const item = this.mapScheduleRow(actor, this.getScheduleRowById(id)!);
    return attachResourceLinksToScheduleItems(this.db, actor, [item])[0];
  }

  public deleteScheduleItem(id: string, actor: PublicUser): void {
    this.assertGestaoAccess(actor);
    const existing = this.getScheduleRowById(id);
    if (!existing) {
      throw new GestaoOperationError(404, 'Atividade do cronograma não encontrada.');
    }
    const perms = this.getSchedulePermissions(actor, existing);
    if (!perms.canDelete) {
      throw new GestaoOperationError(403, 'Você não tem permissão para excluir esta atividade.');
    }
    runInTransaction(this.db, () => {
      deleteResourceLinksForEntity(this.db, 'schedule_item', id);
      this.db.prepare(`DELETE FROM gestao_schedule_items WHERE id = ?`).run(id);
    });
  }

  // ==================== DAILY REPORTS ====================

  private getDailyReportPermissions(actor: PublicUser, row: any): {
    canView: boolean;
    canEdit: boolean;
    canDelete: boolean;
  } {
    const canManage = this.canManageUser(
      actor,
      row.user_id,
      row.user_role as GestaoUserRole,
      row.user_supervisor_id || null
    );
    return { canView: canManage, canEdit: canManage, canDelete: canManage };
  }

  private mapDailyReportRow(actor: PublicUser, row: any): GestaoDailyReport {
    const { canEdit, canDelete } = this.getDailyReportPermissions(actor, row);
    return {
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      userRole: row.user_role as GestaoUserRole,
      date: row.date,
      summary: row.summary || '',
      accomplishments: row.accomplishments || '',
      blockers: row.blockers || '',
      nextSteps: row.next_steps || '',
      moodStatus: row.mood_status as DailyMoodStatus,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      canEdit,
      canDelete,
    };
  }

  private getDailyReportRowById(id: string): any | null {
    const row = this.db
      .prepare(
        `SELECT
           r.*,
           u.display_name AS user_name,
           u.role AS user_role,
           u.supervisor_id AS user_supervisor_id
         FROM gestao_daily_reports r
         JOIN users u ON r.user_id = u.id
         WHERE r.id = ?`
      )
      .get(id);
    return row ?? null;
  }

  public listDailyReports(
    actor: PublicUser,
    filters?: { date?: string; month?: string; userId?: string }
  ): GestaoDailyReport[] {
    this.assertGestaoAccess(actor);
    let sql = `
      SELECT
        r.*,
        u.display_name AS user_name,
        u.role AS user_role,
        u.supervisor_id AS user_supervisor_id
      FROM gestao_daily_reports r
      JOIN users u ON r.user_id = u.id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (actor.role === 'supervisor') {
      sql += ` AND (r.user_id = ? OR (u.role = 'operador' AND u.supervisor_id = ?))`;
      params.push(actor.id, actor.id);
    } else if (actor.role === 'operador') {
      sql += ` AND r.user_id = ?`;
      params.push(actor.id);
    }

    if (filters?.date && isValidIsoDate(filters.date)) {
      sql += ` AND r.date = ?`;
      params.push(filters.date);
    } else if (filters?.month && MONTH_KEY_REGEX.test(filters.month)) {
      sql += ` AND r.date LIKE ?`;
      params.push(`${filters.month}-%`);
    }

    if (filters?.userId && filters.userId !== 'all') {
      sql += ` AND r.user_id = ?`;
      params.push(filters.userId);
    }

    sql += ` ORDER BY r.date DESC, r.updated_at DESC`;

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.mapDailyReportRow(actor, r));
  }

  public upsertDailyReport(actor: PublicUser, input: UpsertDailyReportInput): GestaoDailyReport {
    this.assertGestaoAccess(actor);
    const targetUserId =
      typeof input?.userId === 'string' && input.userId.trim() ? input.userId.trim() : actor.id;

    const targetUser = this.getUserRowById(targetUserId);
    if (!targetUser) {
      throw new GestaoOperationError(400, 'Usuário do relatório não encontrado.');
    }

    if (!this.canManageUser(actor, targetUser.id, targetUser.role, targetUser.supervisor_id)) {
      throw new GestaoOperationError(
        403,
        'Você não tem permissão para registrar ou alterar o relatório diário deste usuário.'
      );
    }

    if (!input?.date || typeof input.date !== 'string' || !isValidIsoDate(input.date.trim())) {
      throw new GestaoOperationError(400, 'Data do relatório inválida. Use o formato AAAA-MM-DD.');
    }
    const date = input.date.trim();
    const summary = normalizeRequiredTitle(input?.summary, 'Resumo do dia');
    const accomplishments = normalizeOptionalText(input?.accomplishments, '');
    const blockers = normalizeOptionalText(input?.blockers, '');
    const nextSteps = normalizeOptionalText(input?.nextSteps, '');
    const moodStatus =
      input?.moodStatus !== undefined
        ? assertEnum(input.moodStatus, DAILY_MOOD_STATUSES, 'Status do dia')
        : 'estavel';

    const now = new Date().toISOString();
    const existing = this.db
      .prepare(`SELECT id FROM gestao_daily_reports WHERE user_id = ? AND date = ?`)
      .get(targetUserId, date) as { id: string } | undefined;

    if (existing) {
      this.db
        .prepare(
          `UPDATE gestao_daily_reports SET
             summary = ?,
             accomplishments = ?,
             blockers = ?,
             next_steps = ?,
             mood_status = ?,
             updated_at = ?
           WHERE id = ?`
        )
        .run(summary, accomplishments, blockers, nextSteps, moodStatus, now, existing.id);

      return this.mapDailyReportRow(actor, this.getDailyReportRowById(existing.id)!);
    }

    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO gestao_daily_reports (
          id, user_id, date, summary, accomplishments, blockers, next_steps,
          mood_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        targetUserId,
        date,
        summary,
        accomplishments,
        blockers,
        nextSteps,
        moodStatus,
        now,
        now
      );

    return this.mapDailyReportRow(actor, this.getDailyReportRowById(id)!);
  }

  public deleteDailyReport(id: string, actor: PublicUser): void {
    this.assertGestaoAccess(actor);
    const existing = this.getDailyReportRowById(id);
    if (!existing) {
      throw new GestaoOperationError(404, 'Relatório diário não encontrado.');
    }
    const perms = this.getDailyReportPermissions(actor, existing);
    if (!perms.canDelete) {
      throw new GestaoOperationError(403, 'Você não tem permissão para excluir este relatório diário.');
    }
    this.db.prepare(`DELETE FROM gestao_daily_reports WHERE id = ?`).run(id);
  }

  // ==================== KANBAN BOARDS & COLUMNS ====================

  private getKanbanBoardPermissions(actor: PublicUser, row: any): {
    canView: boolean;
    canEdit: boolean;
    canDelete: boolean;
  } {
    const isDefault = Number(row.is_default) === 1;
    const isShared = Number(row.is_shared) === 1;
    const isAdminOrGerente = actor.role === 'admin' || actor.role === 'gerente';
    const isOwner = Boolean(row.owner_user_id) && row.owner_user_id === actor.id;
    const isSupervisorOfOwner =
      actor.role === 'supervisor' &&
      row.owner_role === 'operador' &&
      row.owner_supervisor_id === actor.id;

    const canView = isDefault || isShared || isAdminOrGerente || isOwner || isSupervisorOfOwner;
    const canEdit = isAdminOrGerente || isOwner;
    const canDelete = !isDefault && canEdit;

    return { canView, canEdit, canDelete };
  }

  private mapKanbanColumnRow(row: any): GestaoKanbanColumn {
    return {
      id: row.id,
      boardId: row.board_id,
      title: row.title,
      description: row.description || '',
      color: (row.color as KanbanColumnColor | null) || null,
      mappedStatus: row.mapped_status as DemandStatus,
      orderIndex: Number(row.order_index ?? 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapKanbanBoardRow(
    actor: PublicUser,
    row: any,
    columns: GestaoKanbanColumn[]
  ): GestaoKanbanBoard {
    const { canEdit, canDelete } = this.getKanbanBoardPermissions(actor, row);
    return {
      id: row.id,
      title: row.title,
      description: row.description || '',
      ownerUserId: row.owner_user_id || null,
      ownerName: row.owner_name || null,
      ownerRole: (row.owner_role as GestaoUserRole | null) || null,
      isShared: Number(row.is_shared) === 1,
      isDefault: Number(row.is_default) === 1,
      orderIndex: Number(row.order_index ?? 0),
      columns,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      canEdit,
      canDelete,
    };
  }

  private getKanbanBoardRowById(boardId: string): any | null {
    const row = this.db
      .prepare(
        `SELECT
           b.*,
           o.display_name AS owner_name,
           o.role AS owner_role,
           o.supervisor_id AS owner_supervisor_id
         FROM gestao_kanban_boards b
         LEFT JOIN users o ON b.owner_user_id = o.id
         WHERE b.id = ?`
      )
      .get(boardId);
    return row ?? null;
  }

  private getKanbanColumnsForBoard(boardId: string): GestaoKanbanColumn[] {
    const rows = this.db
      .prepare(
        `SELECT *
         FROM gestao_kanban_columns
         WHERE board_id = ?
         ORDER BY order_index ASC, created_at ASC`
      )
      .all(boardId) as any[];
    return rows.map((r) => this.mapKanbanColumnRow(r));
  }

  private resolveBoardAndColumnsForActor(
    boardId: string,
    actor: PublicUser
  ): { boardRow: any; columns: GestaoKanbanColumn[] } {
    const boardRow = this.getKanbanBoardRowById(boardId);
    if (!boardRow) {
      throw new GestaoOperationError(400, 'Quadro Kanban não encontrado.');
    }
    const perms = this.getKanbanBoardPermissions(actor, boardRow);
    if (!perms.canView) {
      throw new GestaoOperationError(403, 'Você não tem permissão para acessar este quadro Kanban.');
    }
    return {
      boardRow,
      columns: this.getKanbanColumnsForBoard(boardId),
    };
  }

  private getKanbanBoardForActor(boardId: string, actor: PublicUser): GestaoKanbanBoard | null {
    const row = this.getKanbanBoardRowById(boardId);
    if (!row) return null;
    const cols = this.getKanbanColumnsForBoard(boardId);
    return this.mapKanbanBoardRow(actor, row, cols);
  }

  public listKanbanBoards(actor: PublicUser): GestaoKanbanBoard[] {
    this.assertGestaoAccess(actor);
    const boardRows = this.db
      .prepare(
        `SELECT
           b.*,
           o.display_name AS owner_name,
           o.role AS owner_role,
           o.supervisor_id AS owner_supervisor_id
         FROM gestao_kanban_boards b
         LEFT JOIN users o ON b.owner_user_id = o.id
         ORDER BY b.is_default DESC, b.order_index ASC, b.created_at ASC`
      )
      .all() as any[];

    const visibleBoards = boardRows.filter((r) => this.getKanbanBoardPermissions(actor, r).canView);
    if (visibleBoards.length === 0) return [];

    const allColumnRows = this.db
      .prepare(
        `SELECT *
         FROM gestao_kanban_columns
         ORDER BY order_index ASC, created_at ASC`
      )
      .all() as any[];

    const colsByBoard = new Map<string, GestaoKanbanColumn[]>();
    for (const colRow of allColumnRows) {
      const col = this.mapKanbanColumnRow(colRow);
      const list = colsByBoard.get(col.boardId) ?? [];
      list.push(col);
      colsByBoard.set(col.boardId, list);
    }

    return visibleBoards.map((row) =>
      this.mapKanbanBoardRow(actor, row, colsByBoard.get(row.id) ?? [])
    );
  }

  public createKanbanBoard(actor: PublicUser, input: CreateKanbanBoardInput): GestaoKanbanBoard {
    this.assertGestaoAccess(actor);
    const title = normalizeRequiredTitle(input?.title, 'Título do quadro');
    const description = normalizeOptionalText(input?.description, '');
    const isShared = input?.isShared !== undefined ? Boolean(input.isShared) : true;

    if (input?.columns !== undefined && input.columns !== null && !Array.isArray(input.columns)) {
      throw new GestaoOperationError(400, 'Colunas do quadro devem ser uma lista.');
    }

    const rawColumns = Array.isArray(input?.columns) ? input.columns : [];
    const normalizedCols: Array<{
      id: string;
      title: string;
      description: string;
      color: KanbanColumnColor | null;
      mappedStatus: DemandStatus;
    }> = [];

    if (rawColumns.length > 0) {
      rawColumns.forEach((col, index) => {
        if (!col || typeof col !== 'object') {
          throw new GestaoOperationError(400, `Coluna ${index + 1} inválida.`);
        }
        const colTitle = normalizeRequiredTitle(col.title, `Título da coluna ${index + 1}`);
        const colDesc = normalizeOptionalText(col.description, '');
        const colColor = normalizeKanbanColumnColor(col.color);
        const mappedStatus =
          col.mappedStatus !== undefined
            ? assertEnum(col.mappedStatus, DEMAND_STATUSES, 'Status mapeado da coluna')
            : 'aberta';
        normalizedCols.push({
          id: crypto.randomUUID(),
          title: colTitle,
          description: colDesc,
          color: colColor,
          mappedStatus,
        });
      });
    } else if (input?.useDefaultColumns !== false) {
      for (const tpl of KANBAN_COLUMNS) {
        normalizedCols.push({
          id: crypto.randomUUID(),
          title: tpl.label,
          description: tpl.description,
          color: tpl.color,
          mappedStatus: tpl.mappedStatus,
        });
      }
    } else {
      throw new GestaoOperationError(400, 'Informe ao menos uma coluna para o quadro.');
    }

    const now = new Date().toISOString();
    const boardId = crypto.randomUUID();

    return runInTransaction(this.db, () => {
      const orderRow = this.db
        .prepare(`SELECT COALESCE(MAX(order_index), 0) AS max_order FROM gestao_kanban_boards`)
        .get() as { max_order: number };
      const nextOrderIndex = Number(orderRow?.max_order ?? 0) + 1;

      this.db
        .prepare(
          `INSERT INTO gestao_kanban_boards (
            id, title, description, owner_user_id, is_shared, is_default, order_index, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`
        )
        .run(
          boardId,
          title,
          description,
          actor.id,
          isShared ? 1 : 0,
          nextOrderIndex,
          now,
          now
        );

      const insertColStmt = this.db.prepare(
        `INSERT INTO gestao_kanban_columns (
          id, board_id, title, description, color, mapped_status, order_index, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      normalizedCols.forEach((col, idx) => {
        insertColStmt.run(
          col.id,
          boardId,
          col.title,
          col.description,
          col.color,
          col.mappedStatus,
          idx,
          now,
          now
        );
      });

      return this.getKanbanBoardForActor(boardId, actor)!;
    });
  }

  public updateKanbanBoard(
    boardId: string,
    actor: PublicUser,
    input: UpdateKanbanBoardInput
  ): GestaoKanbanBoard {
    this.assertGestaoAccess(actor);
    const existing = this.getKanbanBoardRowById(boardId);
    if (!existing) {
      throw new GestaoOperationError(404, 'Quadro Kanban não encontrado.');
    }
    const perms = this.getKanbanBoardPermissions(actor, existing);
    if (!perms.canEdit) {
      throw new GestaoOperationError(403, 'Você não tem permissão para editar este quadro Kanban.');
    }

    const isDefault = Number(existing.is_default) === 1;
    if (isDefault && input?.isShared === false) {
      throw new GestaoOperationError(400, 'O quadro padrão deve permanecer compartilhado.');
    }

    const nextTitle =
      input?.title !== undefined ? normalizeRequiredTitle(input.title, 'Título do quadro') : existing.title;
    const nextDescription =
      input?.description !== undefined
        ? normalizeOptionalText(input.description, '')
        : existing.description || '';
    const nextIsShared = isDefault
      ? true
      : input?.isShared !== undefined
        ? Boolean(input.isShared)
        : Number(existing.is_shared) === 1;

    let nextOrderIndex = Number(existing.order_index ?? 0);
    if (input?.orderIndex !== undefined) {
      const n = Number(input.orderIndex);
      if (!Number.isFinite(n)) {
        throw new GestaoOperationError(400, 'Ordem do quadro inválida.');
      }
      nextOrderIndex = Math.trunc(n);
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE gestao_kanban_boards
         SET title = ?, description = ?, is_shared = ?, order_index = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(nextTitle, nextDescription, nextIsShared ? 1 : 0, nextOrderIndex, now, boardId);

    return this.getKanbanBoardForActor(boardId, actor)!;
  }

  public deleteKanbanBoard(
    boardId: string,
    actor: PublicUser,
    options?: DeleteKanbanBoardInput
  ): { ok: true; movedCount: number; unlinkedCount: number } {
    this.assertGestaoAccess(actor);
    const existing = this.getKanbanBoardRowById(boardId);
    if (!existing) {
      throw new GestaoOperationError(404, 'Quadro Kanban não encontrado.');
    }
    const perms = this.getKanbanBoardPermissions(actor, existing);
    if (!perms.canEdit) {
      throw new GestaoOperationError(403, 'Você não tem permissão para excluir este quadro Kanban.');
    }
    if (Number(existing.is_default) === 1 || !perms.canDelete) {
      throw new GestaoOperationError(400, 'O quadro padrão não pode ser excluído.');
    }

    const cardAction = options?.cardAction ?? 'unlink';
    if (cardAction !== 'unlink' && cardAction !== 'move') {
      throw new GestaoOperationError(400, 'Ação para cards do quadro inválida.');
    }

    let targetBoardId = DEFAULT_KANBAN_BOARD_ID;
    let targetColumns: GestaoKanbanColumn[] = [];

    if (cardAction === 'move') {
      if (options?.targetBoardId !== undefined && options.targetBoardId !== null && typeof options.targetBoardId !== 'string') {
        throw new GestaoOperationError(400, 'Quadro de destino inválido.');
      }
      targetBoardId =
        options?.targetBoardId && options.targetBoardId.trim()
          ? options.targetBoardId.trim()
          : DEFAULT_KANBAN_BOARD_ID;
      if (targetBoardId === boardId) {
        throw new GestaoOperationError(400, 'O quadro de destino deve ser diferente do quadro excluído.');
      }
      const targetBoardRow = this.getKanbanBoardRowById(targetBoardId);
      if (!targetBoardRow) {
        throw new GestaoOperationError(400, 'Quadro de destino não encontrado.');
      }
      const targetPerms = this.getKanbanBoardPermissions(actor, targetBoardRow);
      if (!targetPerms.canView) {
        throw new GestaoOperationError(403, 'Você não tem permissão para acessar o quadro de destino.');
      }
      targetColumns = this.getKanbanColumnsForBoard(targetBoardId);
    }

    const now = new Date().toISOString();

    return runInTransaction(this.db, () => {
      const demandsOnBoard = this.db
        .prepare(
          `SELECT id, status, kanban_order
           FROM gestao_demands
           WHERE kanban_board_id = ?
           ORDER BY kanban_order ASC, updated_at DESC`
        )
        .all(boardId) as Array<{ id: string; status: DemandStatus; kanban_order: number }>;

      let movedCount = 0;
      let unlinkedCount = 0;

      if (cardAction === 'move') {
        const orderByCol = new Map<string, number>();
        const existingMaxRows = this.db
          .prepare(
            `SELECT kanban_column, COALESCE(MAX(kanban_order), -1) AS max_order
             FROM gestao_demands
             WHERE kanban_board_id = ?
             GROUP BY kanban_column`
          )
          .all(targetBoardId) as Array<{ kanban_column: string; max_order: number }>;
        for (const r of existingMaxRows) {
          orderByCol.set(r.kanban_column, Number(r.max_order));
        }

        const moveStmt = this.db.prepare(
          `UPDATE gestao_demands
           SET kanban_board_id = ?, kanban_column = ?, kanban_order = ?, updated_at = ?
           WHERE id = ?`
        );

        for (const demand of demandsOnBoard) {
          const targetColId = resolveKanbanColumnForStatus(targetColumns, demand.status);
          const nextOrder = (orderByCol.get(targetColId) ?? -1) + 1;
          orderByCol.set(targetColId, nextOrder);
          moveStmt.run(targetBoardId, targetColId, nextOrder, now, demand.id);
          movedCount += 1;
        }
      } else {
        const defaultColumns = this.getKanbanColumnsForBoard(DEFAULT_KANBAN_BOARD_ID);
        const unlinkStmt = this.db.prepare(
          `UPDATE gestao_demands
           SET in_kanban = 0, kanban_board_id = ?, kanban_column = ?, updated_at = ?
           WHERE id = ?`
        );

        for (const demand of demandsOnBoard) {
          const fallbackColId = resolveKanbanColumnForStatus(defaultColumns, demand.status);
          unlinkStmt.run(DEFAULT_KANBAN_BOARD_ID, fallbackColId, now, demand.id);
          unlinkedCount += 1;
        }
      }

      this.db.prepare(`DELETE FROM gestao_kanban_boards WHERE id = ?`).run(boardId);

      return { ok: true, movedCount, unlinkedCount };
    });
  }

  public createKanbanColumn(
    boardId: string,
    actor: PublicUser,
    input: CreateKanbanColumnInput
  ): { board: GestaoKanbanBoard; column: GestaoKanbanColumn } {
    this.assertGestaoAccess(actor);
    const boardRow = this.getKanbanBoardRowById(boardId);
    if (!boardRow) {
      throw new GestaoOperationError(404, 'Quadro Kanban não encontrado.');
    }
    const perms = this.getKanbanBoardPermissions(actor, boardRow);
    if (!perms.canEdit) {
      throw new GestaoOperationError(403, 'Você não tem permissão para editar colunas deste quadro.');
    }

    const title = normalizeRequiredTitle(input?.title, 'Título da coluna');
    const description = normalizeOptionalText(input?.description, '');
    const color = normalizeKanbanColumnColor(input?.color);
    const mappedStatus =
      input?.mappedStatus !== undefined
        ? assertEnum(input.mappedStatus, DEMAND_STATUSES, 'Status mapeado da coluna')
        : 'aberta';

    const existingCols = this.getKanbanColumnsForBoard(boardId);
    let insertIndex = existingCols.length;
    if (input?.orderIndex !== undefined) {
      const n = Number(input.orderIndex);
      if (!Number.isFinite(n)) {
        throw new GestaoOperationError(400, 'Ordem da coluna inválida.');
      }
      insertIndex = Math.max(0, Math.min(existingCols.length, Math.trunc(n)));
    }

    const now = new Date().toISOString();
    const columnId = crypto.randomUUID();

    return runInTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO gestao_kanban_columns (
            id, board_id, title, description, color, mapped_status, order_index, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          columnId,
          boardId,
          title,
          description,
          color,
          mappedStatus,
          insertIndex,
          now,
          now
        );

      const orderedIds = existingCols.map((c) => c.id);
      orderedIds.splice(insertIndex, 0, columnId);
      const updateOrderStmt = this.db.prepare(
        `UPDATE gestao_kanban_columns SET order_index = ? WHERE id = ? AND board_id = ?`
      );
      orderedIds.forEach((id, idx) => {
        updateOrderStmt.run(idx, id, boardId);
      });

      const board = this.getKanbanBoardForActor(boardId, actor)!;
      const column = board.columns.find((c) => c.id === columnId)!;
      return { board, column };
    });
  }

  public updateKanbanColumn(
    boardId: string,
    columnId: string,
    actor: PublicUser,
    input: UpdateKanbanColumnInput
  ): { board: GestaoKanbanBoard; column: GestaoKanbanColumn } {
    this.assertGestaoAccess(actor);
    const boardRow = this.getKanbanBoardRowById(boardId);
    if (!boardRow) {
      throw new GestaoOperationError(404, 'Quadro Kanban não encontrado.');
    }
    const perms = this.getKanbanBoardPermissions(actor, boardRow);
    if (!perms.canEdit) {
      throw new GestaoOperationError(403, 'Você não tem permissão para editar colunas deste quadro.');
    }

    const existingCols = this.getKanbanColumnsForBoard(boardId);
    const currentIndex = existingCols.findIndex((c) => c.id === columnId);
    if (currentIndex === -1) {
      throw new GestaoOperationError(404, 'Coluna Kanban não encontrada.');
    }
    const existingCol = existingCols[currentIndex];

    const nextTitle =
      input?.title !== undefined ? normalizeRequiredTitle(input.title, 'Título da coluna') : existingCol.title;
    const nextDescription =
      input?.description !== undefined
        ? normalizeOptionalText(input.description, '')
        : existingCol.description;
    const nextColor =
      input?.color !== undefined ? normalizeKanbanColumnColor(input.color) : existingCol.color;
    const nextMappedStatus =
      input?.mappedStatus !== undefined
        ? assertEnum(input.mappedStatus, DEMAND_STATUSES, 'Status mapeado da coluna')
        : existingCol.mappedStatus;

    let targetIndex = currentIndex;
    if (input?.orderIndex !== undefined) {
      const n = Number(input.orderIndex);
      if (!Number.isFinite(n)) {
        throw new GestaoOperationError(400, 'Ordem da coluna inválida.');
      }
      targetIndex = Math.max(0, Math.min(existingCols.length - 1, Math.trunc(n)));
    }

    const now = new Date().toISOString();

    return runInTransaction(this.db, () => {
      this.db
        .prepare(
          `UPDATE gestao_kanban_columns
           SET title = ?, description = ?, color = ?, mapped_status = ?, updated_at = ?
           WHERE id = ? AND board_id = ?`
        )
        .run(nextTitle, nextDescription, nextColor, nextMappedStatus, now, columnId, boardId);

      if (targetIndex !== currentIndex) {
        const orderedIds = existingCols.map((c) => c.id);
        orderedIds.splice(currentIndex, 1);
        orderedIds.splice(targetIndex, 0, columnId);
        const updateOrderStmt = this.db.prepare(
          `UPDATE gestao_kanban_columns SET order_index = ? WHERE id = ? AND board_id = ?`
        );
        orderedIds.forEach((id, idx) => {
          updateOrderStmt.run(idx, id, boardId);
        });
      }

      const board = this.getKanbanBoardForActor(boardId, actor)!;
      const column = board.columns.find((c) => c.id === columnId)!;
      return { board, column };
    });
  }

  public reorderKanbanColumns(
    boardId: string,
    actor: PublicUser,
    input: ReorderKanbanColumnsInput
  ): { board: GestaoKanbanBoard } {
    this.assertGestaoAccess(actor);
    const boardRow = this.getKanbanBoardRowById(boardId);
    if (!boardRow) {
      throw new GestaoOperationError(404, 'Quadro Kanban não encontrado.');
    }
    const perms = this.getKanbanBoardPermissions(actor, boardRow);
    if (!perms.canEdit) {
      throw new GestaoOperationError(403, 'Você não tem permissão para reordenar colunas deste quadro.');
    }

    if (!Array.isArray(input?.columnIds)) {
      throw new GestaoOperationError(400, 'Lista de colunas para reordenação é obrigatória.');
    }

    const existingCols = this.getKanbanColumnsForBoard(boardId);
    const existingIdSet = new Set(existingCols.map((c) => c.id));
    const normalizedIds = input.columnIds.map((id) => (typeof id === 'string' ? id.trim() : ''));

    if (
      normalizedIds.length !== existingCols.length ||
      normalizedIds.some((id) => !id || !existingIdSet.has(id)) ||
      new Set(normalizedIds).size !== existingCols.length
    ) {
      throw new GestaoOperationError(400, 'Lista de colunas inválida para reordenação.');
    }

    const now = new Date().toISOString();

    return runInTransaction(this.db, () => {
      const stmt = this.db.prepare(
        `UPDATE gestao_kanban_columns SET order_index = ?, updated_at = ? WHERE id = ? AND board_id = ?`
      );
      normalizedIds.forEach((colId, idx) => {
        stmt.run(idx, now, colId, boardId);
      });

      return { board: this.getKanbanBoardForActor(boardId, actor)! };
    });
  }

  public deleteKanbanColumn(
    boardId: string,
    columnId: string,
    actor: PublicUser,
    options?: DeleteKanbanColumnInput
  ): { board: GestaoKanbanBoard; movedCount: number } {
    this.assertGestaoAccess(actor);
    const boardRow = this.getKanbanBoardRowById(boardId);
    if (!boardRow) {
      throw new GestaoOperationError(404, 'Quadro Kanban não encontrado.');
    }
    const perms = this.getKanbanBoardPermissions(actor, boardRow);
    if (!perms.canEdit) {
      throw new GestaoOperationError(403, 'Você não tem permissão para excluir colunas deste quadro.');
    }

    const existingCols = this.getKanbanColumnsForBoard(boardId);
    const colExists = existingCols.some((c) => c.id === columnId);
    if (!colExists) {
      throw new GestaoOperationError(404, 'Coluna Kanban não encontrada.');
    }
    if (existingCols.length <= 1) {
      throw new GestaoOperationError(400, 'O quadro precisa manter ao menos uma coluna.');
    }

    const remainingCols = existingCols.filter((c) => c.id !== columnId);
    let targetCol = remainingCols[0];

    if (
      options?.targetColumnId !== undefined &&
      options.targetColumnId !== null &&
      String(options.targetColumnId).trim() !== ''
    ) {
      if (typeof options.targetColumnId !== 'string') {
        throw new GestaoOperationError(400, 'Coluna de destino inválida.');
      }
      const reqTargetId = options.targetColumnId.trim();
      if (reqTargetId === columnId) {
        throw new GestaoOperationError(400, 'A coluna de destino deve ser diferente da coluna excluída.');
      }
      const matched = remainingCols.find((c) => c.id === reqTargetId);
      if (!matched) {
        throw new GestaoOperationError(400, 'Coluna de destino não encontrada neste quadro.');
      }
      targetCol = matched;
    }

    const now = new Date().toISOString();

    return runInTransaction(this.db, () => {
      const demandsToMove = this.db
        .prepare(
          `SELECT id, completed_at
           FROM gestao_demands
           WHERE kanban_board_id = ? AND kanban_column = ?
           ORDER BY kanban_order ASC, updated_at DESC`
        )
        .all(boardId, columnId) as Array<{ id: string; completed_at: string | null }>;

      const maxOrderRow = this.db
        .prepare(
          `SELECT COALESCE(MAX(kanban_order), -1) AS max_order
           FROM gestao_demands
           WHERE kanban_board_id = ? AND kanban_column = ?`
        )
        .get(boardId, targetCol.id) as { max_order: number };
      let nextOrder = Number(maxOrderRow?.max_order ?? -1) + 1;

      const updateDemandStmt = this.db.prepare(
        `UPDATE gestao_demands
         SET kanban_column = ?, kanban_order = ?, status = ?, completed_at = ?, updated_at = ?
         WHERE id = ?`
      );

      for (const demand of demandsToMove) {
        const nextStatus = targetCol.mappedStatus;
        const nextCompletedAt = nextStatus === 'concluida' ? demand.completed_at || now : null;
        updateDemandStmt.run(targetCol.id, nextOrder++, nextStatus, nextCompletedAt, now, demand.id);
        const updatedRow = this.getDemandRowById(demand.id);
        if (updatedRow) {
          syncTaskFromDemand(this.db, updatedRow);
        }
      }

      this.db
        .prepare(`DELETE FROM gestao_kanban_columns WHERE id = ? AND board_id = ?`)
        .run(columnId, boardId);

      const reindexStmt = this.db.prepare(
        `UPDATE gestao_kanban_columns SET order_index = ? WHERE id = ? AND board_id = ?`
      );
      remainingCols.forEach((col, idx) => {
        reindexStmt.run(idx, col.id, boardId);
      });

      return {
        board: this.getKanbanBoardForActor(boardId, actor)!,
        movedCount: demandsToMove.length,
      };
    });
  }

  // ==================== OVERVIEW ====================

  public getOverview(
    actor: PublicUser,
    filters?: { month?: string; date?: string; userId?: string }
  ): GestaoOverviewResponse {
    this.assertGestaoAccess(actor);
    const allActiveUsers = this.listAllActiveTeamUsers();
    const teamUsers = this.getTeamUsersForActor(actor, allActiveUsers);
    const assignableUsers = getAssignableUsers(
      { id: actor.id, role: actor.role, supervisorId: actor.supervisorId },
      allActiveUsers
    );

    const monthFilter =
      filters?.month && MONTH_KEY_REGEX.test(filters.month) ? filters.month : undefined;
    const userIdFilter =
      filters?.userId && filters.userId !== 'all' ? filters.userId : undefined;

    const demands = this.listDemands(actor, { userId: userIdFilter });
    const pops = this.listPops(actor);
    const scheduleItems = this.listScheduleItems(actor, {
      month: monthFilter,
      userId: userIdFilter,
    });
    const dailyReports = this.listDailyReports(actor, {
      month: monthFilter,
      userId: userIdFilter,
    });
    const kanbanBoards = this.listKanbanBoards(actor);

    return {
      demands,
      pops,
      scheduleItems,
      dailyReports,
      teamUsers,
      assignableUsers,
      kanbanBoards,
    };
  }
}
