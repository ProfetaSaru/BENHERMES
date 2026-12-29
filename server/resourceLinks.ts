import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AppDatabase, PublicUser } from './db.ts';
import {
  canInspectQuarantinedFile,
  normalizeFilenameExtension,
  QuarantineError,
  resolveSafeQuarantineFilePath,
} from './quarantine.ts';
import { canAccessGestao, type UserRole } from '../src/types/auth.ts';
import {
  canEditOrDeleteAssignedTask,
  canViewAssignedTask,
  type AssignedTask,
  type TaskUserRole,
} from '../src/types/assignedTask.ts';
import type {
  GestaoDemand,
  GestaoPop,
  GestaoScheduleItem,
} from '../src/types/gestao.ts';
import {
  canRoleLinkResourceType,
  getResourceFilePreviewInfo,
  isValidResourceLinkEntityType,
  validateCreateResourceLinkInput,
  type CatalogFileItem,
  type CatalogFolderItem,
  type CatalogNoteItem,
  type CreateResourceLinkInput,
  type ResourceLinkEntityType,
  type ResourceLinkFilePreview,
  type ResourceLinkFolderChild,
  type ResourceLinkFolderMeta,
  type ResourceLinkFolderPreview,
  type ResourceLinkNotePreview,
  type ResourceLinkPreviewResponse,
  type ResourceLinksCatalogResponse,
  type ResourceLinkSummary,
  type ResourceLinkType,
} from '../src/types/resourceLinks.ts';

const IN_CLAUSE_CHUNK_SIZE = 400;
const MAX_FOLDER_SUBTREE_DEPTH = 64;

export class ResourceLinkError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly extra?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    code?: string,
    extra?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ResourceLinkError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

interface StoredResourceLinkRow {
  id: string;
  entity_type: ResourceLinkEntityType;
  entity_id: string;
  resource_type: ResourceLinkType;
  resource_id: string;
  created_by_user_id: string | null;
  created_at: string;
  created_by_name?: string | null;
}

interface TaskAuthRow {
  id: string;
  created_by_id: string;
  assignee_id: string;
  assignee_role: TaskUserRole;
  assignee_supervisor_id: string | null;
  demand_id: string | null;
}

interface DemandAuthRow {
  id: string;
  owner_user_id: string;
  owner_role: UserRole;
  owner_supervisor_id: string | null;
  assigned_user_id: string | null;
  assigned_role: UserRole | null;
  assigned_supervisor_id: string | null;
}

interface PopAuthRow {
  id: string;
  owner_user_id: string;
  owner_role: UserRole;
  owner_supervisor_id: string | null;
  is_shared: number;
  status: string;
}

interface ScheduleAuthRow {
  id: string;
  user_id: string;
  user_role: UserRole;
  user_supervisor_id: string | null;
  created_by_user_id: string | null;
}

interface NoteMetaRow {
  id: string;
  user_id: string;
  title: string;
  category: string | null;
  color: string | null;
  author_name: string | null;
  author_role: UserRole | null;
  author_supervisor_id: string | null;
}

interface FileMetaRow {
  id: string;
  folder_id: string | null;
  name: string;
  original_name: string;
  mime_type: string | null;
  size_bytes: number;
  note: string | null;
  is_quarantined: number;
  sha256: string | null;
  original_extension: string | null;
  author_name: string | null;
}

interface FolderMetaRow {
  id: string;
  name: string;
  note: string | null;
  is_quarantine: number;
  author_name: string | null;
}

export interface ResolvedEntityContext {
  canonicalEntityType: ResourceLinkEntityType;
  canonicalEntityId: string;
  canView: boolean;
  isEntityEditor: boolean;
  isTaskAssignee: boolean;
  canAdd: boolean;
}

interface EntityHydrationDescriptor {
  itemKey: string;
  canonicalEntityType: ResourceLinkEntityType;
  canonicalEntityId: string;
  isEntityEditor: boolean;
  isTaskAssignee: boolean;
}

export interface ResolvedStreamFile {
  id: string;
  name: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  diskPath: string;
  isQuarantined: boolean;
  sha256: string | null;
  originalExtension: string | null;
}

function isFolderQuarantinedInDb(db: DatabaseSync, folderId: string | null | undefined): boolean {
  if (!folderId || !hasTable(db, 'shared_folders')) return false;
  const row = db
    .prepare(
      `WITH RECURSIVE ancestors(id, parent_id, is_quarantine, depth, visited_path) AS (
         SELECT id, parent_id, COALESCE(is_quarantine, 0), 0, ',' || id || ','
         FROM shared_folders
         WHERE id = ?
         UNION ALL
         SELECT f.id, f.parent_id, COALESCE(f.is_quarantine, 0), a.depth + 1, a.visited_path || f.id || ','
         FROM shared_folders f
         JOIN ancestors a ON f.id = a.parent_id
         WHERE a.depth < ${MAX_FOLDER_SUBTREE_DEPTH}
           AND INSTR(a.visited_path, ',' || f.id || ',') = 0
       )
       SELECT 1 AS quarantined
       FROM ancestors
       WHERE is_quarantine = 1
       LIMIT 1`
    )
    .get(folderId) as { quarantined: number } | undefined;
  return Boolean(row?.quarantined);
}

function getQuarantineFolderIdsInDb(db: DatabaseSync): Set<string> {
  if (!hasTable(db, 'shared_folders')) return new Set();
  const rows = db
    .prepare(
      `WITH RECURSIVE q_tree(id, depth, visited_path) AS (
         SELECT id, 0, ',' || id || ','
         FROM shared_folders
         WHERE COALESCE(is_quarantine, 0) = 1
         UNION ALL
         SELECT f.id, q.depth + 1, q.visited_path || f.id || ','
         FROM shared_folders f
         JOIN q_tree q ON f.parent_id = q.id
         WHERE q.depth < ${MAX_FOLDER_SUBTREE_DEPTH}
           AND INSTR(q.visited_path, ',' || f.id || ',') = 0
       )
       SELECT DISTINCT id FROM q_tree`
    )
    .all() as Array<{ id: string }>;
  return new Set(rows.map((r) => r.id));
}

function isFileQuarantinedInDb(db: DatabaseSync, fileId: string | null | undefined): boolean {
  if (!fileId || !hasTable(db, 'shared_files')) return false;
  const row = db
    .prepare(`SELECT folder_id, COALESCE(is_quarantined, 0) AS is_quarantined FROM shared_files WHERE id = ?`)
    .get(fileId) as { folder_id: string | null; is_quarantined: number } | undefined;
  if (!row) return false;
  return Boolean(row.is_quarantined) || Boolean(row.folder_id && isFolderQuarantinedInDb(db, row.folder_id));
}

function doesEntityInvolveOperator(
  db: DatabaseSync,
  canonicalEntityType: ResourceLinkEntityType,
  canonicalEntityId: string
): boolean {
  if (canonicalEntityType === 'task') {
    const taskRow = fetchTaskAuthRowById(db, canonicalEntityId);
    return taskRow?.assignee_role === 'operador';
  }
  if (canonicalEntityType === 'demand') {
    const demandRow = fetchDemandAuthRowById(db, canonicalEntityId);
    if (demandRow && (demandRow.assigned_role === 'operador' || demandRow.owner_role === 'operador')) {
      return true;
    }
    const syncedTask = fetchTaskAuthRowByDemandId(db, canonicalEntityId);
    return syncedTask?.assignee_role === 'operador';
  }
  if (canonicalEntityType === 'schedule_item') {
    const schedRow = fetchScheduleAuthRowById(db, canonicalEntityId);
    return schedRow?.user_role === 'operador';
  }
  return false;
}

function hasTable(db: DatabaseSync, tableName: string): boolean {
  const row = db
    .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName);
  return Boolean(row);
}

