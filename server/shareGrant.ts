import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { extractClientIp, normalizeIpString, parseIp } from './ipFilter.ts';
import type {
  ShareLinkMode,
  SharePermissions,
  ShareResourceType,
} from '../src/types/shareLinks.ts';

export const SHARE_GRANT_TTL_ONE_TIME_MS = 5 * 60 * 1000; // 5 minutos
export const SHARE_GRANT_TTL_PASSWORD_MS = 15 * 60 * 1000; // 15 minutos

export interface ShareGrantPayload {
  v: 1;
  linkId: string;
  tokenHashPrefix: string;
  mode: ShareLinkMode;
  resourceType: ShareResourceType;
  resourceId: string;
  permissions: SharePermissions;
  clientIp: string;
  nonce: string;
  iat: number;
  exp: number;
}

function getShareGrantKey(): Buffer {
  const baseSecret =
    process.env.SHARE_GRANT_SECRET ||
    process.env.JWT_SECRET ||
    'benhermes-local-server-secret-key-2026';
  return crypto
    .createHash('sha256')
    .update(`benhermes-share-grant-v1:${baseSecret}`)
    .digest();
}

/**
 * Normaliza o IP do cliente em formato canônico (v4:<hex> / v6:<hex>),
 * garantindo equivalência entre ::ffff:127.0.0.1 e 127.0.0.1 e entre formas IPv6.
 */
export function getCanonicalClientIp(req: IncomingMessage): string {
  const raw = extractClientIp(req);
  const parsed = parseIp(raw);
  if (parsed) {
    return parsed.version === 4
      ? `v4:${parsed.value.toString(16)}`
      : `v6:${parsed.value.toString(16)}`;
  }
  return normalizeIpString(raw) || 'unknown';
}

/**
 * Retorna representação legível do IP do cliente para auditoria (removendo prefixo ::ffff:).
 */
export function getDisplayClientIp(req: IncomingMessage): string | null {
  const normalized = normalizeIpString(extractClientIp(req));
  if (!normalized) return null;
  if (normalized.startsWith('::ffff:')) {
    const stripped = normalized.slice('::ffff:'.length);
    return stripped || null;
  }
  return normalized;
}

export function generateShareToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function generateGrantNonce(): string {
  return crypto.randomBytes(16).toString('base64url');
}

export function hashShareToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function computeShareGrantExpiryMs(
  mode: ShareLinkMode,
  linkExpiresAt: string | null,
  nowMs: number = Date.now()
): number {
  const baseTtl = mode === 'one_time' ? SHARE_GRANT_TTL_ONE_TIME_MS : SHARE_GRANT_TTL_PASSWORD_MS;
  let exp = nowMs + baseTtl;
  if (linkExpiresAt) {
    const linkExpMs = Date.parse(linkExpiresAt);
    if (Number.isFinite(linkExpMs)) {
      exp = Math.min(exp, linkExpMs);
    }
  }
  return exp;
}

export function signShareGrant(payload: ShareGrantPayload): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getShareGrantKey())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifyShareGrant(token: string, nowMs: number = Date.now()): ShareGrantPayload | null {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getShareGrantKey())
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf-8')
    ) as Partial<ShareGrantPayload>;

    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.v !== 1) return null;
    if (typeof parsed.linkId !== 'string' || !parsed.linkId) return null;
    if (typeof parsed.tokenHashPrefix !== 'string' || !parsed.tokenHashPrefix) return null;
    if (parsed.mode !== 'one_time' && parsed.mode !== 'password') return null;
    if (
      parsed.resourceType !== 'note' &&
      parsed.resourceType !== 'file' &&
      parsed.resourceType !== 'folder'
    ) {
      return null;
    }
    if (typeof parsed.resourceId !== 'string' || !parsed.resourceId) return null;
    if (typeof parsed.clientIp !== 'string' || !parsed.clientIp) return null;
    if (typeof parsed.nonce !== 'string' || !parsed.nonce) return null;
    if (typeof parsed.iat !== 'number' || !Number.isFinite(parsed.iat)) return null;
    if (typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp)) return null;
    if (parsed.exp <= nowMs) return null;

    const perms = parsed.permissions;
    if (
      !perms ||
      typeof perms !== 'object' ||
      typeof perms.allowRead !== 'boolean' ||
      typeof perms.allowCopy !== 'boolean' ||
      typeof perms.allowDownload !== 'boolean'
    ) {
      return null;
    }

    return parsed as ShareGrantPayload;
  } catch {
    return null;
  }
}
