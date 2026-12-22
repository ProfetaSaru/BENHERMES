import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import {
  AUDIT_DEFAULT_PAGE_SIZE,
  AUDIT_EXPORT_MAX_ROWS,
  AUDIT_MAX_PAGE_SIZE,
  getAuditModuleLabel,
  isAuditModule,
  type AuditActionFacet,
  type AuditActorFacet,
  type AuditActorRole,
  type AuditListResponse,
  type AuditLogEntry,
  type AuditMetaResponse,
  type AuditModule,
  type AuditModuleFacet,
  type AuditOutcome,
  type AuditQueryFilters,
  type AuditSummaryStats,
} from '../src/types/audit.ts';
import type { PublicUser } from './db.ts';
import { getDisplayClientIp } from './shareGrant.ts';
import {
  classifyAuditRequest,
  resolveAuditOutcome,
  sanitizeAuditPath,
} from './auditCatalog.ts';

export const AUDIT_METADATA_MAX_DEPTH = 3;
export const AUDIT_METADATA_MAX_KEYS = 20;
export const AUDIT_METADATA_MAX_ARRAY_ITEMS = 15;
export const AUDIT_METADATA_MAX_STRING_LENGTH = 240;
export const AUDIT_METADATA_MAX_JSON_BYTES = 4096;

export const AUTOSAVE_DEDUP_WINDOW_MS = 5 * 60 * 1000; // 300.000 ms (5 minutos)
export const AUTOSAVE_DEDUP_MAX_KEYS = 2_000;

const MAX_CLIENT_IP_LENGTH = 64;
const MAX_USER_AGENT_LENGTH = 256;
const MAX_RESOURCE_TYPE_LENGTH = 64;
const MAX_RESOURCE_ID_LENGTH = 128;
const MAX_RESOURCE_LABEL_LENGTH = 180;
const MAX_SUMMARY_LENGTH = 300;
const MAX_ACTION_LENGTH = 100;

const SENSITIVE_KEY_EXACT = new Set([
  'password',
  'passwd',
  'pwd',
  'senha',
  'senhas',
  'currentpassword',
  'newpassword',
  'oldpassword',
  'passwordhash',
  'token',
  'granttoken',
  'authtoken',
  'accesstoken',
  'refreshtoken',
  'sharetoken',
  'argustoken',
  'tokenhash',
  'secret',
  'segredo',
  'apikey',
  'authorization',
  'cookie',
  'setcookie',
  'signature',
  'assinatura',
  'privatekey',
  'cofre',
  'cifrada',
  'senhacifrada',
  'hash',
  'xsharegrant',
  'xargustoken',
  'xbencallsassinatura',
  'tokensignature',
  'jwt',
  'bearer',
  'credential',
  'credencial',
]);

const SENSITIVE_KEY_SUBSTRINGS = [
  'password',
  'passwd',
  'senha',
  'token',
  'secret',
  'segredo',
  'cookie',
  'signature',
  'assinatura',
  'privatekey',
  'cofre',
  'cifrada',
  'authorization',
  'apikey',
  'sharegrant',
  'credential',
  'credencial',
];

const OMITTED_PAYLOAD_KEYS = new Set([
  'imagebase64',
  'base64',
  'csvcontent',
  'mapa',
  'reporttext',
  'content',
  'conteudo',
  'dados',
  'historico',
  'fieldvalues',
  'tasksbytemplate',
  'fieldsbytemplate',
  'pngbuffer',
  'buffer',
]);

const SENHAS_ALLOWED_REQUEST_KEYS = new Set([
  'nome',
  'login',
  'equipeCodigo',
  'equipe',
  'status',
  'funcionarioId',
  'sistema',
  'tipo',
  'campo',
]);

const VALID_ACTOR_ROLES = new Set<AuditActorRole>([
  'admin',
  'gerente',
  'supervisor',
  'operador',
  'system',
  'anonymous',
]);

export interface AuditActorSnapshot {
  id?: string | null;
  userId?: string | null;
  username?: string | null;
  displayName?: string | null;
  role?: AuditActorRole | null;
}

export interface AuditRequestContext {
  readonly startedAtMs: number;
  readonly method: string;
  readonly rawPath: string;
  readonly clientIp: string | null;
  readonly userAgent: string | null;
  actor: {
    userId: string | null;
    username: string | null;
    displayName: string | null;
    role: AuditActorRole | null;
  };
  moduleOverride: AuditModule | null;
  actionOverride: string | null;
  resourceTypeOverride: string | null;
  resourceIdOverride: string | null;
  resourceLabelOverride: string | null;
  summaryOverride: string | null;
  pathOverride: string | null;
  autosaveExisted: boolean | null;
  ipBlocked: boolean;
  metadata: Record<string, unknown>;

  setActor(actor: PublicUser | AuditActorSnapshot | null | undefined): void;
  setModule(module: AuditModule): void;
  setAction(action: string, module?: AuditModule): void;
  setResource(resource: {
    type?: string | null;
    id?: string | null;
    label?: string | null;
  }): void;
  setSummary(summary: string): void;
  mergeMetadata(extra: Record<string, unknown> | null | undefined): void;
  markAutosaveExisted(existed: boolean): void;
  markIpBlocked(blocked?: boolean): void;
  setPathOverride(path: string): void;
}

export interface AttachAuditHookOptions {
  autosaveDeduplicator?: AutosaveDeduplicator;
  now?: () => number;
  onError?: (err: unknown) => void;
}