function chunkArray<T>(items: T[], size: number): T[][] {
  if (items.length <= size) return items.length > 0 ? [items] : [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function ensureResourceLinksSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS resource_links (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('task', 'demand', 'pop', 'schedule_item')),
      entity_id TEXT NOT NULL,
      resource_type TEXT NOT NULL CHECK (resource_type IN ('note', 'file', 'folder')),
      resource_id TEXT NOT NULL,
      created_by_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      UNIQUE(entity_type, entity_id, resource_type, resource_id)
    );

    CREATE INDEX IF NOT EXISTS idx_resource_links_entity
      ON resource_links(entity_type, entity_id, created_at ASC);

    CREATE INDEX IF NOT EXISTS idx_resource_links_resource
      ON resource_links(resource_type, resource_id);
  `);
}

export function migrateTaskResourceLinksToDemand(
  db: DatabaseSync,
  taskId: string,
  demandId: string
): void {
  if (!taskId || !demandId || !hasTable(db, 'resource_links')) {
    return;
  }
  db.prepare(
    `UPDATE OR IGNORE resource_links
     SET entity_type = 'demand', entity_id = ?
     WHERE entity_type = 'task' AND entity_id = ?`
  ).run(demandId, taskId);
  db.prepare(
    `DELETE FROM resource_links
     WHERE entity_type = 'task' AND entity_id = ?`
  ).run(taskId);
}

export function deleteResourceLinksForEntity(
  db: DatabaseSync,
  entityType: ResourceLinkEntityType,
  entityId: string | null | undefined
): void {
  if (!entityId || !hasTable(db, 'resource_links')) {
    return;
  }
  db.prepare(`DELETE FROM resource_links WHERE entity_type = ? AND entity_id = ?`).run(
    entityType,
    entityId
  );
}

export function deleteResourceLinksForResource(
  db: DatabaseSync,
  resourceType: ResourceLinkType,
  resourceIds: readonly string[]
): void {
  if (!resourceIds.length || !hasTable(db, 'resource_links')) {
    return;
  }
  const uniqueIds = Array.from(new Set(resourceIds.filter(Boolean)));
  for (const chunk of chunkArray(uniqueIds, IN_CLAUSE_CHUNK_SIZE)) {
    const placeholders = chunk.map(() => '?').join(', ');
    db.prepare(
      `DELETE FROM resource_links
       WHERE resource_type = ? AND resource_id IN (${placeholders})`
    ).run(resourceType, ...chunk);
  }
}

export function deleteResourceLinksForUser(db: DatabaseSync, userId: string): void {
  if (!userId || !hasTable(db, 'resource_links')) {
    return;
  }

  if (hasTable(db, 'notes')) {
    db.prepare(
      `DELETE FROM resource_links
       WHERE resource_type = 'note'
         AND resource_id IN (SELECT id FROM notes WHERE user_id = ?)`
    ).run(userId);
  }

  if (hasTable(db, 'shared_files') && hasTable(db, 'shared_folders')) {
    db.prepare(
      `DELETE FROM resource_links
       WHERE (resource_type = 'file' AND resource_id IN (
         SELECT id FROM shared_files
         WHERE user_id = ?
            OR folder_id IN (
              WITH RECURSIVE user_folders(id, depth, visited_path) AS (
                SELECT id, 0, ',' || id || ',' FROM shared_folders WHERE user_id = ?
                UNION ALL
                SELECT f.id, uf.depth + 1, uf.visited_path || f.id || ','
                FROM shared_folders f
                JOIN user_folders uf ON f.parent_id = uf.id
                WHERE uf.depth < ${MAX_FOLDER_SUBTREE_DEPTH}
                  AND INSTR(uf.visited_path, ',' || f.id || ',') = 0
              )
              SELECT id FROM user_folders
            )
       ))
       OR (resource_type = 'folder' AND resource_id IN (
         WITH RECURSIVE user_folders(id, depth, visited_path) AS (
           SELECT id, 0, ',' || id || ',' FROM shared_folders WHERE user_id = ?
           UNION ALL
           SELECT f.id, uf.depth + 1, uf.visited_path || f.id || ','
           FROM shared_folders f
           JOIN user_folders uf ON f.parent_id = uf.id
           WHERE uf.depth < ${MAX_FOLDER_SUBTREE_DEPTH}
             AND INSTR(uf.visited_path, ',' || f.id || ',') = 0
         )
         SELECT id FROM user_folders
       ))`
    ).run(userId, userId, userId);
  }

  if (hasTable(db, 'assigned_tasks')) {
    db.prepare(
      `DELETE FROM resource_links
       WHERE entity_type = 'task'
         AND entity_id IN (
           SELECT id FROM assigned_tasks WHERE created_by_id = ? OR assignee_id = ?
         )`
    ).run(userId, userId);
  }

  if (hasTable(db, 'gestao_demands')) {
    db.prepare(
      `DELETE FROM resource_links
       WHERE entity_type = 'demand'
         AND entity_id IN (SELECT id FROM gestao_demands WHERE owner_user_id = ?)`
    ).run(userId);
  }

  if (hasTable(db, 'gestao_pops')) {
    db.prepare(
      `DELETE FROM resource_links
       WHERE entity_type = 'pop'
         AND entity_id IN (SELECT id FROM gestao_pops WHERE owner_user_id = ?)`
    ).run(userId);
  }

  if (hasTable(db, 'gestao_schedule_items')) {
    db.prepare(
      `DELETE FROM resource_links
       WHERE entity_type = 'schedule_item'
         AND entity_id IN (SELECT id FROM gestao_schedule_items WHERE user_id = ?)`
    ).run(userId);
  }
}

// ==========================================
// Permission & Canonical Entity Resolution
// ==========================================

function canRoleAccessFiles(role: UserRole): boolean {
  return role === 'admin' || role === 'gerente' || role === 'supervisor';
}

function canNativelyReadNoteRow(
  actor: PublicUser,
  note: { user_id: string; author_role: UserRole | null; author_supervisor_id: string | null }
): boolean {
  if (!actor || !actor.active) return false;
  if (actor.role === 'admin' || actor.role === 'gerente') return true;
  if (actor.role === 'supervisor') {
    return (
      note.user_id === actor.id ||
      (note.author_role === 'operador' && note.author_supervisor_id === actor.id)
    );
  }
  if (actor.role === 'operador') {
    return note.user_id === actor.id;
  }
  return false;
}

function getDemandPermissionsForActor(
  actor: PublicUser,
  row: DemandAuthRow
): { canView: boolean; canEdit: boolean } {
  if (!actor || !actor.active || !canAccessGestao(actor.role)) {
    return { canView: false, canEdit: false };
  }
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

  const canView =
    isAdminOrGerente || isOwner || isAssigned || isSupervisorOfOwner || isSupervisorOfAssigned;
  return { canView, canEdit: canView };
}

function getPopPermissionsForActor(
  actor: PublicUser,
  row: PopAuthRow
): { canView: boolean; canEdit: boolean } {
  if (!actor || !actor.active || !canAccessGestao(actor.role)) {
    return { canView: false, canEdit: false };
  }
  const isAdminOrGerente = actor.role === 'admin' || actor.role === 'gerente';
  const isOwner = row.owner_user_id === actor.id;
  const isSupervisorOfOwner =
    actor.role === 'supervisor' &&
    row.owner_role === 'operador' &&
    row.owner_supervisor_id === actor.id;
  const isPublicActive = Boolean(row.is_shared) && row.status !== 'arquivado';

  const canView = isAdminOrGerente || isOwner || isSupervisorOfOwner || isPublicActive;
  const canEdit = isAdminOrGerente || isOwner || isSupervisorOfOwner;
  return { canView, canEdit };
}

function getSchedulePermissionsForActor(
  actor: PublicUser,
  row: ScheduleAuthRow
): { canView: boolean; canEdit: boolean } {
  if (!actor || !actor.active || !canAccessGestao(actor.role)) {
    return { canView: false, canEdit: false };
  }
  const isAdminOrGerente = actor.role === 'admin' || actor.role === 'gerente';
  const isExecutor = row.user_id === actor.id;
  const isCreator = row.created_by_user_id === actor.id;
  const isSupervisorOfExecutor =
    actor.role === 'supervisor' &&
    row.user_role === 'operador' &&
    row.user_supervisor_id === actor.id;

  const canView = isAdminOrGerente || isExecutor || isSupervisorOfExecutor;
  const canEdit = canView && (isAdminOrGerente || isExecutor || isCreator || isSupervisorOfExecutor);
  return { canView, canEdit };
}

function fetchTaskAuthRowById(db: DatabaseSync, taskId: string): TaskAuthRow | null {
  if (!hasTable(db, 'assigned_tasks')) return null;
  const row = db
    .prepare(
      `SELECT
         t.id,
         t.created_by_id,
         t.assignee_id,
         COALESCE(assignee.role, t.assignee_role) AS assignee_role,
         assignee.supervisor_id AS assignee_supervisor_id,
         t.demand_id
       FROM assigned_tasks t
       LEFT JOIN users assignee ON t.assignee_id = assignee.id
       WHERE t.id = ?`
    )
    .get(taskId) as TaskAuthRow | undefined;
  return row ?? null;
}

function fetchTaskAuthRowByDemandId(db: DatabaseSync, demandId: string): TaskAuthRow | null {
  if (!hasTable(db, 'assigned_tasks')) return null;
  const row = db
    .prepare(
      `SELECT
         t.id,
         t.created_by_id,
         t.assignee_id,
         COALESCE(assignee.role, t.assignee_role) AS assignee_role,
         assignee.supervisor_id AS assignee_supervisor_id,
         t.demand_id
       FROM assigned_tasks t
       LEFT JOIN users assignee ON t.assignee_id = assignee.id
       WHERE t.demand_id = ?
       LIMIT 1`
    )
    .get(demandId) as TaskAuthRow | undefined;
  return row ?? null;
}

function fetchDemandAuthRowById(db: DatabaseSync, demandId: string): DemandAuthRow | null {
  if (!hasTable(db, 'gestao_demands')) return null;
  const row = db
    .prepare(
      `SELECT
         d.id,
         d.owner_user_id,
         o.role AS owner_role,
         o.supervisor_id AS owner_supervisor_id,
         d.assigned_user_id,
         a.role AS assigned_role,
         a.supervisor_id AS assigned_supervisor_id
       FROM gestao_demands d
       JOIN users o ON d.owner_user_id = o.id
       LEFT JOIN users a ON d.assigned_user_id = a.id
       WHERE d.id = ?`
    )
    .get(demandId) as DemandAuthRow | undefined;
  return row ?? null;
}

function fetchPopAuthRowById(db: DatabaseSync, popId: string): PopAuthRow | null {
  if (!hasTable(db, 'gestao_pops')) return null;
  const row = db
    .prepare(
      `SELECT
         p.id,
         p.owner_user_id,
         o.role AS owner_role,
         o.supervisor_id AS owner_supervisor_id,
         p.is_shared,
         p.status
       FROM gestao_pops p
       JOIN users o ON p.owner_user_id = o.id
       WHERE p.id = ?`
    )
    .get(popId) as PopAuthRow | undefined;
  return row ?? null;
}

function fetchScheduleAuthRowById(db: DatabaseSync, itemId: string): ScheduleAuthRow | null {
  if (!hasTable(db, 'gestao_schedule_items')) return null;
  const row = db
    .prepare(
      `SELECT
         s.id,
         s.user_id,
         u.role AS user_role,
         u.supervisor_id AS user_supervisor_id,
         s.created_by_user_id
       FROM gestao_schedule_items s
       JOIN users u ON s.user_id = u.id
       WHERE s.id = ?`
    )
    .get(itemId) as ScheduleAuthRow | undefined;
  return row ?? null;
}

function toTaskLike(row: TaskAuthRow) {
  return {
    createdById: row.created_by_id,
    assigneeId: row.assignee_id,
    assigneeRole: row.assignee_role,
    assigneeSupervisorId: row.assignee_supervisor_id ?? null,
  };
}

export function resolveEntityContext(
  db: DatabaseSync,
  actor: PublicUser,
  entityType: ResourceLinkEntityType,
  entityId: string
): ResolvedEntityContext {
  if (!actor || !actor.active) {
    throw new ResourceLinkError(403, 'Usuário inativo ou sem permissão de acesso.');
  }

  if (entityType === 'pop') {
    if (!canAccessGestao(actor.role)) {
      throw new ResourceLinkError(403, 'Acesso restrito à equipe de gestão.');
    }
    const popRow = fetchPopAuthRowById(db, entityId);
    if (!popRow) {
      throw new ResourceLinkError(404, 'POP não encontrado.');
    }
    const perms = getPopPermissionsForActor(actor, popRow);
    return {
      canonicalEntityType: 'pop',
      canonicalEntityId: popRow.id,
      canView: perms.canView,
      isEntityEditor: perms.canEdit,
      isTaskAssignee: false,
      canAdd: perms.canEdit,
    };
  }

  if (entityType === 'schedule_item') {
    if (!canAccessGestao(actor.role)) {
      throw new ResourceLinkError(403, 'Acesso restrito à equipe de gestão.');
    }
    const schedRow = fetchScheduleAuthRowById(db, entityId);
    if (!schedRow) {
      throw new ResourceLinkError(404, 'Atividade do cronograma não encontrada.');
    }
    const perms = getSchedulePermissionsForActor(actor, schedRow);
    return {
      canonicalEntityType: 'schedule_item',
      canonicalEntityId: schedRow.id,
      canView: perms.canView,
      isEntityEditor: perms.canEdit,
      isTaskAssignee: false,
      canAdd: perms.canEdit,
    };
  }

  if (entityType === 'task') {
    const taskRow = fetchTaskAuthRowById(db, entityId);
    if (!taskRow) {
      throw new ResourceLinkError(404, 'Tarefa não encontrada.');
    }

    const taskLike = toTaskLike(taskRow);
    const canView = canViewAssignedTask(actor, taskLike);
    const demandRow = taskRow.demand_id ? fetchDemandAuthRowById(db, taskRow.demand_id) : null;
    const canonicalEntityType: ResourceLinkEntityType = demandRow ? 'demand' : 'task';
    const canonicalEntityId = demandRow ? demandRow.id : taskRow.id;

    const isTaskEditor = canEditOrDeleteAssignedTask(actor, taskLike);
    const isDemandEditor = Boolean(
      canView && demandRow && getDemandPermissionsForActor(actor, demandRow).canEdit
    );
    const isEntityEditor = actor.role !== 'operador' && (isTaskEditor || isDemandEditor);
    const isTaskAssignee = canView && taskRow.assignee_id === actor.id;

    return {
      canonicalEntityType,
      canonicalEntityId,
      canView,
      isEntityEditor,
      isTaskAssignee,
      canAdd: canView && (isEntityEditor || isTaskAssignee),
    };
  }

  // entityType === 'demand'
  const demandRow = fetchDemandAuthRowById(db, entityId);
  if (!demandRow) {
    if (actor.role === 'operador') {
      throw new ResourceLinkError(403, 'Você não tem permissão para acessar este item.');
    }
    throw new ResourceLinkError(404, 'Demanda não encontrada.');
  }

  if (actor.role === 'operador') {
    const syncedTask = fetchTaskAuthRowByDemandId(db, demandRow.id);
    if (!syncedTask) {
      return {
        canonicalEntityType: 'demand',
        canonicalEntityId: demandRow.id,
        canView: false,
        isEntityEditor: false,
        isTaskAssignee: false,
        canAdd: false,
      };
    }
    const taskLike = toTaskLike(syncedTask);
    const canView = canViewAssignedTask(actor, taskLike);
    const isTaskAssignee = canView && syncedTask.assignee_id === actor.id;
    return {
      canonicalEntityType: 'demand',
      canonicalEntityId: demandRow.id,
      canView,
      isEntityEditor: false,
      isTaskAssignee,
      canAdd: isTaskAssignee,
    };
  }

  const perms = getDemandPermissionsForActor(actor, demandRow);
  const syncedTask = fetchTaskAuthRowByDemandId(db, demandRow.id);
  const isTaskAssignee = Boolean(
    perms.canView && syncedTask && syncedTask.assignee_id === actor.id
  );
  return {
    canonicalEntityType: 'demand',
    canonicalEntityId: demandRow.id,
    canView: perms.canView,
    isEntityEditor: perms.canEdit,
    isTaskAssignee,
    canAdd: perms.canEdit || isTaskAssignee,
  };
}

// ==========================================
// Batch Hydration (Zero N+1)
// ==========================================

function buildHydratedSummariesByEntity(
  db: DatabaseSync,
  actor: PublicUser | null | undefined,
  descriptors: EntityHydrationDescriptor[]
): Map<string, ResourceLinkSummary[]> {
  const result = new Map<string, ResourceLinkSummary[]>();
  for (const desc of descriptors) {
    result.set(desc.itemKey, []);
  }

  if (descriptors.length === 0 || !hasTable(db, 'resource_links')) {
    return result;
  }

  // Group unique canonical IDs by entityType
  const idsByType = new Map<ResourceLinkEntityType, Set<string>>();
  for (const desc of descriptors) {
    let set = idsByType.get(desc.canonicalEntityType);
    if (!set) {
      set = new Set<string>();
      idsByType.set(desc.canonicalEntityType, set);
    }
    set.add(desc.canonicalEntityId);
  }

  // Query 1: fetch all link rows in batch
  const linkRows: StoredResourceLinkRow[] = [];
  for (const [entityType, idSet] of idsByType.entries()) {
    const ids = Array.from(idSet);
    for (const chunk of chunkArray(ids, IN_CLAUSE_CHUNK_SIZE)) {
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = db
        .prepare(
          `SELECT
             rl.id,
             rl.entity_type,
             rl.entity_id,
             rl.resource_type,
             rl.resource_id,
             rl.created_by_user_id,
             rl.created_at,
             COALESCE(cu.display_name, 'Usuário removido') AS created_by_name
           FROM resource_links rl
           LEFT JOIN users cu ON rl.created_by_user_id = cu.id
           WHERE rl.entity_type = ? AND rl.entity_id IN (${placeholders})
           ORDER BY rl.created_at ASC, rl.rowid ASC`
        )
        .all(entityType, ...chunk) as unknown as StoredResourceLinkRow[];
      linkRows.push(...rows);
    }
  }

  if (linkRows.length === 0) {
    return result;
  }

  const noteIds = new Set<string>();
  const fileIds = new Set<string>();
  const folderIds = new Set<string>();
  for (const row of linkRows) {
    if (row.resource_type === 'note') noteIds.add(row.resource_id);
    else if (row.resource_type === 'file') fileIds.add(row.resource_id);
    else if (row.resource_type === 'folder') folderIds.add(row.resource_id);
  }

  // Query 2: batch notes
  const notesMap = new Map<string, NoteMetaRow>();
  if (noteIds.size > 0 && hasTable(db, 'notes')) {
    for (const chunk of chunkArray(Array.from(noteIds), IN_CLAUSE_CHUNK_SIZE)) {
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = db
        .prepare(
          `SELECT
             n.id,
             n.user_id,
             n.title,
             n.category,
             n.color,
             u.display_name AS author_name,
             u.role AS author_role,
             u.supervisor_id AS author_supervisor_id
           FROM notes n
           LEFT JOIN users u ON n.user_id = u.id
           WHERE n.id IN (${placeholders})`
        )
        .all(...chunk) as unknown as NoteMetaRow[];
      for (const r of rows) notesMap.set(r.id, r);
    }
  }

  // Query 3: batch files (never fetch storage_path for summaries)
  const filesMap = new Map<string, FileMetaRow>();
  if (fileIds.size > 0 && hasTable(db, 'shared_files')) {
    for (const chunk of chunkArray(Array.from(fileIds), IN_CLAUSE_CHUNK_SIZE)) {
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = db
        .prepare(
          `SELECT
             f.id,
             f.folder_id,
             f.name,
             f.original_name,
             f.mime_type,
             f.size_bytes,
             f.note,
             COALESCE(f.is_quarantined, 0) AS is_quarantined,
             f.sha256,
             f.original_extension,
             u.display_name AS author_name
           FROM shared_files f
           LEFT JOIN users u ON f.user_id = u.id
           WHERE f.id IN (${placeholders})`
        )
        .all(...chunk) as unknown as FileMetaRow[];
      for (const r of rows) filesMap.set(r.id, r);
    }
  }

  // Query 4: batch folders
  const foldersMap = new Map<string, FolderMetaRow>();
  if (folderIds.size > 0 && hasTable(db, 'shared_folders')) {
    for (const chunk of chunkArray(Array.from(folderIds), IN_CLAUSE_CHUNK_SIZE)) {
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = db
        .prepare(
          `SELECT
             f.id,
             f.name,
             f.note,
             COALESCE(f.is_quarantine, 0) AS is_quarantine,
             u.display_name AS author_name
           FROM shared_folders f
           LEFT JOIN users u ON f.user_id = u.id
           WHERE f.id IN (${placeholders})`
        )
        .all(...chunk) as unknown as FolderMetaRow[];
      for (const r of rows) foldersMap.set(r.id, r);
    }
  }

  const quarantineFolderIds =
    fileIds.size > 0 || folderIds.size > 0 ? getQuarantineFolderIdsInDb(db) : new Set<string>();

  // Index link rows by canonical key
  const rowsByCanonicalKey = new Map<string, StoredResourceLinkRow[]>();
  for (const row of linkRows) {
    const key = `${row.entity_type}:${row.entity_id}`;
    const list = rowsByCanonicalKey.get(key) ?? [];
    list.push(row);
    rowsByCanonicalKey.set(key, list);
  }

  const canActorAccessFiles = Boolean(actor && actor.active && canRoleAccessFiles(actor.role));

  for (const desc of descriptors) {
    const canonicalKey = `${desc.canonicalEntityType}:${desc.canonicalEntityId}`;
    const rows = rowsByCanonicalKey.get(canonicalKey);
    if (!rows || rows.length === 0) continue;

    const summaries: ResourceLinkSummary[] = [];
    for (const row of rows) {
      const canRemove = Boolean(
        actor &&
          actor.active &&
          (desc.isEntityEditor ||
            (desc.isTaskAssignee &&
              Boolean(row.created_by_user_id) &&
              row.created_by_user_id === actor.id))
      );

      if (row.resource_type === 'note') {
        const note = notesMap.get(row.resource_id);
        if (!note) continue;
        const canOpenInOriginTab = Boolean(actor && canNativelyReadNoteRow(actor, note));
        summaries.push({
          id: row.id,
          entityType: row.entity_type,
          entityId: row.entity_id,
          resourceType: 'note',
          resourceId: note.id,
          title: note.title,
          subtitle: note.author_name || null,
          category: note.category || 'Geral',
          color: note.color || 'default',
          mimeType: null,
          sizeBytes: null,
          folderId: null,
          previewable: true,
          previewType: null,
          createdByUserId: row.created_by_user_id || null,
          createdByName: row.created_by_name || 'Usuário removido',
          createdAt: row.created_at,
          canRemove,
          canOpenInOriginTab,
        });
      } else if (row.resource_type === 'file') {
        const file = filesMap.get(row.resource_id);
        if (!file) continue;
        const isQuarantined =
          Boolean(file.is_quarantined) ||
          Boolean(file.folder_id && quarantineFolderIds.has(file.folder_id));
        if (isQuarantined && actor?.role === 'operador') continue;

        const canOpenInOriginTab = canActorAccessFiles;
        const sizeBytes = Number(file.size_bytes || 0);
        const mimeType = isQuarantined
          ? 'application/octet-stream'
          : file.mime_type || 'application/octet-stream';
        const previewInfo = isQuarantined
          ? (() => {
              const canInspect = canInspectQuarantinedFile(
                file.name || file.original_name,
                sizeBytes
              );
              return {
                previewable: canInspect,
                previewType: canInspect ? ('text' as const) : null,
              };
            })()
          : getResourceFilePreviewInfo(file.name || file.original_name, mimeType);
        summaries.push({
          id: row.id,
          entityType: row.entity_type,
          entityId: row.entity_id,
          resourceType: 'file',
          resourceId: file.id,
          title: file.name || file.original_name,
          subtitle: file.author_name || null,
          category: null,
          color: null,
          mimeType,
          sizeBytes,
          folderId: canOpenInOriginTab ? (file.folder_id ?? null) : null,
          previewable: previewInfo.previewable,
          previewType: previewInfo.previewType,
          createdByUserId: row.created_by_user_id || null,
          createdByName: row.created_by_name || 'Usuário removido',
          createdAt: row.created_at,
          canRemove,
          canOpenInOriginTab,
          isQuarantined,
          canDownload: isQuarantined ? actor?.role === 'admin' : true,
        });
      } else if (row.resource_type === 'folder') {
        const folder = foldersMap.get(row.resource_id);
        if (!folder) continue;
        const isQuarantine = Boolean(folder.is_quarantine) || quarantineFolderIds.has(folder.id);
        if (isQuarantine && actor?.role === 'operador') continue;

        const canOpenInOriginTab = canActorAccessFiles;
        summaries.push({
          id: row.id,
          entityType: row.entity_type,
          entityId: row.entity_id,
          resourceType: 'folder',
          resourceId: folder.id,
          title: folder.name,
          subtitle: folder.author_name || null,
          category: null,
          color: null,
          mimeType: null,
          sizeBytes: null,
          folderId: canOpenInOriginTab ? folder.id : null,
          previewable: true,
          previewType: null,
          createdByUserId: row.created_by_user_id || null,
          createdByName: row.created_by_name || 'Usuário removido',
          createdAt: row.created_at,
          canRemove,
          canOpenInOriginTab,
          isQuarantine,
        });
      }
    }

    result.set(desc.itemKey, summaries);
  }

  return result;
}

export function attachResourceLinksToTasks(
  db: DatabaseSync,
  actor: PublicUser | null | undefined,
  tasks: AssignedTask[]
): AssignedTask[] {
  if (tasks.length === 0) return tasks;
  if (!hasTable(db, 'resource_links')) {
    return tasks.map((t) => ({ ...t, resourceLinks: [] }));
  }

  const demandIds = Array.from(
    new Set(tasks.map((t) => t.demandId).filter((id): id is string => Boolean(id)))
  );
  const demandRowById = new Map<string, DemandAuthRow>();
  if (demandIds.length > 0 && hasTable(db, 'gestao_demands')) {
    for (const chunk of chunkArray(demandIds, IN_CLAUSE_CHUNK_SIZE)) {
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = db
        .prepare(
          `SELECT
             d.id,
             d.owner_user_id,
             o.role AS owner_role,
             o.supervisor_id AS owner_supervisor_id,
             d.assigned_user_id,
             a.role AS assigned_role,
             a.supervisor_id AS assigned_supervisor_id
           FROM gestao_demands d
           JOIN users o ON d.owner_user_id = o.id
           LEFT JOIN users a ON d.assigned_user_id = a.id
           WHERE d.id IN (${placeholders})`
        )
        .all(...chunk) as unknown as DemandAuthRow[];
      for (const r of rows) demandRowById.set(r.id, r);
    }
  }

  const descriptors: EntityHydrationDescriptor[] = tasks.map((task) => {
    const demandRow = task.demandId ? demandRowById.get(task.demandId) : undefined;
    const canonicalEntityType: ResourceLinkEntityType = demandRow ? 'demand' : 'task';
    const canonicalEntityId = demandRow ? demandRow.id : task.id;

    let isEntityEditor = false;
    let isTaskAssignee = false;
    if (actor && actor.active) {
      const canView = canViewAssignedTask(actor, task);
      if (canView) {
        const isTaskEditor = canEditOrDeleteAssignedTask(actor, task);
        const isDemandEditor = Boolean(
          demandRow && getDemandPermissionsForActor(actor, demandRow).canEdit
        );
        isEntityEditor = actor.role !== 'operador' && (isTaskEditor || isDemandEditor);
        isTaskAssignee = task.assigneeId === actor.id;
      }
    }

    return {
      itemKey: task.id,
      canonicalEntityType,
      canonicalEntityId,
      isEntityEditor,
      isTaskAssignee,
    };
  });

  const hydratedMap = buildHydratedSummariesByEntity(db, actor, descriptors);
  return tasks.map((t) => ({
    ...t,
    resourceLinks: hydratedMap.get(t.id) ?? [],
  }));
}

export function attachResourceLinksToDemands(
  db: DatabaseSync,
  actor: PublicUser,
  demands: GestaoDemand[]
): GestaoDemand[] {
  if (demands.length === 0) return demands;
  if (!hasTable(db, 'resource_links')) {
    return demands.map((d) => ({ ...d, resourceLinks: [] }));
  }

  const descriptors: EntityHydrationDescriptor[] = demands.map((demand) => ({
    itemKey: demand.id,
    canonicalEntityType: 'demand',
    canonicalEntityId: demand.id,
    isEntityEditor: demand.canEdit,
    isTaskAssignee: false,
  }));

  const hydratedMap = buildHydratedSummariesByEntity(db, actor, descriptors);
  return demands.map((d) => ({
    ...d,
    resourceLinks: hydratedMap.get(d.id) ?? [],
  }));
}

export function attachResourceLinksToPops(
  db: DatabaseSync,
  actor: PublicUser,
  pops: GestaoPop[]
): GestaoPop[] {
  if (pops.length === 0) return pops;
  if (!hasTable(db, 'resource_links')) {
    return pops.map((p) => ({ ...p, resourceLinks: [] }));
  }

  const descriptors: EntityHydrationDescriptor[] = pops.map((pop) => ({
    itemKey: pop.id,
    canonicalEntityType: 'pop',
    canonicalEntityId: pop.id,
    isEntityEditor: pop.canEdit,
    isTaskAssignee: false,
  }));

  const hydratedMap = buildHydratedSummariesByEntity(db, actor, descriptors);
  return pops.map((p) => ({
    ...p,
    resourceLinks: hydratedMap.get(p.id) ?? [],
  }));
}

export function attachResourceLinksToScheduleItems(
  db: DatabaseSync,
  actor: PublicUser,
  items: GestaoScheduleItem[]
): GestaoScheduleItem[] {
  if (items.length === 0) return items;
  if (!hasTable(db, 'resource_links')) {
    return items.map((item) => ({ ...item, resourceLinks: [] }));
  }

  const descriptors: EntityHydrationDescriptor[] = items.map((item) => ({
    itemKey: item.id,
    canonicalEntityType: 'schedule_item',
    canonicalEntityId: item.id,
    isEntityEditor: item.canEdit,
    isTaskAssignee: false,
  }));

  const hydratedMap = buildHydratedSummariesByEntity(db, actor, descriptors);
  return items.map((item) => ({
    ...item,
    resourceLinks: hydratedMap.get(item.id) ?? [],
  }));
}

function hydrateSingleLinkSummary(
  db: DatabaseSync,
  actor: PublicUser,
  linkRow: StoredResourceLinkRow,
  ctx: ResolvedEntityContext
): ResourceLinkSummary | null {
  const map = buildHydratedSummariesByEntity(db, actor, [
    {
      itemKey: 'single',
      canonicalEntityType: ctx.canonicalEntityType,
      canonicalEntityId: ctx.canonicalEntityId,
      isEntityEditor: ctx.isEntityEditor,
      isTaskAssignee: ctx.isTaskAssignee,
    },
  ]);
  const list = map.get('single') ?? [];
  return list.find((item) => item.id === linkRow.id) ?? null;
}

// ==========================================
// Catalog, CRUD, Preview & Safe File Streaming
// ==========================================

export function getResourceLinksCatalog(
  appDb: AppDatabase,
  actor: PublicUser,
  params?: {
    type?: string | null;
    search?: string | null;
    folderId?: string | null;
  }
): ResourceLinksCatalogResponse {
  if (!actor || !actor.active) {
    throw new ResourceLinkError(403, 'Usuário inativo ou sem permissão de acesso.');
  }

  const rawType = (params?.type || 'all').trim().toLowerCase();
  if (rawType !== 'all' && rawType !== 'note' && rawType !== 'file' && rawType !== 'folder') {
    throw new ResourceLinkError(
      400,
      'Tipo de filtro inválido. Use all, note, file ou folder.'
    );
  }
  const type = rawType as 'all' | ResourceLinkType;
  const searchTerm = (params?.search || '').trim().toLowerCase();

  if (actor.role === 'operador') {
    if (type === 'file' || type === 'folder') {
      throw new ResourceLinkError(
        403,
        'Operadores não têm permissão para acessar arquivos ou pastas.'
      );
    }

    const ownNotes = appDb.listNotesForUser(actor);
    const filteredNotes: CatalogNoteItem[] = ownNotes
      .filter((n) => {
        if (!searchTerm) return true;
        return (
          n.title.toLowerCase().includes(searchTerm) ||
          n.category.toLowerCase().includes(searchTerm) ||
          n.content.toLowerCase().includes(searchTerm)
        );
      })
      .map((n) => ({
        id: n.id,
        title: n.title,
        category: n.category,
        color: n.color,
        authorName: n.authorName,
        updatedAt: n.updatedAt,
      }));

    return {
      canAccessFiles: false,
      notes: filteredNotes,
      currentFolder: null,
      breadcrumbs: [],
      folders: [],
      files: [],
    };
  }

  // Admin, Gerente, Supervisor
  let notes: CatalogNoteItem[] = [];
  if (type === 'all' || type === 'note') {
    const readableNotes = appDb.listNotesForUser(actor);
    notes = readableNotes
      .filter((n) => {
        if (!searchTerm) return true;
        return (
          n.title.toLowerCase().includes(searchTerm) ||
          n.category.toLowerCase().includes(searchTerm) ||
          n.content.toLowerCase().includes(searchTerm) ||
          n.authorName.toLowerCase().includes(searchTerm)
        );
      })
      .map((n) => ({
        id: n.id,
        title: n.title,
        category: n.category,
        color: n.color,
        authorName: n.authorName,
        updatedAt: n.updatedAt,
      }));
  }

  let currentFolder: CatalogFolderItem | null = null;
  let breadcrumbs: Array<{ id: string | null; name: string }> = [];
  let folders: CatalogFolderItem[] = [];
  let files: CatalogFileItem[] = [];

  if (type === 'all' || type === 'file' || type === 'folder') {
    const folderId = params?.folderId?.trim() || null;
    const isAdmin = actor.role === 'admin';
    const shared = appDb.listSharedItems(actor, folderId, params?.search?.trim() || undefined);
    const hideCurrentQuarantine = !isAdmin && Boolean(shared.currentFolder?.isQuarantine);

    currentFolder =
      shared.currentFolder && !hideCurrentQuarantine
        ? {
            id: shared.currentFolder.id,
            name: shared.currentFolder.name,
            parentId: shared.currentFolder.parentId,
            authorName: shared.currentFolder.authorName,
            updatedAt: shared.currentFolder.updatedAt,
            note: shared.currentFolder.note,
            isQuarantine: shared.currentFolder.isQuarantine,
          }
        : null;
    breadcrumbs = hideCurrentQuarantine ? [{ id: null, name: 'Início' }] : shared.breadcrumbs;

    if ((type === 'all' || type === 'folder') && !hideCurrentQuarantine) {
      folders = shared.folders
        .filter((f) => isAdmin || !f.isQuarantine)
        .map((f) => ({
          id: f.id,
          name: f.name,
          parentId: f.parentId,
          authorName: f.authorName,
          updatedAt: f.updatedAt,
          note: f.note,
          isQuarantine: f.isQuarantine,
        }));
    }

    if ((type === 'all' || type === 'file') && !hideCurrentQuarantine) {
      files = shared.files
        .filter((f) => isAdmin || !f.isQuarantined)
        .map((f) => {
          const mimeType = f.isQuarantined
            ? 'application/octet-stream'
            : f.mimeType || 'application/octet-stream';
          const previewInfo = f.isQuarantined
            ? {
                previewable: Boolean(f.canInspectText),
                previewType: f.canInspectText ? ('text' as const) : null,
              }
            : getResourceFilePreviewInfo(f.name || f.originalName, mimeType);
          return {
            id: f.id,
            folderId: f.folderId,
            name: f.name,
            originalName: f.originalName,
            mimeType,
            sizeBytes: f.sizeBytes,
            authorName: f.authorName,
            updatedAt: f.updatedAt,
            note: f.note,
            previewable: previewInfo.previewable,
            previewType: previewInfo.previewType,
            isQuarantined: f.isQuarantined,
            sha256: f.sha256,
            originalExtension: f.originalExtension,
          };
        });
    }
  }

  return {
    canAccessFiles: true,
    notes,
    currentFolder,
    breadcrumbs,
    folders,
    files,
  };
}

export function listResourceLinksForEntity(
  db: DatabaseSync,
  actor: PublicUser,
  entityType: unknown,
  entityId: unknown
): ResourceLinkSummary[] {
  if (!isValidResourceLinkEntityType(entityType)) {
    throw new ResourceLinkError(400, 'Tipo de entidade inválido.');
  }
  if (typeof entityId !== 'string' || !entityId.trim()) {
    throw new ResourceLinkError(400, 'Identificador da entidade é obrigatório.');
  }

  ensureResourceLinksSchema(db);
  const ctx = resolveEntityContext(db, actor, entityType, entityId.trim());
  if (!ctx.canView) {
    throw new ResourceLinkError(403, 'Você não tem permissão para visualizar os vínculos deste item.');
  }

  const hydratedMap = buildHydratedSummariesByEntity(db, actor, [
    {
      itemKey: 'target',
      canonicalEntityType: ctx.canonicalEntityType,
      canonicalEntityId: ctx.canonicalEntityId,
      isEntityEditor: ctx.isEntityEditor,
      isTaskAssignee: ctx.isTaskAssignee,
    },
  ]);
  return hydratedMap.get('target') ?? [];
}

function assertNativeReadTargetResource(
  db: DatabaseSync,
  actor: PublicUser,
  resourceType: ResourceLinkType,
  resourceId: string
): void {
  if (!canRoleLinkResourceType(actor.role, resourceType)) {
    throw new ResourceLinkError(
      403,
      'Seu perfil não tem permissão para vincular este tipo de recurso.'
    );
  }

  if (resourceType === 'note') {
    const noteRow = db
      .prepare(
        `SELECT
           n.id,
           n.user_id,
           u.role AS author_role,
           u.supervisor_id AS author_supervisor_id
         FROM notes n
         JOIN users u ON n.user_id = u.id
         WHERE n.id = ?`
      )
      .get(resourceId) as
      | { id: string; user_id: string; author_role: UserRole; author_supervisor_id: string | null }
      | undefined;

    if (!noteRow) {
      throw new ResourceLinkError(404, 'Anotação não encontrada.');
    }
    if (!canNativelyReadNoteRow(actor, noteRow)) {
      throw new ResourceLinkError(
        403,
        'Você só pode vincular anotações às quais possui acesso.'
      );
    }
    return;
  }

  if (resourceType === 'file') {
    const fileRow = db
      .prepare(`SELECT id FROM shared_files WHERE id = ?`)
      .get(resourceId) as { id: string } | undefined;
    if (!fileRow) {
      throw new ResourceLinkError(404, 'Arquivo não encontrado.');
    }
    return;
  }

  const folderRow = db
    .prepare(`SELECT id FROM shared_folders WHERE id = ?`)
    .get(resourceId) as { id: string } | undefined;
  if (!folderRow) {
    throw new ResourceLinkError(404, 'Pasta não encontrada.');
  }
}

function getRawResourceLinkById(
  db: DatabaseSync,
  linkId: string
): StoredResourceLinkRow | null {
  if (!hasTable(db, 'resource_links')) return null;
  const row = db
    .prepare(
      `SELECT
         rl.id,
         rl.entity_type,
         rl.entity_id,
         rl.resource_type,
         rl.resource_id,
         rl.created_by_user_id,
         rl.created_at,
         COALESCE(cu.display_name, 'Usuário removido') AS created_by_name
       FROM resource_links rl
       LEFT JOIN users cu ON rl.created_by_user_id = cu.id
       WHERE rl.id = ?`
    )
    .get(linkId) as StoredResourceLinkRow | undefined;
  return row ?? null;
}

function getRawResourceLinkByUniqueKey(
  db: DatabaseSync,
  entityType: ResourceLinkEntityType,
  entityId: string,
  resourceType: ResourceLinkType,
  resourceId: string
): StoredResourceLinkRow | null {
  const row = db
    .prepare(
      `SELECT
         rl.id,
         rl.entity_type,
         rl.entity_id,
         rl.resource_type,
         rl.resource_id,
         rl.created_by_user_id,
         rl.created_at,
         COALESCE(cu.display_name, 'Usuário removido') AS created_by_name
       FROM resource_links rl
       LEFT JOIN users cu ON rl.created_by_user_id = cu.id
       WHERE rl.entity_type = ?
         AND rl.entity_id = ?
         AND rl.resource_type = ?
         AND rl.resource_id = ?`
    )
    .get(entityType, entityId, resourceType, resourceId) as StoredResourceLinkRow | undefined;
  return row ?? null;
}

export function createResourceLink(
  db: DatabaseSync,
  actor: PublicUser,
  rawInput: unknown
): ResourceLinkSummary {
  if (!actor || !actor.active) {
    throw new ResourceLinkError(403, 'Usuário inativo ou sem permissão de acesso.');
  }

  const validation = validateCreateResourceLinkInput(rawInput);
  if (!validation.valid) {
    throw new ResourceLinkError(400, validation.error);
  }
  const input: CreateResourceLinkInput = validation.sanitized;

  // Enforce role restriction on resourceType immediately (prevents file/folder ID enumeration by operador)
  if (!canRoleLinkResourceType(actor.role, input.resourceType)) {
    throw new ResourceLinkError(
      403,
      'Seu perfil não tem permissão para vincular este tipo de recurso.'
    );
  }

  ensureResourceLinksSchema(db);
  const ctx = resolveEntityContext(db, actor, input.entityType, input.entityId);
  if (!ctx.canView || !ctx.canAdd) {
    throw new ResourceLinkError(
      403,
      'Você não tem permissão para vincular referências a este item.'
    );
  }

  assertNativeReadTargetResource(db, actor, input.resourceType, input.resourceId);

  const isQuarantineResource =
    (input.resourceType === 'folder' && isFolderQuarantinedInDb(db, input.resourceId)) ||
    (input.resourceType === 'file' && isFileQuarantinedInDb(db, input.resourceId));

  if (isQuarantineResource) {
    if (actor.role !== 'admin') {
      throw new ResourceLinkError(
        403,
        'Apenas o Administrador pode vincular itens em quarentena.'
      );
    }
    if (doesEntityInvolveOperator(db, ctx.canonicalEntityType, ctx.canonicalEntityId)) {
      throw new ResourceLinkError(
        403,
        'Itens em quarentena não podem ser vinculados a tarefas ou demandas atribuídas a Operadores.'
      );
    }
  }

  const existing = getRawResourceLinkByUniqueKey(
    db,
    ctx.canonicalEntityType,
    ctx.canonicalEntityId,
    input.resourceType,
    input.resourceId
  );
  if (existing) {
    const existingSummary = hydrateSingleLinkSummary(db, actor, existing, ctx);
    throw new ResourceLinkError(409, 'Este item já está vinculado.', 'already_linked', {
      ...(existingSummary ? { link: existingSummary } : {}),
    });
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    db.prepare(
      `INSERT INTO resource_links (
         id, entity_type, entity_id, resource_type, resource_id, created_by_user_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      ctx.canonicalEntityType,
      ctx.canonicalEntityId,
      input.resourceType,
      input.resourceId,
      actor.id,
      now
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (/UNIQUE constraint failed/i.test(msg)) {
      const raced = getRawResourceLinkByUniqueKey(
        db,
        ctx.canonicalEntityType,
        ctx.canonicalEntityId,
        input.resourceType,
        input.resourceId
      );
      const racedSummary = raced ? hydrateSingleLinkSummary(db, actor, raced, ctx) : null;
      throw new ResourceLinkError(409, 'Este item já está vinculado.', 'already_linked', {
        ...(racedSummary ? { link: racedSummary } : {}),
      });
    }
    throw err;
  }

  const createdRow = getRawResourceLinkById(db, id)!;
  const summary = hydrateSingleLinkSummary(db, actor, createdRow, ctx);
  if (!summary) {
    throw new ResourceLinkError(500, 'Erro ao hidratar vínculo criado.');
  }
  return summary;
}

