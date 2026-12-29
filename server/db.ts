import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, verifyPassword, type UserRole } from './auth.ts';
import { GestaoDb } from './gestaoDb.ts';
import {
  attachKanbanMetaToTasks,
  createSyncedDemandForTask,
  deleteSyncedDemandForTask,
  runInTransaction,
  syncDemandFromTaskUpdate,
  syncTaskAndDemandKanbanColumn,
  TaskSyncError,
} from './taskDemandSync.ts';
import {
  attachResourceLinksToTasks,
  deleteResourceLinksForEntity,
  deleteResourceLinksForResource,
  deleteResourceLinksForUser,
  ensureResourceLinksSchema,
} from './resourceLinks.ts';
import { ensureAuditSchema } from './auditLog.ts';
import {
  canInspectQuarantinedFile,
  isBlockedFileExtension,
  normalizeFilenameExtension,
  resolveSafeQuarantineFilePath,
} from './quarantine.ts';
import {
  canAssignTask,
  canChangeTaskKanbanColumn,
  canCreateAssignedTasks,
  canEditOrDeleteAssignedTask,
  canTransitionTaskStatus,
  canViewAssignedTask,
  TASK_STATUS_LABELS,
  validateAssignedTaskPayload,
  type AssignedTask,
  type CreateAssignedTaskInput,
  type TaskStatus,
  type UpdateAssignedTaskInput,
} from '../src/types/assignedTask.ts';
import { generateShareToken, hashShareToken } from './shareGrant.ts';
import {
  MAX_RECENT_BASE_NAMES,
  buildBaseCsvFilename,
  pushRecentBaseName,
  resolveBaseTimestampFlags,
  sanitizeBaseName,
  type CreateGeneratedBaseMetadata,
  type RenameGeneratedBaseInput,
  type StoredGeneratedBase,
} from '../src/types/bases.ts';
import {
  computeShareLinkStatus,
  getShareFilePreviewInfo,
  isValidCustomShareSlug,
  resolveShareExpirationIso,
  type CreateShareLinkInput,
  type CreateShareLinkResponse,
  type ShareErrorCode,
  type ShareLinkMode,
  type ShareLinkSummary,
  type ShareResourceType,
  type SharedFilePayload,
  type SharedFolderBreadcrumb,
  type SharedFolderItem,
  type SharedFolderMeta,
  type SharedFolderPayload,
  type SharedNotePayload,
} from '../src/types/shareLinks.ts';

export class TaskError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'TaskError';
    this.statusCode = statusCode;
  }
}

export const MAX_SHARED_ITEM_NOTE_LENGTH = 500;

/** Normalizes and validates an optional note for shared folders/files. */
export function normalizeSharedItemNote(rawNote: unknown): string | null {
  if (rawNote === null || rawNote === undefined) {
    return null;
  }
  if (typeof rawNote !== 'string') {
    throw new TaskError(400, 'Formato de nota inválido.');
  }
  const trimmed = rawNote.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > MAX_SHARED_ITEM_NOTE_LENGTH) {
    throw new TaskError(400, 'A nota deve ter no máximo 500 caracteres.');
  }
  return trimmed;
}

export interface StoredShareLinkRow {
  id: string;
  tokenHash: string;
  tokenPrefix: string;
  customSlug: string | null;
  slugActive: boolean;
  resourceType: ShareResourceType;
  resourceId: string;
  mode: ShareLinkMode;
  passwordHash: string | null;
  allowRead: boolean;
  allowCopy: boolean;
  allowDownload: boolean;
  createdByUserId: string | null;
  createdByName: string;
  createdAt: string;
  expiresAt: string | null;
  usedAt: string | null;
  usedByUserId: string | null;
  usedByName: string | null;
  usedByIp: string | null;
  accessCount: number;
  lastAccessedAt: string | null;
  revokedAt: string | null;
}

export class ShareOperationError extends Error {
  public status: number;
  public code?: ShareErrorCode;

  constructor(status: number, message: string, code?: ShareErrorCode) {
    super(message);
    this.name = 'ShareOperationError';
    this.status = status;
    this.code = code;
  }
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  supervisorId: string | null;
  supervisorName: string | null;
  active: boolean;
  createdAt: string;
}

export interface StoredSharedFolderRow {
  id: string;
  name: string;
  parentId: string | null;
  userId: string;
  authorName: string;
  authorRole: UserRole;
  createdAt: string;
  updatedAt: string;
  note: string | null;
  isSystem: boolean;
  systemKey: string | null;
  isQuarantine: boolean;
  canEdit?: boolean;
  canShare: boolean;
}

export interface StoredSharedFileRow {
  id: string;
  folderId: string | null;
  name: string;
  originalName: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  userId: string;
  authorName: string;
  authorRole: UserRole;
  createdAt: string;
  updatedAt: string;
  note: string | null;
  isQuarantined: boolean;
  sha256: string | null;
  originalExtension: string | null;
  canInspectText: boolean;
  canDownload: boolean;
  canShare: boolean;
  canEdit?: boolean;
}

export interface FolderStats {
  folderCount: number;
  fileCount: number;
  totalBytes: number;
}

export interface StoredReportRow {
  id: string;
  userId: string;
  authorName: string;
  authorRole: UserRole;
  supervisorId: string | null;
  supervisorName: string | null;
  title: string;
  createdAt: string;
  updatedAt: string;
  displayDate: string;
  displayTime: string;
  templateId: string;
  templateTitle: string;
  templateCategory: string;
  isExpandable: boolean;
  fieldValues: Record<string, string>;
  tasks: any[];
  reportText: string;
  taskCount: number;
  periodSummary: string;
  note?: string;
}

export interface StoredNoteRow {
  id: string;
  userId: string;
  authorName: string;
  authorRole: UserRole;
  supervisorId: string | null;
  supervisorName: string | null;
  title: string;
  content: string;
  category: string;
  color: string;
  createdAt: string;
  updatedAt: string;
  commentsCount: number;
  unreadCommentsCount: number;
}

export interface StoredNoteCommentRow {
  id: string;
  noteId: string;
  userId: string;
  authorName: string;
  authorRole: UserRole;
  content: string;
  createdAt: string;
  isUnread?: boolean;
}

export interface UserDraftState {
  activeTemplateId: string;
  tasksByTemplate: Record<string, any[]>;
  fieldsByTemplate: Record<string, Record<string, string>>;
  activeReportIds: Record<string, string>;
  customTemplates: any[];
  theme?: 'light' | 'dark';
}

/** Equipes iniciais do gerador de senhas: [código do Vanguard, nome] */
export const EQUIPES_INICIAIS: [string, string][] = [
  ['35459', 'Administrativo'],
  ['37006', 'Equipe Gabriel'],
  ['36241', 'Equipe Maysa'],
  ['9512', 'Equipe Ariel'],
  ['30069', 'Equipe Cahuan'],
  ['33907', 'Robson - URA'],
  ['28751', 'T.I'],
  ['38158', 'Sem supervisor'],
];

export class AppDatabase {
  public db: DatabaseSync;
  public uploadsDir: string;
  public quarantineDir: string;
  public gestao: GestaoDb;

  constructor(dbFilePath?: string) {
    const resolvedPath =
      dbFilePath ||
      path.join(process.env.DATA_DIR || path.resolve(process.cwd(), 'data'), 'benhermes.db');

    if (resolvedPath !== ':memory:') {
      const dir = path.dirname(resolvedPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      this.uploadsDir = process.env.UPLOADS_DIR || path.join(dir, 'uploads');
      this.quarantineDir = process.env.QUARANTINE_DIR || path.join(dir, 'quarantine');
    } else {
      this.uploadsDir = path.join(os.tmpdir(), `benhermes_uploads_${crypto.randomUUID()}`);
      this.quarantineDir = path.join(os.tmpdir(), `benhermes_quarantine_${crypto.randomUUID()}`);
    }

    if (!fs.existsSync(this.uploadsDir)) {
      fs.mkdirSync(this.uploadsDir, { recursive: true });
    }
    if (!fs.existsSync(this.quarantineDir)) {
      fs.mkdirSync(this.quarantineDir, { recursive: true, mode: 0o700 });
    }
    try {
      fs.chmodSync(this.quarantineDir, 0o700);
    } catch {
      // best-effort on Windows/NTFS
    }

    this.db = new DatabaseSync(resolvedPath);
    this.initSchema();
    this.gestao = new GestaoDb(this.db);
    this.seedInitialAdmin();
    this.ensureCrachasSystemFolder();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'gerente', 'supervisor', 'operador')),
        supervisor_id TEXT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        display_date TEXT NOT NULL,
        display_time TEXT NOT NULL,
        template_id TEXT NOT NULL,
        template_title TEXT NOT NULL,
        template_category TEXT NOT NULL,
        is_expandable INTEGER NOT NULL DEFAULT 1,
        field_values_json TEXT NOT NULL DEFAULT '{}',
        tasks_json TEXT NOT NULL DEFAULT '[]',
        report_text TEXT NOT NULL DEFAULT '',
        task_count INTEGER NOT NULL DEFAULT 0,
        period_summary TEXT NOT NULL DEFAULT 'Sem tarefas',
        note TEXT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_reports_user_id ON reports(user_id);
      CREATE INDEX IF NOT EXISTS idx_reports_updated_at ON reports(updated_at DESC);

