import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';

/**
 * Magic envelope header prepended to every quarantined file stored at rest.
 * Exactly 25 bytes: invalidates PE/MZ, ELF, shebang (#!), and shell scripts on disk
 * across both Linux containers and Windows NTFS host mounts.
 */
export const QUARANTINE_ENVELOPE_HEADER = Buffer.from('BENHERMES_QUARANTINE_V1\0\n', 'ascii');

/**
 * Maximum raw payload size allowed for safe plain-text inspection of quarantined files (512 KB).
 */
export const MAX_QUARANTINE_TEXT_PREVIEW_BYTES = 512 * 1024;

/**
 * Content-Security-Policy header enforced when inspecting quarantined text/script files.
 */
export const QUARANTINE_VIEW_CSP = "default-src 'none'; sandbox";

/**
 * Dangerous executable and script extensions strictly blocked outside Quarantine Folders
 * (enforced on both upload and file rename).
 */
export const BLOCKED_FILE_EXTENSIONS = new Set<string>([
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.vbs',
  '.vbe',
  '.msi',
  '.ps1',
  '.psm1',
  '.psd1',
  '.ps1xml',
  '.scr',
  '.com',
  '.pif',
  '.reg',
  '.dll',
  '.jar',
  '.hta',
  '.cpl',
  '.jse',
  '.wsf',
  '.wsh',
  '.msc',
  '.lnk',
]);

/**
 * Allowlist of text/script extensions eligible for read-only plain-text inspection inside quarantine.
 * Even when listed here, content is rejected with HTTP 415 if it exceeds 512 KB or contains any NUL byte (0x00).
 */
export const TEXT_INSPECTABLE_EXTENSIONS = new Set<string>([
  '.bat',
  '.cmd',
  '.ps1',
  '.psm1',
  '.psd1',
  '.ps1xml',
  '.sh',
  '.bash',
  '.zsh',
  '.vbs',
  '.vbe',
  '.reg',
  '.hta',
  '.js',
  '.jse',
  '.mjs',
  '.cjs',
  '.wsf',
  '.wsh',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.sql',
  '.json',
  '.xml',
  '.xhtml',
  '.html',
  '.htm',
  '.svg',
  '.css',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.ini',
  '.cfg',
  '.conf',
  '.env',
  '.yml',
  '.yaml',
  '.log',
  '.inf',
  '.properties',
  '.toml',
]);

export class QuarantineError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'QuarantineError';
    this.status = status;
    this.code = code;
  }
}