export function deleteResourceLinkById(
  db: DatabaseSync,
  actor: PublicUser,
  linkId: string
): void {
  if (!actor || !actor.active) {
    throw new ResourceLinkError(403, 'Usuário inativo ou sem permissão de acesso.');
  }
  const cleanId = (linkId || '').trim();
  if (!cleanId) {
    throw new ResourceLinkError(400, 'Identificador do vínculo inválido.');
  }

  ensureResourceLinksSchema(db);
  const row = getRawResourceLinkById(db, cleanId);
  if (!row) {
    throw new ResourceLinkError(404, 'Vínculo não encontrado.');
  }

  const ctx = resolveEntityContext(db, actor, row.entity_type, row.entity_id);
  const canDelete =
    ctx.canView &&
    (ctx.isEntityEditor ||
      (ctx.isTaskAssignee &&
        Boolean(row.created_by_user_id) &&
        row.created_by_user_id === actor.id));

  if (!canDelete) {
    throw new ResourceLinkError(403, 'Você não tem permissão para remover este vínculo.');
  }

  db.prepare(`DELETE FROM resource_links WHERE id = ?`).run(cleanId);
}

// ==========================================
// Folder Subtree Containment & Breadcrumbs
// ==========================================

export function isFolderInLinkedSubtree(
  db: DatabaseSync,
  rootFolderId: string,
  targetFolderId: string
): boolean {
  if (!rootFolderId || !targetFolderId) return false;
  const row = db
    .prepare(
      `WITH RECURSIVE subtree(id, depth, visited_path) AS (
         SELECT id, 0, ',' || id || ','
         FROM shared_folders
         WHERE id = ?
         UNION ALL
         SELECT f.id, st.depth + 1, st.visited_path || f.id || ','
         FROM shared_folders f
         JOIN subtree st ON f.parent_id = st.id
         WHERE st.depth < ${MAX_FOLDER_SUBTREE_DEPTH}
           AND INSTR(st.visited_path, ',' || f.id || ',') = 0
       )
       SELECT 1 AS found
       FROM subtree
       WHERE id = ?
       LIMIT 1`
    )
    .get(rootFolderId, targetFolderId) as { found: number } | undefined;
  return Boolean(row?.found);
}

