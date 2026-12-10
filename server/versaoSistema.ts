import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const ENTRADAS_PADRAO: readonly string[] = [
  'src',
  'server',
  'api',
  'index.html',
  'package.json',
  'vite.config.ts',
];

const DIRETORIOS_IGNORADOS = new Set([
  'node_modules',
  'dist',
  '.git',
  'data',
  'coverage',
]);

export interface OpcoesCalculoVersao {
  rootDir?: string;
  envIso?: string;
  usarGit?: boolean;
  fallbackMs?: number;
}

function obterMaiorMtimeCaminho(alvo: string): number {
  const nome = path.basename(alvo);
  if (DIRETORIOS_IGNORADOS.has(nome)) {
    return 0;
  }

  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(alvo);
  } catch {
    return 0;
  }

  if (stat.isFile()) {
    return Number.isFinite(stat.mtimeMs) ? stat.mtimeMs : 0;
  }

  if (!stat.isDirectory()) {
    return 0;
  }

  let maior = 0;
  try {
    const itens = fs.readdirSync(alvo, { withFileTypes: true });
    for (const item of itens) {
      if (DIRETORIOS_IGNORADOS.has(item.name)) {
        continue;
      }
      const mtime = obterMaiorMtimeCaminho(path.join(alvo, item.name));
      if (mtime > maior) {
        maior = mtime;
      }
    }
  } catch {
    return maior;
  }

  return maior;
}

/**
 * Percorre as entradas monitoradas do projeto e retorna o maior `mtimeMs` encontrado (ou 0).
 */
export function obterMaiorMtimeProjeto(
  rootDir = process.cwd(),
  entradas: readonly string[] = ENTRADAS_PADRAO
): number {
  let maior = 0;
  for (const entrada of entradas) {
    const mtime = obterMaiorMtimeCaminho(path.join(rootDir, entrada));
    if (mtime > maior) {
      maior = mtime;
    }
  }
  return maior;
}

/**
 * Obtém o timestamp em ms do último commit Git, retornando 0 caso `git` ou `.git` não existam.
 */
export function obterTimestampUltimoCommitGit(
  rootDir = process.cwd(),
  usarGit = true
): number {
  if (!usarGit) {
    return 0;
  }

  try {
    const saida = execFileSync('git', ['log', '-1', '--format=%ct'], {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
    })
      .toString('utf8')
      .trim();

    const segundos = Number(saida);
    if (Number.isFinite(segundos) && segundos > 0) {
      return segundos * 1000;
    }
  } catch {
    // Ignora falhas quando não há git instalado ou diretório .git (ex.: container Alpine).
  }

  return 0;
}

/**
 * Calcula deterministicamente o timestamp ISO da última modificação do BenHermes.
 */
export function calcularIsoVersaoBenhermes(opcoes?: OpcoesCalculoVersao): string {
  const rawEnv = opcoes?.envIso ?? process.env.BENHERMES_VERSION_ISO;
  if (typeof rawEnv === 'string' && rawEnv.trim().length > 0 && !Number.isNaN(Date.parse(rawEnv))) {
    return new Date(rawEnv).toISOString();
  }

  const rootDir = opcoes?.rootDir ?? process.cwd();
  const maiorMtimeProjeto = obterMaiorMtimeProjeto(rootDir);
  const gitCommitMs = obterTimestampUltimoCommitGit(rootDir, opcoes?.usarGit ?? true);
  const maiorTimestamp = Math.max(maiorMtimeProjeto, gitCommitMs);

  if (maiorTimestamp > 0) {
    return new Date(maiorTimestamp).toISOString();
  }

  return new Date(opcoes?.fallbackMs ?? Date.now()).toISOString();
}