function extractCandidateExtensions(filename: string): { extBeforeColon: string; extFull: string } {
  const cleaned = String(filename || '')
    .replace(/[\x00-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .trim();

  if (!cleaned) return { extBeforeColon: '', extFull: '' };

  // Extract basename cross-platform across both '/' and '\' (guards POSIX runtimes against trailing '\')
  const segments = cleaned.split(/[/\\]+/).filter(Boolean);
  const base = (segments.pop() || '').replace(/[\s.]+$/g, '');
  if (!base) return { extBeforeColon: '', extFull: '' };

  const extractCleanExt = (segment: string): string => {
    const trimmed = segment.replace(/[\s.]+$/g, '');
    if (!trimmed) return '';
    const dotIdx = trimmed.lastIndexOf('.');
    if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return '';
    return trimmed.slice(dotIdx).toLowerCase().replace(/[\s.]+$/g, '');
  };

  const colonIdx = base.indexOf(':');
  const extBeforeColon = colonIdx >= 0 ? extractCleanExt(base.slice(0, colonIdx)) : '';

  let extFull = '';
  const rawExt = extractCleanExt(base);
  if (rawExt) {
    const rawColonIdx = rawExt.indexOf(':');
    extFull = (rawColonIdx >= 0 ? rawExt.slice(0, rawColonIdx) : rawExt).replace(/[\s.]+$/g, '');
    if (extFull === '.') extFull = '';
  }

  return { extBeforeColon, extFull };
}

/**
 * Normalizes a filename before extracting its lowercase extension:
 * - removes ASCII control characters (0x00-0x1F, 0x7F) and invisible Unicode format/BiDi chars,
 * - extracts basename cross-platform across '/' and '\' (blocks POSIX trailing '\' bypasses),
 * - strips trailing whitespace and trailing dots (blocks Windows bypasses like "evil.bat " or "script.ps1."),
 * - handles NTFS Alternate Data Stream suffixes including dotted streams (e.g., "evil.bat.::$DATA", "evil.ps1:stream.txt").
 */
export function normalizeFilenameExtension(filename: string): string {
  const { extBeforeColon, extFull } = extractCandidateExtensions(filename);
  return extBeforeColon || extFull;
}

/**
 * Returns true if the filename resolves to a dangerous/executable extension that must be blocked outside quarantine.
 * Checks both pre-colon (ADS target) and full extension so hybrid names like "notes.txt 12:30.bat" or
 * "payload.ps1:stream.txt" are both blocked.
 */
export function isBlockedFileExtension(filename: string): boolean {
  const { extBeforeColon, extFull } = extractCandidateExtensions(filename);
  return Boolean(
    (extBeforeColon && BLOCKED_FILE_EXTENSIONS.has(extBeforeColon)) ||
      (extFull && BLOCKED_FILE_EXTENSIONS.has(extFull))
  );
}

/**
 * Returns true if a quarantined file may be safely inspected as plain text (allowlisted extension and <= 512 KB).
 */
export function canInspectQuarantinedFile(filename: string, sizeBytes: number): boolean {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0 || sizeBytes > MAX_QUARANTINE_TEXT_PREVIEW_BYTES) {
    return false;
  }
  const ext = normalizeFilenameExtension(filename);
  return Boolean(ext && TEXT_INSPECTABLE_EXTENSIONS.has(ext));
}

function safeUnlinkQuiet(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // best-effort cleanup
  }
}

/**
 * Streams an incoming HTTP request body into an isolated quarantine file in O(1) memory:
 * - opens targetPath with mode 0o600,
 * - prepends QUARANTINE_ENVELOPE_HEADER (25 bytes),
 * - hashes the raw payload with SHA-256 simultaneously,
 * - applies best-effort chmodSync(0o600),
 * - deletes partial file on error, maxBytes overflow, or 0-byte payload.
 */
export function streamUploadToQuarantineFile(
  req: IncomingMessage,
  targetPath: string,
  maxBytes?: number
): Promise<{ size: number; sha256: string }> {
  return new Promise((resolve, reject) => {
    let bytesWritten = 0;
    let settled = false;
    let reqEnded = false;

    const hash = crypto.createHash('sha256');
    const writeStream = fs.createWriteStream(targetPath, { mode: 0o600 });

    const failAndCleanup = (err: Error) => {
      if (settled) return;
      settled = true;
      if (typeof req.destroy === 'function') {
        try {
          req.destroy();
        } catch {
          // ignore
        }
      }
      writeStream.once('close', () => {
        safeUnlinkQuiet(targetPath);
      });
      writeStream.destroy();
      safeUnlinkQuiet(targetPath);
      reject(err);
    };

    writeStream.on('error', (err) => {
      failAndCleanup(err instanceof Error ? err : new Error(String(err)));
    });

    // Write inert quarantine envelope header before any payload bytes
    writeStream.write(QUARANTINE_ENVELOPE_HEADER);

    req.on('error', (err) => {
      failAndCleanup(err instanceof Error ? err : new Error(String(err)));
    });

    req.on('aborted', () => {
      if (!reqEnded) {
        failAndCleanup(new QuarantineError(400, 'Upload interrompido antes da conclusão.'));
      }
    });

    req.on('close', () => {
      if (!reqEnded && !settled) {
        failAndCleanup(new QuarantineError(400, 'Upload interrompido antes da conclusão.'));
      }
    });

    req.on('end', () => {
      if (settled) return;
      reqEnded = true;
      writeStream.once('close', () => {
        if (settled) return;
        settled = true;
        const sha256 = hash.digest('hex');
        if (bytesWritten === 0) {
          safeUnlinkQuiet(targetPath);
          resolve({ size: 0, sha256 });
          return;
        }
        try {
          fs.chmodSync(targetPath, 0o600);
        } catch {
          // best-effort on Windows/NTFS
        }
        resolve({ size: bytesWritten, sha256 });
      });
      writeStream.end();
    });

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytesWritten += buf.length;
      if (maxBytes !== undefined && bytesWritten > maxBytes) {
        failAndCleanup(new QuarantineError(413, 'Tamanho do arquivo excede o limite permitido.'));
        return;
      }
      hash.update(buf);
      const canContinue = writeStream.write(buf);
      if (!canContinue && typeof req.pause === 'function') {
        req.pause();
        writeStream.once('drain', () => {
          if (!settled && typeof req.resume === 'function') {
            req.resume();
          }
        });
      }
    });
  });
}