function buildRelativeFolderBreadcrumbs(
  db: DatabaseSync,
  rootFolderId: string,
  currentFolderId: string
): Array<{ id: string; name: string }> | null {
  if (!rootFolderId || !currentFolderId) return null;
  const crumbs: Array<{ id: string; name: string }> = [];
  const visited = new Set<string>();
  let cursorId: string | null = currentFolderId;
  let depth = 0;

  while (cursorId && depth <= MAX_FOLDER_SUBTREE_DEPTH) {
    if (visited.has(cursorId)) return null;
    visited.add(cursorId);

    const row = db
      .prepare(`SELECT id, name, parent_id FROM shared_folders WHERE id = ?`)
      .get(cursorId) as { id: string; name: string; parent_id: string | null } | undefined;
    if (!row) return null;

    crumbs.unshift({ id: row.id, name: row.name });
    if (row.id === rootFolderId) {
      return crumbs;
    }

    cursorId = row.parent_id;
    depth += 1;
  }

  return null;
}

function loadFolderMeta(db: DatabaseSync, folderId: string): ResourceLinkFolderMeta | null {
  const row = db
    .prepare(
      `SELECT
         f.id,
         f.name,
         f.note,
         COALESCE(f.is_quarantine, 0) AS is_quarantine,
         f.created_at,
         f.updated_at,
         u.display_name AS author_name,
         u.role AS author_role
       FROM shared_folders f
       LEFT JOIN users u ON f.user_id = u.id
       WHERE f.id = ?`
    )
    .get(folderId) as any;

  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    authorName: row.author_name || 'Desconhecido',
    authorRole: row.author_role || 'supervisor',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    note: typeof row.note === 'string' && row.note.trim() ? row.note.trim() : null,
    isQuarantine: Boolean(row.is_quarantine) || isFolderQuarantinedInDb(db, row.id),
  };
}

