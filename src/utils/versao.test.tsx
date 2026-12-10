import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  VERSAO_FALLBACK_TEXTO,
  VERSAO_TIMEZONE,
  formatarDataVersao,
  obterDataVersaoApp,
  obterIsoVersaoApp,
} from './versao';
import { calcularIsoVersaoBenhermes } from '../../server/versaoSistema';
import { ConfiguracoesHub } from '../components/configuracoes/ConfiguracoesHub';
import { AuthUser } from '../types/auth';

function criarUsuarioTeste(role: AuthUser['role']): AuthUser {
  return {
    id: `user-${role}`,
    username: role,
    displayName: `Usuário ${role}`,
    role,
    supervisorId: null,
    supervisorName: role === 'operador' ? 'Supervisor Teste' : null,
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('versão do sistema', () => {
  it('formata timestamps em America/Sao_Paulo e trata entradas inválidas', () => {
    expect(VERSAO_TIMEZONE).toBe('America/Sao_Paulo');
    expect(formatarDataVersao('2026-11-25T01:30:00.000Z')).toBe('24/11/2026 às 22:30');
    expect(formatarDataVersao('2026-11-25T03:05:00.000Z')).toBe('25/11/2026 às 00:05');

    expect(formatarDataVersao('')).toBe(VERSAO_FALLBACK_TEXTO);
    expect(formatarDataVersao(null)).toBe(VERSAO_FALLBACK_TEXTO);
    expect(formatarDataVersao(undefined)).toBe(VERSAO_FALLBACK_TEXTO);
    expect(formatarDataVersao('data-invalida')).toBe(VERSAO_FALLBACK_TEXTO);
    expect(formatarDataVersao(Number.NaN)).toBe(VERSAO_FALLBACK_TEXTO);
  });

  it('lê a versão injetada e permite override explícito', () => {
    expect(obterIsoVersaoApp()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(obterDataVersaoApp('2026-11-25T01:30:00.000Z')).toBe('24/11/2026 às 22:30');
  });

  it('calcula o timestamp de forma determinística e atualiza quando mtime de arquivo monitorado aumenta', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'benhermes-versao-'));
    try {
      const srcDir = path.join(tempDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });
      const arquivoExemplo = path.join(srcDir, 'exemplo.ts');
      fs.writeFileSync(arquivoExemplo, 'export const a = 1;\n', 'utf8');

      const t1 = new Date('2026-10-10T12:00:00.000Z');
      fs.utimesSync(arquivoExemplo, t1, t1);

      const isoInicial1 = calcularIsoVersaoBenhermes({ rootDir: tempDir, usarGit: false });
      const isoInicial2 = calcularIsoVersaoBenhermes({ rootDir: tempDir, usarGit: false });
      expect(isoInicial1).toBe(t1.toISOString());
      expect(isoInicial2).toBe(isoInicial1);

      const t2 = new Date('2026-11-25T15:45:00.000Z');
      fs.utimesSync(arquivoExemplo, t2, t2);

      const isoAtualizado = calcularIsoVersaoBenhermes({ rootDir: tempDir, usarGit: false });
      expect(isoAtualizado).toBe(t2.toISOString());
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('exibe o card Versão do Sistema em ConfiguracoesHub para todos os perfis e sem currentUser', () => {
    const noop = () => {};
    const casos: Array<AuthUser | undefined> = [
      undefined,
      criarUsuarioTeste('admin'),
      criarUsuarioTeste('supervisor'),
      criarUsuarioTeste('operador'),
    ];

    for (const usuario of casos) {
      const html = renderToStaticMarkup(<ConfiguracoesHub onNotify={noop} currentUser={usuario} />);
      expect(html).toContain('Versão do Sistema');
      expect(html).toContain('Data da versão (última modificação):');
      expect(html).toMatch(/\d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}/);
    }
  });
});