/**
 * Helper to atomically write a Buffer into a quarantine file with envelope + SHA-256 + mode 0o600.
 */
export function writeBufferToQuarantineFile(
  targetPath: string,
  payload: Buffer
): { size: number; sha256: string } {
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
  const fd = fs.openSync(targetPath, 'w', 0o600);
  try {
    fs.writeSync(fd, QUARANTINE_ENVELOPE_HEADER);
    if (payload.length > 0) {
      fs.writeSync(fd, payload);
    }
  } catch (err) {
    try {
      fs.closeSync(fd);
    } catch {
      // ignore
    }
    safeUnlinkQuiet(targetPath);
    throw err;
  }
  fs.closeSync(fd);
  try {
    fs.chmodSync(targetPath, 0o600);
  } catch {
    // best-effort on Windows/NTFS
  }
  return { size: payload.length, sha256 };
}

/**
 * Strictly resolves a quarantined storagePath inside quarantineDir using basename checks and fs.realpathSync containment.
 */
export function resolveSafeQuarantineFilePath(quarantineDir: string, storagePath: string): string {
  if (typeof storagePath !== 'string') {
    throw new QuarantineError(403, 'Caminho de arquivo em quarentena inválido.');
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
    trimmed.includes('..') ||
    path.basename(trimmed) !== trimmed
  ) {
    throw new QuarantineError(403, 'Caminho de arquivo em quarentena inválido ou não permitido.');
  }

  let realQuarantineDir: string;
  try {
    realQuarantineDir = fs.realpathSync(quarantineDir);
  } catch {
    throw new QuarantineError(404, 'Diretório de quarentena não encontrado no servidor.');
  }

  const candidatePath = path.resolve(realQuarantineDir, trimmed);
  const lexicalRel = path.relative(realQuarantineDir, candidatePath);
  if (!lexicalRel || lexicalRel.startsWith('..') || path.isAbsolute(lexicalRel)) {
    throw new QuarantineError(403, 'Acesso negado ao caminho de quarentena solicitado.');
  }

  if (!fs.existsSync(candidatePath)) {
    throw new QuarantineError(404, 'Arquivo físico em quarentena não encontrado no servidor.');
  }

  let realFilePath: string;
  try {
    realFilePath = fs.realpathSync(candidatePath);
  } catch {
    throw new QuarantineError(404, 'Arquivo físico em quarentena não encontrado no servidor.');
  }

  const realRel = path.relative(realQuarantineDir, realFilePath);
  if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
    throw new QuarantineError(403, 'Acesso negado: caminho fora do diretório de quarentena.');
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(realFilePath);
  } catch {
    throw new QuarantineError(404, 'Arquivo físico em quarentena não encontrado no servidor.');
  }

  if (!stat.isFile()) {
    throw new QuarantineError(403, 'O caminho solicitado não é um arquivo válido.');
  }

  return realFilePath;
}