export function getResourceLinkPreview(
  db: DatabaseSync,
  actor: PublicUser,
  linkId: string,
  subFolderId?: string | null
): ResourceLinkPreviewResponse {
  if (!actor || !actor.active) {
    throw new ResourceLinkError(403, 'Usuário inativo ou sem permissão de acesso.');
  }
  const cleanId = (linkId || '').trim();
  if (!cleanId) {
    throw new ResourceLinkError(400, 'Identificador do vínculo inválido.');
  }

  ensureResourceLinksSchema(db);
  const row = getRawResourceLinkById(db, cleanId);
  if (!row) {
    throw new ResourceLinkError(404, 'Vínculo não encontrado.');
  }

  const ctx = resolveEntityContext(db, actor, row.entity_type, row.entity_id);
  if (!ctx.canView) {
    throw new ResourceLinkError(403, 'Você não tem permissão para visualizar esta referência.');
  }

  // Bloqueio explícito 403 para Operador tentando pré-visualizar vínculo de item em quarentena
  if (actor.role === 'operador') {
    if (
      (row.resource_type === 'file' && isFileQuarantinedInDb(db, row.resource_id)) ||
      (row.resource_type === 'folder' && isFolderQuarantinedInDb(db, row.resource_id))
    ) {
      throw new ResourceLinkError(
        403,
        'Operadores não têm permissão para acessar itens em quarentena.'
      );
    }
  }

  const link = hydrateSingleLinkSummary(db, actor, row, ctx);
  if (!link) {
    throw new ResourceLinkError(404, 'O recurso vinculado não está mais disponível.');
  }

  const canOpenInOriginTab = link.canOpenInOriginTab;

  if (row.resource_type === 'note') {
    const noteRow = db
      .prepare(
        `SELECT
           n.id,
           n.title,
           n.content,
           n.category,
           n.color,
           n.created_at,
           n.updated_at,
           u.display_name AS author_name,
           u.role AS author_role
         FROM notes n
         LEFT JOIN users u ON n.user_id = u.id
         WHERE n.id = ?`
      )
      .get(row.resource_id) as any;

    if (!noteRow) {
      throw new ResourceLinkError(404, 'Anotação vinculada não encontrada.');
    }

    const note: ResourceLinkNotePreview = {
      id: noteRow.id,
      title: noteRow.title,
      content: noteRow.content,
      category: noteRow.category || 'Geral',
      color: noteRow.color || 'default',
      authorName: noteRow.author_name || 'Desconhecido',
      authorRole: noteRow.author_role || 'operador',
      createdAt: noteRow.created_at,
      updatedAt: noteRow.updated_at,
    };

    return {
      link,
      canOpenInOriginTab,
      note,
    };
  }

  if (row.resource_type === 'file') {
    const fileRow = db
      .prepare(
        `SELECT
           f.id,
           f.folder_id,
           f.name,
           f.original_name,
           f.mime_type,
           f.size_bytes,
           f.note,
           COALESCE(f.is_quarantined, 0) AS is_quarantined,
           f.sha256,
           f.original_extension,
           f.created_at,
           f.updated_at,
           u.display_name AS author_name,
           u.role AS author_role
         FROM shared_files f
         LEFT JOIN users u ON f.user_id = u.id
         WHERE f.id = ?`
      )
      .get(row.resource_id) as any;

    if (!fileRow) {
      throw new ResourceLinkError(404, 'Arquivo vinculado não encontrado.');
    }

    const isQuarantined =
      Boolean(fileRow.is_quarantined) ||
      Boolean(fileRow.folder_id && isFolderQuarantinedInDb(db, fileRow.folder_id));

    if (isQuarantined && actor.role === 'operador') {
      throw new ResourceLinkError(
        403,
        'Operadores não têm permissão para acessar arquivos em quarentena.'
      );
    }

    const sizeBytes = Number(fileRow.size_bytes || 0);
    const mimeType = isQuarantined
      ? 'application/octet-stream'
      : fileRow.mime_type || 'application/octet-stream';
    const previewInfo = isQuarantined
      ? (() => {
          const canInspect = canInspectQuarantinedFile(
            fileRow.name || fileRow.original_name,
            sizeBytes
          );
          return {
            previewable: canInspect,
            previewType: canInspect ? ('text' as const) : null,
          };
        })()
      : getResourceFilePreviewInfo(fileRow.name || fileRow.original_name, mimeType);

    const file: ResourceLinkFilePreview = {
      id: fileRow.id,
      name: fileRow.name,
      originalName: fileRow.original_name,
      mimeType,
      sizeBytes,
      authorName: fileRow.author_name || 'Desconhecido',
      authorRole: fileRow.author_role || 'supervisor',
      createdAt: fileRow.created_at,
      updatedAt: fileRow.updated_at,
      note: typeof fileRow.note === 'string' && fileRow.note.trim() ? fileRow.note.trim() : null,
      folderId: canOpenInOriginTab ? (fileRow.folder_id ?? null) : null,
      previewable: previewInfo.previewable,
      previewType: previewInfo.previewType,
      isQuarantined,
      sha256:
        isQuarantined && typeof fileRow.sha256 === 'string' && fileRow.sha256.trim()
          ? fileRow.sha256.trim()
          : null,
      originalExtension:
        typeof fileRow.original_extension === 'string' && fileRow.original_extension.trim()
          ? fileRow.original_extension.trim()
          : normalizeFilenameExtension(fileRow.original_name || fileRow.name) || null,
      canDownload: isQuarantined ? actor.role === 'admin' : true,
    };

    return {
      link,
      canOpenInOriginTab,
      file,
    };
  }

  // resource_type === 'folder'
  const rootFolder = loadFolderMeta(db, row.resource_id);
  if (!rootFolder) {
    throw new ResourceLinkError(404, 'Pasta vinculada não encontrada.');
  }

  if (actor.role === 'operador' && rootFolder.isQuarantine) {
    throw new ResourceLinkError(
      403,
      'Operadores não têm permissão para acessar pastas de quarentena.'
    );
  }

  const requestedSubFolderId = subFolderId?.trim() || null;
  const effectiveFolderId = requestedSubFolderId || rootFolder.id;

  if (effectiveFolderId !== rootFolder.id) {
    if (!isFolderInLinkedSubtree(db, rootFolder.id, effectiveFolderId)) {
      throw new ResourceLinkError(
        403,
        'Acesso negado: a pasta solicitada está fora do escopo vinculado.'
      );
    }
    if (actor.role === 'operador' && isFolderQuarantinedInDb(db, effectiveFolderId)) {
      throw new ResourceLinkError(
        403,
        'Operadores não têm permissão para acessar pastas de quarentena.'
      );
    }
  }

  const currentFolder =
    effectiveFolderId === rootFolder.id ? rootFolder : loadFolderMeta(db, effectiveFolderId);
  const breadcrumbs = buildRelativeFolderBreadcrumbs(db, rootFolder.id, effectiveFolderId);

  if (!currentFolder || !breadcrumbs) {
    throw new ResourceLinkError(
      403,
      'Acesso negado: a pasta solicitada está fora do escopo vinculado.'
    );
  }

  const hideQuarantineForActor = actor.role === 'operador';
  const currentFolderIsQuarantine = Boolean(currentFolder.isQuarantine);

  const folderRows = hideQuarantineForActor
    ? (db
        .prepare(
          `SELECT
             f.id,
             f.name,
             f.note,
             COALESCE(f.is_quarantine, 0) AS is_quarantine,
             f.created_at,
             f.updated_at,
             u.display_name AS author_name,
             u.role AS author_role,
             (SELECT COUNT(*) FROM shared_folders sf WHERE sf.parent_id = f.id AND COALESCE(sf.is_quarantine, 0) = 0) AS subfolder_count,
             (SELECT COUNT(*) FROM shared_files sfl WHERE sfl.folder_id = f.id AND COALESCE(sfl.is_quarantined, 0) = 0) AS file_count
           FROM shared_folders f
           LEFT JOIN users u ON f.user_id = u.id
           WHERE f.parent_id = ?
             AND COALESCE(f.is_quarantine, 0) = 0
           ORDER BY f.name COLLATE NOCASE ASC`
        )
        .all(effectiveFolderId) as any[])
    : (db
        .prepare(
          `SELECT
             f.id,
             f.name,
             f.note,
             COALESCE(f.is_quarantine, 0) AS is_quarantine,
             f.created_at,
             f.updated_at,
             u.display_name AS author_name,
             u.role AS author_role,
             (SELECT COUNT(*) FROM shared_folders sf WHERE sf.parent_id = f.id) AS subfolder_count,
             (SELECT COUNT(*) FROM shared_files sfl WHERE sfl.folder_id = f.id) AS file_count
           FROM shared_folders f
           LEFT JOIN users u ON f.user_id = u.id
           WHERE f.parent_id = ?
           ORDER BY f.name COLLATE NOCASE ASC`
        )
        .all(effectiveFolderId) as any[]);

  const folders: ResourceLinkFolderChild[] = folderRows.map((r) => ({
    id: r.id,
    name: r.name,
    authorName: r.author_name || 'Desconhecido',
    authorRole: r.author_role || 'supervisor',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    note: typeof r.note === 'string' && r.note.trim() ? r.note.trim() : null,
    isQuarantine: currentFolderIsQuarantine || Boolean(r.is_quarantine),
    subfolderCount: Number(r.subfolder_count || 0),
    fileCount: Number(r.file_count || 0),
  }));

  const fileRows = hideQuarantineForActor
    ? (db
        .prepare(
          `SELECT
             f.id,
             f.folder_id,
             f.name,
             f.original_name,
             f.mime_type,
             f.size_bytes,
             f.note,
             COALESCE(f.is_quarantined, 0) AS is_quarantined,
             f.sha256,
             f.original_extension,
             f.created_at,
             f.updated_at,
             u.display_name AS author_name,
             u.role AS author_role
           FROM shared_files f
           LEFT JOIN users u ON f.user_id = u.id
           WHERE f.folder_id = ?
             AND COALESCE(f.is_quarantined, 0) = 0
           ORDER BY f.name COLLATE NOCASE ASC`
        )
        .all(effectiveFolderId) as any[])
    : (db
        .prepare(
          `SELECT
             f.id,
             f.folder_id,
             f.name,
             f.original_name,
             f.mime_type,
             f.size_bytes,
             f.note,
             COALESCE(f.is_quarantined, 0) AS is_quarantined,
             f.sha256,
             f.original_extension,
             f.created_at,
             f.updated_at,
             u.display_name AS author_name,
             u.role AS author_role
           FROM shared_files f
           LEFT JOIN users u ON f.user_id = u.id
           WHERE f.folder_id = ?
           ORDER BY f.name COLLATE NOCASE ASC`
        )
        .all(effectiveFolderId) as any[]);

  const files: ResourceLinkFilePreview[] = fileRows.map((r) => {
    const isQuarantined = currentFolderIsQuarantine || Boolean(r.is_quarantined);
    const sizeBytes = Number(r.size_bytes || 0);
    const mimeType = isQuarantined
      ? 'application/octet-stream'
      : r.mime_type || 'application/octet-stream';
    const previewInfo = isQuarantined
      ? (() => {
          const canInspect = canInspectQuarantinedFile(r.name || r.original_name, sizeBytes);
          return {
            previewable: canInspect,
            previewType: canInspect ? ('text' as const) : null,
          };
        })()
      : getResourceFilePreviewInfo(r.name || r.original_name, mimeType);
    return {
      id: r.id,
      name: r.name,
      originalName: r.original_name,
      mimeType,
      sizeBytes,
      authorName: r.author_name || 'Desconhecido',
      authorRole: r.author_role || 'supervisor',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      note: typeof r.note === 'string' && r.note.trim() ? r.note.trim() : null,
      folderId: canOpenInOriginTab ? (r.folder_id ?? null) : null,
      previewable: previewInfo.previewable,
      previewType: previewInfo.previewType,
      isQuarantined,
      sha256:
        isQuarantined && typeof r.sha256 === 'string' && r.sha256.trim()
          ? r.sha256.trim()
          : null,
      originalExtension:
        typeof r.original_extension === 'string' && r.original_extension.trim()
          ? r.original_extension.trim()
          : normalizeFilenameExtension(r.original_name || r.name) || null,
      canDownload: isQuarantined ? actor.role === 'admin' : true,
    };
  });

  const folder: ResourceLinkFolderPreview = {
    rootFolder,
    currentFolder,
    breadcrumbs,
    folders,
    files,
  };

  return {
    link,
    canOpenInOriginTab,
    folder,
  };
}