export interface DirectAuditEventInput {
  createdAt?: string;
  actorUserId?: string | null;
  actorUsername?: string | null;
  actorDisplayName?: string | null;
  actorRole?: AuditActorRole | null;
  clientIp?: string | null;
  userAgent?: string | null;
  method: string;
  path: string;
  module: AuditModule;
  action: string;
  resourceType?: string | null;
  resourceId?: string | null;
  resourceLabel?: string | null;
  statusCode: number;
  outcome?: AuditOutcome;
  summary: string;
  metadata?: Record<string, unknown>;
  durationMs?: number;
}

export interface AuditExportListResult {
  items: AuditLogEntry[];
  totalMatching: number;
  truncated: boolean;
}

interface StoredAuditRow {
  id: number;
  created_at: string;
  actor_user_id: string | null;
  actor_username: string | null;
  actor_display_name: string | null;
  actor_role: string | null;
  client_ip: string | null;
  user_agent: string | null;
  method: string;
  path: string;
  module: string;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  resource_label: string | null;
  status_code: number;
  outcome: string;
  summary: string;
  metadata_json: string;
  duration_ms: number;
}

// ==========================================
// Schema SQLite + Triggers Append-Only
// ==========================================

export function ensureAuditSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      actor_user_id TEXT NULL,
      actor_username TEXT NULL,
      actor_display_name TEXT NULL,
      actor_role TEXT NULL,
      client_ip TEXT NULL,
      user_agent TEXT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      resource_type TEXT NULL,
      resource_id TEXT NULL,
      resource_label TEXT NULL,
      status_code INTEGER NOT NULL,
      outcome TEXT NOT NULL CHECK (outcome IN ('success', 'denied', 'error')),
      summary TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      duration_ms INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_id
      ON audit_logs(created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_module_created
      ON audit_logs(module, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_outcome_created
      ON audit_logs(outcome, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_user_id
      ON audit_logs(actor_user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_username
      ON audit_logs(actor_username COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_action
      ON audit_logs(action);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_client_ip
      ON audit_logs(client_ip);

    CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
    BEFORE UPDATE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'audit_logs é imutável (append-only): UPDATE não permitido.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
    BEFORE DELETE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'audit_logs é imutável (append-only): DELETE não permitido.');
    END;
  `);
}

// ==========================================
// Sanitização S6 de Metadados e Strings
// ==========================================

function normalizeKeyForDenylist(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isSensitiveKey(key: string): boolean {
  const norm = normalizeKeyForDenylist(key);
  if (!norm) return false;
  if (SENSITIVE_KEY_EXACT.has(norm)) return true;
  if (norm.endsWith('hash')) return true;
  for (const sub of SENSITIVE_KEY_SUBSTRINGS) {
    if (norm.includes(sub)) return true;
  }
  return false;
}

function isOmittedPayloadKey(key: string): boolean {
  const norm = normalizeKeyForDenylist(key);
  return OMITTED_PAYLOAD_KEYS.has(norm);
}

function describeOmittedValue(value: unknown): string {
  if (typeof value === 'string') {
    return `[OMITTED:${value.length} chars]`;
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return `[OMITTED:binary(${value.byteLength} bytes)]`;
  }
  if (Array.isArray(value)) {
    return `[OMITTED:array(${value.length})]`;
  }
  if (value && typeof value === 'object') {
    return '[OMITTED:object]';
  }
  return '[OMITTED]';
}

function sanitizeStringValue(raw: string): string {
  // 1. Data-URI (checar prefixo rapidamente para evitar custo em base64 de 15 MB)
  const head = raw.slice(0, 128);
  if (/^\s*data:[^;,\s]{1,80};base64,/i.test(head)) {
    return '[REDACTED:data-uri]';
  }

  // 2. Evita regex em strings gigantes antes de inspecionar prefixo relevante
  let working = raw.length > 4096 ? raw.slice(0, 4096) : raw;

  if (/data:[^;,\s]{1,80};base64,[A-Za-z0-9+/=\s]{12,}/i.test(working)) {
    working = working.replace(
      /data:[^;,\s]{1,80};base64,[A-Za-z0-9+/=\s]{12,}/gi,
      '[REDACTED:data-uri]'
    );
  }

  // 3. Bearer tokens
  working = working.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, '[REDACTED:bearer]');

  // 4. JWT (3 segmentos) e ShareGrant assinado (2 segmentos iniciando com eyJ)
  working = working.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    '[REDACTED:jwt]'
  );
  working = working.replace(
    /\beyJ[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{20,}\b/g,
    '[REDACTED:token]'
  );

  // 5. Assinaturas sha256=...
  working = working.replace(/\bsha256=[a-f0-9]{16,}\b/gi, '[REDACTED:sha256]');

  // 6. Tokens em URLs de compartilhamento ou querystring ?token=...
  working = working.replace(
    /(\/api\/share\/)(?!\[REDACTED\])([^/\s?#]+)/gi,
    '$1[REDACTED]'
  );
  working = working.replace(/([?&](?:token|grant|password|senha)=)[^&\s#]+/gi, '$1[REDACTED]');

  // 7. Truncamento seguro a 240 chars
  if (working.length > AUDIT_METADATA_MAX_STRING_LENGTH) {
    return `${working.slice(0, AUDIT_METADATA_MAX_STRING_LENGTH - 1)}…`;
  }
  if (raw.length > 4096 && working.length <= AUDIT_METADATA_MAX_STRING_LENGTH) {
    const truncated = working.slice(0, AUDIT_METADATA_MAX_STRING_LENGTH - 1);
    return `${truncated}…`;
  }
  return working;
}

function sanitizeNode(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return null;

  if (typeof value === 'string') {
    return sanitizeStringValue(value);
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'function' || typeof value === 'symbol') {
    return undefined;
  }

  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return `[OMITTED:binary(${value.byteLength} bytes)]`;
  }
  if (value instanceof ArrayBuffer) {
    return `[OMITTED:binary(${value.byteLength} bytes)]`;
  }
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (value instanceof Error) {
    return {
      name: sanitizeStringValue(value.name || 'Error'),
      message: sanitizeStringValue(value.message || ''),
    };
  }

  if (typeof value !== 'object') {
    return undefined;
  }

  if (seen.has(value)) {
    return '[CIRCULAR]';
  }

  if (depth >= AUDIT_METADATA_MAX_DEPTH) {
    return Array.isArray(value)
      ? `[TRUNCATED:array(${value.length})]`
      : '[TRUNCATED:depth]';
  }

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      const overflow = value.length > AUDIT_METADATA_MAX_ARRAY_ITEMS;
      const take = overflow
        ? AUDIT_METADATA_MAX_ARRAY_ITEMS - 1
        : value.length;
      for (let i = 0; i < take; i++) {
        const sanitizedItem = sanitizeNode(value[i], depth + 1, seen);
        out.push(sanitizedItem === undefined ? null : sanitizedItem);
      }
      if (overflow) {
        out.push(`[... +${value.length - take} itens]`);
      }
      return out;
    }

    const entries = Object.entries(value as Record<string, unknown>);
    const out: Record<string, unknown> = {};
    let written = 0;
    const hasOverflow = entries.length > AUDIT_METADATA_MAX_KEYS;
    const maxRealKeys = hasOverflow
      ? AUDIT_METADATA_MAX_KEYS - 1
      : AUDIT_METADATA_MAX_KEYS;

    for (const [rawKey, rawVal] of entries) {
      if (written >= maxRealKeys) break;
      const key = String(rawKey).slice(0, 80);
      if (!key) continue;

      if (isSensitiveKey(key)) {
        out[key] = '[REDACTED]';
        written++;
        continue;
      }
      if (isOmittedPayloadKey(key)) {
        out[key] = describeOmittedValue(rawVal);
        written++;
        continue;
      }

      const sanitizedVal = sanitizeNode(rawVal, depth + 1, seen);
      if (sanitizedVal !== undefined) {
        out[key] = sanitizedVal;
        written++;
      }
    }

    if (hasOverflow) {
      out._truncatedKeys = entries.length - written;
    }

    return out;
  } finally {
    seen.delete(value);
  }
}

function fitMetadataWithinByteLimit(obj: Record<string, unknown>): Record<string, unknown> {
  const json = JSON.stringify(obj);
  if (Buffer.byteLength(json, 'utf-8') <= AUDIT_METADATA_MAX_JSON_BYTES) {
    return obj;
  }

  // Reduz progressivamente mantendo o máximo de chaves dentro de 4096 bytes
  const keys = Object.keys(obj);
  const trimmed: Record<string, unknown> = {};
  for (const key of keys) {
    const candidate = { ...trimmed, [key]: obj[key], _truncated: true };
    if (Buffer.byteLength(JSON.stringify(candidate), 'utf-8') <= AUDIT_METADATA_MAX_JSON_BYTES) {
      trimmed[key] = obj[key];
    } else if (typeof obj[key] === 'string') {
      const shorter = `${(obj[key] as string).slice(0, 60)}…`;
      const shortCandidate = { ...trimmed, [key]: shorter, _truncated: true };
      if (
        Buffer.byteLength(JSON.stringify(shortCandidate), 'utf-8') <=
        AUDIT_METADATA_MAX_JSON_BYTES
      ) {
        trimmed[key] = shorter;
      }
    }
  }
  trimmed._truncated = true;

  if (Buffer.byteLength(JSON.stringify(trimmed), 'utf-8') <= AUDIT_METADATA_MAX_JSON_BYTES) {
    return trimmed;
  }
  return { _truncated: true };
}

/**
 * Sanitiza recursivamente metadados de auditoria segundo as regras S6:
 * - Denylist de chaves sensíveis -> "[REDACTED]"
 * - Omissão de payloads pesados -> "[OMITTED:...]"
 * - Detecção de Data-URI, JWT, Bearer, ShareGrant, sha256 em strings
 * - Limites: depth 3, 20 chaves/obj, 15 itens/array, 240 chars/string, 4096 bytes JSON final
 */
export function sanitizeAuditMetadata(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  if (Buffer.isBuffer(input) || input instanceof Uint8Array || input instanceof Date) {
    return {};
  }

  const seen = new WeakSet<object>();
  const sanitized = sanitizeNode(input, 0, seen);
  if (!sanitized || typeof sanitized !== 'object' || Array.isArray(sanitized)) {
    return {};
  }
  return fitMetadataWithinByteLimit(sanitized as Record<string, unknown>);
}

export function serializeAuditMetadata(input: unknown): string {
  const sanitized = sanitizeAuditMetadata(input);
  const serialized = JSON.stringify(sanitized);
  if (Buffer.byteLength(serialized, 'utf-8') <= AUDIT_METADATA_MAX_JSON_BYTES) {
    return serialized;
  }
  return '{"_truncated":true}';
}

/**
 * Allowlist estrita para metadados de requisição em `/api/senhas/*`:
 * garante que nenhuma senha gerada ou campo arbitrário seja copiado para auditoria.
 */
export function sanitizeSenhasRequestMetadata(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {};
  }
  const source = body as Record<string, unknown>;
  const picked: Record<string, unknown> = {};
  for (const key of SENHAS_ALLOWED_REQUEST_KEYS) {
    if (key in source && source[key] !== undefined && source[key] !== null) {
      picked[key] = source[key];
    }
  }
  if (Array.isArray(source.equipes)) {
    picked.quantidadeEquipes = source.equipes.length;
  }
  return sanitizeAuditMetadata(picked);
}

// ==========================================
// Deduplicador de Autosave (5 min, cap 2000)
// ==========================================

export class AutosaveDeduplicator {
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly entries: Map<string, number>;

  constructor(options?: { windowMs?: number; maxKeys?: number }) {
    this.windowMs =
      options?.windowMs !== undefined && Number.isFinite(options.windowMs) && options.windowMs >= 0
        ? options.windowMs
        : AUTOSAVE_DEDUP_WINDOW_MS;
    this.maxKeys =
      options?.maxKeys !== undefined && Number.isFinite(options.maxKeys) && options.maxKeys >= 1
        ? Math.floor(options.maxKeys)
        : AUTOSAVE_DEDUP_MAX_KEYS;
    this.entries = new Map<string, number>();
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  /**
   * Retorna `true` se o autosave de atualização para `(actorKey, reportId)` já foi gravado
   * dentro da janela de deduplicação (deve ser ignorado).
   * Caso contrário, registra o timestamp atual e retorna `false` (deve ser gravado).
   */
  shouldSkip(actorKey: string, reportId: string, nowMs: number = Date.now()): boolean {
    const key = `${actorKey}:${reportId}`;
    const lastRecordedAt = this.entries.get(key);
    if (lastRecordedAt !== undefined && nowMs - lastRecordedAt < this.windowMs) {
      return true;
    }

    // Atualiza ordem de inserção (LRU simples)
    if (lastRecordedAt !== undefined) {
      this.entries.delete(key);
    }
    this.entries.set(key, nowMs);

    if (this.entries.size > this.maxKeys) {
      this.prune(nowMs);
    }
    return false;
  }

  private prune(nowMs: number): void {
    // 1. Remove entradas expiradas
    for (const [k, ts] of this.entries.entries()) {
      if (nowMs - ts >= this.windowMs) {
        this.entries.delete(k);
      }
    }
    // 2. Se ainda exceder o cap, remove as mais antigas
    while (this.entries.size > this.maxKeys) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }
}

// ==========================================
// Contexto por Requisição & Hook HTTP
// ==========================================

function clampOptionalText(value: string | null | undefined, maxLen: number): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = String(value).replace(/[\r\n\0]+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function normalizeActorRole(role: unknown): AuditActorRole | null {
  if (typeof role !== 'string') return null;
  const lower = role.trim().toLowerCase() as AuditActorRole;
  return VALID_ACTOR_ROLES.has(lower) ? lower : null;
}

function extractUserAgent(req: IncomingMessage): string | null {
  const raw = req?.headers?.['user-agent'];
  const text = Array.isArray(raw) ? raw[0] : raw;
  return clampOptionalText(typeof text === 'string' ? text : null, MAX_USER_AGENT_LENGTH);
}

function extractSafeClientIp(req: IncomingMessage): string | null {
  try {
    const ip = getDisplayClientIp(req);
    return clampOptionalText(ip, MAX_CLIENT_IP_LENGTH);
  } catch {
    return null;
  }
}

export function createAuditRequestContext(
  req: IncomingMessage,
  urlObj: URL | string,
  method: string,
  nowMs: number = Date.now()
): AuditRequestContext {
  const rawPath = typeof urlObj === 'string' ? urlObj : urlObj.pathname;
  const normalizedMethod = String(method || req?.method || 'GET').toUpperCase().trim() || 'GET';

  const ctx: AuditRequestContext = {
    startedAtMs: nowMs,
    method: normalizedMethod,
    rawPath,
    clientIp: extractSafeClientIp(req),
    userAgent: extractUserAgent(req),
    actor: {
      userId: null,
      username: null,
      displayName: null,
      role: null,
    },
    moduleOverride: null,
    actionOverride: null,
    resourceTypeOverride: null,
    resourceIdOverride: null,
    resourceLabelOverride: null,
    summaryOverride: null,
    pathOverride: null,
    autosaveExisted: null,
    ipBlocked: false,
    metadata: {},

    setActor(actor) {
      if (!actor) {
        ctx.actor = { userId: null, username: null, displayName: null, role: 'anonymous' };
        return;
      }
      const snap = actor as AuditActorSnapshot;
      const userId = clampOptionalText(snap.userId ?? snap.id ?? null, 128);
      const username = clampOptionalText(snap.username ?? null, 128);
      const displayName = clampOptionalText(snap.displayName ?? null, 180);
      const role = normalizeActorRole(snap.role) ?? (userId ? null : 'anonymous');
      ctx.actor = { userId, username, displayName, role };
    },

    setModule(module) {
      if (isAuditModule(module)) {
        ctx.moduleOverride = module;
      }
    },

    setAction(action, module) {
      const cleaned = clampOptionalText(action, MAX_ACTION_LENGTH);
      if (cleaned) {
        ctx.actionOverride = cleaned;
      }
      if (module && isAuditModule(module)) {
        ctx.moduleOverride = module;
      }
    },

    setResource(resource) {
      if (resource.type !== undefined) {
        ctx.resourceTypeOverride = clampOptionalText(resource.type, MAX_RESOURCE_TYPE_LENGTH);
      }
      if (resource.id !== undefined) {
        ctx.resourceIdOverride = clampOptionalText(resource.id, MAX_RESOURCE_ID_LENGTH);
      }
      if (resource.label !== undefined) {
        ctx.resourceLabelOverride = clampOptionalText(resource.label, MAX_RESOURCE_LABEL_LENGTH);
      }
    },

    setSummary(summary) {
      const cleaned = clampOptionalText(summary, MAX_SUMMARY_LENGTH);
      if (cleaned) {
        ctx.summaryOverride = cleaned;
      }
    },

    mergeMetadata(extra) {
      if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return;
      ctx.metadata = { ...ctx.metadata, ...extra };
    },

    markAutosaveExisted(existed) {
      ctx.autosaveExisted = Boolean(existed);
    },

    markIpBlocked(blocked = true) {
      ctx.ipBlocked = Boolean(blocked);
    },

    setPathOverride(overridePath) {
      ctx.pathOverride = sanitizeAuditPath(overridePath);
    },
  };

  return ctx;
}

function insertAuditRow(
  db: DatabaseSync,
  record: {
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
    metadataJson: string;
    durationMs: number;
  }
): number {
  const result = db
    .prepare(
      `INSERT INTO audit_logs (
        created_at,
        actor_user_id,
        actor_username,
        actor_display_name,
        actor_role,
        client_ip,
        user_agent,
        method,
        path,
        module,
        action,
        resource_type,
        resource_id,
        resource_label,
        status_code,
        outcome,
        summary,
        metadata_json,
        duration_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      record.createdAt,
      record.actorUserId,
      record.actorUsername,
      record.actorDisplayName,
      record.actorRole,
      record.clientIp,
      record.userAgent,
      record.method,
      record.path,
      record.module,
      record.action,
      record.resourceType,
      record.resourceId,
      record.resourceLabel,
      record.statusCode,
      record.outcome,
      record.summary,
      record.metadataJson,
      record.durationMs
    );

  return Number(result.lastInsertRowid);
}

/**
 * Intercepta `res.writeHead` e `res.end` (executando `finalize()` ANTES de delegar ao `origEnd`)
 * e anexa fallback `res.once('finish'|'close')` quando disponível.
 * Compatível com `stream.pipe(res)` e mocks simplificados de testes; 100% fail-safe.
 */
export function attachAuditHook(
  db: DatabaseSync,
  _req: IncomingMessage,
  res: ServerResponse,
  ctx: AuditRequestContext,
  options?: AttachAuditHookOptions
): void {
  let finalized = false;
  let capturedStatusCode: number | null = null;
  const nowFn = options?.now ?? Date.now;

  const finalize = (): void => {
    if (finalized) return;
    finalized = true;

    try {
      const statusCode =
        capturedStatusCode ??
        (typeof res.statusCode === 'number' && Number.isFinite(res.statusCode) && res.statusCode > 0
          ? Math.trunc(res.statusCode)
          : 200);
      const cleanPath = sanitizeAuditPath(ctx.pathOverride ?? ctx.rawPath);

      const classification = classifyAuditRequest({
        method: ctx.method,
        path: cleanPath,
        statusCode,
        ipBlocked: ctx.ipBlocked,
        autosaveExisted: ctx.autosaveExisted,
        moduleOverride: ctx.moduleOverride,
        actionOverride: ctx.actionOverride,
        resourceTypeOverride: ctx.resourceTypeOverride,
        resourceIdOverride: ctx.resourceIdOverride,
        resourceLabelOverride: ctx.resourceLabelOverride,
        summaryOverride: ctx.summaryOverride,
      });

      if (!classification.shouldRecord) {
        return;
      }

      const endMs = nowFn();

      // Deduplicação de autosave de atualização 2xx em janela de 5 min
      if (
        cleanPath === '/api/reports/autosave' &&
        ctx.method === 'POST' &&
        classification.action === 'reports.autosave_update' &&
        statusCode >= 200 &&
        statusCode < 300 &&
        options?.autosaveDeduplicator
      ) {
        const actorKey =
          ctx.actor.userId || ctx.actor.username || ctx.clientIp || 'anonymous';
        const metaReportId =
          typeof ctx.metadata.reportId === 'string' && ctx.metadata.reportId.trim()
            ? ctx.metadata.reportId.trim()
            : typeof ctx.metadata.id === 'string' && ctx.metadata.id.trim()
              ? ctx.metadata.id.trim()
              : 'unknown';
        const reportKey = classification.resourceId || metaReportId;
        if (options.autosaveDeduplicator.shouldSkip(actorKey, reportKey, endMs)) {
          return;
        }
      }

      const durationMs = Math.max(0, Math.round(endMs - ctx.startedAtMs));
      const actorRole: AuditActorRole | null =
        ctx.actor.role ?? (ctx.actor.userId ? null : 'anonymous');
      const metadataJson = serializeAuditMetadata(ctx.metadata);

      insertAuditRow(db, {
        createdAt: new Date(endMs).toISOString(),
        actorUserId: ctx.actor.userId,
        actorUsername: ctx.actor.username,
        actorDisplayName: ctx.actor.displayName,
        actorRole,
        clientIp: ctx.clientIp,
        userAgent: ctx.userAgent,
        method: ctx.method,
        path: cleanPath,
        module: classification.module,
        action: clampOptionalText(classification.action, MAX_ACTION_LENGTH) || 'sistema.unknown',
        resourceType: clampOptionalText(classification.resourceType, MAX_RESOURCE_TYPE_LENGTH),
        resourceId: clampOptionalText(classification.resourceId, MAX_RESOURCE_ID_LENGTH),
        resourceLabel: clampOptionalText(classification.resourceLabel, MAX_RESOURCE_LABEL_LENGTH),
        statusCode,
        outcome: classification.outcome,
        summary: clampOptionalText(classification.summary, MAX_SUMMARY_LENGTH) || `${ctx.method} ${cleanPath}`,
        metadataJson,
        durationMs,
      });
    } catch (err) {
      console.error('[BENHERMES][AUDIT] Falha ao gravar log de auditoria:', err);
      options?.onError?.(err);
    }
  };

  if (typeof (res as any).writeHead === 'function') {
    const origWriteHead = (res as any).writeHead;
    (res as any).writeHead = function patchedWriteHead(statusCode: number, ...rest: unknown[]) {
      if (typeof statusCode === 'number' && Number.isFinite(statusCode)) {
        capturedStatusCode = Math.trunc(statusCode);
      }
      return origWriteHead.apply(this, [statusCode, ...rest]);
    };
  }

  if (typeof (res as any).end === 'function') {
    const origEnd = (res as any).end;
    (res as any).end = function patchedEnd(...args: unknown[]) {
      finalize();
      return origEnd.apply(this, args);
    };
  }

  if (typeof (res as any).once === 'function') {
    (res as any).once('finish', finalize);
    (res as any).once('close', finalize);
  }
}

/**
 * Grava diretamente um evento de auditoria (uso em bloqueio de IP em `server/index.ts` e testes).
 * Fail-safe: captura erros e retorna `null` em vez de derrubar a requisição.
 */
export function recordDirectAuditEvent(
  db: DatabaseSync,
  input: DirectAuditEventInput
): AuditLogEntry | null {
  try {
    const createdAt = input.createdAt
      ? new Date(input.createdAt).toISOString()
      : new Date().toISOString();
    const method = String(input.method || 'GET').toUpperCase().trim() || 'GET';
    const cleanPath = sanitizeAuditPath(input.path);
    const statusCode = Number.isFinite(input.statusCode) ? Math.trunc(input.statusCode) : 0;
    const outcome = input.outcome ?? resolveAuditOutcome(statusCode);
    const module: AuditModule = isAuditModule(input.module) ? input.module : 'sistema';
    const action = clampOptionalText(input.action, MAX_ACTION_LENGTH) || `${module}.event`;
    const actorUserId = clampOptionalText(input.actorUserId ?? null, 128);
    const actorUsername = clampOptionalText(input.actorUsername ?? null, 128);
    const actorDisplayName = clampOptionalText(input.actorDisplayName ?? null, 180);
    const actorRole = normalizeActorRole(input.actorRole) ?? (actorUserId ? null : 'anonymous');
    const clientIp = clampOptionalText(input.clientIp ?? null, MAX_CLIENT_IP_LENGTH);
    const userAgent = clampOptionalText(input.userAgent ?? null, MAX_USER_AGENT_LENGTH);
    const resourceType = clampOptionalText(input.resourceType ?? null, MAX_RESOURCE_TYPE_LENGTH);
    const resourceId = clampOptionalText(input.resourceId ?? null, MAX_RESOURCE_ID_LENGTH);
    const resourceLabel = clampOptionalText(input.resourceLabel ?? null, MAX_RESOURCE_LABEL_LENGTH);
    const summary =
      clampOptionalText(input.summary, MAX_SUMMARY_LENGTH) || `${method} ${cleanPath}`;
    const sanitizedMetadata = sanitizeAuditMetadata(input.metadata ?? {});
    const metadataJson = serializeAuditMetadata(sanitizedMetadata);
    const durationMs =
      input.durationMs !== undefined && Number.isFinite(input.durationMs)
        ? Math.max(0, Math.round(input.durationMs))
        : 0;

    const id = insertAuditRow(db, {
      createdAt,
      actorUserId,
      actorUsername,
      actorDisplayName,
      actorRole,
      clientIp,
      userAgent,
      method,
      path: cleanPath,
      module,
      action,
      resourceType,
      resourceId,
      resourceLabel,
      statusCode,
      outcome,
      summary,
      metadataJson,
      durationMs,
    });

    return {
      id,
      createdAt,
      actorUserId,
      actorUsername,
      actorDisplayName,
      actorRole,
      clientIp,
      userAgent,
      method,
      path: cleanPath,
      module,
      action,
      resourceType,
      resourceId,
      resourceLabel,
      statusCode,
      outcome,
      summary,
      metadata: sanitizedMetadata,
      durationMs,
    };
  } catch (err) {
    console.error('[BENHERMES][AUDIT] Falha em recordDirectAuditEvent:', err);
    return null;
  }
}

// ==========================================
// Consulta, Filtros, Estatísticas e Metadados
// ==========================================

export function escapeSqlLikePattern(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function normalizeDateBound(raw: string | undefined, bound: 'from' | 'to'): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const suffix = bound === 'from' ? 'T00:00:00.000Z' : 'T23:59:59.999Z';
    const d = new Date(`${trimmed}${suffix}`);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }

  const parsed = new Date(trimmed);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function buildAuditWhereClause(filters: AuditQueryFilters): {
  whereSql: string;
  params: Array<string | number>;
} {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  const moduleVal = typeof filters.module === 'string' ? filters.module.trim() : '';
  if (moduleVal) {
    conditions.push('module = ?');
    params.push(moduleVal);
  }

  const actionVal = typeof filters.action === 'string' ? filters.action.trim() : '';
  if (actionVal) {
    conditions.push('action = ?');
    params.push(actionVal);
  }

  const outcomeVal = typeof filters.outcome === 'string' ? filters.outcome.trim() : '';
  if (outcomeVal) {
    conditions.push('outcome = ?');
    params.push(outcomeVal);
  }

  const methodVal = typeof filters.method === 'string' ? filters.method.trim().toUpperCase() : '';
  if (methodVal) {
    conditions.push('UPPER(method) = ?');
    params.push(methodVal);
  }

  const actorVal = typeof filters.actor === 'string' ? filters.actor.trim() : '';
  if (actorVal) {
    const lowerActor = actorVal.toLowerCase();
    if (lowerActor === 'anonymous' || lowerActor === '__anonymous__') {
      conditions.push(
        `(actor_user_id IS NULL AND (actor_username IS NULL OR actor_username = '') AND (actor_role IS NULL OR actor_role = 'anonymous'))`
      );
    } else if (lowerActor === 'system' || lowerActor === '__system__') {
      conditions.push(`actor_role = 'system'`);
    } else {
      conditions.push(
        `(actor_user_id = ? OR LOWER(COALESCE(actor_username, '')) = LOWER(?))`
      );
      params.push(actorVal, actorVal);
    }
  }

  const ipVal = typeof filters.ip === 'string' ? filters.ip.trim() : '';
  if (ipVal) {
    conditions.push(`LOWER(COALESCE(client_ip, '')) LIKE ? ESCAPE '\\'`);
    params.push(`%${escapeSqlLikePattern(ipVal.toLowerCase())}%`);
  }

  const fromIso = normalizeDateBound(filters.from, 'from');
  if (fromIso) {
    conditions.push('created_at >= ?');
    params.push(fromIso);
  }

  const toIso = normalizeDateBound(filters.to, 'to');
  if (toIso) {
    conditions.push('created_at <= ?');
    params.push(toIso);
  }

  const searchVal = typeof filters.search === 'string' ? filters.search.trim() : '';
  if (searchVal) {
    const pattern = `%${escapeSqlLikePattern(searchVal.toLowerCase())}%`;
    conditions.push(
      `(LOWER(summary) LIKE ? ESCAPE '\\'
        OR LOWER(COALESCE(actor_display_name, '')) LIKE ? ESCAPE '\\'
        OR LOWER(COALESCE(actor_username, '')) LIKE ? ESCAPE '\\'
        OR LOWER(path) LIKE ? ESCAPE '\\'
        OR LOWER(action) LIKE ? ESCAPE '\\'
        OR LOWER(COALESCE(resource_label, '')) LIKE ? ESCAPE '\\'
        OR LOWER(COALESCE(resource_id, '')) LIKE ? ESCAPE '\\'
        OR LOWER(COALESCE(client_ip, '')) LIKE ? ESCAPE '\\'
        OR LOWER(metadata_json) LIKE ? ESCAPE '\\')`
    );
    for (let i = 0; i < 9; i++) {
      params.push(pattern);
    }
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereSql, params };
}

function mapStoredRowToEntry(row: StoredAuditRow): AuditLogEntry {
  let metadata: Record<string, unknown> = {};
  if (typeof row.metadata_json === 'string' && row.metadata_json.trim()) {
    try {
      const parsed = JSON.parse(row.metadata_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        metadata = parsed as Record<string, unknown>;
      }
    } catch {
      metadata = {};
    }
  }

  const module: AuditModule = isAuditModule(row.module) ? row.module : 'sistema';
  const outcome: AuditOutcome =
    row.outcome === 'success' || row.outcome === 'denied' || row.outcome === 'error'
      ? row.outcome
      : 'error';
  const actorRole = normalizeActorRole(row.actor_role);

  return {
    id: Number(row.id),
    createdAt: String(row.created_at),
    actorUserId: row.actor_user_id ?? null,
    actorUsername: row.actor_username ?? null,
    actorDisplayName: row.actor_display_name ?? null,
    actorRole,
    clientIp: row.client_ip ?? null,
    userAgent: row.user_agent ?? null,
    method: String(row.method),
    path: String(row.path),
    module,
    action: String(row.action),
    resourceType: row.resource_type ?? null,
    resourceId: row.resource_id ?? null,
    resourceLabel: row.resource_label ?? null,
    statusCode: Number(row.status_code),
    outcome,
    summary: String(row.summary),
    metadata,
    durationMs: Number(row.duration_ms ?? 0),
  };
}

export function queryAuditLogs(
  db: DatabaseSync,
  filters: AuditQueryFilters = {},
  nowMs: number = Date.now()
): AuditListResponse {
  const rawPage = Number(filters.page);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const rawPageSize = Number(filters.pageSize);
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(AUDIT_MAX_PAGE_SIZE, Math.floor(rawPageSize))
      : AUDIT_DEFAULT_PAGE_SIZE;

  const { whereSql, params } = buildAuditWhereClause(filters);
  const last24hIso = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();

  const statsRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total_filtered,
         SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) AS success_count,
         SUM(CASE WHEN outcome = 'denied' THEN 1 ELSE 0 END) AS denied_count,
         SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END) AS error_count,
         COUNT(DISTINCT COALESCE(
           NULLIF(actor_user_id, ''),
           NULLIF(LOWER(actor_username), ''),
           CASE WHEN actor_role = 'system' THEN '__system__' ELSE '__anonymous__' END
         )) AS unique_actors,
         SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS last_24h_count
       FROM audit_logs
       ${whereSql}`
    )
    .get(last24hIso, ...params) as Record<string, unknown> | undefined;

  const total = Number(statsRow?.total_filtered ?? 0);
  const stats: AuditSummaryStats = {
    totalFiltered: total,
    successCount: Number(statsRow?.success_count ?? 0),
    deniedCount: Number(statsRow?.denied_count ?? 0),
    errorCount: Number(statsRow?.error_count ?? 0),
    uniqueActors: Number(statsRow?.unique_actors ?? 0),
    last24hCount: Number(statsRow?.last_24h_count ?? 0),
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const offset = (page - 1) * pageSize;

  const rows = db
    .prepare(
      `SELECT
         id, created_at, actor_user_id, actor_username, actor_display_name, actor_role,
         client_ip, user_agent, method, path, module, action,
         resource_type, resource_id, resource_label,
         status_code, outcome, summary, metadata_json, duration_ms
       FROM audit_logs
       ${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset) as unknown as StoredAuditRow[];

  return {
    items: rows.map(mapStoredRowToEntry),
    total,
    page,
    pageSize,
    totalPages,
    stats,
  };
}

export function listAuditLogsForExport(
  db: DatabaseSync,
  filters: AuditQueryFilters = {},
  limit: number = AUDIT_EXPORT_MAX_ROWS
): AuditExportListResult {
  const numericLimit = Number(limit);
  const safeLimit = Number.isFinite(numericLimit)
    ? Math.min(AUDIT_EXPORT_MAX_ROWS, Math.max(1, Math.floor(numericLimit)))
    : AUDIT_EXPORT_MAX_ROWS;

  const { whereSql, params } = buildAuditWhereClause(filters);

  const countRow = db
    .prepare(`SELECT COUNT(*) AS total FROM audit_logs ${whereSql}`)
    .get(...params) as { total?: number } | undefined;
  const totalMatching = Number(countRow?.total ?? 0);

  const rows = db
    .prepare(
      `SELECT
         id, created_at, actor_user_id, actor_username, actor_display_name, actor_role,
         client_ip, user_agent, method, path, module, action,
         resource_type, resource_id, resource_label,
         status_code, outcome, summary, metadata_json, duration_ms
       FROM audit_logs
       ${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`
    )
    .all(...params, safeLimit) as unknown as StoredAuditRow[];

  const items = rows.map(mapStoredRowToEntry);
  return {
    items,
    totalMatching,
    truncated: totalMatching > items.length,
  };
}

export function getAuditMeta(db: DatabaseSync): AuditMetaResponse {
  const totalsRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total_events,
         MIN(created_at) AS oldest_event_at,
         MAX(created_at) AS newest_event_at
       FROM audit_logs`
    )
    .get() as
    | { total_events?: number; oldest_event_at?: string | null; newest_event_at?: string | null }
    | undefined;

  const moduleRows = db
    .prepare(
      `SELECT module, COUNT(*) AS count
       FROM audit_logs
       GROUP BY module
       ORDER BY count DESC, module ASC`
    )
    .all() as Array<{ module: string; count: number }>;

  const modules: AuditModuleFacet[] = moduleRows.map((row) => {
    const mod: AuditModule = isAuditModule(row.module) ? row.module : 'sistema';
    return {
      module: mod,
      label: getAuditModuleLabel(mod),
      count: Number(row.count),
    };
  });

  const actionRows = db
    .prepare(
      `SELECT action, module, COUNT(*) AS count
       FROM audit_logs
       GROUP BY action, module
       ORDER BY count DESC, action ASC
       LIMIT 200`
    )
    .all() as Array<{ action: string; module: string; count: number }>;

  const actions: AuditActionFacet[] = actionRows.map((row) => ({
    action: String(row.action),
    module: isAuditModule(row.module) ? row.module : 'sistema',
    count: Number(row.count),
  }));

  const actorRows = db
    .prepare(
      `SELECT
         COALESCE(
           NULLIF(actor_user_id, ''),
           NULLIF(LOWER(actor_username), ''),
           CASE WHEN actor_role = 'system' THEN 'system' ELSE 'anonymous' END
         ) AS actor_key,
         MAX(actor_user_id) AS user_id,
         MAX(actor_username) AS username,
         MAX(actor_display_name) AS display_name,
         MAX(actor_role) AS role,
         COUNT(*) AS count
       FROM audit_logs
       GROUP BY actor_key
       ORDER BY count DESC, display_name ASC, actor_key ASC
       LIMIT 300`
    )
    .all() as Array<{
    actor_key: string;
    user_id: string | null;
    username: string | null;
    display_name: string | null;
    role: string | null;
    count: number;
  }>;

  const actors: AuditActorFacet[] = actorRows.map((row) => {
    const role = normalizeActorRole(row.role);
    const displayName =
      row.display_name ||
      row.username ||
      (role === 'system' ? 'Sistema' : 'Anônimo');
    return {
      actorKey: String(row.actor_key),
      userId: row.user_id ?? null,
      username: row.username ?? null,
      displayName,
      role,
      count: Number(row.count),
    };
  });

  return {
    modules,
    actions,
    actors,
    totalEvents: Number(totalsRow?.total_events ?? 0),
    oldestEventAt: totalsRow?.oldest_event_at ?? null,
    newestEventAt: totalsRow?.newest_event_at ?? null,
  };
}
