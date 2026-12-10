import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, verifyPassword, type UserRole } from './auth.ts';
import {
  canAssignTask,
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
  canEdit?: boolean;
  isSystem?: boolean;
  systemKey?: string | null;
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

export interface StoredGeneratedBaseRow {
  id: string;
  name: string;
  dateStamp: string;
  storagePath: string;
  sizeBytes: number;
  rowCount: number;
  sourceFiles: string[];
  userId: string;
  authorName: string;
  createdAt: string;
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
    } else {
      this.uploadsDir = path.join(os.tmpdir(), `benhermes_uploads_${crypto.randomUUID()}`);
    }

    if (!fs.existsSync(this.uploadsDir)) {
      fs.mkdirSync(this.uploadsDir, { recursive: true });
    }

    this.db = new DatabaseSync(resolvedPath);
    this.initSchema();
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
        is_system INTEGER NOT NULL DEFAULT 0,
        system_key TEXT NULL,
        user_id TEXT NOT NULL,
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
        FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_assigned_tasks_assignee ON assigned_tasks(assignee_id);
      CREATE INDEX IF NOT EXISTS idx_assigned_tasks_creator ON assigned_tasks(created_by_id);
      CREATE INDEX IF NOT EXISTS idx_assigned_tasks_status ON assigned_tasks(status);
      CREATE INDEX IF NOT EXISTS idx_assigned_tasks_updated_at ON assigned_tasks(updated_at DESC);

      CREATE TABLE IF NOT EXISTS generated_bases (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        date_stamp TEXT NOT NULL,
        storage_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        row_count INTEGER NOT NULL DEFAULT 0,
        source_files_json TEXT NOT NULL DEFAULT '[]',
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_generated_bases_created_at ON generated_bases(created_at DESC);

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

    try {
      this.db.exec(`ALTER TABLE shared_folders ADD COLUMN note TEXT NULL;`);
    } catch {
      // Já existe
    }

    try {
      this.db.exec(`ALTER TABLE shared_files ADD COLUMN note TEXT NULL;`);
    } catch {
      // Já existe
    }

    try {
      this.db.exec(`ALTER TABLE shared_folders ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0;`);
    } catch {
      // Já existe
    }

    try {
      this.db.exec(`ALTER TABLE shared_folders ADD COLUMN system_key TEXT NULL;`);
    } catch {
      // Já existe
    }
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
    // Desvincula operadores caso um supervisor seja removido
    this.db.prepare(`UPDATE users SET supervisor_id = NULL WHERE supervisor_id = ?`).run(id);
    this.db.prepare(`DELETE FROM users WHERE id = ?`).run(id);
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

    this.db.prepare(`DELETE FROM notes WHERE id = ?`).run(id);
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

  private mapFolderRow(row: any, currentUser: PublicUser): StoredSharedFolderRow {
    const isSystem = Boolean(row.is_system) || row.system_key === 'crachas';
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
      systemKey: row.system_key ?? null,
      canEdit: !isSystem && (currentUser.role === 'admin' || currentUser.id === row.user_id),
    };
  }

  public isProtectedSystemFolder(folderId: string | null | undefined): boolean {
    if (!folderId) return false;
    const row = this.db
      .prepare(`SELECT is_system, system_key FROM shared_folders WHERE id = ? LIMIT 1`)
      .get(folderId) as { is_system?: number | null; system_key?: string | null } | undefined;
    if (!row) return false;
    return Boolean(row.is_system) || row.system_key === 'crachas';
  }

  public ensureCrachasSystemFolder(): StoredSharedFolderRow | null {
    const existing = this.db
      .prepare(`SELECT * FROM shared_folders WHERE system_key = 'crachas' LIMIT 1`)
      .get() as any;
    if (existing) {
      const withAuthor = this.fetchSharedFolderWithAuthor(existing.id) || existing;
      return this.mapFolderRow(withAuthor, { id: '', role: 'admin' } as PublicUser);
    }

    const legacyRoot = this.db
      .prepare(
        `SELECT * FROM shared_folders
         WHERE parent_id IS NULL AND LOWER(name) IN ('crachás', 'crachas')
         LIMIT 1`
      )
      .get() as any;

    if (legacyRoot) {
      this.db
        .prepare(
          `UPDATE shared_folders
           SET is_system = 1, system_key = 'crachas', name = 'Crachás'
           WHERE id = ?`
        )
        .run(legacyRoot.id);
      const promoted = this.fetchSharedFolderWithAuthor(legacyRoot.id) || {
        ...legacyRoot,
        is_system: 1,
        system_key: 'crachas',
        name: 'Crachás',
      };
      return this.mapFolderRow(promoted, { id: '', role: 'admin' } as PublicUser);
    }

    const owner =
      (this.db
        .prepare(`SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1`)
        .get() as { id: string } | undefined) ||
      (this.db.prepare(`SELECT id FROM users ORDER BY created_at ASC LIMIT 1`).get() as { id: string } | undefined);

    if (!owner) {
      return null;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO shared_folders (id, name, parent_id, note, is_system, system_key, user_id, created_at, updated_at)
         VALUES (?, 'Crachás', NULL, NULL, 1, 'crachas', ?, ?, ?)`
      )
      .run(id, owner.id, now, now);

    const created = this.fetchSharedFolderWithAuthor(id);
    if (!created) return null;
    return this.mapFolderRow(created, { id: '', role: 'admin' } as PublicUser);
  }

  private mapFileRow(row: any, currentUser: PublicUser): StoredSharedFileRow {
    return {
      id: row.id,
      folderId: row.folder_id ?? null,
      name: row.name,
      originalName: row.original_name,
      storagePath: row.storage_path,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes || 0),
      userId: row.user_id,
      authorName: row.author_name || 'Desconhecido',
      authorRole: row.author_role || 'supervisor',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      note: typeof row.note === 'string' && row.note.trim() ? row.note.trim() : null,
      canEdit: currentUser.role === 'admin' || currentUser.id === row.user_id,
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
        folders: folderRows.map((r) => this.mapFolderRow(r, currentUser)),
        files: fileRows.map((r) => this.mapFileRow(r, currentUser)),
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
        currentFolder = this.mapFolderRow(row, currentUser);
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
      folders: folderRows.map((r) => this.mapFolderRow(r, currentUser)),
      files: fileRows.map((r) => this.mapFileRow(r, currentUser)),
    };
  }

  public createSharedFolder(
    currentUser: PublicUser,
    data: { name: string; parentId?: string | null; note?: string | null }
  ): StoredSharedFolderRow {
    const name = (data.name || '').trim();
    if (!name) throw new TaskError(400, 'O nome da pasta é obrigatório.');

    const note = normalizeSharedItemNote(data.note);

    const parentId = data.parentId || null;
    if (parentId) {
      const parent = this.db.prepare(`SELECT id FROM shared_folders WHERE id = ?`).get(parentId);
      if (!parent) throw new TaskError(400, 'Pasta pai não encontrada.');
      if (this.isProtectedSystemFolder(parentId)) {
        throw new TaskError(403, 'A pasta "Crachás" é exclusiva para crachás gerados e não permite criar subpastas.');
      }
    } else if (['crachás', 'crachas'].includes(name.toLowerCase())) {
      throw new TaskError(400, 'A pasta exclusiva "Crachás" já existe na raiz.');
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO shared_folders (id, name, parent_id, note, user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, name, parentId, note, currentUser.id, now, now);

    const created = this.fetchSharedFolderWithAuthor(id);
    return this.mapFolderRow(created, currentUser);
  }

  public updateSharedFolderNote(
    currentUser: PublicUser,
    folderId: string,
    rawNote: unknown
  ): StoredSharedFolderRow {
    const folder = this.db.prepare(`SELECT * FROM shared_folders WHERE id = ?`).get(folderId) as any;
    if (!folder) throw new TaskError(404, 'Pasta não encontrada.');

    if (Boolean(folder.is_system) || folder.system_key === 'crachas') {
      throw new TaskError(403, 'A pasta exclusiva "Crachás" é protegida pelo sistema e não permite editar nota.');
    }

    if (currentUser.role !== 'admin' && folder.user_id !== currentUser.id) {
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
    if (!name) throw new TaskError(400, 'O novo nome da pasta é obrigatório.');

    const folder = this.db.prepare(`SELECT * FROM shared_folders WHERE id = ?`).get(folderId) as any;
    if (!folder) throw new TaskError(404, 'Pasta não encontrada.');

    if (Boolean(folder.is_system) || folder.system_key === 'crachas') {
      throw new TaskError(403, 'A pasta exclusiva "Crachás" é protegida pelo sistema e não pode ser renomeada.');
    }

    if (currentUser.role !== 'admin' && folder.user_id !== currentUser.id) {
      throw new TaskError(403, 'Você não tem permissão para renomear esta pasta.');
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
    if (!folder) throw new TaskError(404, 'Pasta não encontrada.');

    if (Boolean(folder.is_system) || folder.system_key === 'crachas') {
      throw new TaskError(403, 'A pasta exclusiva "Crachás" é protegida pelo sistema e não pode ser excluída.');
    }

    if (currentUser.role !== 'admin' && folder.user_id !== currentUser.id) {
      throw new TaskError(403, 'Você não tem permissão para excluir esta pasta.');
    }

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
    if (folderIds.length > 0) {
      const placeholders = folderIds.map(() => '?').join(',');
      const fileRows = this.db
        .prepare(`SELECT storage_path FROM shared_files WHERE folder_id IN (${placeholders})`)
        .all(...folderIds) as { storage_path: string }[];

      for (const row of fileRows) {
        if (row.storage_path) {
          const filePath = path.join(this.uploadsDir, row.storage_path);
          try {
            if (fs.existsSync(filePath)) {
              fs.unlinkSync(filePath);
            }
          } catch {
            // Ignora erro ao excluir arquivo em disco
          }
        }
      }
    }

    this.db.prepare(`DELETE FROM shared_folders WHERE id = ?`).run(folderId);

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
    }
  ): StoredSharedFileRow {
    const note = normalizeSharedItemNote(params.note);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const folderId = params.folderId || null;

    if (folderId) {
      const parent = this.db.prepare(`SELECT id FROM shared_folders WHERE id = ?`).get(folderId);
      if (!parent) throw new TaskError(400, 'Pasta de destino não encontrada.');
      if (this.isProtectedSystemFolder(folderId)) {
        throw new TaskError(403, 'A pasta "Crachás" é exclusiva. Gere e salve novos crachás através da aba Crachás.');
      }
    }

    this.db
      .prepare(
        `INSERT INTO shared_files (id, folder_id, name, original_name, storage_path, mime_type, size_bytes, note, user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        folderId,
        params.name.trim() || params.originalName.trim(),
        params.originalName.trim(),
        params.storagePath,
        params.mimeType || 'application/octet-stream',
        params.sizeBytes,
        note,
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

    if (currentUser.role !== 'admin' && file.user_id !== currentUser.id) {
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
    if (!name) throw new Error('O novo nome do arquivo é obrigatório.');

    const file = this.db.prepare(`SELECT * FROM shared_files WHERE id = ?`).get(fileId) as any;
    if (!file) throw new Error('Arquivo não encontrado.');

    if (currentUser.role !== 'admin' && file.user_id !== currentUser.id) {
      throw new Error('Você não tem permissão para renomear este arquivo.');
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
    if (!file) throw new Error('Arquivo não encontrado.');

    if (currentUser.role !== 'admin' && file.user_id !== currentUser.id) {
      throw new Error('Você não tem permissão para excluir este arquivo.');
    }

    if (file.storage_path) {
      const filePath = path.join(this.uploadsDir, file.storage_path);
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // Ignora erro ao excluir arquivo físico
      }
    }

    this.db.prepare(`DELETE FROM shared_files WHERE id = ?`).run(fileId);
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
      throw new TaskError(403, 'Apenas o Admin pode gerar e salvar crachás.');
    }

    const baseName = String(params.name || '')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();

    if (!baseName) {
      throw new TaskError(400, 'O nome do colaborador é obrigatório para salvar o crachá.');
    }

    const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const buf = params.pngBuffer;
    const isPng =
      Buffer.isBuffer(buf) &&
      buf.length >= 8 &&
      pngMagic.every((byte, idx) => buf[idx] === byte);

    if (!isPng) {
      throw new TaskError(400, 'Formato de imagem inválido. O crachá deve ser um arquivo PNG válido.');
    }

    const folder = this.ensureCrachasSystemFolder();
    if (!folder) {
      throw new TaskError(500, 'Não foi possível localizar ou criar a pasta exclusiva "Crachás".');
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
        t.completed_at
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

    return rows
      .map((r) => this.mapAssignedTaskRow(r))
      .filter((task) => {
        if (!canViewAssignedTask(user, task)) return false;
        if (filters?.status && task.status !== filters.status) return false;
        if (filters?.assigneeId && task.assigneeId !== filters.assigneeId) return false;
        if (filters?.scope === 'mine' && task.assigneeId !== user.id) return false;
        if (filters?.scope === 'created' && task.createdById !== user.id) return false;
        return true;
      });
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
    return task;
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

    this.db
      .prepare(
        `INSERT INTO assigned_tasks (
           id, title, description, duration_minutes, status,
           created_by_id, created_by_name, created_by_role,
           assignee_id, assignee_name, assignee_role,
           created_at, updated_at, completed_at
         ) VALUES (?, ?, ?, ?, 'pendente', ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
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
        now
      );

    return this.getAssignedTaskById(id)!;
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

    if (!hasFieldEdits && !hasStatusEdit) {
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

    const nextStatus: TaskStatus = sanitized.status ?? existing.status;

    if (hasStatusEdit) {
      if (!canTransitionTaskStatus(actor, existing, nextStatus)) {
        if (actor.id === existing.assigneeId) {
          throw new TaskError(
            400,
            `Transição de estado inválida de "${TASK_STATUS_LABELS[existing.status]}" para "${TASK_STATUS_LABELS[nextStatus]}".`
          );
        }
        throw new TaskError(403, 'Você não tem permissão para alterar o estado desta tarefa.');
      }
    }

    const now = new Date().toISOString();
    const nextTitle = sanitized.title ?? existing.title;
    const nextDescription = sanitized.description ?? existing.description;
    const nextDuration = sanitized.durationMinutes ?? existing.durationMinutes;

    let nextCompletedAt: string | null = existing.completedAt;
    if (hasStatusEdit) {
      if (nextStatus === 'completo') {
        nextCompletedAt = existing.status === 'completo' ? existing.completedAt || now : now;
      } else {
        nextCompletedAt = null;
      }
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

    return this.getAssignedTaskById(id)!;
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

    this.db.prepare(`DELETE FROM assigned_tasks WHERE id = ?`).run(id);
    return true;
  }

  // ==========================================
  // Bases Digitais Geradas (/api/bases)
  // ==========================================

  private mapGeneratedBaseRow(row: any): StoredGeneratedBaseRow {
    let sourceFiles: string[] = [];
    try {
      const parsed = JSON.parse(row.source_files_json || '[]');
      if (Array.isArray(parsed)) {
        sourceFiles = parsed.map((item) => String(item));
      }
    } catch {
      sourceFiles = [];
    }

    return {
      id: row.id,
      name: row.name,
      dateStamp: row.date_stamp,
      storagePath: row.storage_path,
      sizeBytes: Number(row.size_bytes || 0),
      rowCount: Number(row.row_count || 0),
      sourceFiles,
      userId: row.user_id,
      authorName: row.author_name || 'Admin',
      createdAt: row.created_at,
    };
  }

  public listGeneratedBases(): StoredGeneratedBaseRow[] {
    const rows = this.db
      .prepare(
        `SELECT b.*, COALESCE(u.display_name, u.username, 'Admin') AS author_name
         FROM generated_bases b
         LEFT JOIN users u ON b.user_id = u.id
         ORDER BY b.created_at DESC, b.rowid DESC`
      )
      .all() as any[];

    return rows.map((r) => this.mapGeneratedBaseRow(r));
  }

  public getGeneratedBaseById(id: string): StoredGeneratedBaseRow | null {
    const row = this.db
      .prepare(
        `SELECT b.*, COALESCE(u.display_name, u.username, 'Admin') AS author_name
         FROM generated_bases b
         LEFT JOIN users u ON b.user_id = u.id
         WHERE b.id = ?`
      )
      .get(id) as any;

    if (!row) return null;
    return this.mapGeneratedBaseRow(row);
  }

  public createGeneratedBase(
    user: PublicUser,
    params: {
      id?: string;
      name: string;
      dateStamp: string;
      storagePath: string;
      sizeBytes: number;
      rowCount: number;
      sourceFiles: string[];
    }
  ): StoredGeneratedBaseRow {
    const id = params.id || crypto.randomUUID();
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO generated_bases (
           id, name, date_stamp, storage_path, size_bytes, row_count, source_files_json, user_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.name,
        params.dateStamp,
        params.storagePath,
        params.sizeBytes,
        params.rowCount,
        JSON.stringify(params.sourceFiles || []),
        user.id,
        now
      );

    return this.getGeneratedBaseById(id)!;
  }

  public deleteGeneratedBase(id: string): boolean {
    const existing = this.getGeneratedBaseById(id);
    if (!existing) return false;

    const safeFileName = path.basename(existing.storagePath);
    if (safeFileName) {
      const filePath = path.join(this.uploadsDir, safeFileName);
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // Ignora erro ao remover arquivo físico do disco
      }
    }

    this.db.prepare(`DELETE FROM generated_bases WHERE id = ?`).run(id);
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