export function resolveSafeUploadFilePath(uploadsDir: string, storagePath: string): string {
  if (typeof storagePath !== 'string') {
    throw new ResourceLinkError(403, 'Caminho de arquivo inválido.');
  }

  const trimmed = storagePath.trim();
  if (
    !trimmed ||
    trimmed.includes('\0') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes(':') ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('..')
  ) {
    throw new ResourceLinkError(403, 'Caminho de arquivo inválido ou não permitido.');
  }

  let realUploadsDir: string;
  try {
    realUploadsDir = fs.realpathSync(uploadsDir);
  } catch {
    throw new ResourceLinkError(404, 'Diretório de uploads não encontrado no servidor.');
  }

  const candidatePath = path.resolve(realUploadsDir, trimmed);
  const lexicalRel = path.relative(realUploadsDir, candidatePath);
  if (!lexicalRel || lexicalRel.startsWith('..') || path.isAbsolute(lexicalRel)) {
    throw new ResourceLinkError(403, 'Acesso negado ao caminho de arquivo solicitado.');
  }

  if (!fs.existsSync(candidatePath)) {
    throw new ResourceLinkError(404, 'Arquivo físico não encontrado no servidor.');
  }

  let realFilePath: string;
  try {
    realFilePath = fs.realpathSync(candidatePath);
  } catch {
    throw new ResourceLinkError(404, 'Arquivo físico não encontrado no servidor.');
  }

  const realRel = path.relative(realUploadsDir, realFilePath);
  if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
    throw new ResourceLinkError(403, 'Acesso negado: caminho fora do diretório permitido.');
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(realFilePath);
  } catch {
    throw new ResourceLinkError(404, 'Arquivo físico não encontrado no servidor.');
  }
  if (!stat.isFile()) {
    throw new ResourceLinkError(403, 'O caminho solicitado não é um arquivo válido.');
  }

  return realFilePath;
}