      CREATE TABLE IF NOT EXISTS drafts (
        user_id TEXT PRIMARY KEY,
        active_template_id TEXT NOT NULL DEFAULT 'atividades-padrao',
        tasks_by_template_json TEXT NOT NULL DEFAULT '{}',
        fields_by_template_json TEXT NOT NULL DEFAULT '{}',
        active_report_ids_json TEXT NOT NULL DEFAULT '{}',
        custom_templates_json TEXT NOT NULL DEFAULT '[]',
        theme TEXT NOT NULL DEFAULT 'light',
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS app_state (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Geral',
        color TEXT NOT NULL DEFAULT 'default',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_notes_user_id ON notes(user_id);
      CREATE INDEX IF NOT EXISTS idx_notes_updated_at ON notes(updated_at DESC);

      CREATE TABLE IF NOT EXISTS note_comments (
        id TEXT PRIMARY KEY,
        note_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_note_comments_note_id ON note_comments(note_id);
      CREATE INDEX IF NOT EXISTS idx_note_comments_created_at ON note_comments(created_at ASC);

      CREATE TABLE IF NOT EXISTS note_reads (
        note_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        last_read_at TEXT NOT NULL,
        PRIMARY KEY (note_id, user_id),
        FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS shared_folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        parent_id TEXT NULL,
        note TEXT NULL,
        user_id TEXT NOT NULL,
        is_system INTEGER NOT NULL DEFAULT 0,
        system_key TEXT NULL,
        is_quarantine INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (parent_id) REFERENCES shared_folders(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_shared_folders_parent_id ON shared_folders(parent_id);
      CREATE INDEX IF NOT EXISTS idx_shared_folders_user_id ON shared_folders(user_id);

      CREATE TABLE IF NOT EXISTS shared_files (
        id TEXT PRIMARY KEY,
        folder_id TEXT NULL,
        name TEXT NOT NULL,
        original_name TEXT NOT NULL,
        storage_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        note TEXT NULL,
        is_quarantined INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT NULL,
        original_extension TEXT NULL,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (folder_id) REFERENCES shared_folders(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_shared_files_folder_id ON shared_files(folder_id);
      CREATE INDEX IF NOT EXISTS idx_shared_files_user_id ON shared_files(user_id);

      CREATE TABLE IF NOT EXISTS assigned_tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0 AND duration_minutes <= 1440),
        status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'em_execucao', 'completo')),
        created_by_id TEXT NOT NULL,
        created_by_name TEXT NOT NULL,
        created_by_role TEXT NOT NULL,
        assignee_id TEXT NOT NULL,
        assignee_name TEXT NOT NULL,
        assignee_role TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT NULL,
        demand_id TEXT NULL REFERENCES gestao_demands(id) ON DELETE SET NULL,
        FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_assigned_tasks_assignee ON assigned_tasks(assignee_id);
      CREATE INDEX IF NOT EXISTS idx_assigned_tasks_creator ON assigned_tasks(created_by_id);
      CREATE INDEX IF NOT EXISTS idx_assigned_tasks_status ON assigned_tasks(status);
      CREATE INDEX IF NOT EXISTS idx_assigned_tasks_updated_at ON assigned_tasks(updated_at DESC);

      CREATE TABLE IF NOT EXISTS share_links (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        custom_slug TEXT NULL,
        slug_active INTEGER NOT NULL DEFAULT 0,
        resource_type TEXT NOT NULL CHECK (resource_type IN ('note', 'file', 'folder')),
        resource_id TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('one_time', 'password')),
        password_hash TEXT NULL,
        allow_read INTEGER NOT NULL DEFAULT 1,
        allow_copy INTEGER NOT NULL DEFAULT 1,
        allow_download INTEGER NOT NULL DEFAULT 1,
        created_by_user_id TEXT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NULL,
        used_at TEXT NULL,
        used_by_user_id TEXT NULL,
        used_by_ip TEXT NULL,
        access_count INTEGER NOT NULL DEFAULT 0,
        last_accessed_at TEXT NULL,
        revoked_at TEXT NULL,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
        FOREIGN KEY (used_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_share_links_resource ON share_links(resource_type, resource_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_share_links_expires_at ON share_links(expires_at);

      CREATE TABLE IF NOT EXISTS generated_bases (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        base_name TEXT NOT NULL,
        include_date INTEGER NOT NULL DEFAULT 0,
        include_time INTEGER NOT NULL DEFAULT 0,
        include_timestamp INTEGER NOT NULL DEFAULT 0,
        timestamp_suffix TEXT NULL,
        storage_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        row_count INTEGER NOT NULL DEFAULT 0,
        source_files_count INTEGER NOT NULL DEFAULT 1,
        source_file_names_json TEXT NOT NULL DEFAULT '[]',
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_generated_bases_created_at ON generated_bases(created_at DESC);

      CREATE TABLE IF NOT EXISTS user_base_preferences (
        user_id TEXT PRIMARY KEY,
        recent_base_names_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      -- Gerador de senhas dos sistemas da Benconsig (server/senhas). Senhas só cifradas (AES-256-GCM).
      CREATE TABLE IF NOT EXISTS senhas_equipes (
        codigo TEXT PRIMARY KEY,
        nome TEXT NOT NULL,
        ordem INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS senhas_funcionarios (
        id TEXT PRIMARY KEY,
        nome TEXT NOT NULL,
        login_vanguard TEXT NOT NULL COLLATE NOCASE,
        equipe_codigo TEXT NOT NULL,
        criado_por TEXT NOT NULL,
        criado_em TEXT NOT NULL,
        encerrado_em TEXT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_senhas_funcionarios_equipe ON senhas_funcionarios(equipe_codigo);

      CREATE TABLE IF NOT EXISTS senhas_sistemas (
        funcionario_id TEXT NOT NULL,
        sistema TEXT NOT NULL CHECK (sistema IN ('vanguard', 'bencot', 'benhub')),
        senha_cifrada TEXT NULL,
        status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'alterada')),
        gerada_em TEXT NOT NULL,
        alterada_em TEXT NULL,
        alterada_por TEXT NULL,
        PRIMARY KEY (funcionario_id, sistema),
        FOREIGN KEY (funcionario_id) REFERENCES senhas_funcionarios(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS senhas_auditoria (
        id TEXT PRIMARY KEY,
        quando TEXT NOT NULL,
        usuario_id TEXT NOT NULL,
        usuario_nome TEXT NOT NULL,
        acao TEXT NOT NULL,
        funcionario_id TEXT NULL,
        sistema TEXT NULL,
        detalhe TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_senhas_auditoria_quando ON senhas_auditoria(quando DESC);
    `);

    // Equipes do Vanguard (código depois do @ no login). Só na primeira vez; depois edita-se pela tela.
    const temEquipes = this.db.prepare(`SELECT 1 FROM senhas_equipes LIMIT 1`).get();
    if (!temEquipes) {
      const inserir = this.db.prepare(`INSERT INTO senhas_equipes (codigo, nome, ordem) VALUES (?, ?, ?)`);
      EQUIPES_INICIAIS.forEach(([codigo, nome], i) => inserir.run(codigo, nome, i));
    }

    try {
      this.db.exec(`ALTER TABLE drafts ADD COLUMN theme TEXT NOT NULL DEFAULT 'light';`);
    } catch {
      // Já existe
    }

    const folderCols = this.db
      .prepare(`PRAGMA table_info(shared_folders)`)
      .all() as Array<{ name: string }>;
    const folderColNames = new Set(folderCols.map((c) => c.name));
    if (!folderColNames.has('note')) {
      this.db.exec(`ALTER TABLE shared_folders ADD COLUMN note TEXT NULL;`);
    }
    if (!folderColNames.has('is_system')) {
      this.db.exec(`ALTER TABLE shared_folders ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0;`);
    }
    if (!folderColNames.has('system_key')) {
      this.db.exec(`ALTER TABLE shared_folders ADD COLUMN system_key TEXT NULL;`);
    }
    if (!folderColNames.has('is_quarantine')) {
      this.db.exec(`ALTER TABLE shared_folders ADD COLUMN is_quarantine INTEGER NOT NULL DEFAULT 0;`);
    }

    const fileCols = this.db
      .prepare(`PRAGMA table_info(shared_files)`)
      .all() as Array<{ name: string }>;
    const fileColNames = new Set(fileCols.map((c) => c.name));
    if (!fileColNames.has('note')) {
      this.db.exec(`ALTER TABLE shared_files ADD COLUMN note TEXT NULL;`);
    }
    if (!fileColNames.has('is_quarantined')) {
      this.db.exec(`ALTER TABLE shared_files ADD COLUMN is_quarantined INTEGER NOT NULL DEFAULT 0;`);
    }
    if (!fileColNames.has('sha256')) {
      this.db.exec(`ALTER TABLE shared_files ADD COLUMN sha256 TEXT NULL;`);
    }
    if (!fileColNames.has('original_extension')) {
      this.db.exec(`ALTER TABLE shared_files ADD COLUMN original_extension TEXT NULL;`);
    }

    this.migrateGeneratedBasesSchema();
    this.migrateShareLinksResourceTypeCheck();
    this.migrateShareLinksCustomSlugSchema();
    ensureResourceLinksSchema(this.db);
    ensureAuditSchema(this.db);
  }

  private migrateGeneratedBasesSchema(): void {
    const cols = this.db
      .prepare(`PRAGMA table_info(generated_bases)`)
      .all() as Array<{ name: string }>;
    if (cols.length === 0) return;

    const colNames = new Set(cols.map((c) => c.name));
    const requiredCols = [
      'base_name',
      'include_date',
      'include_time',
      'include_timestamp',
      'timestamp_suffix',
      'source_files_count',
      'source_file_names_json',
      'updated_at',
    ];
    const hasAllRequired = requiredCols.every((name) => colNames.has(name));
    const hasLegacyCols = colNames.has('date_stamp') || colNames.has('source_files_json');

    if (hasAllRequired && !hasLegacyCols) {
      return;
    }

    const legacyRows = this.db
      .prepare(`SELECT * FROM generated_bases`)
      .all() as Array<Record<string, unknown>>;

    this.db.exec('PRAGMA foreign_keys = OFF;');
    try {
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(`
          DROP TABLE IF EXISTS generated_bases_new;

          CREATE TABLE generated_bases_new (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            base_name TEXT NOT NULL,
            include_date INTEGER NOT NULL DEFAULT 0,
            include_time INTEGER NOT NULL DEFAULT 0,
            include_timestamp INTEGER NOT NULL DEFAULT 0,
            timestamp_suffix TEXT NULL,
            storage_path TEXT NOT NULL,
            size_bytes INTEGER NOT NULL,
            row_count INTEGER NOT NULL DEFAULT 0,
            source_files_count INTEGER NOT NULL DEFAULT 1,
            source_file_names_json TEXT NOT NULL DEFAULT '[]',
            user_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
          );
        `);

        const insertStmt = this.db.prepare(`
          INSERT INTO generated_bases_new (
            id, name, base_name, include_date, include_time, include_timestamp, timestamp_suffix,
            storage_path, size_bytes, row_count, source_files_count, source_file_names_json,
            user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const hasBaseNameCol = colNames.has('base_name');
        const hasIncludeDateCol = colNames.has('include_date');
        const hasIncludeTimeCol = colNames.has('include_time');
        const hasIncludeTimestampCol = colNames.has('include_timestamp');
        const hasTimestampSuffixCol = colNames.has('timestamp_suffix');
        const hasDateStampCol = colNames.has('date_stamp');
        const hasSourceFilesCountCol = colNames.has('source_files_count');

        for (const row of legacyRows) {
          const rawName = String(row.name || 'BASE-DIGITAL.csv');
          const createdAt = String(row.created_at || new Date().toISOString());
          const updatedAt =
            typeof row.updated_at === 'string' && row.updated_at.trim()
              ? row.updated_at
              : createdAt;

          let timestampSuffix: string | null = null;
          if (
            hasTimestampSuffixCol &&
            typeof row.timestamp_suffix === 'string' &&
            row.timestamp_suffix.trim()
          ) {
            timestampSuffix = row.timestamp_suffix.trim();
          } else if (
            hasDateStampCol &&
            typeof row.date_stamp === 'string' &&
            /^\d{8}$/.test(row.date_stamp.trim())
          ) {
            timestampSuffix = `_${row.date_stamp.trim()}`;
          } else {
            const match = rawName.match(
              /(_\d{8}-\d{2}[:-]\d{2}|_\d{8}|_\d{2}[:-]\d{2})(?:\.csv)?$/i
            );
            if (match) {
              timestampSuffix = match[1].replace(':', '-');
            }
          }

          const hasDateInSuffix = Boolean(
            timestampSuffix && /^_\d{8}(?:-\d{2}-\d{2})?$/.test(timestampSuffix)
          );
          const hasTimeInSuffix = Boolean(
            timestampSuffix && /(?:-\d{2}-\d{2}|^_\d{2}-\d{2})$/.test(timestampSuffix)
          );

          let includeDate: number;
          let includeTime: number;
          if (hasBaseNameCol) {
            const legacyTs = hasIncludeTimestampCol && row.include_timestamp ? 1 : 0;
            includeDate = hasIncludeDateCol ? (row.include_date ? 1 : 0) : legacyTs;
            includeTime = hasIncludeTimeCol ? (row.include_time ? 1 : 0) : legacyTs;
          } else {
            includeDate = (hasIncludeDateCol && row.include_date ? 1 : 0) || (hasDateInSuffix ? 1 : 0);
            includeTime = (hasIncludeTimeCol && row.include_time ? 1 : 0) || (hasTimeInSuffix ? 1 : 0);
          }
          const includeTimestamp = includeDate || includeTime ? 1 : 0;

          const baseName =
            hasBaseNameCol && typeof row.base_name === 'string' && row.base_name.trim()
              ? row.base_name.trim()
              : sanitizeBaseName(rawName);

          const rawSourceJson =
            typeof row.source_file_names_json === 'string'
              ? row.source_file_names_json
              : typeof row.source_files_json === 'string'
                ? row.source_files_json
                : '[]';
          let parsedFiles: string[] = [];
          try {
            const parsed = JSON.parse(rawSourceJson);
            if (Array.isArray(parsed)) {
              parsedFiles = parsed.map((item) => String(item));
            }
          } catch {
            parsedFiles = [];
          }
          const sourceFileNamesJson = JSON.stringify(parsedFiles);
          const sourceFilesCount =
            hasSourceFilesCountCol && Number.isFinite(Number(row.source_files_count))
              ? Number(row.source_files_count)
              : parsedFiles.length;

          insertStmt.run(
            String(row.id),
            rawName,
            baseName,
            includeDate,
            includeTime,
            includeTimestamp,
            includeTimestamp ? timestampSuffix : null,
            String(row.storage_path || ''),
            Number(row.size_bytes || 0),
            Number(row.row_count || 0),
            sourceFilesCount,
            sourceFileNamesJson,
            String(row.user_id || ''),
            createdAt,
            updatedAt
          );
        }

        this.db.exec(`
          DROP TABLE generated_bases;
          ALTER TABLE generated_bases_new RENAME TO generated_bases;
          CREATE INDEX IF NOT EXISTS idx_generated_bases_created_at ON generated_bases(created_at DESC);
        `);

        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  private ensureShareLinksIndexes(): void {
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_share_links_resource ON share_links(resource_type, resource_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_share_links_expires_at ON share_links(expires_at);
      CREATE INDEX IF NOT EXISTS idx_share_links_token_hash ON share_links(token_hash);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_share_links_random_token_hash ON share_links(token_hash) WHERE custom_slug IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_share_links_active_custom_slug ON share_links(custom_slug) WHERE custom_slug IS NOT NULL AND slug_active = 1;
    `);
  }

  private rebuildShareLinksWithCurrentSchema(
    hasCustomSlugCol: boolean,
    hasSlugActiveCol: boolean
  ): void {
    const customSlugExpr = hasCustomSlugCol ? 'custom_slug' : 'NULL';
    const slugActiveExpr = hasSlugActiveCol ? 'COALESCE(slug_active, 0)' : '0';

    this.db.exec('PRAGMA foreign_keys = OFF;');
    try {
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(`
          DROP TABLE IF EXISTS share_links_new;

          CREATE TABLE share_links_new (
            id TEXT PRIMARY KEY,
            token_hash TEXT NOT NULL,
            token_prefix TEXT NOT NULL,
            custom_slug TEXT NULL,
            slug_active INTEGER NOT NULL DEFAULT 0,
            resource_type TEXT NOT NULL CHECK (resource_type IN ('note', 'file', 'folder')),
            resource_id TEXT NOT NULL,
            mode TEXT NOT NULL CHECK (mode IN ('one_time', 'password')),
            password_hash TEXT NULL,
            allow_read INTEGER NOT NULL DEFAULT 1,
            allow_copy INTEGER NOT NULL DEFAULT 1,
            allow_download INTEGER NOT NULL DEFAULT 1,
            created_by_user_id TEXT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NULL,
            used_at TEXT NULL,
            used_by_user_id TEXT NULL,
            used_by_ip TEXT NULL,
            access_count INTEGER NOT NULL DEFAULT 0,
            last_accessed_at TEXT NULL,
            revoked_at TEXT NULL,
            FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
            FOREIGN KEY (used_by_user_id) REFERENCES users(id) ON DELETE SET NULL
          );

          INSERT INTO share_links_new (
            id, token_hash, token_prefix, custom_slug, slug_active,
            resource_type, resource_id, mode, password_hash,
            allow_read, allow_copy, allow_download, created_by_user_id, created_at, expires_at,
            used_at, used_by_user_id, used_by_ip, access_count, last_accessed_at, revoked_at
          )
          SELECT
            id, token_hash, token_prefix, ${customSlugExpr}, ${slugActiveExpr},
            resource_type, resource_id, mode, password_hash,
            allow_read, allow_copy, allow_download, created_by_user_id, created_at, expires_at,
            used_at, used_by_user_id, used_by_ip, access_count, last_accessed_at, revoked_at
          FROM share_links;

          DROP TABLE share_links;
          ALTER TABLE share_links_new RENAME TO share_links;
        `);
        this.ensureShareLinksIndexes();
        this.db.exec('COMMIT;');
      } catch (err) {
        try {
          this.db.exec('ROLLBACK;');
        } catch {
          // Ignora erro caso transação já tenha sido revertida
        }
        throw err;
      }
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  private migrateShareLinksResourceTypeCheck(): void {
    const tableRow = this.db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'share_links'`)
      .get() as { sql?: string } | undefined;

    if (!tableRow?.sql) return;
    if (/CHECK\s*\(\s*resource_type\s+IN\s*\([^)]*'folder'[^)]*\)\s*\)/i.test(tableRow.sql)) {
      return;
    }

    const cols = this.db
      .prepare(`PRAGMA table_info(share_links)`)
      .all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    this.rebuildShareLinksWithCurrentSchema(
      colNames.has('custom_slug'),
      colNames.has('slug_active')
    );
  }

  private migrateShareLinksCustomSlugSchema(): void {
    const tableRow = this.db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'share_links'`)
      .get() as { sql?: string } | undefined;

    if (!tableRow?.sql) return;

    const cols = this.db
      .prepare(`PRAGMA table_info(share_links)`)
      .all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));

    const hasLegacyUniqueTokenHash = /\btoken_hash\b[^,)]*\bUNIQUE\b/i.test(tableRow.sql);
    if (!colNames.has('custom_slug') || !colNames.has('slug_active') || hasLegacyUniqueTokenHash) {
      this.rebuildShareLinksWithCurrentSchema(
        colNames.has('custom_slug'),
        colNames.has('slug_active')
      );
      return;
    }

    this.ensureShareLinksIndexes();
  }

  private seedInitialAdmin(): void {
    const existingAdmin = this.db
      .prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)
      .get() as { id: string } | undefined;

    if (existingAdmin) return;

    const adminUsername = (process.env.ADMIN_USERNAME || 'admin').trim();
    const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
    const adminName = (process.env.ADMIN_NAME || 'Administrador').trim();

    this.db
      .prepare(
        `INSERT INTO users (id, username, display_name, password_hash, role, supervisor_id, active, created_at)
         VALUES (?, ?, ?, ?, 'admin', NULL, 1, ?)`
      )
      .run(
        crypto.randomUUID(),
        adminUsername,
        adminName,
        hashPassword(adminPassword),
        new Date().toISOString()
      );
  }

  private mapUserRow(row: any): PublicUser {
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role as UserRole,
      supervisorId: row.supervisor_id || null,
      supervisorName: row.supervisor_name || null,
      active: Boolean(row.active),
      createdAt: row.created_at,
    };
  }

  public authenticateUser(username: string, password: string): PublicUser | null {
    const row = this.db
      .prepare(
        `SELECT u.*, sup.display_name AS supervisor_name
         FROM users u
         LEFT JOIN users sup ON u.supervisor_id = sup.id
         WHERE u.username = ? COLLATE NOCASE`
      )
      .get(username.trim()) as any;

    if (!row || !row.active) return null;
    if (!verifyPassword(password, row.password_hash)) return null;
    return this.mapUserRow(row);
  }

  public getUserById(id: string): PublicUser | null {
    const row = this.db
      .prepare(
        `SELECT u.*, sup.display_name AS supervisor_name
         FROM users u
         LEFT JOIN users sup ON u.supervisor_id = sup.id
         WHERE u.id = ?`
      )
      .get(id) as any;

    if (!row) return null;
    return this.mapUserRow(row);
  }

  public listUsers(): PublicUser[] {
    const rows = this.db
      .prepare(
        `SELECT u.*, sup.display_name AS supervisor_name
         FROM users u
         LEFT JOIN users sup ON u.supervisor_id = sup.id
         ORDER BY
           CASE u.role
             WHEN 'admin' THEN 1
             WHEN 'gerente' THEN 2
             WHEN 'supervisor' THEN 3
             ELSE 4
           END,
           u.display_name ASC`
      )
      .all() as any[];

    return rows.map((r) => this.mapUserRow(r));
  }

  public createUser(params: {
    username: string;
    displayName: string;
    password: string;
    role: UserRole;
    supervisorId?: string | null;
  }): PublicUser {
    const username = params.username.trim();
    const displayName = params.displayName.trim();
    if (!username || !displayName || !params.password) {
      throw new Error('Usuário, nome de exibição e senha são obrigatórios.');
    }

    const existing = this.db
      .prepare(`SELECT id FROM users WHERE username = ? COLLATE NOCASE`)
      .get(username);
    if (existing) {
      throw new Error(`O login "${username}" já está em uso.`);
    }

    const supervisorId =
      params.role === 'operador' && params.supervisorId ? params.supervisorId : null;

    if (supervisorId) {
      const sup = this.getUserById(supervisorId);
      if (!sup || sup.role !== 'supervisor') {
        throw new Error('O supervisor selecionado é inválido.');
      }
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO users (id, username, display_name, password_hash, role, supervisor_id, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(id, username, displayName, hashPassword(params.password), params.role, supervisorId, now);

    return this.getUserById(id)!;
  }

  public updateUser(
    id: string,
    params: {
      displayName?: string;
      role?: UserRole;
      supervisorId?: string | null;
      active?: boolean;
      password?: string;
    }
  ): PublicUser {
    const current = this.getUserById(id);
    if (!current) {
      throw new Error('Usuário não encontrado.');
    }

    const nextRole = params.role ?? current.role;
    const nextName = params.displayName !== undefined ? params.displayName.trim() : current.displayName;
    if (!nextName) {
      throw new Error('O nome de exibição não pode ficar vazio.');
    }

    const nextSupervisorId =
      nextRole === 'operador'
        ? params.supervisorId !== undefined
          ? params.supervisorId || null
          : current.supervisorId
        : null;

    if (nextSupervisorId) {
      const sup = this.getUserById(nextSupervisorId);
      if (!sup || sup.role !== 'supervisor') {
        throw new Error('O supervisor selecionado é inválido.');
      }
    }

    const nextActive = params.active !== undefined ? (params.active ? 1 : 0) : current.active ? 1 : 0;

    this.db
      .prepare(
        `UPDATE users
         SET display_name = ?, role = ?, supervisor_id = ?, active = ?
         WHERE id = ?`
      )
      .run(nextName, nextRole, nextSupervisorId, nextActive, id);

    if (params.password && params.password.trim()) {
      this.db
        .prepare(`UPDATE users SET password_hash = ? WHERE id = ?`)
        .run(hashPassword(params.password), id);
    }

    return this.getUserById(id)!;
  }

  public deleteUser(id: string): void {
    const filesToUnlink: Array<{ storagePath: string; isQuarantined: boolean }> = [];

    runInTransaction(this.db, () => {
      const fileRows = this.db
        .prepare(
          `SELECT storage_path, COALESCE(is_quarantined, 0) AS is_quarantined
           FROM shared_files
           WHERE user_id = ?
              OR folder_id IN (
                WITH RECURSIVE user_folders(id, depth, visited_path) AS (
                  SELECT id, 0, ',' || id || ',' FROM shared_folders WHERE user_id = ?
                  UNION ALL
                  SELECT f.id, uf.depth + 1, uf.visited_path || f.id || ','
                  FROM shared_folders f
                  JOIN user_folders uf ON f.parent_id = uf.id
                  WHERE uf.depth < 64
                    AND INSTR(uf.visited_path, ',' || f.id || ',') = 0
                )
                SELECT id FROM user_folders
              )`
        )
        .all(id, id) as Array<{ storage_path: string; is_quarantined: number }>;

      for (const row of fileRows) {
        if (row.storage_path) {
          filesToUnlink.push({
            storagePath: row.storage_path,
            isQuarantined: Boolean(row.is_quarantined),
          });
        }
      }

      // Limpa links de compartilhamento das notas, arquivos e pastas pertencentes ao usuário (incluindo subárvores de pastas)
      this.db
        .prepare(
          `DELETE FROM share_links
           WHERE (resource_type = 'note' AND resource_id IN (SELECT id FROM notes WHERE user_id = ?))
              OR (resource_type = 'file' AND resource_id IN (
                SELECT id FROM shared_files
                WHERE user_id = ?
                   OR folder_id IN (
                     WITH RECURSIVE user_folders AS (
                       SELECT id FROM shared_folders WHERE user_id = ?
                       UNION ALL
                       SELECT f.id FROM shared_folders f JOIN user_folders uf ON f.parent_id = uf.id
                     )
                     SELECT id FROM user_folders
                   )
              ))
              OR (resource_type = 'folder' AND resource_id IN (
                WITH RECURSIVE user_folders AS (
                  SELECT id FROM shared_folders WHERE user_id = ?
                  UNION ALL
                  SELECT f.id FROM shared_folders f JOIN user_folders uf ON f.parent_id = uf.id
                )
                SELECT id FROM user_folders
              ))`
        )
        .run(id, id, id, id);
      deleteResourceLinksForUser(this.db, id);
      // Desvincula operadores caso um supervisor seja removido
      this.db.prepare(`UPDATE users SET supervisor_id = NULL WHERE supervisor_id = ?`).run(id);
      this.db.prepare(`DELETE FROM users WHERE id = ?`).run(id);
    });

    for (const item of filesToUnlink) {
      const baseDir = item.isQuarantined ? this.quarantineDir : this.uploadsDir;
      const filePath = path.join(baseDir, path.basename(item.storagePath));
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // Ignora erro ao excluir arquivo físico
      }
    }
  }

  public changeUserPassword(userId: string, currentPass: string, newPass: string): void {
    if (!newPass || !newPass.trim()) {
      throw new Error('A nova senha não pode ser vazia.');
    }
    const row = this.db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(userId) as
      | { password_hash: string }
      | undefined;
    if (!row) {
      throw new Error('Usuário não encontrado.');
    }
    if (!verifyPassword(currentPass, row.password_hash)) {
      throw new Error('A senha atual informada está incorreta.');
    }
    this.db
      .prepare(`UPDATE users SET password_hash = ? WHERE id = ?`)
      .run(hashPassword(newPass.trim()), userId);
  }

  private mapReportRow(row: any): StoredReportRow {
    let fieldValues: Record<string, string> = {};
    let tasks: any[] = [];
    try {
      fieldValues = JSON.parse(row.field_values_json || '{}');
    } catch {
      fieldValues = {};
    }
    try {
      tasks = JSON.parse(row.tasks_json || '[]');
    } catch {
      tasks = [];
    }

    return {
      id: row.id,
      userId: row.user_id,
      authorName: row.author_name || 'Usuário',
      authorRole: (row.author_role || 'operador') as UserRole,
      supervisorId: row.supervisor_id || null,
      supervisorName: row.supervisor_name || null,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      displayDate: row.display_date,
      displayTime: row.display_time,
      templateId: row.template_id,
      templateTitle: row.template_title,
      templateCategory: row.template_category,
      isExpandable: Boolean(row.is_expandable),
      fieldValues,
      tasks,
      reportText: row.report_text || '',
      taskCount: Number(row.task_count) || 0,
      periodSummary: row.period_summary || 'Sem tarefas',
      note: row.note || undefined,
    };
  }

  /**
   * Lista relatórios respeitando a hierarquia de visualização:
   * - Admin e Gerente: veem todos os relatórios (de supervisores, operadores, etc.)
   * - Supervisor: vê seus próprios relatórios + os relatórios dos operadores associados a si
   * - Operador: vê apenas os seus próprios relatórios
   */
  public listReportsForUser(user: PublicUser): StoredReportRow[] {
    const baseSelect = `
      SELECT
        r.*,
        u.display_name AS author_name,
        u.role AS author_role,
        u.supervisor_id AS supervisor_id,
        sup.display_name AS supervisor_name
      FROM reports r
      JOIN users u ON r.user_id = u.id
      LEFT JOIN users sup ON u.supervisor_id = sup.id
    `;

    if (user.role === 'admin' || user.role === 'gerente') {
      const rows = this.db
        .prepare(`${baseSelect} ORDER BY r.updated_at DESC, r.created_at DESC`)
        .all() as any[];
      return rows.map((r) => this.mapReportRow(r));
    }

    if (user.role === 'supervisor') {
      const rows = this.db
        .prepare(
          `${baseSelect}
           WHERE r.user_id = ? OR (u.role = 'operador' AND u.supervisor_id = ?)
           ORDER BY r.updated_at DESC, r.created_at DESC`
        )
        .all(user.id, user.id) as any[];
      return rows.map((r) => this.mapReportRow(r));
    }

    const rows = this.db
      .prepare(`${baseSelect} WHERE r.user_id = ? ORDER BY r.updated_at DESC, r.created_at DESC`)
      .all(user.id) as any[];
    return rows.map((r) => this.mapReportRow(r));
  }

  public getReportById(id: string): StoredReportRow | null {
    const row = this.db
      .prepare(
        `SELECT
           r.*,
           u.display_name AS author_name,
           u.role AS author_role,
           u.supervisor_id AS supervisor_id,
           sup.display_name AS supervisor_name
         FROM reports r
         JOIN users u ON r.user_id = u.id
         LEFT JOIN users sup ON u.supervisor_id = sup.id
         WHERE r.id = ?`
      )
      .get(id) as any;

    if (!row) return null;
    return this.mapReportRow(row);
  }

  /**
   * Cria ou atualiza um relatório (usado tanto no salvamento manual quanto no auto-save).
   */
  public upsertReport(
    user: PublicUser,
    params: {
      id?: string;
      title: string;
      displayDate: string;
      displayTime: string;
      templateId: string;
      templateTitle: string;
      templateCategory: string;
      isExpandable: boolean;
      fieldValues: Record<string, string>;
      tasks: any[];
      reportText: string;
      taskCount: number;
      periodSummary: string;
      note?: string;
    }
  ): StoredReportRow {
    const now = new Date().toISOString();
    const existing = params.id ? this.getReportById(params.id) : null;

    if (existing && existing.userId === user.id) {
      this.db
        .prepare(
          `UPDATE reports
           SET title = ?,
               updated_at = ?,
               display_date = ?,
               display_time = ?,
               template_id = ?,
               template_title = ?,
               template_category = ?,
               is_expandable = ?,
               field_values_json = ?,
               tasks_json = ?,
               report_text = ?,
               task_count = ?,
               period_summary = ?,
               note = ?
           WHERE id = ? AND user_id = ?`
        )
        .run(
          params.title,
          now,
          params.displayDate,
          params.displayTime,
          params.templateId,
          params.templateTitle,
          params.templateCategory,
          params.isExpandable ? 1 : 0,
          JSON.stringify(params.fieldValues || {}),
          JSON.stringify(params.tasks || []),
          params.reportText || '',
          params.taskCount ?? (params.tasks?.length || 0),
          params.periodSummary || 'Sem tarefas',
          params.note ?? existing.note ?? null,
          existing.id,
          user.id
        );

      return this.getReportById(existing.id)!;
    }

    const newId = existing ? crypto.randomUUID() : params.id || crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO reports (
           id, user_id, title, created_at, updated_at, display_date, display_time,
           template_id, template_title, template_category, is_expandable,
           field_values_json, tasks_json, report_text, task_count, period_summary, note
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        newId,
        user.id,
        params.title,
        now,
        now,
        params.displayDate,
        params.displayTime,
        params.templateId,
        params.templateTitle,
        params.templateCategory,
        params.isExpandable ? 1 : 0,
        JSON.stringify(params.fieldValues || {}),
        JSON.stringify(params.tasks || []),
        params.reportText || '',
        params.taskCount ?? (params.tasks?.length || 0),
        params.periodSummary || 'Sem tarefas',
        params.note ?? null
      );

    return this.getReportById(newId)!;
  }

  public renameReport(id: string, newTitle: string, user: PublicUser): StoredReportRow {
    const existing = this.getReportById(id);
    if (!existing) throw new Error('Relatório não encontrado.');
    if (existing.userId !== user.id && user.role !== 'admin') {
      throw new Error('Você só pode renomear seus próprios relatórios.');
    }
    this.db
      .prepare(`UPDATE reports SET title = ?, updated_at = ? WHERE id = ?`)
      .run(newTitle.trim() || existing.title, new Date().toISOString(), id);
    return this.getReportById(id)!;
  }

  public deleteReport(id: string): void {
    this.db.prepare(`DELETE FROM reports WHERE id = ?`).run(id);
  }

  public clearAllReports(): void {
    this.db.prepare(`DELETE FROM reports`).run();
  }

  public getUserDrafts(userId: string): UserDraftState {
    const row = this.db
      .prepare(`SELECT * FROM drafts WHERE user_id = ?`)
      .get(userId) as any;

    if (!row) {
      return {
        activeTemplateId: 'atividades-padrao',
        tasksByTemplate: {},
        fieldsByTemplate: {},
        activeReportIds: {},
        customTemplates: [],
        theme: 'light',
      };
    }

    const safeParse = <T>(raw: string, fallback: T): T => {
      try {
        return JSON.parse(raw) ?? fallback;
      } catch {
        return fallback;
      }
    };

    return {
      activeTemplateId: row.active_template_id || 'atividades-padrao',
      tasksByTemplate: safeParse(row.tasks_by_template_json, {}),
      fieldsByTemplate: safeParse(row.fields_by_template_json, {}),
      activeReportIds: safeParse(row.active_report_ids_json, {}),
      customTemplates: safeParse(row.custom_templates_json, []),
      theme: row.theme === 'dark' ? 'dark' : 'light',
    };
  }

  public saveUserDrafts(userId: string, state: Partial<UserDraftState>): UserDraftState {
    const current = this.getUserDrafts(userId);
    const merged: UserDraftState = {
      activeTemplateId: state.activeTemplateId ?? current.activeTemplateId,
      tasksByTemplate: state.tasksByTemplate ?? current.tasksByTemplate,
      fieldsByTemplate: state.fieldsByTemplate ?? current.fieldsByTemplate,
      activeReportIds: state.activeReportIds ?? current.activeReportIds,
      customTemplates: state.customTemplates ?? current.customTemplates,
      theme: state.theme ?? current.theme ?? 'light',
    };

    this.db
      .prepare(
        `INSERT INTO drafts (
           user_id, active_template_id, tasks_by_template_json,
           fields_by_template_json, active_report_ids_json, custom_templates_json, theme, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           active_template_id = excluded.active_template_id,
           tasks_by_template_json = excluded.tasks_by_template_json,
           fields_by_template_json = excluded.fields_by_template_json,
           active_report_ids_json = excluded.active_report_ids_json,
           custom_templates_json = excluded.custom_templates_json,
           theme = excluded.theme,
           updated_at = excluded.updated_at`
      )
      .run(
        userId,
        merged.activeTemplateId,
        JSON.stringify(merged.tasksByTemplate),
        JSON.stringify(merged.fieldsByTemplate),
        JSON.stringify(merged.activeReportIds),
        JSON.stringify(merged.customTemplates),
        merged.theme,
        new Date().toISOString()
      );

    return merged;
  }

  public getAppState<T>(key: string, fallback: T): T {
    const row = this.db
      .prepare(`SELECT value_json FROM app_state WHERE key = ?`)
      .get(key) as { value_json: string } | undefined;

    if (!row) return fallback;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return fallback;
    }
  }

  public setAppState<T>(key: string, value: T): void {
    this.db
      .prepare(
        `INSERT INTO app_state (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), new Date().toISOString());
  }

  private mapNoteRow(row: any): StoredNoteRow {
    return {
      id: row.id,
      userId: row.user_id,
      authorName: row.author_name || 'Desconhecido',
      authorRole: row.author_role as UserRole,
      supervisorId: row.supervisor_id || null,
      supervisorName: row.supervisor_name || null,
      title: row.title,
      content: row.content,
      category: row.category || 'Geral',
      color: row.color || 'default',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      commentsCount: Number(row.comments_count || 0),
      unreadCommentsCount: Number(row.unread_comments_count || 0),
    };
  }

  public listNotesForUser(user: PublicUser, filterUserId?: string): StoredNoteRow[] {
    const baseSelect = `
      SELECT
        n.*,
        u.display_name AS author_name,
        u.role AS author_role,
        u.supervisor_id AS supervisor_id,
        sup.display_name AS supervisor_name,
        (SELECT COUNT(*) FROM note_comments c WHERE c.note_id = n.id) AS comments_count,
        (
          SELECT COUNT(*)
          FROM note_comments c
          LEFT JOIN note_reads r ON r.note_id = n.id AND r.user_id = ?
          WHERE c.note_id = n.id
            AND c.user_id != ?
            AND (r.last_read_at IS NULL OR c.created_at > r.last_read_at)
        ) AS unread_comments_count
      FROM notes n
      JOIN users u ON n.user_id = u.id
      LEFT JOIN users sup ON u.supervisor_id = sup.id
    `;

    // 1. Admin e Gerente: veem todas as anotações ou filtram por filterUserId
    if (user.role === 'admin' || user.role === 'gerente') {
      if (filterUserId && filterUserId.trim()) {
        const rows = this.db
          .prepare(`${baseSelect} WHERE n.user_id = ? ORDER BY n.updated_at DESC, n.created_at DESC`)
          .all(user.id, user.id, filterUserId.trim()) as any[];
        return rows.map((r) => this.mapNoteRow(r));
      }
      const rows = this.db
        .prepare(`${baseSelect} ORDER BY n.updated_at DESC, n.created_at DESC`)
        .all(user.id, user.id) as any[];
      return rows.map((r) => this.mapNoteRow(r));
    }

    // 2. Supervisor: vê as suas próprias e as dos operadores vinculados a ele
    if (user.role === 'supervisor') {
      if (filterUserId && filterUserId.trim()) {
        const target = filterUserId.trim();
        const rows = this.db
          .prepare(
            `${baseSelect}
             WHERE n.user_id = ?
               AND (n.user_id = ? OR (u.role = 'operador' AND u.supervisor_id = ?))
             ORDER BY n.updated_at DESC, n.created_at DESC`
          )
          .all(user.id, user.id, target, user.id, user.id) as any[];
        return rows.map((r) => this.mapNoteRow(r));
      }

      const rows = this.db
        .prepare(
          `${baseSelect}
           WHERE n.user_id = ? OR (u.role = 'operador' AND u.supervisor_id = ?)
           ORDER BY n.updated_at DESC, n.created_at DESC`
        )
        .all(user.id, user.id, user.id, user.id) as any[];
      return rows.map((r) => this.mapNoteRow(r));
    }

    // 3. Operador: estritamente suas próprias anotações
    const rows = this.db
      .prepare(`${baseSelect} WHERE n.user_id = ? ORDER BY n.updated_at DESC, n.created_at DESC`)
      .all(user.id, user.id, user.id) as any[];
    return rows.map((r) => this.mapNoteRow(r));
  }

  public getNoteById(id: string, user: PublicUser): StoredNoteRow | null {
    const baseSelect = `
      SELECT
        n.*,
        u.display_name AS author_name,
        u.role AS author_role,
        u.supervisor_id AS supervisor_id,
        sup.display_name AS supervisor_name,
        (SELECT COUNT(*) FROM note_comments c WHERE c.note_id = n.id) AS comments_count,
        (
          SELECT COUNT(*)
          FROM note_comments c
          LEFT JOIN note_reads r ON r.note_id = n.id AND r.user_id = ?
          WHERE c.note_id = n.id
            AND c.user_id != ?
            AND (r.last_read_at IS NULL OR c.created_at > r.last_read_at)
        ) AS unread_comments_count
      FROM notes n
      JOIN users u ON n.user_id = u.id
      LEFT JOIN users sup ON u.supervisor_id = sup.id
      WHERE n.id = ?
    `;

    const row = this.db.prepare(baseSelect).get(user.id, user.id, id) as any;
    if (!row) return null;

    if (user.role === 'admin' || user.role === 'gerente') {
      return this.mapNoteRow(row);
    }
    if (user.role === 'supervisor') {
      if (row.user_id === user.id || (row.author_role === 'operador' && row.supervisor_id === user.id)) {
        return this.mapNoteRow(row);
      }
      return null;
    }
    if (user.role === 'operador') {
      if (row.user_id === user.id) {
        return this.mapNoteRow(row);
      }
      return null;
    }
    return null;
  }

  public createNote(
    user: PublicUser,
    data: { title: string; content: string; category?: string; color?: string }
  ): StoredNoteRow {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const title = (data.title || '').trim();
    const content = (data.content || '').trim();
    if (!title) throw new Error('O título da anotação é obrigatório.');
    if (!content) throw new Error('O conteúdo da anotação é obrigatório.');

    this.db
      .prepare(
        `INSERT INTO notes (id, user_id, title, content, category, color, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        user.id,
        title,
        content,
        (data.category || 'Geral').trim() || 'Geral',
        (data.color || 'default').trim() || 'default',
        now,
        now
      );

    // Sem marca de "lido" na criação: ainda não há comentários, e uma marca com o horário de agora fazia um
    // comentário feito no mesmo milissegundo não contar como não lido (a comparação é estritamente depois).

    return this.getNoteById(id, user)!;
  }

  public updateNote(
    id: string,
    user: PublicUser,
    data: { title?: string; content?: string; category?: string; color?: string }
  ): StoredNoteRow {
    const existing = this.getNoteById(id, user);
    if (!existing) throw new Error('Anotação não encontrada ou sem permissão de acesso.');

    if (existing.userId !== user.id && user.role !== 'admin') {
      throw new Error('Apenas o autor ou o Administrador podem editar esta anotação.');
    }

    const now = new Date().toISOString();
    const nextTitle = data.title !== undefined ? data.title.trim() : existing.title;
    const nextContent = data.content !== undefined ? data.content.trim() : existing.content;
    const nextCategory = data.category !== undefined ? data.category.trim() : existing.category;
    const nextColor = data.color !== undefined ? data.color.trim() : existing.color;

    if (!nextTitle) throw new Error('O título não pode ser vazio.');
    if (!nextContent) throw new Error('O conteúdo não pode ser vazio.');

    this.db
      .prepare(
        `UPDATE notes
         SET title = ?, content = ?, category = ?, color = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(nextTitle, nextContent, nextCategory || 'Geral', nextColor || 'default', now, id);

    return this.getNoteById(id, user)!;
  }

  public deleteNote(id: string, user: PublicUser): void {
    const existing = this.getNoteById(id, user);
    if (!existing) throw new Error('Anotação não encontrada ou sem permissão de acesso.');

    if (existing.userId !== user.id && user.role !== 'admin') {
      throw new Error('Apenas o autor ou o Administrador podem excluir esta anotação.');
    }

    runInTransaction(this.db, () => {
      this.db.prepare(`DELETE FROM share_links WHERE resource_type = 'note' AND resource_id = ?`).run(id);
      deleteResourceLinksForResource(this.db, 'note', [id]);
      this.db.prepare(`DELETE FROM notes WHERE id = ?`).run(id);
    });
  }

  public listNoteComments(noteId: string, user: PublicUser): StoredNoteCommentRow[] {
    const note = this.getNoteById(noteId, user);
    if (!note) throw new Error('Anotação não encontrada ou sem permissão de visualização.');

    const readRow = this.db
      .prepare(`SELECT last_read_at FROM note_reads WHERE note_id = ? AND user_id = ?`)
      .get(noteId, user.id) as { last_read_at?: string } | undefined;
    const lastReadAt = readRow?.last_read_at || null;

    const rows = this.db
      .prepare(
        `SELECT
           c.*,
           u.display_name AS author_name,
           u.role AS author_role
         FROM note_comments c
         JOIN users u ON c.user_id = u.id
         WHERE c.note_id = ?
         ORDER BY c.created_at ASC, c.rowid ASC`
      )
      .all(noteId) as any[];

    return rows.map((r) => ({
      id: r.id,
      noteId: r.note_id,
      userId: r.user_id,
      authorName: r.author_name,
      authorRole: r.author_role as UserRole,
      content: r.content,
      createdAt: r.created_at,
      isUnread: Boolean(r.user_id !== user.id && (!lastReadAt || r.created_at > lastReadAt)),
    }));
  }

  public addNoteComment(noteId: string, user: PublicUser, content: string): StoredNoteCommentRow {
    const note = this.getNoteById(noteId, user);
    if (!note) throw new Error('Anotação não encontrada ou sem permissão para comentar.');

    const text = (content || '').trim();
    if (!text) throw new Error('O comentário não pode ser vazio.');

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO note_comments (id, note_id, user_id, content, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, noteId, user.id, text, now);

    // Limita o histórico a 100 comentários por anotação (remove os mais antigos excedentes).
    // Comentários no mesmo milissegundo desempatam pela ordem de gravação (rowid).
    this.db
      .prepare(
        `DELETE FROM note_comments
         WHERE note_id = ?
           AND id NOT IN (
             SELECT id FROM note_comments
             WHERE note_id = ?
             ORDER BY created_at DESC, rowid DESC
             LIMIT 100
           )`
      )
      .run(noteId, noteId);

    this.db.prepare(`UPDATE notes SET updated_at = ? WHERE id = ?`).run(now, noteId);
    this.markNoteAsRead(noteId, user);

    return {
      id,
      noteId,
      userId: user.id,
      authorName: user.displayName,
      authorRole: user.role,
      content: text,
      createdAt: now,
    };
  }

  public markNoteAsRead(noteId: string, user: PublicUser): void {
    const note = this.getNoteById(noteId, user);
    if (!note) return;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO note_reads (note_id, user_id, last_read_at)
         VALUES (?, ?, ?)
         ON CONFLICT(note_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`
      )
      .run(noteId, user.id, now);
  }

  public getUnreadNotesCountForUser(user: PublicUser): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(DISTINCT n.id) AS total
         FROM notes n
         JOIN note_comments c ON c.note_id = n.id
         LEFT JOIN note_reads r ON r.note_id = n.id AND r.user_id = ?
         WHERE (n.user_id = ? OR EXISTS (SELECT 1 FROM note_comments my_c WHERE my_c.note_id = n.id AND my_c.user_id = ?))
           AND c.user_id != ?
           AND (r.last_read_at IS NULL OR c.created_at > r.last_read_at)`
      )
      .get(user.id, user.id, user.id, user.id) as { total: number } | undefined;

    return Number(row?.total || 0);
  }

  // ==========================================
  // Compartilhamento de Arquivos (/api/files)
  // ==========================================

  private isSystemProtectedFolder(folderId: string): boolean {
    const row = this.db
      .prepare(
        `WITH RECURSIVE ancestors(id, parent_id, is_system, system_key, depth) AS (
           SELECT id, parent_id, is_system, system_key, 0
           FROM shared_folders
           WHERE id = ?
           UNION ALL
           SELECT f.id, f.parent_id, f.is_system, f.system_key, a.depth + 1
           FROM shared_folders f
           JOIN ancestors a ON f.id = a.parent_id
           WHERE a.depth < 64
         )
         SELECT 1 AS protected
         FROM ancestors
         WHERE is_system = 1 OR LOWER(COALESCE(system_key, '')) = 'crachas'
         LIMIT 1`
      )
      .get(folderId) as { protected: number } | undefined;
    return Boolean(row?.protected);
  }

  private getSystemProtectedFolderIds(): Set<string> {
    const rows = this.db
      .prepare(
        `WITH RECURSIVE sys_tree(id, depth) AS (
           SELECT id, 0
           FROM shared_folders
           WHERE is_system = 1 OR LOWER(COALESCE(system_key, '')) = 'crachas'
           UNION ALL
           SELECT f.id, s.depth + 1
           FROM shared_folders f
           JOIN sys_tree s ON f.parent_id = s.id
           WHERE s.depth < 64
         )
         SELECT DISTINCT id FROM sys_tree`
      )
      .all() as Array<{ id: string }>;
    return new Set(rows.map((r) => r.id));
  }

  public isQuarantineFolder(folderId: string | null | undefined): boolean {
    if (!folderId) return false;
    const row = this.db
      .prepare(
        `WITH RECURSIVE ancestors(id, parent_id, is_quarantine, depth, visited_path) AS (
           SELECT id, parent_id, COALESCE(is_quarantine, 0), 0, ',' || id || ','
           FROM shared_folders
           WHERE id = ?
           UNION ALL
           SELECT f.id, f.parent_id, COALESCE(f.is_quarantine, 0), a.depth + 1, a.visited_path || f.id || ','
           FROM shared_folders f
           JOIN ancestors a ON f.id = a.parent_id
           WHERE a.depth < 64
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

  public getQuarantineFolderIds(): Set<string> {
    const rows = this.db
      .prepare(
        `WITH RECURSIVE q_tree(id, depth, visited_path) AS (
           SELECT id, 0, ',' || id || ','
           FROM shared_folders
           WHERE COALESCE(is_quarantine, 0) = 1
           UNION ALL
           SELECT f.id, q.depth + 1, q.visited_path || f.id || ','
           FROM shared_folders f
           JOIN q_tree q ON f.parent_id = q.id
           WHERE q.depth < 64
             AND INSTR(q.visited_path, ',' || f.id || ',') = 0
         )
         SELECT DISTINCT id FROM q_tree`
      )
      .all() as Array<{ id: string }>;
    return new Set(rows.map((r) => r.id));
  }

  private mapFolderRow(
    row: any,
    currentUser: PublicUser,
    isSystemProtected?: boolean,
    isQuarantineOverride?: boolean
  ): StoredSharedFolderRow {
    const isSystem =
      Boolean(row.is_system) ||
      (typeof row.system_key === 'string' && row.system_key.toLowerCase() === 'crachas');
    const systemKey = row.system_key ?? null;
    const protectedFolder =
      isSystemProtected !== undefined
        ? isSystemProtected
        : isSystem || this.isSystemProtectedFolder(row.id);
    const isQuarantine =
      isQuarantineOverride !== undefined
        ? isQuarantineOverride
        : Boolean(row.is_quarantine) || this.isQuarantineFolder(row.id);
    const canEdit = protectedFolder
      ? false
      : isQuarantine
        ? currentUser.role === 'admin'
        : currentUser.role === 'admin' || currentUser.id === row.user_id;
    const canShare =
      currentUser.role === 'operador'
        ? false
        : protectedFolder || isQuarantine
          ? currentUser.role === 'admin'
          : currentUser.role === 'admin' || currentUser.id === row.user_id;

    return {
      id: row.id,
      name: row.name,
      parentId: row.parent_id ?? null,
      userId: row.user_id,
      authorName: row.author_name || 'Desconhecido',
      authorRole: row.author_role || 'supervisor',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      note: typeof row.note === 'string' && row.note.trim() ? row.note.trim() : null,
      isSystem,
      systemKey,
      isQuarantine,
      canEdit,
      canShare,
    };
  }

  public isProtectedSystemFolder(folderId: string | null | undefined): boolean {
    if (!folderId) return false;
    return this.isSystemProtectedFolder(folderId);
  }

  public ensureCrachasSystemFolder(): StoredSharedFolderRow | null {
    const existing = this.db
      .prepare(
        `SELECT f.*, u.display_name AS author_name, u.role AS author_role
         FROM shared_folders f
         JOIN users u ON f.user_id = u.id
         WHERE LOWER(COALESCE(f.system_key, '')) = 'crachas'
         LIMIT 1`
      )
      .get() as any;
    if (existing) {
      return this.mapFolderRow(existing, { id: '', role: 'admin' } as PublicUser, true);
    }

    const legacyRoot = this.db
      .prepare(
        `SELECT f.*
         FROM shared_folders f
         WHERE f.parent_id IS NULL AND LOWER(f.name) IN ('crachás', 'crachas')
         LIMIT 1`
      )
      .get() as any;

    if (legacyRoot) {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE shared_folders
           SET is_system = 1, system_key = 'crachas', name = 'Crachás', updated_at = ?
           WHERE id = ?`
        )
        .run(now, legacyRoot.id);
      const promoted = this.fetchSharedFolderWithAuthor(legacyRoot.id);
      return this.mapFolderRow(
        promoted || {
          ...legacyRoot,
          is_system: 1,
          system_key: 'crachas',
          name: 'Crachás',
          updated_at: now,
        },
        { id: '', role: 'admin' } as PublicUser,
        true
      );
    }

    const owner =
      (this.db
        .prepare(`SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1`)
        .get() as { id: string } | undefined) ||
      (this.db.prepare(`SELECT id FROM users ORDER BY created_at ASC LIMIT 1`).get() as
        | { id: string }
        | undefined);

    if (!owner) {
      return null;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO shared_folders (id, name, parent_id, note, user_id, is_system, system_key, created_at, updated_at)
         VALUES (?, 'Crachás', NULL, NULL, ?, 1, 'crachas', ?, ?)`
      )
      .run(id, owner.id, now, now);

    const created = this.fetchSharedFolderWithAuthor(id);
    if (!created) return null;
    return this.mapFolderRow(created, { id: '', role: 'admin' } as PublicUser, true);
  }

  private mapFileRow(
    row: any,
    currentUser: PublicUser,
    quarantineFolderIds?: Set<string>
  ): StoredSharedFileRow {
    const isQuarantined =
      Boolean(row.is_quarantined) ||
      Boolean(
        row.folder_id &&
          (quarantineFolderIds
            ? quarantineFolderIds.has(row.folder_id)
            : this.isQuarantineFolder(row.folder_id))
      );
    const sizeBytes = Number(row.size_bytes || 0);
    const sha256 =
      typeof row.sha256 === 'string' && row.sha256.trim() ? row.sha256.trim() : null;
    const originalExtension =
      typeof row.original_extension === 'string' && row.original_extension.trim()
        ? row.original_extension.trim()
        : normalizeFilenameExtension(row.original_name || row.name) || null;
    const canInspectText = isQuarantined
      ? canInspectQuarantinedFile(row.name || row.original_name, sizeBytes)
      : false;
    const canEdit = isQuarantined
      ? currentUser.role === 'admin'
      : currentUser.role === 'admin' || currentUser.id === row.user_id;
    const canShare =
      currentUser.role === 'operador'
        ? false
        : isQuarantined
          ? currentUser.role === 'admin'
          : currentUser.role === 'admin' || currentUser.id === row.user_id;
    const canDownload =
      currentUser.role === 'operador'
        ? false
        : isQuarantined
          ? currentUser.role === 'admin'
          : true;

    return {
      id: row.id,
      folderId: row.folder_id ?? null,
      name: row.name,
      originalName: row.original_name,
      storagePath: row.storage_path,
      mimeType: row.mime_type,
      sizeBytes,
      userId: row.user_id,
      authorName: row.author_name || 'Desconhecido',
      authorRole: row.author_role || 'supervisor',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      note: typeof row.note === 'string' && row.note.trim() ? row.note.trim() : null,
      isQuarantined,
      sha256,
      originalExtension,
      canInspectText,
      canDownload,
      canShare,
      canEdit,
    };
  }

  private fetchSharedFolderWithAuthor(folderId: string): any {
    return this.db
      .prepare(
        `SELECT f.*, u.display_name AS author_name, u.role AS author_role
         FROM shared_folders f
         JOIN users u ON f.user_id = u.id
         WHERE f.id = ?`
      )
      .get(folderId);
  }

  private fetchSharedFileWithAuthor(fileId: string): any {
    return this.db
      .prepare(
        `SELECT f.*, u.display_name AS author_name, u.role AS author_role
         FROM shared_files f
         JOIN users u ON f.user_id = u.id
         WHERE f.id = ?`
      )
      .get(fileId);
  }

  public getFolderBreadcrumbs(folderId: string | null): Array<{ id: string | null; name: string }> {
    const crumbs: Array<{ id: string | null; name: string }> = [];
    let currentId = folderId;
    let depth = 0;

    while (currentId && depth < 50) {
      depth++;
      const row = this.db
        .prepare(`SELECT id, name, parent_id FROM shared_folders WHERE id = ?`)
        .get(currentId) as { id: string; name: string; parent_id: string | null } | undefined;
      if (!row) break;
      crumbs.unshift({ id: row.id, name: row.name });
      currentId = row.parent_id;
    }

    crumbs.unshift({ id: null, name: 'Início' });
    return crumbs;
  }

  public listSharedItems(
    currentUser: PublicUser,
    folderId?: string | null,
    search?: string
  ): {
    currentFolder: StoredSharedFolderRow | null;
    breadcrumbs: Array<{ id: string | null; name: string }>;
    folders: StoredSharedFolderRow[];
    files: StoredSharedFileRow[];
  } {
    this.ensureCrachasSystemFolder();
    const term = (search || '').trim().toLowerCase();
    const systemProtectedIds = this.getSystemProtectedFolderIds();
    const quarantineFolderIds = this.getQuarantineFolderIds();

    // Se houver busca textual, pesquisa em todo o drive
    if (term) {
      const likeTerm = `%${term}%`;
      const folderRows = this.db
        .prepare(
          `SELECT f.*, u.display_name AS author_name, u.role AS author_role
           FROM shared_folders f
           JOIN users u ON f.user_id = u.id
           WHERE LOWER(f.name) LIKE ? OR LOWER(COALESCE(f.note, '')) LIKE ?
           ORDER BY COALESCE(f.is_system, 0) DESC, f.name COLLATE NOCASE ASC`
        )
        .all(likeTerm, likeTerm) as any[];

      const fileRows = this.db
        .prepare(
          `SELECT f.*, u.display_name AS author_name, u.role AS author_role
           FROM shared_files f
           JOIN users u ON f.user_id = u.id
           WHERE LOWER(f.name) LIKE ? OR LOWER(f.original_name) LIKE ? OR LOWER(COALESCE(f.note, '')) LIKE ?
           ORDER BY f.name COLLATE NOCASE ASC`
        )
        .all(likeTerm, likeTerm, likeTerm) as any[];

      return {
        currentFolder: null,
        breadcrumbs: [{ id: null, name: 'Início' }],
        folders: folderRows.map((r) =>
          this.mapFolderRow(
            r,
            currentUser,
            systemProtectedIds.has(r.id),
            quarantineFolderIds.has(r.id)
          )
        ),
        files: fileRows.map((r) => this.mapFileRow(r, currentUser, quarantineFolderIds)),
      };
    }

    // Navegação normal na pasta
    let currentFolder: StoredSharedFolderRow | null = null;
    const targetFolderId = folderId || null;

    if (targetFolderId) {
      const row = this.db
        .prepare(
          `SELECT f.*, u.display_name AS author_name, u.role AS author_role
           FROM shared_folders f
           JOIN users u ON f.user_id = u.id
           WHERE f.id = ?`
        )
        .get(targetFolderId) as any;
      if (row) {
        currentFolder = this.mapFolderRow(
          row,
          currentUser,
          systemProtectedIds.has(row.id),
          quarantineFolderIds.has(row.id)
        );
      }
    }

    const breadcrumbs = this.getFolderBreadcrumbs(targetFolderId);

    const folderRows = targetFolderId
      ? (this.db
          .prepare(
            `SELECT f.*, u.display_name AS author_name, u.role AS author_role
             FROM shared_folders f
             JOIN users u ON f.user_id = u.id
             WHERE f.parent_id = ?
             ORDER BY COALESCE(f.is_system, 0) DESC, f.name COLLATE NOCASE ASC`
          )
          .all(targetFolderId) as any[])
      : (this.db
          .prepare(
            `SELECT f.*, u.display_name AS author_name, u.role AS author_role
             FROM shared_folders f
             JOIN users u ON f.user_id = u.id
             WHERE f.parent_id IS NULL
             ORDER BY COALESCE(f.is_system, 0) DESC, f.name COLLATE NOCASE ASC`
          )
          .all() as any[]);

    const fileRows = targetFolderId
      ? (this.db
          .prepare(
            `SELECT f.*, u.display_name AS author_name, u.role AS author_role
             FROM shared_files f
             JOIN users u ON f.user_id = u.id
             WHERE f.folder_id = ?
             ORDER BY f.name COLLATE NOCASE ASC`
          )
          .all(targetFolderId) as any[])
      : (this.db
          .prepare(
            `SELECT f.*, u.display_name AS author_name, u.role AS author_role
             FROM shared_files f
             JOIN users u ON f.user_id = u.id
             WHERE f.folder_id IS NULL
             ORDER BY f.name COLLATE NOCASE ASC`
          )
          .all() as any[]);

    return {
      currentFolder,
      breadcrumbs,
      folders: folderRows.map((r) =>
        this.mapFolderRow(
          r,
          currentUser,
          systemProtectedIds.has(r.id),
          quarantineFolderIds.has(r.id)
        )
      ),
      files: fileRows.map((r) => this.mapFileRow(r, currentUser, quarantineFolderIds)),
    };
  }

  public createSharedFolder(
    currentUser: PublicUser,
    data: { name: string; parentId?: string | null; note?: string | null; isQuarantine?: boolean }
  ): StoredSharedFolderRow {
    const name = (data.name || '').trim();
    if (!name) throw new ShareOperationError(400, 'O nome da pasta é obrigatório.');

    const note = normalizeSharedItemNote(data.note);

    const parentId = data.parentId || null;
    let parentIsQuarantine = false;
    if (parentId) {
      const parent = this.db.prepare(`SELECT id FROM shared_folders WHERE id = ?`).get(parentId);
      if (!parent) throw new ShareOperationError(400, 'Pasta pai não encontrada.');
      if (this.isProtectedSystemFolder(parentId)) {
        throw new ShareOperationError(
          403,
          'A pasta "Crachás" é exclusiva para crachás gerados e não permite criar subpastas.'
        );
      }
      parentIsQuarantine = this.isQuarantineFolder(parentId);
    } else if (['crachás', 'crachas'].includes(name.toLowerCase())) {
      throw new ShareOperationError(400, 'A pasta exclusiva "Crachás" já existe na raiz.');
    }

    const effectiveIsQuarantine = Boolean(data.isQuarantine) || parentIsQuarantine;
    if (effectiveIsQuarantine && currentUser.role !== 'admin') {
      throw new ShareOperationError(
        403,
        'Apenas o Administrador pode criar pastas ou subpastas de quarentena.'
      );
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO shared_folders (id, name, parent_id, note, user_id, is_quarantine, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, name, parentId, note, currentUser.id, effectiveIsQuarantine ? 1 : 0, now, now);

    const created = this.fetchSharedFolderWithAuthor(id);
    return this.mapFolderRow(created, currentUser, false, effectiveIsQuarantine);
  }

  public updateSharedFolderNote(
    currentUser: PublicUser,
    folderId: string,
    rawNote: unknown
  ): StoredSharedFolderRow {
    const folder = this.db.prepare(`SELECT * FROM shared_folders WHERE id = ?`).get(folderId) as any;
    if (!folder) throw new TaskError(404, 'Pasta não encontrada.');

    if (
      Boolean(folder.is_system) ||
      folder.system_key === 'crachas' ||
      this.isSystemProtectedFolder(folderId)
    ) {
      throw new TaskError(403, 'A pasta exclusiva "Crachás" é protegida pelo sistema e não permite editar nota.');
    }

    if (this.isQuarantineFolder(folderId)) {
      if (currentUser.role !== 'admin') {
        throw new TaskError(
          403,
          'Apenas o Administrador pode editar a nota de pastas de quarentena.'
        );
      }
    } else if (currentUser.role !== 'admin' && folder.user_id !== currentUser.id) {
      throw new TaskError(403, 'Você não tem permissão para editar a nota desta pasta.');
    }

    const note = normalizeSharedItemNote(rawNote);
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE shared_folders SET note = ?, updated_at = ? WHERE id = ?`)
      .run(note, now, folderId);

    const updated = this.fetchSharedFolderWithAuthor(folderId);
    return this.mapFolderRow(updated, currentUser);
  }

  public renameSharedFolder(
    currentUser: PublicUser,
    folderId: string,
    newName: string
  ): StoredSharedFolderRow {
    const name = (newName || '').trim();
    if (!name) throw new ShareOperationError(400, 'O novo nome da pasta é obrigatório.');

    const folder = this.db.prepare(`SELECT * FROM shared_folders WHERE id = ?`).get(folderId) as any;
    if (!folder) throw new ShareOperationError(404, 'Pasta não encontrada.');

    if (
      Boolean(folder.is_system) ||
      folder.system_key === 'crachas' ||
      this.isSystemProtectedFolder(folderId)
    ) {
      throw new ShareOperationError(
        403,
        'A pasta exclusiva "Crachás" é protegida pelo sistema e não pode ser renomeada.'
      );
    }

    if (this.isQuarantineFolder(folderId)) {
      if (currentUser.role !== 'admin') {
        throw new ShareOperationError(
          403,
          'Apenas o Administrador pode renomear pastas de quarentena.'
        );
      }
    } else if (currentUser.role !== 'admin' && folder.user_id !== currentUser.id) {
      throw new ShareOperationError(403, 'Você não tem permissão para renomear esta pasta.');
    }

    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE shared_folders SET name = ?, updated_at = ? WHERE id = ?`)
      .run(name, now, folderId);

    const updated = this.db
      .prepare(
        `SELECT f.*, u.display_name AS author_name, u.role AS author_role
         FROM shared_folders f
         JOIN users u ON f.user_id = u.id
         WHERE f.id = ?`
      )
      .get(folderId);

    return this.mapFolderRow(updated, currentUser);
  }

  public getFolderStats(folderId: string): FolderStats {
    const subfolderRows = this.db
      .prepare(
        `WITH RECURSIVE subfolders AS (
           SELECT id FROM shared_folders WHERE id = ?
           UNION ALL
           SELECT f.id FROM shared_folders f JOIN subfolders s ON f.parent_id = s.id
         )
         SELECT id FROM subfolders`
      )
      .all(folderId) as { id: string }[];

    const folderIds = subfolderRows.map((r) => r.id);
    const folderCount = Math.max(0, folderIds.length - 1);

    if (folderIds.length === 0) {
      return { folderCount: 0, fileCount: 0, totalBytes: 0 };
    }

    const placeholders = folderIds.map(() => '?').join(',');
    const fileStats = this.db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS total_bytes
         FROM shared_files
         WHERE folder_id IN (${placeholders})`
      )
      .get(...folderIds) as { count: number; total_bytes: number };

    return {
      folderCount,
      fileCount: Number(fileStats?.count || 0),
      totalBytes: Number(fileStats?.total_bytes || 0),
    };
  }

  public deleteSharedFolder(currentUser: PublicUser, folderId: string): { ok: boolean } {
    const folder = this.db.prepare(`SELECT * FROM shared_folders WHERE id = ?`).get(folderId) as any;
    if (!folder) throw new ShareOperationError(404, 'Pasta não encontrada.');

    if (
      Boolean(folder.is_system) ||
      folder.system_key === 'crachas' ||
      this.isSystemProtectedFolder(folderId)
    ) {
      throw new ShareOperationError(
        403,
        'A pasta exclusiva "Crachás" é protegida pelo sistema e não pode ser excluída.'
      );
    }

    if (this.isQuarantineFolder(folderId)) {
      if (currentUser.role !== 'admin') {
        throw new ShareOperationError(
          403,
          'Apenas o Administrador pode excluir pastas de quarentena.'
        );
      }
    } else if (currentUser.role !== 'admin' && folder.user_id !== currentUser.id) {
      throw new ShareOperationError(403, 'Você não tem permissão para excluir esta pasta.');
    }

    const filesToUnlink: Array<{ storagePath: string; isQuarantined: boolean }> = [];

    runInTransaction(this.db, () => {
      const subfolderRows = this.db
        .prepare(
          `WITH RECURSIVE subfolders(id, is_quarantine, depth, visited_path) AS (
             SELECT id, COALESCE(is_quarantine, 0), 0, ',' || id || ',' FROM shared_folders WHERE id = ?
             UNION ALL
             SELECT f.id, COALESCE(f.is_quarantine, 0), s.depth + 1, s.visited_path || f.id || ','
             FROM shared_folders f
             JOIN subfolders s ON f.parent_id = s.id
             WHERE s.depth < 64
               AND INSTR(s.visited_path, ',' || f.id || ',') = 0
           )
           SELECT id, is_quarantine FROM subfolders`
        )
        .all(folderId) as Array<{ id: string; is_quarantine: number }>;

      if (
        currentUser.role !== 'admin' &&
        subfolderRows.some((r) => Boolean(r.is_quarantine))
      ) {
        throw new ShareOperationError(
          403,
          'Esta pasta contém subpastas em quarentena e só pode ser excluída pelo Administrador.'
        );
      }

      const folderIds = subfolderRows.map((r) => r.id);
      if (folderIds.length > 0) {
        const placeholders = folderIds.map(() => '?').join(',');
        const fileRows = this.db
          .prepare(
            `SELECT id, storage_path, COALESCE(is_quarantined, 0) AS is_quarantined
             FROM shared_files
             WHERE folder_id IN (${placeholders})`
          )
          .all(...folderIds) as Array<{
          id: string;
          storage_path: string;
          is_quarantined: number;
        }>;

        if (
          currentUser.role !== 'admin' &&
          fileRows.some((r) => Boolean(r.is_quarantined))
        ) {
          throw new ShareOperationError(
            403,
            'Esta pasta contém arquivos em quarentena e só pode ser excluída pelo Administrador.'
          );
        }

        const fileIds: string[] = [];
        for (const row of fileRows) {
          if (row.id) fileIds.push(row.id);
          if (row.storage_path) {
            filesToUnlink.push({
              storagePath: row.storage_path,
              isQuarantined: Boolean(row.is_quarantined),
            });
          }
        }

        if (fileIds.length > 0) {
          const filePlaceholders = fileIds.map(() => '?').join(',');
          this.db
            .prepare(`DELETE FROM share_links WHERE resource_type = 'file' AND resource_id IN (${filePlaceholders})`)
            .run(...fileIds);
          deleteResourceLinksForResource(this.db, 'file', fileIds);
        }

        this.db
          .prepare(`DELETE FROM share_links WHERE resource_type = 'folder' AND resource_id IN (${placeholders})`)
          .run(...folderIds);
        deleteResourceLinksForResource(this.db, 'folder', folderIds);
      }

      this.db.prepare(`DELETE FROM shared_folders WHERE id = ?`).run(folderId);
    });

    for (const item of filesToUnlink) {
      const baseDir = item.isQuarantined ? this.quarantineDir : this.uploadsDir;
      const filePath = path.join(baseDir, path.basename(item.storagePath));
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // Ignora erro ao excluir arquivo em disco
      }
    }

    return { ok: true };
  }

  public createSharedFile(
    currentUser: PublicUser,
    params: {
      folderId?: string | null;
      name: string;
      originalName: string;
      storagePath: string;
      mimeType: string;
      sizeBytes: number;
      note?: string | null;
      isQuarantined?: boolean;
      sha256?: string | null;
      originalExtension?: string | null;
    }
  ): StoredSharedFileRow {
    const note = normalizeSharedItemNote(params.note);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const folderId = params.folderId || null;

    let inQuarantineFolder = false;
    if (folderId) {
      const parent = this.db.prepare(`SELECT id FROM shared_folders WHERE id = ?`).get(folderId);
      if (!parent) throw new ShareOperationError(400, 'Pasta de destino não encontrada.');
      if (this.isProtectedSystemFolder(folderId)) {
        throw new ShareOperationError(
          403,
          'A pasta "Crachás" é exclusiva. Gere e salve novos crachás através da aba Crachás.'
        );
      }
      inQuarantineFolder = this.isQuarantineFolder(folderId);
    }

    const effectiveQuarantined = inQuarantineFolder || Boolean(params.isQuarantined);
    if (effectiveQuarantined && currentUser.role !== 'admin') {
      throw new ShareOperationError(
        403,
        'Apenas o Administrador pode enviar arquivos para pastas de quarentena.'
      );
    }

    const originalExtension =
      params.originalExtension !== undefined
        ? params.originalExtension
        : normalizeFilenameExtension(params.originalName || params.name) || null;
    const sha256 =
      typeof params.sha256 === 'string' && params.sha256.trim() ? params.sha256.trim() : null;

    this.db
      .prepare(
        `INSERT INTO shared_files (
           id, folder_id, name, original_name, storage_path, mime_type, size_bytes, note,
           is_quarantined, sha256, original_extension, user_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        folderId,
        params.name.trim() || params.originalName.trim(),
        params.originalName.trim(),
        params.storagePath,
        effectiveQuarantined ? 'application/octet-stream' : params.mimeType || 'application/octet-stream',
        params.sizeBytes,
        note,
        effectiveQuarantined ? 1 : 0,
        sha256,
        originalExtension,
        currentUser.id,
        now,
        now
      );

    const created = this.fetchSharedFileWithAuthor(id);
    return this.mapFileRow(created, currentUser);
  }

  public updateSharedFileNote(
    currentUser: PublicUser,
    fileId: string,
    rawNote: unknown
  ): StoredSharedFileRow {
    const file = this.db.prepare(`SELECT * FROM shared_files WHERE id = ?`).get(fileId) as any;
    if (!file) throw new TaskError(404, 'Arquivo não encontrado.');

    const isQuarantined =
      Boolean(file.is_quarantined) ||
      Boolean(file.folder_id && this.isQuarantineFolder(file.folder_id));

    if (isQuarantined) {
      if (currentUser.role !== 'admin') {
        throw new TaskError(
          403,
          'Apenas o Administrador pode editar a nota de arquivos em quarentena.'
        );
      }
    } else if (currentUser.role !== 'admin' && file.user_id !== currentUser.id) {
      throw new TaskError(403, 'Você não tem permissão para editar a nota deste arquivo.');
    }

    const note = normalizeSharedItemNote(rawNote);
    const now = new Date().toISOString();
    this.db.prepare(`UPDATE shared_files SET note = ?, updated_at = ? WHERE id = ?`).run(note, now, fileId);

    const updated = this.fetchSharedFileWithAuthor(fileId);
    return this.mapFileRow(updated, currentUser);
  }

  public renameSharedFile(currentUser: PublicUser, fileId: string, newName: string): StoredSharedFileRow {
    const name = (newName || '').trim();
    if (!name) throw new ShareOperationError(400, 'O novo nome do arquivo é obrigatório.');

    const file = this.db.prepare(`SELECT * FROM shared_files WHERE id = ?`).get(fileId) as any;
    if (!file) throw new ShareOperationError(404, 'Arquivo não encontrado.');

    const isQuarantined =
      Boolean(file.is_quarantined) ||
      Boolean(file.folder_id && this.isQuarantineFolder(file.folder_id));

    if (isQuarantined) {
      if (currentUser.role !== 'admin') {
        throw new ShareOperationError(
          403,
          'Apenas o Administrador pode renomear arquivos em quarentena.'
        );
      }
    } else {
      if (currentUser.role !== 'admin' && file.user_id !== currentUser.id) {
        throw new ShareOperationError(403, 'Você não tem permissão para renomear este arquivo.');
      }
      if (isBlockedFileExtension(name)) {
        const ext = normalizeFilenameExtension(name);
        throw new ShareOperationError(
          400,
          `Arquivos com extensão "${ext}" não são permitidos fora de pastas de quarentena por motivos de segurança.`
        );
      }
    }

    const now = new Date().toISOString();
    this.db.prepare(`UPDATE shared_files SET name = ?, updated_at = ? WHERE id = ?`).run(name, now, fileId);

    const updated = this.db
      .prepare(
        `SELECT f.*, u.display_name AS author_name, u.role AS author_role
         FROM shared_files f
         JOIN users u ON f.user_id = u.id
         WHERE f.id = ?`
      )
      .get(fileId);

    return this.mapFileRow(updated, currentUser);
  }

  public deleteSharedFile(currentUser: PublicUser, fileId: string): { ok: boolean } {
    const file = this.db.prepare(`SELECT * FROM shared_files WHERE id = ?`).get(fileId) as any;
    if (!file) throw new ShareOperationError(404, 'Arquivo não encontrado.');

    const isQuarantined =
      Boolean(file.is_quarantined) ||
      Boolean(file.folder_id && this.isQuarantineFolder(file.folder_id));

    if (isQuarantined) {
      if (currentUser.role !== 'admin') {
        throw new ShareOperationError(
          403,
          'Apenas o Administrador pode excluir arquivos em quarentena.'
        );
      }
    } else if (currentUser.role !== 'admin' && file.user_id !== currentUser.id) {
      throw new ShareOperationError(403, 'Você não tem permissão para excluir este arquivo.');
    }

    runInTransaction(this.db, () => {
      this.db.prepare(`DELETE FROM share_links WHERE resource_type = 'file' AND resource_id = ?`).run(fileId);
      deleteResourceLinksForResource(this.db, 'file', [fileId]);
      this.db.prepare(`DELETE FROM shared_files WHERE id = ?`).run(fileId);
    });

    if (file.storage_path) {
      const baseDir = Boolean(file.is_quarantined) ? this.quarantineDir : this.uploadsDir;
      const filePath = path.join(baseDir, path.basename(file.storage_path));
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // Ignora erro ao excluir arquivo físico
      }
    }

    return { ok: true };
  }

  public getSharedFileById(fileId: string, currentUser?: PublicUser | null): StoredSharedFileRow | null {
    const row = this.db
      .prepare(
        `SELECT f.*, u.display_name AS author_name, u.role AS author_role
         FROM shared_files f
         JOIN users u ON f.user_id = u.id
         WHERE f.id = ?`
      )
      .get(fileId) as any;

    if (!row) return null;
    return this.mapFileRow(row, currentUser || ({ id: '', role: 'operador' } as any));
  }

  public saveCrachaBadgeFile(
    currentUser: PublicUser,
    params: {
      name: string;
      roleLabel?: string;
      gender?: string;
      pngBuffer: Buffer;
      note?: string | null;
    }
  ): { file: StoredSharedFileRow; folder: StoredSharedFolderRow } {
    if (currentUser.role !== 'admin') {
      throw new ShareOperationError(403, 'Apenas o Admin pode gerar e salvar crachás.');
    }

    const baseName = String(params.name || '')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();

    if (!baseName) {
      throw new ShareOperationError(400, 'O nome do colaborador é obrigatório para salvar o crachá.');
    }

    const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const buf = params.pngBuffer;
    const isPng =
      Buffer.isBuffer(buf) &&
      buf.length >= 8 &&
      pngMagic.every((byte, idx) => buf[idx] === byte);

    if (!isPng) {
      throw new ShareOperationError(
        400,
        'Formato de imagem inválido. O crachá deve ser um arquivo PNG válido.'
      );
    }

    const folder = this.ensureCrachasSystemFolder();
    if (!folder) {
      throw new ShareOperationError(
        500,
        'Não foi possível localizar ou criar a pasta exclusiva "Crachás".'
      );
    }

    const note = normalizeSharedItemNote(params.note);

    const existingRows = this.db
      .prepare(`SELECT name FROM shared_files WHERE folder_id = ?`)
      .all(folder.id) as Array<{ name: string }>;
    const existingNames = new Set(
      existingRows.map((r) => String(r.name || '').trim().toLowerCase())
    );

    let uniqueFileName = `${baseName}.png`;
    if (existingNames.has(uniqueFileName.toLowerCase())) {
      let counter = 2;
      while (existingNames.has(`${baseName} (${counter}).png`.toLowerCase())) {
        counter++;
      }
      uniqueFileName = `${baseName} (${counter}).png`;
    }

    const fileId = crypto.randomUUID();
    const storageFilename = `${crypto.randomUUID()}.png`;
    const targetPath = path.join(this.uploadsDir, storageFilename);
    const now = new Date().toISOString();

    fs.writeFileSync(targetPath, buf);
    try {
      this.db
        .prepare(
          `INSERT INTO shared_files (id, folder_id, name, original_name, storage_path, mime_type, size_bytes, note, user_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'image/png', ?, ?, ?, ?, ?)`
        )
        .run(
          fileId,
          folder.id,
          uniqueFileName,
          uniqueFileName,
          storageFilename,
          buf.length,
          note,
          currentUser.id,
          now,
          now
        );
    } catch (err) {
      try {
        if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
      } catch {}
      throw err;
    }

    const created = this.fetchSharedFileWithAuthor(fileId);
    return {
      file: this.mapFileRow(created, currentUser),
      folder,
    };
  }

  // ==========================================
  // Tarefas Atribuíveis (/api/tasks)
  // ==========================================

  private getAssignedTaskSelectSql(): string {
    return `
      SELECT
        t.id,
        t.title,
        t.description,
        t.duration_minutes,
        t.status,
        t.created_by_id,
        COALESCE(creator.display_name, t.created_by_name) AS created_by_name,
        COALESCE(creator.role, t.created_by_role) AS created_by_role,
        t.assignee_id,
        COALESCE(assignee.display_name, t.assignee_name) AS assignee_name,
        COALESCE(assignee.role, t.assignee_role) AS assignee_role,
        assignee.supervisor_id AS assignee_supervisor_id,
        t.created_at,
        t.updated_at,
        t.completed_at,
        t.demand_id
      FROM assigned_tasks t
      LEFT JOIN users creator ON t.created_by_id = creator.id
      LEFT JOIN users assignee ON t.assignee_id = assignee.id
    `;
  }

  private mapAssignedTaskRow(row: any): AssignedTask {
    return {
      id: row.id,
      title: row.title,
      description: row.description ?? '',
      durationMinutes: Number(row.duration_minutes),
      status: row.status as TaskStatus,
      createdById: row.created_by_id,
      createdByName: row.created_by_name || 'Usuário',
      createdByRole: (row.created_by_role || 'operador') as UserRole,
      assigneeId: row.assignee_id,
      assigneeName: row.assignee_name || 'Usuário',
      assigneeRole: (row.assignee_role || 'operador') as UserRole,
      assigneeSupervisorId: row.assignee_supervisor_id ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at ?? null,
      demandId: row.demand_id ?? null,
    };
  }

  public getAssignedTasksForUser(
    user: PublicUser,
    filters?: {
      status?: TaskStatus;
      assigneeId?: string;
      scope?: 'mine' | 'created' | 'all';
    }
  ): AssignedTask[] {
    const rows = this.db
      .prepare(
        `${this.getAssignedTaskSelectSql()}
         ORDER BY
           CASE t.status
             WHEN 'em_execucao' THEN 1
             WHEN 'pendente' THEN 2
             ELSE 3
           END,
           t.updated_at DESC,
           t.created_at DESC`
      )
      .all() as any[];

    const visibleTasks = rows
      .map((r) => this.mapAssignedTaskRow(r))
      .filter((task) => {
        if (!canViewAssignedTask(user, task)) return false;
        if (filters?.status && task.status !== filters.status) return false;
        if (filters?.assigneeId && task.assigneeId !== filters.assigneeId) return false;
        if (filters?.scope === 'mine' && task.assigneeId !== user.id) return false;
        if (filters?.scope === 'created' && task.createdById !== user.id) return false;
        return true;
      });

    const withKanban = attachKanbanMetaToTasks(this.db, visibleTasks);
    return attachResourceLinksToTasks(this.db, user, withKanban);
  }

  public getPendingAssignedTasksCountForUser(user: PublicUser): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM assigned_tasks
         WHERE assignee_id = ?
           AND status IN ('pendente', 'em_execucao')`
      )
      .get(user.id) as { total: number } | undefined;

    return Number(row?.total || 0);
  }

  public getAssignedTaskById(id: string, user?: PublicUser): AssignedTask | null {
    const row = this.db
      .prepare(`${this.getAssignedTaskSelectSql()} WHERE t.id = ?`)
      .get(id) as any;

    if (!row) return null;
    const task = this.mapAssignedTaskRow(row);
    if (user && !canViewAssignedTask(user, task)) {
      return null;
    }
    const withKanban = attachKanbanMetaToTasks(this.db, [task]);
    return attachResourceLinksToTasks(this.db, user, withKanban)[0];
  }

  public createAssignedTask(creator: PublicUser, input: CreateAssignedTaskInput): AssignedTask {
    if (!creator.active) {
      throw new TaskError(403, 'Usuário desativado não pode criar tarefas.');
    }
    if (!canCreateAssignedTasks(creator.role)) {
      throw new TaskError(403, 'Seu perfil não tem permissão para criar ou atribuir tarefas.');
    }

    const validation = validateAssignedTaskPayload(
      input as unknown as Record<string, unknown>,
      'create'
    );
    if (!validation.valid) {
      throw new TaskError(400, validation.error);
    }

    const assigneeId = validation.sanitized.assigneeId!;
    const assignee = this.getUserById(assigneeId);
    if (!assignee) {
      throw new TaskError(404, 'Responsável selecionado não encontrado.');
    }
    if (!assignee.active) {
      throw new TaskError(400, 'Não é possível atribuir tarefas para um usuário desativado.');
    }
    if (!canAssignTask(creator, assignee)) {
      throw new TaskError(403, 'Você não tem permissão para atribuir tarefas a este usuário.');
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    return runInTransaction(this.db, () => {
      const demandId = createSyncedDemandForTask(this.db, {
        title: validation.sanitized.title!,
        description: validation.sanitized.description ?? '',
        status: 'pendente',
        ownerUserId: creator.id,
        assignedUserId: assignee.id,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      });

      this.db
        .prepare(
          `INSERT INTO assigned_tasks (
             id, title, description, duration_minutes, status,
             created_by_id, created_by_name, created_by_role,
             assignee_id, assignee_name, assignee_role,
             created_at, updated_at, completed_at, demand_id
           ) VALUES (?, ?, ?, ?, 'pendente', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
        )
        .run(
          id,
          validation.sanitized.title!,
          validation.sanitized.description ?? '',
          validation.sanitized.durationMinutes!,
          creator.id,
          creator.displayName,
          creator.role,
          assignee.id,
          assignee.displayName,
          assignee.role,
          now,
          now,
          demandId
        );

      return this.getAssignedTaskById(id, creator) ?? this.getAssignedTaskById(id)!;
    });
  }

  public updateAssignedTask(
    id: string,
    actor: PublicUser,
    input: UpdateAssignedTaskInput
  ): AssignedTask {
    const existing = this.getAssignedTaskById(id, actor);
    if (!existing) {
      throw new TaskError(404, 'Tarefa não encontrada.');
    }

    const validation = validateAssignedTaskPayload(
      input as unknown as Record<string, unknown>,
      'update'
    );
    if (!validation.valid) {
      throw new TaskError(400, validation.error);
    }

    const sanitized = validation.sanitized;
    const hasFieldEdits =
      sanitized.title !== undefined ||
      sanitized.description !== undefined ||
      sanitized.durationMinutes !== undefined ||
      sanitized.assigneeId !== undefined;
    const hasStatusEdit = sanitized.status !== undefined;
    const hasKanbanColumnEdit = sanitized.kanbanColumn !== undefined;

    if (!hasFieldEdits && !hasStatusEdit && !hasKanbanColumnEdit) {
      throw new TaskError(400, 'Informe ao menos um campo para atualizar a tarefa.');
    }

    let nextAssigneeId = existing.assigneeId;
    let nextAssigneeName = existing.assigneeName;
    let nextAssigneeRole = existing.assigneeRole;

    if (hasFieldEdits) {
      if (!canEditOrDeleteAssignedTask(actor, existing)) {
        throw new TaskError(
          403,
          'Apenas o criador da tarefa ou um Admin pode editar os dados desta tarefa.'
        );
      }

      if (sanitized.assigneeId !== undefined && sanitized.assigneeId !== existing.assigneeId) {
        const newAssignee = this.getUserById(sanitized.assigneeId);
        if (!newAssignee) {
          throw new TaskError(404, 'Responsável selecionado não encontrado.');
        }
        if (!newAssignee.active) {
          throw new TaskError(400, 'Não é possível atribuir tarefas para um usuário desativado.');
        }
        if (!canAssignTask(actor, newAssignee)) {
          throw new TaskError(403, 'Você não tem permissão para atribuir tarefas a este usuário.');
        }
        nextAssigneeId = newAssignee.id;
        nextAssigneeName = newAssignee.displayName;
        nextAssigneeRole = newAssignee.role;
      }
    }

    if (hasKanbanColumnEdit) {
      if (!canChangeTaskKanbanColumn(actor, existing)) {
        throw new TaskError(
          403,
          'Você não tem permissão para alterar a coluna Kanban desta tarefa.'
        );
      }
    } else if (hasStatusEdit) {
      const requestedStatus = sanitized.status!;
      if (!canTransitionTaskStatus(actor, existing, requestedStatus)) {
        if (actor.id === existing.assigneeId) {
          throw new TaskError(
            400,
            `Transição de estado inválida de "${TASK_STATUS_LABELS[existing.status]}" para "${TASK_STATUS_LABELS[requestedStatus]}".`
          );
        }
        throw new TaskError(403, 'Você não tem permissão para alterar o estado desta tarefa.');
      }
    }

    const now = new Date().toISOString();
    const nextTitle = sanitized.title ?? existing.title;
    const nextDescription = sanitized.description ?? existing.description;
    const nextDuration = sanitized.durationMinutes ?? existing.durationMinutes;

    const titleChanged = sanitized.title !== undefined && nextTitle !== existing.title;
    const descriptionChanged =
      sanitized.description !== undefined && nextDescription !== existing.description;
    const assigneeChanged =
      sanitized.assigneeId !== undefined && nextAssigneeId !== existing.assigneeId;

    return runInTransaction(this.db, () => {
      let nextStatus: TaskStatus = sanitized.status ?? existing.status;
      let nextCompletedAt: string | null = existing.completedAt;

      if (hasKanbanColumnEdit) {
        try {
          const syncResult = syncTaskAndDemandKanbanColumn(this.db, {
            demandId: existing.demandId,
            kanbanColumn: sanitized.kanbanColumn!,
            title: nextTitle,
            titleChanged,
            description: nextDescription,
            descriptionChanged,
            assigneeId: nextAssigneeId,
            assigneeChanged,
            updatedAt: now,
          });
          nextStatus = syncResult.nextTaskStatus;
          nextCompletedAt = syncResult.nextCompletedAt;
        } catch (err) {
          if (err instanceof TaskSyncError) {
            throw new TaskError(err.statusCode, err.message);
          }
          throw err;
        }
      } else {
        if (hasStatusEdit) {
          if (nextStatus === 'completo') {
            nextCompletedAt = existing.status === 'completo' ? existing.completedAt || now : now;
          } else {
            nextCompletedAt = null;
          }
        }

        const statusChanged = hasStatusEdit && nextStatus !== existing.status;
        syncDemandFromTaskUpdate(this.db, {
          demandId: existing.demandId,
          title: nextTitle,
          titleChanged,
          description: nextDescription,
          descriptionChanged,
          assigneeId: nextAssigneeId,
          assigneeChanged,
          status: nextStatus,
          statusChanged,
          completedAt: nextCompletedAt,
          updatedAt: now,
        });
      }

      this.db
        .prepare(
          `UPDATE assigned_tasks
           SET title = ?,
               description = ?,
               duration_minutes = ?,
               status = ?,
               assignee_id = ?,
               assignee_name = ?,
               assignee_role = ?,
               updated_at = ?,
               completed_at = ?
           WHERE id = ?`
        )
        .run(
          nextTitle,
          nextDescription,
          nextDuration,
          nextStatus,
          nextAssigneeId,
          nextAssigneeName,
          nextAssigneeRole,
          now,
          nextCompletedAt,
          id
        );

      return this.getAssignedTaskById(id, actor) ?? this.getAssignedTaskById(id)!;
    });
  }

  public deleteAssignedTask(id: string, actor: PublicUser): boolean {
    const existing = this.getAssignedTaskById(id, actor);
    if (!existing) {
      throw new TaskError(404, 'Tarefa não encontrada.');
    }

    if (!canEditOrDeleteAssignedTask(actor, existing)) {
      throw new TaskError(
        403,
        'Apenas o criador da tarefa ou um Admin pode excluir esta tarefa.'
      );
    }

    return runInTransaction(this.db, () => {
      deleteResourceLinksForEntity(this.db, 'task', id);
      if (existing.demandId) {
        deleteResourceLinksForEntity(this.db, 'demand', existing.demandId);
      }
      this.db.prepare(`DELETE FROM assigned_tasks WHERE id = ?`).run(id);
      deleteSyncedDemandForTask(this.db, existing.demandId);
      return true;
    });
  }

  // ==========================================
  // Links de Compartilhamento (Notas e Arquivos)
  // ==========================================

  private mapShareLinkRow(row: any): StoredShareLinkRow {
    return {
      id: row.id,
      tokenHash: row.token_hash,
      tokenPrefix: row.token_prefix,
      customSlug: row.custom_slug || null,
      slugActive: Boolean(row.slug_active),
      resourceType: row.resource_type as ShareResourceType,
      resourceId: row.resource_id,
      mode: row.mode as ShareLinkMode,
      passwordHash: row.password_hash || null,
      allowRead: Boolean(row.allow_read),
      allowCopy: Boolean(row.allow_copy),
      allowDownload: Boolean(row.allow_download),
      createdByUserId: row.created_by_user_id || null,
      createdByName: row.created_by_name || 'Usuário removido',
      createdAt: row.created_at,
      expiresAt: row.expires_at || null,
      usedAt: row.used_at || null,
      usedByUserId: row.used_by_user_id || null,
      usedByName: row.used_by_name || null,
      usedByIp: row.used_by_ip || null,
      accessCount: Number(row.access_count || 0),
      lastAccessedAt: row.last_accessed_at || null,
      revokedAt: row.revoked_at || null,
    };
  }

  private toShareLinkSummary(row: StoredShareLinkRow, viewer: PublicUser): ShareLinkSummary {
    return {
      id: row.id,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      tokenPrefix: row.tokenPrefix,
      customSlug: row.customSlug,
      mode: row.mode,
      permissions: {
        allowRead: row.allowRead,
        allowCopy: row.allowCopy,
        allowDownload: row.allowDownload,
      },
      status: computeShareLinkStatus({
        revokedAt: row.revokedAt,
        usedAt: row.usedAt,
        expiresAt: row.expiresAt,
        mode: row.mode,
      }),
      createdByUserId: row.createdByUserId,
      createdByName: row.createdByName,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      usedAt: row.usedAt,
      usedByName: row.usedByName,
      usedByIp: viewer.role === 'admin' ? row.usedByIp : null,
      accessCount: row.accessCount,
      lastAccessedAt: row.lastAccessedAt,
      revokedAt: row.revokedAt,
    };
  }

  private getShareLinkSelectSql(whereClause: string): string {
    return `
      SELECT
        sl.*,
        cu.display_name AS created_by_name,
        uu.display_name AS used_by_name
      FROM share_links sl
      LEFT JOIN users cu ON sl.created_by_user_id = cu.id
      LEFT JOIN users uu ON sl.used_by_user_id = uu.id
      ${whereClause}
    `;
  }

  public isSharedFileQuarantined(fileId: string | null | undefined): boolean {
    if (!fileId) return false;
    const row = this.db
      .prepare(`SELECT folder_id, COALESCE(is_quarantined, 0) AS is_quarantined FROM shared_files WHERE id = ?`)
      .get(fileId) as { folder_id: string | null; is_quarantined: number } | undefined;
    if (!row) return false;
    return Boolean(row.is_quarantined) || Boolean(row.folder_id && this.isQuarantineFolder(row.folder_id));
  }

  private assertCanManageShareResource(
    user: PublicUser,
    resourceType: ShareResourceType,
    resourceId: string
  ): void {
    if (resourceType === 'folder') {
      if (user.role === 'operador') {
        throw new ShareOperationError(
          403,
          'Operadores não têm permissão para gerenciar links de pastas.'
        );
      }
      const folder = this.db
        .prepare(`SELECT id, user_id FROM shared_folders WHERE id = ?`)
        .get(resourceId) as { id: string; user_id: string } | undefined;
      if (!folder) {
        throw new ShareOperationError(404, 'Pasta não encontrada.');
      }
      if (this.isQuarantineFolder(folder.id)) {
        if (user.role !== 'admin') {
          throw new ShareOperationError(
            403,
            'Apenas o Administrador pode gerenciar links de compartilhamento para pastas de quarentena.'
          );
        }
        return;
      }
      if (this.isSystemProtectedFolder(folder.id)) {
        if (user.role !== 'admin') {
          throw new ShareOperationError(
            403,
            'Apenas o Administrador pode gerenciar links de compartilhamento para pastas protegidas do sistema.'
          );
        }
        return;
      }
      if (user.role !== 'admin' && folder.user_id !== user.id) {
        throw new ShareOperationError(
          403,
          'Apenas o autor da pasta ou o Administrador podem gerenciar links de compartilhamento.'
        );
      }
      return;
    }

    if (resourceType === 'file') {
      if (user.role === 'operador') {
        throw new ShareOperationError(
          403,
          'Operadores não têm permissão para gerenciar links de arquivos.'
        );
      }
      const file = this.db
        .prepare(
          `SELECT id, user_id, folder_id, COALESCE(is_quarantined, 0) AS is_quarantined
           FROM shared_files
           WHERE id = ?`
        )
        .get(resourceId) as
        | { id: string; user_id: string; folder_id: string | null; is_quarantined: number }
        | undefined;
      if (!file) {
        throw new ShareOperationError(404, 'Arquivo não encontrado.');
      }
      const isQuarantined =
        Boolean(file.is_quarantined) ||
        Boolean(file.folder_id && this.isQuarantineFolder(file.folder_id));
      if (isQuarantined) {
        if (user.role !== 'admin') {
          throw new ShareOperationError(
            403,
            'Apenas o Administrador pode gerenciar links de compartilhamento para arquivos em quarentena.'
          );
        }
        return;
      }
      if (user.role !== 'admin' && file.user_id !== user.id) {
        throw new ShareOperationError(
          403,
          'Apenas o autor do arquivo ou o Administrador podem gerenciar links de compartilhamento.'
        );
      }
      return;
    }

    const note = this.db
      .prepare(`SELECT id, user_id FROM notes WHERE id = ?`)
      .get(resourceId) as { id: string; user_id: string } | undefined;
    if (!note) {
      throw new ShareOperationError(404, 'Anotação não encontrada.');
    }
    if (user.role !== 'admin' && note.user_id !== user.id) {
      throw new ShareOperationError(
        403,
        'Apenas o autor da anotação ou o Administrador podem gerenciar links de compartilhamento.'
      );
    }
  }

  public getSharedNotePayload(noteId: string): SharedNotePayload | null {
    const row = this.db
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
      .get(noteId) as any;

    if (!row) return null;

    return {
      id: row.id,
      title: row.title,
      content: row.content,
      category: row.category || 'Geral',
      color: row.color || 'default',
      authorName: row.author_name || 'Desconhecido',
      authorRole: row.author_role || 'operador',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapSharedFilePayloadRow(row: any, forceQuarantined?: boolean): SharedFilePayload {
    const isQuarantined =
      forceQuarantined !== undefined
        ? forceQuarantined
        : Boolean(row.is_quarantined) ||
          Boolean(row.folder_id && this.isQuarantineFolder(row.folder_id));
    const sizeBytes = Number(row.size_bytes || 0);
    const displayName = row.name || row.original_name;

    if (isQuarantined) {
      const canInspect = canInspectQuarantinedFile(displayName, sizeBytes);
      return {
        id: row.id,
        name: row.name,
        originalName: row.original_name,
        mimeType: 'application/octet-stream',
        sizeBytes,
        authorName: row.author_name || 'Desconhecido',
        authorRole: row.author_role || 'supervisor',
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        note: typeof row.note === 'string' && row.note.trim() ? row.note.trim() : null,
        previewable: canInspect,
        previewType: canInspect ? 'text' : null,
        isQuarantined: true,
        sha256: typeof row.sha256 === 'string' && row.sha256.trim() ? row.sha256.trim() : null,
        originalExtension:
          typeof row.original_extension === 'string' && row.original_extension.trim()
            ? row.original_extension.trim()
            : normalizeFilenameExtension(row.original_name || row.name) || null,
        canInspectText: canInspect,
      };
    }

    const previewInfo = getShareFilePreviewInfo(displayName, row.mime_type || '');
    return {
      id: row.id,
      name: row.name,
      originalName: row.original_name,
      mimeType: row.mime_type || 'application/octet-stream',
      sizeBytes,
      authorName: row.author_name || 'Desconhecido',
      authorRole: row.author_role || 'supervisor',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      note: typeof row.note === 'string' && row.note.trim() ? row.note.trim() : null,
      previewable: previewInfo.previewable,
      previewType: previewInfo.previewType,
      isQuarantined: false,
      sha256: null,
      originalExtension:
        typeof row.original_extension === 'string' && row.original_extension.trim()
          ? row.original_extension.trim()
          : normalizeFilenameExtension(row.original_name || row.name) || null,
      canInspectText: false,
    };
  }

  public getSharedFileForShare(
    fileId: string
  ): { payload: SharedFilePayload; storagePath: string; isQuarantined: boolean } | null {
    const row = this.db
      .prepare(
        `SELECT
           f.id,
           f.folder_id,
           f.name,
           f.original_name,
           f.storage_path,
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
      .get(fileId) as any;

    if (!row) return null;

    const isQuarantined =
      Boolean(row.is_quarantined) ||
      Boolean(row.folder_id && this.isQuarantineFolder(row.folder_id));
    return {
      storagePath: row.storage_path,
      isQuarantined,
      payload: this.mapSharedFilePayloadRow(row, isQuarantined),
    };
  }

  public resolveSharedFileDiskPath(storagePath: string, isQuarantined = false): string | null {
    if (isQuarantined) {
      try {
        return resolveSafeQuarantineFilePath(this.quarantineDir, storagePath);
      } catch {
        return null;
      }
    }
    const safeName = path.basename(storagePath || '');
    if (!safeName || safeName === '.' || safeName === '..') return null;
    const fullPath = path.join(this.uploadsDir, safeName);
    try {
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) return null;
      return fullPath;
    } catch {
      return null;
    }
  }

  public getSharedFolderMetaForShare(folderId: string): SharedFolderMeta | null {
    const row = this.db
      .prepare(
        `SELECT
           f.id,
           f.name,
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
      isQuarantine: Boolean(row.is_quarantine) || this.isQuarantineFolder(row.id),
    };
  }

  public isFolderInSubtree(rootFolderId: string, targetFolderId: string): boolean {
    if (!rootFolderId || !targetFolderId) return false;
    const row = this.db
      .prepare(
        `WITH RECURSIVE subtree(id, depth) AS (
           SELECT id, 0
           FROM shared_folders
           WHERE id = ?
           UNION ALL
           SELECT f.id, st.depth + 1
           FROM shared_folders f
           JOIN subtree st ON f.parent_id = st.id
           WHERE st.depth < 64
         )
         SELECT 1 AS found
         FROM subtree
         WHERE id = ?
         LIMIT 1`
      )
      .get(rootFolderId, targetFolderId) as { found: number } | undefined;
    return Boolean(row?.found);
  }

  public getRelativeBreadcrumbsForShare(
    rootFolderId: string,
    currentFolderId: string
  ): SharedFolderBreadcrumb[] | null {
    if (!rootFolderId || !currentFolderId) return null;
    const crumbs: SharedFolderBreadcrumb[] = [];
    const visited = new Set<string>();
    let cursorId: string | null = currentFolderId;
    let depth = 0;

    while (cursorId && depth <= 64) {
      if (visited.has(cursorId)) return null;
      visited.add(cursorId);

      const row = this.db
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

  public getSharedFolderListingForShare(
    rootFolderId: string,
    targetFolderId?: string | null
  ): SharedFolderPayload {
    const rootFolder = this.getSharedFolderMetaForShare(rootFolderId);
    if (!rootFolder) {
      throw new ShareOperationError(
        410,
        'A pasta compartilhada não está mais disponível.',
        'resource_deleted'
      );
    }

    const rootIsQuarantine = Boolean(rootFolder.isQuarantine);
    const effectiveId =
      targetFolderId && targetFolderId.trim() ? targetFolderId.trim() : rootFolderId;

    if (!this.isFolderInSubtree(rootFolderId, effectiveId)) {
      throw new ShareOperationError(
        404,
        'Pasta não encontrada neste compartilhamento.',
        'not_found'
      );
    }

    // Se o compartilhamento é de uma pasta pai comum, bloqueia acesso direto a subpastas de quarentena
    if (!rootIsQuarantine && this.isQuarantineFolder(effectiveId)) {
      throw new ShareOperationError(
        404,
        'Pasta não encontrada neste compartilhamento.',
        'not_found'
      );
    }

    const currentFolder =
      effectiveId === rootFolderId ? rootFolder : this.getSharedFolderMetaForShare(effectiveId);
    const breadcrumbs = this.getRelativeBreadcrumbsForShare(rootFolderId, effectiveId);

    if (!currentFolder || !breadcrumbs) {
      throw new ShareOperationError(
        404,
        'Pasta não encontrada neste compartilhamento.',
        'not_found'
      );
    }

    const folderRows = rootIsQuarantine
      ? (this.db
          .prepare(
            `SELECT
               f.id,
               f.name,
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
          .all(effectiveId) as any[])
      : (this.db
          .prepare(
            `SELECT
               f.id,
               f.name,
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
          .all(effectiveId) as any[]);

    const folders: SharedFolderItem[] = folderRows.map((r) => ({
      id: r.id,
      name: r.name,
      authorName: r.author_name || 'Desconhecido',
      authorRole: r.author_role || 'supervisor',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      subfolderCount: Number(r.subfolder_count || 0),
      fileCount: Number(r.file_count || 0),
      isQuarantine: rootIsQuarantine || Boolean(r.is_quarantine),
    }));

    const fileRows = rootIsQuarantine
      ? (this.db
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
          .all(effectiveId) as any[])
      : (this.db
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
          .all(effectiveId) as any[]);

    const files: SharedFilePayload[] = fileRows.map((r) =>
      this.mapSharedFilePayloadRow(r, rootIsQuarantine ? true : Boolean(r.is_quarantined))
    );

    return {
      rootFolder,
      currentFolder,
      breadcrumbs,
      folders,
      files,
    };
  }

  public getSharedFileInFolderSubtreeForShare(
    rootFolderId: string,
    fileId: string
  ): { payload: SharedFilePayload; storagePath: string; isQuarantined: boolean } | null {
    if (!rootFolderId || !fileId) return null;
    const rootIsQuarantine = this.isQuarantineFolder(rootFolderId);

    const row = rootIsQuarantine
      ? (this.db
          .prepare(
            `WITH RECURSIVE subtree(id, depth, visited_path) AS (
               SELECT id, 0, ',' || id || ','
               FROM shared_folders
               WHERE id = ?
               UNION ALL
               SELECT f.id, st.depth + 1, st.visited_path || f.id || ','
               FROM shared_folders f
               JOIN subtree st ON f.parent_id = st.id
               WHERE st.depth < 64
                 AND INSTR(st.visited_path, ',' || f.id || ',') = 0
             )
             SELECT
               sf.id,
               sf.folder_id,
               sf.name,
               sf.original_name,
               sf.storage_path,
               sf.mime_type,
               sf.size_bytes,
               sf.note,
               COALESCE(sf.is_quarantined, 0) AS is_quarantined,
               sf.sha256,
               sf.original_extension,
               sf.created_at,
               sf.updated_at,
               u.display_name AS author_name,
               u.role AS author_role
             FROM shared_files sf
             JOIN subtree st ON sf.folder_id = st.id
             LEFT JOIN users u ON sf.user_id = u.id
             WHERE sf.id = ?
             LIMIT 1`
          )
          .get(rootFolderId, fileId) as any)
      : (this.db
          .prepare(
            `WITH RECURSIVE subtree(id, depth, visited_path) AS (
               SELECT id, 0, ',' || id || ','
               FROM shared_folders
               WHERE id = ? AND COALESCE(is_quarantine, 0) = 0
               UNION ALL
               SELECT f.id, st.depth + 1, st.visited_path || f.id || ','
               FROM shared_folders f
               JOIN subtree st ON f.parent_id = st.id
               WHERE st.depth < 64
                 AND COALESCE(f.is_quarantine, 0) = 0
                 AND INSTR(st.visited_path, ',' || f.id || ',') = 0
             )
             SELECT
               sf.id,
               sf.folder_id,
               sf.name,
               sf.original_name,
               sf.storage_path,
               sf.mime_type,
               sf.size_bytes,
               sf.note,
               COALESCE(sf.is_quarantined, 0) AS is_quarantined,
               sf.sha256,
               sf.original_extension,
               sf.created_at,
               sf.updated_at,
               u.display_name AS author_name,
               u.role AS author_role
             FROM shared_files sf
             JOIN subtree st ON sf.folder_id = st.id
             LEFT JOIN users u ON sf.user_id = u.id
             WHERE sf.id = ?
               AND COALESCE(sf.is_quarantined, 0) = 0
             LIMIT 1`
          )
          .get(rootFolderId, fileId) as any);

    if (!row) return null;

    const isQuarantined = rootIsQuarantine || Boolean(row.is_quarantined);
    return {
      storagePath: row.storage_path,
      isQuarantined,
      payload: this.mapSharedFilePayloadRow(row, isQuarantined),
    };
  }

  public getShareLinkByTokenHash(tokenHash: string): StoredShareLinkRow | null {
    const row = this.db
      .prepare(
        this.getShareLinkSelectSql(
          `WHERE sl.token_hash = ? ORDER BY sl.slug_active DESC, sl.created_at DESC, sl.rowid DESC LIMIT 1`
        )
      )
      .get(tokenHash) as any;
    if (!row) return null;
    return this.mapShareLinkRow(row);
  }

  public resolveShareLinkByToken(rawToken: string): StoredShareLinkRow | null {
    if (typeof rawToken !== 'string' || !rawToken) return null;
    const direct = this.getShareLinkByTokenHash(hashShareToken(rawToken));
    if (direct) return direct;

    const lower = rawToken.toLowerCase();
    if (lower !== rawToken && isValidCustomShareSlug(lower)) {
      const row = this.db
        .prepare(
          this.getShareLinkSelectSql(
            `WHERE sl.custom_slug = ? ORDER BY sl.slug_active DESC, sl.created_at DESC, sl.rowid DESC LIMIT 1`
          )
        )
        .get(lower) as any;
      if (row) return this.mapShareLinkRow(row);
    }

    return null;
  }

  public getShareLinkById(id: string): StoredShareLinkRow | null {
    const row = this.db
      .prepare(this.getShareLinkSelectSql(`WHERE sl.id = ?`))
      .get(id) as any;
    if (!row) return null;
    return this.mapShareLinkRow(row);
  }

  public createShareLink(
    user: PublicUser,
    input: CreateShareLinkInput
  ): CreateShareLinkResponse {
    this.assertCanManageShareResource(user, input.resourceType, input.resourceId);

    const isQuarantineTarget =
      (input.resourceType === 'folder' && this.isQuarantineFolder(input.resourceId)) ||
      (input.resourceType === 'file' && this.isSharedFileQuarantined(input.resourceId));

    if (isQuarantineTarget) {
      if (user.role !== 'admin') {
        throw new ShareOperationError(
          403,
          'Apenas o Administrador pode compartilhar itens em quarentena.'
        );
      }
      if (input.mode !== 'password') {
        throw new ShareOperationError(
          400,
          'Itens em quarentena só podem ser compartilhados no modo protegido por senha (uso único não é permitido).'
        );
      }
    }

    const id = crypto.randomUUID();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAt = resolveShareExpirationIso(input.expiresIn, nowMs);
    const passwordHash = input.mode === 'password' && input.password ? hashPassword(input.password) : null;
    const allowRead = input.permissions.allowRead ? 1 : 0;
    const allowCopy = input.resourceType === 'note' && input.permissions.allowCopy ? 1 : 0;
    const allowDownload = input.permissions.allowDownload ? 1 : 0;
    const customSlug = input.customSlug?.trim() ? input.customSlug.trim().toLowerCase() : null;

    if (customSlug) {
      const rawToken = customSlug;
      const tokenHash = hashShareToken(rawToken);
      const tokenPrefix = rawToken.slice(0, 6);

      this.db.exec('BEGIN IMMEDIATE');
      try {
        // Libera slugs customizados que já expiraram naturalmente
        this.db
          .prepare(
            `UPDATE share_links
             SET slug_active = 0
             WHERE custom_slug = ?
               AND slug_active = 1
               AND expires_at IS NOT NULL
               AND expires_at <= ?`
          )
          .run(customSlug, nowIso);

        const conflict = this.db
          .prepare(
            `SELECT id
             FROM share_links
             WHERE (custom_slug = ? AND slug_active = 1)
                OR (token_hash = ? AND custom_slug IS NULL)
             LIMIT 1`
          )
          .get(customSlug, tokenHash) as { id: string } | undefined;

        if (conflict) {
          throw new ShareOperationError(
            409,
            'Este endereço personalizado já está em uso por outro link ativo. Escolha outro nome.',
            'slug_in_use'
          );
        }

        try {
          this.db
            .prepare(
              `INSERT INTO share_links (
                 id, token_hash, token_prefix, custom_slug, slug_active,
                 resource_type, resource_id, mode, password_hash,
                 allow_read, allow_copy, allow_download, created_by_user_id, created_at, expires_at
               ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              id,
              tokenHash,
              tokenPrefix,
              customSlug,
              input.resourceType,
              input.resourceId,
              input.mode,
              passwordHash,
              allowRead,
              allowCopy,
              allowDownload,
              user.id,
              nowIso,
              expiresAt
            );
        } catch (err: any) {
          if (typeof err?.message === 'string' && /UNIQUE constraint failed/i.test(err.message)) {
            throw new ShareOperationError(
              409,
              'Este endereço personalizado já está em uso por outro link ativo. Escolha outro nome.',
              'slug_in_use'
            );
          }
          throw err;
        }

        this.db.exec('COMMIT');
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // Ignora erro caso transação já tenha sido revertida
        }
        throw err;
      }

      const created = this.getShareLinkById(id)!;
      return {
        link: this.toShareLinkSummary(created, user),
        token: rawToken,
        sharePath: `/compartilhar/${rawToken}`,
      };
    }

    const rawToken = generateShareToken();
    const tokenHash = hashShareToken(rawToken);
    const tokenPrefix = rawToken.slice(0, 6);

    this.db
      .prepare(
        `INSERT INTO share_links (
           id, token_hash, token_prefix, custom_slug, slug_active,
           resource_type, resource_id, mode, password_hash,
           allow_read, allow_copy, allow_download, created_by_user_id, created_at, expires_at
         ) VALUES (?, ?, ?, NULL, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        tokenHash,
        tokenPrefix,
        input.resourceType,
        input.resourceId,
        input.mode,
        passwordHash,
        allowRead,
        allowCopy,
        allowDownload,
        user.id,
        nowIso,
        expiresAt
      );

    const created = this.getShareLinkById(id)!;
    return {
      link: this.toShareLinkSummary(created, user),
      token: rawToken,
      sharePath: `/compartilhar/${rawToken}`,
    };
  }

  public listShareLinksForResource(
    user: PublicUser,
    resourceType: ShareResourceType,
    resourceId: string
  ): ShareLinkSummary[] {
    this.assertCanManageShareResource(user, resourceType, resourceId);

    const rows = this.db
      .prepare(
        this.getShareLinkSelectSql(
          `WHERE sl.resource_type = ? AND sl.resource_id = ? ORDER BY sl.created_at DESC, sl.rowid DESC`
        )
      )
      .all(resourceType, resourceId) as any[];

    return rows.map((r) => this.toShareLinkSummary(this.mapShareLinkRow(r), user));
  }

  public revokeShareLink(user: PublicUser, linkId: string): ShareLinkSummary {
    const existing = this.getShareLinkById(linkId);
    if (!existing) {
      throw new ShareOperationError(404, 'Link de compartilhamento não encontrado.', 'not_found');
    }

    if (
      (existing.resourceType === 'file' || existing.resourceType === 'folder') &&
      user.role === 'operador'
    ) {
      throw new ShareOperationError(
        403,
        existing.resourceType === 'folder'
          ? 'Operadores não têm permissão para gerenciar links de pastas.'
          : 'Operadores não têm permissão para gerenciar links de arquivos.'
      );
    }

    if (existing.resourceType === 'folder') {
      const folderRow = this.db
        .prepare(`SELECT id, user_id FROM shared_folders WHERE id = ?`)
        .get(existing.resourceId) as { id: string; user_id: string } | undefined;

      if (folderRow) {
        if (this.isQuarantineFolder(folderRow.id)) {
          if (user.role !== 'admin') {
            throw new ShareOperationError(
              403,
              'Apenas o Administrador pode revogar links de pastas de quarentena.'
            );
          }
        } else if (this.isSystemProtectedFolder(folderRow.id)) {
          if (user.role !== 'admin') {
            throw new ShareOperationError(
              403,
              'Apenas o Administrador pode revogar links de pastas protegidas do sistema.'
            );
          }
        } else if (user.role !== 'admin' && folderRow.user_id !== user.id) {
          throw new ShareOperationError(
            403,
            'Apenas o autor da pasta ou o Administrador podem revogar este link.'
          );
        }
      } else if (user.role !== 'admin' && existing.createdByUserId !== user.id) {
        throw new ShareOperationError(
          403,
          'Apenas o autor do item ou o Administrador podem revogar este link.'
        );
      }
    } else {
      const ownerRow =
        existing.resourceType === 'note'
          ? (this.db.prepare(`SELECT user_id FROM notes WHERE id = ?`).get(existing.resourceId) as
              | { user_id: string }
              | undefined)
          : (this.db
              .prepare(
                `SELECT user_id, folder_id, COALESCE(is_quarantined, 0) AS is_quarantined
                 FROM shared_files
                 WHERE id = ?`
              )
              .get(existing.resourceId) as
              | { user_id: string; folder_id: string | null; is_quarantined: number }
              | undefined);

      if (ownerRow) {
        const isQuarantinedFile =
          existing.resourceType === 'file' &&
          (Boolean((ownerRow as any).is_quarantined) ||
            Boolean((ownerRow as any).folder_id && this.isQuarantineFolder((ownerRow as any).folder_id)));
        if (isQuarantinedFile) {
          if (user.role !== 'admin') {
            throw new ShareOperationError(
              403,
              'Apenas o Administrador pode revogar links de arquivos em quarentena.'
            );
          }
        } else if (user.role !== 'admin' && ownerRow.user_id !== user.id) {
          throw new ShareOperationError(
            403,
            'Apenas o autor do item ou o Administrador podem revogar este link.'
          );
        }
      } else if (user.role !== 'admin' && existing.createdByUserId !== user.id) {
        throw new ShareOperationError(
          403,
          'Apenas o autor do item ou o Administrador podem revogar este link.'
        );
      }
    }

    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE share_links
         SET revoked_at = COALESCE(revoked_at, ?),
             slug_active = 0
         WHERE id = ?`
      )
      .run(nowIso, linkId);

    const updated = this.getShareLinkById(linkId)!;
    return this.toShareLinkSummary(updated, user);
  }

  public consumeOneTimeShareLink(
    tokenHash: string,
    actor: { userId: string | null; clientIp: string | null },
    nowMs: number = Date.now()
  ): {
    link: StoredShareLinkRow;
    note?: SharedNotePayload;
    file?: SharedFilePayload;
    folder?: SharedFolderPayload;
  } {
    const nowIso = new Date(nowMs).toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const link = this.getShareLinkByTokenHash(tokenHash);
      if (!link) {
        throw new ShareOperationError(404, 'Link de compartilhamento não encontrado.', 'not_found');
      }
      if (link.mode !== 'one_time') {
        throw new ShareOperationError(400, 'Este link não é do tipo uso único.');
      }
      if (link.revokedAt) {
        throw new ShareOperationError(410, 'Este link de compartilhamento foi revogado.', 'revoked');
      }
      if (link.usedAt) {
        throw new ShareOperationError(410, 'Este link de uso único já foi utilizado.', 'used');
      }
      if (link.expiresAt) {
        const expMs = Date.parse(link.expiresAt);
        if (Number.isFinite(expMs) && expMs <= nowMs) {
          throw new ShareOperationError(410, 'Este link de compartilhamento expirou.', 'expired');
        }
      }

      let note: SharedNotePayload | undefined;
      let file: SharedFilePayload | undefined;
      let folder: SharedFolderPayload | undefined;
      if (link.resourceType === 'note') {
        const loaded = this.getSharedNotePayload(link.resourceId);
        if (!loaded) {
          throw new ShareOperationError(
            410,
            'A anotação compartilhada não está mais disponível.',
            'resource_deleted'
          );
        }
        note = loaded;
      } else if (link.resourceType === 'folder') {
        if (this.isQuarantineFolder(link.resourceId)) {
          throw new ShareOperationError(
            403,
            'Pastas em quarentena não podem ser acessadas via link de uso único.',
            'permission_denied'
          );
        }
        folder = this.getSharedFolderListingForShare(link.resourceId);
      } else {
        const loaded = this.getSharedFileForShare(link.resourceId);
        if (loaded?.isQuarantined) {
          throw new ShareOperationError(
            403,
            'Arquivos em quarentena não podem ser acessados via link de uso único.',
            'permission_denied'
          );
        }
        if (!loaded || !this.resolveSharedFileDiskPath(loaded.storagePath, loaded.isQuarantined)) {
          throw new ShareOperationError(
            410,
            'O arquivo compartilhado não está mais disponível.',
            'resource_deleted'
          );
        }
        file = loaded.payload;
      }

      const result = this.db
        .prepare(
          `UPDATE share_links
           SET used_at = ?,
               used_by_user_id = ?,
               used_by_ip = ?,
               access_count = access_count + 1,
               last_accessed_at = ?,
               slug_active = 0
           WHERE id = ?
             AND mode = 'one_time'
             AND used_at IS NULL
             AND revoked_at IS NULL
             AND (expires_at IS NULL OR expires_at > ?)`
        )
        .run(nowIso, actor.userId, actor.clientIp, nowIso, link.id, nowIso);

      if (Number(result.changes) !== 1) {
        throw new ShareOperationError(410, 'Este link de uso único já foi utilizado.', 'used');
      }

      const updated = this.getShareLinkById(link.id)!;
      this.db.exec('COMMIT');
      return { link: updated, note, file, folder };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignora erro caso transação já tenha sido revertida
      }
      throw err;
    }
  }

  public recordPasswordShareAccess(
    linkId: string,
    actor: { clientIp: string | null },
    nowMs: number = Date.now()
  ): boolean {
    const nowIso = new Date(nowMs).toISOString();
    const result = this.db
      .prepare(
        `UPDATE share_links
         SET access_count = access_count + 1,
             last_accessed_at = ?,
             used_by_ip = COALESCE(?, used_by_ip)
         WHERE id = ?
           AND mode = 'password'
           AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)`
      )
      .run(nowIso, actor.clientIp, linkId, nowIso);
    return Number(result.changes) === 1;
  }

  // ==========================================
  // Bases Geradas (/api/bases)
  // ==========================================

  private mapGeneratedBaseRow(row: any): StoredGeneratedBase {
    let sourceFileNames: string[] = [];
    try {
      const parsed = JSON.parse(row.source_file_names_json || '[]');
      if (Array.isArray(parsed)) {
        sourceFileNames = parsed.map((item) => String(item));
      }
    } catch {
      sourceFileNames = [];
    }

    const includeDate =
      row.include_date !== undefined && row.include_date !== null
        ? Boolean(row.include_date)
        : Boolean(row.include_timestamp);
    const includeTime =
      row.include_time !== undefined && row.include_time !== null
        ? Boolean(row.include_time)
        : Boolean(row.include_timestamp);

    return {
      id: row.id,
      name: row.name,
      baseName: row.base_name,
      includeDate,
      includeTime,
      includeTimestamp: includeDate || includeTime,
      timestampSuffix: row.timestamp_suffix || null,
      storagePath: row.storage_path,
      sizeBytes: Number(row.size_bytes || 0),
      rowCount: Number(row.row_count || 0),
      sourceFilesCount: Number(row.source_files_count || 0),
      sourceFileNames,
      userId: row.user_id,
      authorName: row.author_name || 'Admin',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public listGeneratedBases(): StoredGeneratedBase[] {
    const rows = this.db
      .prepare(
        `SELECT b.*,
                COALESCE(NULLIF(TRIM(u.display_name), ''), NULLIF(TRIM(u.username), ''), 'Admin') AS author_name
         FROM generated_bases b
         LEFT JOIN users u ON b.user_id = u.id
         ORDER BY b.created_at DESC, b.rowid DESC`
      )
      .all() as any[];

    return rows.map((row) => this.mapGeneratedBaseRow(row));
  }

  public getGeneratedBaseById(id: string): StoredGeneratedBase | null {
    const row = this.db
      .prepare(
        `SELECT b.*,
                COALESCE(NULLIF(TRIM(u.display_name), ''), NULLIF(TRIM(u.username), ''), 'Admin') AS author_name
         FROM generated_bases b
         LEFT JOIN users u ON b.user_id = u.id
         WHERE b.id = ?`
      )
      .get(id) as any;

    return row ? this.mapGeneratedBaseRow(row) : null;
  }

  public getUserRecentBaseNames(userId: string): string[] {
    const row = this.db
      .prepare(`SELECT recent_base_names_json FROM user_base_preferences WHERE user_id = ?`)
      .get(userId) as { recent_base_names_json?: string } | undefined;

    if (!row?.recent_base_names_json) return [];
    try {
      const parsed = JSON.parse(row.recent_base_names_json);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .slice(0, MAX_RECENT_BASE_NAMES);
    } catch {
      return [];
    }
  }

  public recordUserRecentBaseName(userId: string, chosenName: string): string[] {
    const current = this.getUserRecentBaseNames(userId);
    const updated = pushRecentBaseName(current, chosenName, MAX_RECENT_BASE_NAMES);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO user_base_preferences (user_id, recent_base_names_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           recent_base_names_json = excluded.recent_base_names_json,
           updated_at = excluded.updated_at`
      )
      .run(userId, JSON.stringify(updated), now);

    return updated;
  }

  public createGeneratedBase(
    user: PublicUser,
    input: CreateGeneratedBaseMetadata & {
      id?: string;
      storagePath: string;
      sizeBytes: number;
    }
  ): { base: StoredGeneratedBase; recentBaseNames: string[] } {
    const id = input.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const flags = resolveBaseTimestampFlags(input);
    const resolved = buildBaseCsvFilename({
      baseName: input.baseName,
      includeDate: flags.includeDate,
      includeTime: flags.includeTime,
      includeTimestamp: flags.includeTimestamp,
      timestampSuffix: input.timestampSuffix,
    });
    const sourceFileNames = Array.isArray(input.sourceFileNames)
      ? input.sourceFileNames.map((item) => String(item).trim()).filter(Boolean)
      : [];
    const sourceFilesCount = sourceFileNames.length > 0 ? sourceFileNames.length : 1;
    const rowCount = Math.max(0, Math.floor(Number(input.rowCount) || 0));
    const sizeBytes = Math.max(0, Math.floor(Number(input.sizeBytes) || 0));
    const safeStoragePath = path.basename(input.storagePath);

    this.db
      .prepare(
        `INSERT INTO generated_bases (
           id, name, base_name, include_date, include_time, include_timestamp, timestamp_suffix, storage_path,
           size_bytes, row_count, source_files_count, source_file_names_json,
           user_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        resolved.fileName,
        resolved.baseName,
        resolved.includeDate ? 1 : 0,
        resolved.includeTime ? 1 : 0,
        resolved.includeTimestamp ? 1 : 0,
        resolved.timestampSuffix,
        safeStoragePath,
        sizeBytes,
        rowCount,
        sourceFilesCount,
        JSON.stringify(sourceFileNames),
        user.id,
        now,
        now
      );

    const recentBaseNames = this.recordUserRecentBaseName(user.id, resolved.baseName);
    const base = this.getGeneratedBaseById(id)!;
    return { base, recentBaseNames };
  }

  public renameGeneratedBase(
    user: PublicUser,
    id: string,
    input: RenameGeneratedBaseInput
  ): { base: StoredGeneratedBase; recentBaseNames: string[] } | null {
    const existing = this.getGeneratedBaseById(id);
    if (!existing) return null;

    const flags = resolveBaseTimestampFlags(input);
    const resolved = buildBaseCsvFilename({
      baseName: input.baseName,
      includeDate: flags.includeDate,
      includeTime: flags.includeTime,
      includeTimestamp: flags.includeTimestamp,
      timestampSuffix: flags.includeTimestamp
        ? input.timestampSuffix || existing.timestampSuffix
        : null,
    });
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE generated_bases
         SET name = ?,
             base_name = ?,
             include_date = ?,
             include_time = ?,
             include_timestamp = ?,
             timestamp_suffix = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(
        resolved.fileName,
        resolved.baseName,
        resolved.includeDate ? 1 : 0,
        resolved.includeTime ? 1 : 0,
        resolved.includeTimestamp ? 1 : 0,
        resolved.timestampSuffix,
        now,
        id
      );

    const recentBaseNames = this.recordUserRecentBaseName(user.id, resolved.baseName);
    const base = this.getGeneratedBaseById(id)!;
    return { base, recentBaseNames };
  }

  public deleteGeneratedBase(id: string): boolean {
    const row = this.db
      .prepare(`SELECT storage_path FROM generated_bases WHERE id = ?`)
      .get(id) as { storage_path?: string } | undefined;

    if (!row) return false;

    this.db.prepare(`DELETE FROM generated_bases WHERE id = ?`).run(id);

    if (row.storage_path) {
      const filePath = path.join(this.uploadsDir, path.basename(row.storage_path));
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // Ignora erro ao excluir arquivo físico
      }
    }

    return true;
  }
}

/**
 * Valida se um usuário não-Admin (Supervisor ou Gerente) tentou realizar operações proibidas
 * no mapa do Controle de WhatsApps (colocar em manutenção ou excluir salas, mesas, celulares ou vagas).
 */
export interface WhatsappUserContext {
  id?: string;
  role: UserRole;
  displayName?: string;
  username?: string;
}

export function validateWhatsappPermissions(
  oldMap: any | null,
  newMap: any,
  userOrRole: UserRole | WhatsappUserContext
): { ok: true } | { ok: false; error: string } {
  const user: WhatsappUserContext =
    typeof userOrRole === 'string' ? { role: userOrRole } : userOrRole;
  const role = user.role;

  if (role === 'admin') {
    return { ok: true };
  }

  if (role === 'operador') {
    return { ok: false, error: 'Operadores não têm acesso ao Controle de WhatsApps.' };
  }

  if (!oldMap) {
    return { ok: false, error: 'Apenas o Admin pode inicializar o mapa do WhatsApp.' };
  }

  // Supervisor e Gerente não podem iniciar, alterar ou concluir manutenção
  const oldManutAtual = oldMap?.manutencaoAtual ?? null;
  const newManutAtual = newMap?.manutencaoAtual ?? null;
  if (JSON.stringify(oldManutAtual) !== JSON.stringify(newManutAtual)) {
    return {
      ok: false,
      error: 'Apenas o Admin pode iniciar, alterar ou concluir o modo de manutenção.',
    };
  }

  const oldManutCount = Array.isArray(oldMap?.manutencoes) ? oldMap.manutencoes.length : 0;
  const newManutCount = Array.isArray(newMap?.manutencoes) ? newMap.manutencoes.length : 0;
  if (newManutCount !== oldManutCount) {
    return {
      ok: false,
      error: 'Apenas o Admin pode registrar ou alterar manutenções.',
    };
  }

  // Verificar que nenhuma sala existente foi excluída nem adicionada
  const oldSalas: any[] = Array.isArray(oldMap.salas) ? oldMap.salas : [];
  const newSalas: any[] = Array.isArray(newMap.salas) ? newMap.salas : [];
  const newSalaIds = new Set(newSalas.map((s) => s.id));
  const oldSalaIds = new Set(oldSalas.map((s) => s.id));

  for (const oldSala of oldSalas) {
    if (!newSalaIds.has(oldSala.id)) {
      return { ok: false, error: 'Apenas o Admin pode excluir salas.' };
    }
  }

  for (const newSala of newSalas) {
    if (!oldSalaIds.has(newSala.id)) {
      return { ok: false, error: 'Apenas o Admin pode criar salas.' };
    }
  }

  // Verificar que nenhuma mesa existente foi excluída nem adicionada
  const oldMesas: any[] = oldSalas.flatMap((s) => (Array.isArray(s.mesas) ? s.mesas : []));
  const newMesas: any[] = newSalas.flatMap((s) => (Array.isArray(s.mesas) ? s.mesas : []));
  const newMesaMap = new Map(newMesas.map((m) => [m.id, m]));
  const oldMesaMap = new Map(oldMesas.map((m) => [m.id, m]));

  for (const oldMesa of oldMesas) {
    if (!newMesaMap.has(oldMesa.id)) {
      return { ok: false, error: 'Apenas o Admin pode excluir mesas.' };
    }
  }

  for (const newMesa of newMesas) {
    if (!oldMesaMap.has(newMesa.id)) {
      return { ok: false, error: 'Apenas o Admin pode criar mesas.' };
    }
  }

  // Supervisor e Gerente não podem alterar a alocação de supervisor (supervisorUserId)
  for (const oldMesa of oldMesas) {
    const newMesa = newMesaMap.get(oldMesa.id);
    if (newMesa && (newMesa.supervisorUserId ?? null) !== (oldMesa.supervisorUserId ?? null)) {
      return { ok: false, error: 'Apenas o Admin pode alocar ou alterar o supervisor da mesa.' };
    }
  }

  // Regra específica do Supervisor: só pode alterar lugares/baias da sua própria mesa
  if (role === 'supervisor') {
    const isOwnMesa = (m: any) => {
      if (user.id && m.supervisorUserId && m.supervisorUserId === user.id) {
        return true;
      }
      const supName = (m.supervisor || '').trim().toLowerCase();
      if (!supName) return false;
      if (user.displayName && supName === user.displayName.trim().toLowerCase()) return true;
      if (user.username && supName === user.username.trim().toLowerCase()) return true;
      return false;
    };

    for (const oldMesa of oldMesas) {
      const newMesa = newMesaMap.get(oldMesa.id);
      if (newMesa && JSON.stringify(oldMesa) !== JSON.stringify(newMesa)) {
        if (!isOwnMesa(oldMesa) && !isOwnMesa(newMesa)) {
          return { ok: false, error: 'Supervisores só podem alterar lugares da sua própria mesa.' };
        }
      }
    }
  }

  // Verificar que nenhum celular existente nem vaga existente foram excluídos
  const oldCelulares: any[] = Array.isArray(oldMap.celulares) ? oldMap.celulares : [];
  const newCelulares: any[] = Array.isArray(newMap.celulares) ? newMap.celulares : [];
  const newCelMap = new Map(newCelulares.map((c) => [c.id, c]));
  for (const oldCel of oldCelulares) {
    const newCel = newCelMap.get(oldCel.id);
    if (!newCel) {
      return { ok: false, error: 'Apenas o Admin pode excluir celulares.' };
    }
    const oldVagas: any[] = Array.isArray(oldCel.vagas) ? oldCel.vagas : [];
    const newVagas: any[] = Array.isArray(newCel.vagas) ? newCel.vagas : [];
    const newVagaIds = new Set(newVagas.map((v) => v.id));
    for (const oldVaga of oldVagas) {
      if (!newVagaIds.has(oldVaga.id)) {
        return { ok: false, error: 'Apenas o Admin pode excluir vagas de celulares.' };
      }
    }
  }

  return { ok: true };
}
