import { describe, it, expect } from 'vitest';
import {
  ADMIN_ONLY_TOOL_IDS,
  canAccessGestao,
  canSeeTool,
  canCreateTasks,
  canManageWhatsappMaintenance,
  canDeleteWhatsappItems,
  canImportOverwriteWhatsappMap,
  canDeleteReports,
  canEditFeriados,
  isTemplateAllowedForRole,
  formatFirstAndLastName,
  formatOperatorReportTitle,
} from './auth';
import { getNavigationItems } from '../utils/navigationItems';

describe('RBAC e Visibilidade de Abas por Perfil', () => {
  it('remove completamente a aba Formatador de Planilhas para todos os perfis', () => {
    for (const role of ['admin', 'gerente', 'supervisor', 'operador'] as const) {
      expect(canSeeTool(role, 'formatador')).toBe(false);
      const ids = getNavigationItems(0, 0, role).map((i) => i.id);
      expect(ids).not.toContain('formatador');
    }
  });

  it('libera a aba Início (dashboard) para todos os perfis', () => {
    for (const role of ['admin', 'gerente', 'supervisor', 'operador'] as const) {
      expect(canSeeTool(role, 'dashboard')).toBe(true);
      const ids = getNavigationItems(0, 0, role).map((i) => i.id);
      expect(ids[0]).toBe('dashboard');
    }
  });

  it('Admin vê todas as abas (incluindo Tarefas, Gestão de Contas e Arquivos) e tem acesso total no WhatsApp Baias', () => {
    const ids = getNavigationItems(0, 0, 'admin').map((i) => i.id);
    expect(ids).toEqual([
      'dashboard',
      'relatorios',
      'gestao',
      'escala',
      'relatorio-ura',
      'ranking',
      'bases',
      'crachas',
      'whatsapp',
      'metricas',
      'tarefas',
      'anotacoes',
      'arquivos',
      'historico',
      'usuarios',
      'configuracoes',
    ]);
    expect(canSeeTool('admin', 'gestao')).toBe(true);
    expect(canSeeTool('admin', 'bases')).toBe(true);
    expect(canSeeTool('gerente', 'bases')).toBe(false);
    expect(canSeeTool('supervisor', 'bases')).toBe(false);
    expect(canSeeTool('operador', 'bases')).toBe(false);
    expect(canSeeTool('admin', 'crachas')).toBe(true);
    expect(canSeeTool('gerente', 'crachas')).toBe(false);
    expect(canSeeTool('supervisor', 'crachas')).toBe(false);
    expect(canSeeTool('operador', 'crachas')).toBe(false);
    expect(canSeeTool('admin', 'tarefas')).toBe(true);
    expect(canCreateTasks('admin')).toBe(true);
    expect(canManageWhatsappMaintenance('admin')).toBe(true);
    expect(canDeleteWhatsappItems('admin')).toBe(true);
    expect(canImportOverwriteWhatsappMap('admin')).toBe(true);
    expect(canDeleteReports('admin')).toBe(true);
    expect(canEditFeriados('admin')).toBe(true);
  });

  it('Supervisor e Gerente veem Central de Relatórios, WhatsApp Baias, Tarefas, Anotações, Arquivos, Histórico e Configurações, sem manutenção ou exclusão', () => {
    for (const role of ['supervisor', 'gerente'] as const) {
      const ids = getNavigationItems(0, 0, role).map((i) => i.id);
      expect(ids).toEqual(['dashboard', 'relatorios', 'gestao', 'whatsapp', 'tarefas', 'anotacoes', 'arquivos', 'historico', 'configuracoes']);
      expect(canSeeTool(role, 'gestao')).toBe(true);
      expect(canSeeTool(role, 'tarefas')).toBe(true);
      expect(canCreateTasks(role)).toBe(true);
      expect(canManageWhatsappMaintenance(role)).toBe(false);
      expect(canDeleteWhatsappItems(role)).toBe(false);
      expect(canImportOverwriteWhatsappMap(role)).toBe(false);
      expect(canDeleteReports(role)).toBe(false);
      expect(canEditFeriados(role)).toBe(false);
    }
  });

  it('controla acesso ao módulo Gestão via canAccessGestao para os 4 perfis', () => {
    expect(canAccessGestao('admin')).toBe(true);
    expect(canAccessGestao('gerente')).toBe(true);
    expect(canAccessGestao('supervisor')).toBe(true);
    expect(canAccessGestao('operador')).toBe(false);
  });

  it('Operador vê apenas Central de Relatórios, Tarefas, Anotações, Histórico e Configurações (sem Gestão, Arquivos e sem criar tarefas)', () => {
    const ids = getNavigationItems(0, 0, 'operador').map((i) => i.id);
    expect(ids).toEqual(['dashboard', 'relatorios', 'tarefas', 'anotacoes', 'historico', 'configuracoes']);
    expect(canSeeTool('operador', 'gestao')).toBe(false);
    expect(canAccessGestao('operador')).toBe(false);
    expect(ids).not.toContain('gestao');
    expect(ids).not.toContain('arquivos');
    expect(canSeeTool('operador', 'tarefas')).toBe(true);
    expect(canCreateTasks('operador')).toBe(false);
    expect(canManageWhatsappMaintenance('operador')).toBe(false);
    expect(canDeleteWhatsappItems('operador')).toBe(false);
  });

  it('restringe Escala, URA, Ranking, Bases, Crachás e Usuários exclusivamente para Admin e padroniza os badges', () => {
    expect(ADMIN_ONLY_TOOL_IDS).toEqual(['usuarios', 'escala', 'relatorio-ura', 'ranking', 'bases', 'crachas']);

    for (const toolId of ['escala', 'relatorio-ura', 'ranking', 'bases', 'crachas'] as const) {
      expect(canSeeTool('admin', toolId)).toBe(true);
      expect(canSeeTool('gerente', toolId)).toBe(false);
      expect(canSeeTool('supervisor', toolId)).toBe(false);
      expect(canSeeTool('operador', toolId)).toBe(false);
    }

    const adminItems = getNavigationItems(0, 0, 'admin');
    for (const toolId of ['escala', 'relatorio-ura', 'ranking', 'bases', 'crachas'] as const) {
      const item = adminItems.find((i) => i.id === toolId);
      expect(item).toBeDefined();
      expect(item?.badge).toBe('Admin');
      expect(item?.badgeVariant).toBe('primary');
    }
  });

  it('falha fechado (least privilege) quando getNavigationItems é chamado sem role explícito', () => {
    const defaultIds = getNavigationItems(0, 0).map((i) => i.id);
    expect(defaultIds).not.toContain('gestao');
    expect(defaultIds).not.toContain('escala');
    expect(defaultIds).not.toContain('relatorio-ura');
    expect(defaultIds).not.toContain('ranking');
    expect(defaultIds).not.toContain('bases');
    expect(defaultIds).not.toContain('crachas');
    expect(defaultIds).not.toContain('usuarios');
  });

  it('restringe modelos de relatórios para operador exclusivamente para atividades e tma', () => {
    expect(isTemplateAllowedForRole('operador', 'atividades-padrao')).toBe(true);
    expect(isTemplateAllowedForRole('operador', 'produtividade-atendimento')).toBe(true);
    expect(isTemplateAllowedForRole('operador', 'atividades-tabela')).toBe(false);
    expect(isTemplateAllowedForRole('operador', 'passagem-plantao')).toBe(false);
    expect(isTemplateAllowedForRole('operador', 'novo-colaborador')).toBe(false);
    expect(isTemplateAllowedForRole('operador', 'comunicado-geral')).toBe(false);
    expect(isTemplateAllowedForRole('operador', 'relatorio-incidente')).toBe(false);

    // Outros papéis têm acesso total
    for (const role of ['admin', 'gerente', 'supervisor'] as const) {
      expect(isTemplateAllowedForRole(role, 'atividades-padrao')).toBe(true);
      expect(isTemplateAllowedForRole(role, 'atividades-tabela')).toBe(true);
      expect(isTemplateAllowedForRole(role, 'passagem-plantao')).toBe(true);
      expect(isTemplateAllowedForRole(role, 'novo-colaborador')).toBe(true);
    }
  });

  it('formata primeiro e último nome corretamente', () => {
    expect(formatFirstAndLastName('Carlos Eduardo da Silva')).toBe('Carlos Silva');
    expect(formatFirstAndLastName('Beatriz Mendes')).toBe('Beatriz Mendes');
    expect(formatFirstAndLastName('Lucas')).toBe('Lucas');
    expect(formatFirstAndLastName('   Mariana   Alves   Ferreira   ')).toBe('Mariana Ferreira');
    expect(formatFirstAndLastName('')).toBe('');
  });

  it('padroniza o título do relatório de operador como Primeiro Ultimo - Data - Hora', () => {
    const user = { username: 'carlos123', displayName: 'Carlos Eduardo da Silva' };
    const title = formatOperatorReportTitle(user, '2026-10-30', '12:45');
    expect(title).toBe('Carlos Silva - 30/10/2026 - 12:45');

    const singleNameUser = { username: 'beatriz', displayName: 'Beatriz' };
    const title2 = formatOperatorReportTitle(singleNameUser, '2026-10-30', '09:00');
    expect(title2).toBe('Beatriz - 30/10/2026 - 09:00');

    const noDisplayNameUser = { username: 'operador_joao' };
    const title3 = formatOperatorReportTitle(noDisplayNameUser, '15/08/2026', '14:20');
    expect(title3).toBe('operador_joao - 15/08/2026 - 14:20');
  });
});