function buildResolvedStreamFile(
  appDb: AppDatabase,
  actor: PublicUser,
  fileRow: {
    id: string;
    folder_id: string | null;
    name: string;
    original_name: string;
    storage_path: string;
    mime_type: string | null;
    size_bytes: number;
    is_quarantined: number;
    sha256: string | null;
    original_extension: string | null;
  },
  options?: { action?: 'view' | 'download'; confirmQuarantine?: boolean }
): ResolvedStreamFile {
  const isQuarantined =
    Boolean(fileRow.is_quarantined) ||
    Boolean(fileRow.folder_id && isFolderQuarantinedInDb(appDb.db, fileRow.folder_id));

  if (isQuarantined) {
    if (actor.role === 'operador') {
      throw new ResourceLinkError(
        403,
        'Operadores não têm permissão para acessar arquivos em quarentena.'
      );
    }

    if (options?.action === 'download') {
      if (actor.role !== 'admin') {
        throw new ResourceLinkError(
          403,
          'Apenas o Administrador pode baixar arquivos em quarentena.'
        );
      }
      if (!options.confirmQuarantine) {
        throw new ResourceLinkError(
          400,
          'Confirmação de risco obrigatória para baixar arquivo em quarentena (?confirmQuarantine=1).',
          'quarantine_confirmation_required'
        );
      }
    }

    let diskPath: string;
    try {
      diskPath = resolveSafeQuarantineFilePath(appDb.quarantineDir, fileRow.storage_path);
    } catch (err) {
      if (err instanceof QuarantineError) {
        throw new ResourceLinkError(err.status, err.message, err.code);
      }
      throw err;
    }

    return {
      id: fileRow.id,
      name: fileRow.name,
      originalName: fileRow.original_name,
      mimeType: 'application/octet-stream',
      sizeBytes: Number(fileRow.size_bytes || 0),
      diskPath,
      isQuarantined: true,
      sha256: typeof fileRow.sha256 === 'string' && fileRow.sha256.trim() ? fileRow.sha256.trim() : null,
      originalExtension:
        typeof fileRow.original_extension === 'string' && fileRow.original_extension.trim()
          ? fileRow.original_extension.trim()
          : normalizeFilenameExtension(fileRow.original_name || fileRow.name) || null,
    };
  }

  const diskPath = resolveSafeUploadFilePath(appDb.uploadsDir, fileRow.storage_path);
  return {
    id: fileRow.id,
    name: fileRow.name,
    originalName: fileRow.original_name,
    mimeType: fileRow.mime_type || 'application/octet-stream',
    sizeBytes: Number(fileRow.size_bytes || 0),
    diskPath,
    isQuarantined: false,
    sha256: null,
    originalExtension:
      typeof fileRow.original_extension === 'string' && fileRow.original_extension.trim()
        ? fileRow.original_extension.trim()
        : normalizeFilenameExtension(fileRow.original_name || fileRow.name) || null,
  };
}