/**
 * Synchronously validates the exact QUARANTINE_ENVELOPE_HEADER at offset 0 of a quarantined file.
 * Returns the raw payload byte length (fileSize - HEADER.length).
 */
export function validateQuarantineEnvelope(filePath: string): { payloadSize: number } {
  let fd: number;
  try {
    fd = fs.openSync(filePath, 'r');
  } catch {
    throw new QuarantineError(404, 'Arquivo físico em quarentena não encontrado no servidor.');
  }

  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size < QUARANTINE_ENVELOPE_HEADER.length) {
      throw new QuarantineError(
        500,
        'Arquivo em quarentena corrompido ou sem envelope de isolamento válido.',
        'invalid_quarantine_envelope'
      );
    }

    const headerBuf = Buffer.alloc(QUARANTINE_ENVELOPE_HEADER.length);
    const bytesRead = fs.readSync(fd, headerBuf, 0, QUARANTINE_ENVELOPE_HEADER.length, 0);
    if (
      bytesRead !== QUARANTINE_ENVELOPE_HEADER.length ||
      Buffer.compare(headerBuf, QUARANTINE_ENVELOPE_HEADER) !== 0
    ) {
      throw new QuarantineError(
        500,
        'Integridade da quarentena violada: cabeçalho de isolamento inválido.',
        'invalid_quarantine_envelope'
      );
    }

    return { payloadSize: stat.size - QUARANTINE_ENVELOPE_HEADER.length };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Validates the quarantine envelope header synchronously and returns a ReadStream
 * starting immediately after the envelope header (stripping it transparently).
 */
export function openQuarantinedFileReadStream(filePath: string): fs.ReadStream {
  validateQuarantineEnvelope(filePath);
  return fs.createReadStream(filePath, { start: QUARANTINE_ENVELOPE_HEADER.length });
}

/**
 * Reads a quarantined text/script file for safe read-only inspection:
 * - validates exact quarantine magic envelope header,
 * - requires an allowlisted text/script extension and raw payload <= 512 KB,
 * - rejects any payload containing a NUL byte (0x00) to prevent disguised binary rendering.
 */
export function readQuarantinedTextPreview(
  filePath: string,
  filename: string,
  sizeBytes?: number
): string {
  const { payloadSize } = validateQuarantineEnvelope(filePath);

  const ext = normalizeFilenameExtension(filename);
  if (!ext || !TEXT_INSPECTABLE_EXTENSIONS.has(ext)) {
    throw new QuarantineError(
      415,
      'Inspeção de texto não disponível para arquivos binários ou este formato em quarentena.',
      'unsupported_preview_type'
    );
  }

  const effectiveSize =
    sizeBytes !== undefined && Number.isFinite(sizeBytes)
      ? Math.max(payloadSize, sizeBytes)
      : payloadSize;
  if (effectiveSize > MAX_QUARANTINE_TEXT_PREVIEW_BYTES || payloadSize > MAX_QUARANTINE_TEXT_PREVIEW_BYTES) {
    throw new QuarantineError(
      415,
      'Arquivo em quarentena excede o limite de 512 KB para inspeção segura de texto.',
      'preview_too_large'
    );
  }

  const payloadBuf = Buffer.alloc(payloadSize);
  const fd = fs.openSync(filePath, 'r');
  try {
    let offset = 0;
    while (offset < payloadSize) {
      const read = fs.readSync(
        fd,
        payloadBuf,
        offset,
        payloadSize - offset,
        QUARANTINE_ENVELOPE_HEADER.length + offset
      );
      if (read <= 0) break;
      offset += read;
    }
  } finally {
    fs.closeSync(fd);
  }

  if (payloadBuf.includes(0x00)) {
    throw new QuarantineError(
      415,
      'Conteúdo binário detectado (byte NUL): inspeção de texto bloqueada por segurança.',
      'binary_content_detected'
    );
  }

  return payloadBuf.toString('utf-8');
}