export function resolveResourceLinkFileForStream(
  appDb: AppDatabase,
  actor: PublicUser,
  linkId: string,
  requestedFileId?: string | null,
  options?: { action?: 'view' | 'download'; confirmQuarantine?: boolean }
): ResolvedStreamFile {
  if (!actor || !actor.active) {
    throw new ResourceLinkError(403, 'Usuário inativo ou sem permissão de acesso.');
  }
  const cleanLinkId = (linkId || '').trim();
  if (!cleanLinkId) {
    throw new ResourceLinkError(400, 'Identificador do vínculo inválido.');
  }

  ensureResourceLinksSchema(appDb.db);
  const row = getRawResourceLinkById(appDb.db, cleanLinkId);
  if (!row) {
    throw new ResourceLinkError(404, 'Vínculo não encontrado.');
  }

  const ctx = resolveEntityContext(appDb.db, actor, row.entity_type, row.entity_id);
  if (!ctx.canView) {
    throw new ResourceLinkError(403, 'Você não tem permissão para acessar este arquivo.');
  }

  if (row.resource_type === 'note') {
    throw new ResourceLinkError(
      400,
      'Este vínculo refere-se a uma anotação e não a um arquivo.'
    );
  }

  const cleanFileId = (requestedFileId || '').trim();

  if (row.resource_type === 'file') {
    if (cleanFileId && cleanFileId !== row.resource_id) {
      throw new ResourceLinkError(
        403,
        'Acesso negado: o arquivo solicitado não corresponde ao vínculo.'
      );
    }

    const fileRow = appDb.db
      .prepare(
        `SELECT
           id, folder_id, name, original_name, storage_path, mime_type, size_bytes,
           COALESCE(is_quarantined, 0) AS is_quarantined, sha256, original_extension
         FROM shared_files
         WHERE id = ?`
      )
      .get(row.resource_id) as
      | {
          id: string;
          folder_id: string | null;
          name: string;
          original_name: string;
          storage_path: string;
          mime_type: string | null;
          size_bytes: number;
          is_quarantined: number;
          sha256: string | null;
          original_extension: string | null;
        }
      | undefined;

    if (!fileRow) {
      throw new ResourceLinkError(404, 'Arquivo vinculado não encontrado.');
    }

    return buildResolvedStreamFile(appDb, actor, fileRow, options);
  }

  // resource_type === 'folder'
  if (actor.role === 'operador' && isFolderQuarantinedInDb(appDb.db, row.resource_id)) {
    throw new ResourceLinkError(
      403,
      'Operadores não têm permissão para acessar pastas de quarentena.'
    );
  }

  if (!cleanFileId) {
    throw new ResourceLinkError(
      400,
      'Informe o identificador do arquivo (fileId) para acessar itens desta pasta vinculada.'
    );
  }

  const rootFolderExists = appDb.db
    .prepare(`SELECT id FROM shared_folders WHERE id = ?`)
    .get(row.resource_id);
  if (!rootFolderExists) {
    throw new ResourceLinkError(404, 'Pasta vinculada não encontrada.');
  }

  const fileRow = appDb.db
    .prepare(
      `WITH RECURSIVE subtree(id, depth, visited_path) AS (
         SELECT id, 0, ',' || id || ','
         FROM shared_folders
         WHERE id = ?
         UNION ALL
         SELECT f.id, st.depth + 1, st.visited_path || f.id || ','
         FROM shared_folders f
         JOIN subtree st ON f.parent_id = st.id
         WHERE st.depth < ${MAX_FOLDER_SUBTREE_DEPTH}
           AND INSTR(st.visited_path, ',' || f.id || ',') = 0
       )
       SELECT
         sf.id, sf.folder_id, sf.name, sf.original_name, sf.storage_path, sf.mime_type, sf.size_bytes,
         COALESCE(sf.is_quarantined, 0) AS is_quarantined, sf.sha256, sf.original_extension
       FROM shared_files sf
       JOIN subtree st ON sf.folder_id = st.id
       WHERE sf.id = ?
         AND sf.folder_id IS NOT NULL
       LIMIT 1`
    )
    .get(row.resource_id, cleanFileId) as
    | {
        id: string;
        folder_id: string | null;
        name: string;
        original_name: string;
        storage_path: string;
        mime_type: string | null;
        size_bytes: number;
        is_quarantined: number;
        sha256: string | null;
        original_extension: string | null;
      }
    | undefined;

  if (!fileRow) {
    throw new ResourceLinkError(
      403,
      'Acesso negado: o arquivo solicitado está fora da pasta vinculada.'
    );
  }

  return buildResolvedStreamFile(appDb, actor, fileRow, options);
}
