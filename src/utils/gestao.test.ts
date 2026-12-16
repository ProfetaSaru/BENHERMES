import { describe, it, expect } from 'vitest';
import {
  canAssignTaskTo,
  DEFAULT_KANBAN_BOARD_ID,
  getAssignableUsers,
  isDefaultKanbanColumnId,
  isValidIsoDate,
  KANBAN_COLUMN_COLOR_LABELS,
  KANBAN_COLUMN_COLORS,
  KANBAN_COLUMN_IDS,
  KANBAN_COLUMNS,
  POP_STEP_TYPE_LABELS,
  POP_STEP_TYPES,
  resolveDemandStatusFromColumn,
  resolveKanbanColumnForStatus,
  syncDemandStatusFromKanban,
  syncKanbanColumnFromStatus,
  validateDateRange,
  validateScheduleTimes,
  type GestaoActorLike,
  type GestaoDailyReport,
  type GestaoDemand,
  type GestaoKanbanBoard,
  type GestaoKanbanColumn,
  type GestaoPop,
  type GestaoScheduleItem,
  type GestaoTeamUser,
  type PopStep,
} from '../types/gestao';
import type { SavedReport } from '../types/task';
import {
  buildCalendarMonthGrid,
  buildPopFlowSummary,
  filterDemands,
  findDemandKanbanLocation,
  formatDailyReportAsText,
  formatDateTimeCompact,
  formatDurationMinutes,
  formatIsoToBr,
  formatPopAsMarkdown,
  generateDailyReportDraftFromSchedule,
  getMonthKeyFromIso,
  getScheduleDurationMinutes,
  getTodayIso,
  isDemandDueToday,
  isDemandOverdue,
  matchSavedReportsByDate,
  normalizeReportDateToIso,
  shiftIsoDate,
  sortDemands,
} from './gestao';

function makeDemand(overrides: Partial<GestaoDemand> = {}): GestaoDemand {
  return {
    id: 'dem-1',
    title: 'Revisar fila prioritária',
    description: 'Analisar chamados críticos do turno',
    difficulty: 'medio',
    priority: 'medio',
    status: 'aberta',
    inKanban: false,
    kanbanBoardId: 'default',
    kanbanColumn: 'todo',
    kanbanOrder: 0,
    checklist: [],
    tags: ['operacao'],
    startDate: '2026-12-01',
    dueDate: '2026-12-10',
    completedAt: null,
    ownerUserId: 'u-gerente',
    ownerName: 'Marina Gerente',
    ownerRole: 'gerente',
    assignedUserId: 'u-op1',
    assignedName: 'Carlos Operador',
    assignedRole: 'operador',
    popId: null,
    popCode: null,
    popTitle: null,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-05T10:00:00Z',
    canEdit: true,
    canDelete: true,
    ...overrides,
  };
}

function makeScheduleItem(overrides: Partial<GestaoScheduleItem> = {}): GestaoScheduleItem {
  return {
    id: 'sch-1',
    userId: 'u-op1',
    userName: 'Carlos Operador',
    userRole: 'operador',
    createdByUserId: 'u-sup1',
    createdByName: 'Ana Supervisora',
    createdByRole: 'supervisor',
    date: '2026-12-11',
    title: 'Conferência de fila',
    notes: 'Verificar backlog inicial',
    demandId: null,
    demandTitle: null,
    priority: 'alta',
    difficulty: 'medio',
    status: 'concluida',
    startedAt: '2026-12-11T09:00',
    completedAt: '2026-12-11T10:30',
    qualification: 'excelente',
    qualificationScore: 5,
    qualificationNotes: 'Entregue antes do prazo',
    orderIndex: 0,
    createdAt: '2026-12-11T08:00:00Z',
    updatedAt: '2026-12-11T10:35:00Z',
    canEdit: true,
    canDelete: true,
    ...overrides,
  };
}

function makeSavedReport(overrides: Partial<SavedReport> = {}): SavedReport {
  return {
    id: 'rep-1',
    title: 'Relatório Turno Manhã',
    createdAt: '2026-12-11T18:00:00.000Z',
    displayDate: '2026-12-11',
    displayTime: '18:00',
    templateId: 'atividades-padrao',
    templateTitle: 'Atividades Padrão',
    tasks: [],
    reportText: 'Resumo das atividades',
    taskCount: 3,
    periodSummary: '08:00 - 17:00',
    ...overrides,
  };
}

describe('Hierarquia de Delegação (canAssignTaskTo e getAssignableUsers)', () => {
  const teamUsers: GestaoTeamUser[] = [
    {
      id: 'u-admin',
      username: 'admin',
      displayName: 'Admin Geral',
      role: 'admin',
      supervisorId: null,
      supervisorName: null,
      active: true,
    },
    {
      id: 'u-gerente',
      username: 'gerente',
      displayName: 'Marina Gerente',
      role: 'gerente',
      supervisorId: null,
      supervisorName: null,
      active: true,
    },
    {
      id: 'u-gerente-2',
      username: 'gerente2',
      displayName: 'Bruno Gerente',
      role: 'gerente',
      supervisorId: null,
      supervisorName: null,
      active: true,
    },
    {
      id: 'u-sup1',
      username: 'sup1',
      displayName: 'Ana Supervisora',
      role: 'supervisor',
      supervisorId: null,
      supervisorName: null,
      active: true,
    },
    {
      id: 'u-sup2',
      username: 'sup2',
      displayName: 'Paulo Supervisor',
      role: 'supervisor',
      supervisorId: null,
      supervisorName: null,
      active: true,
    },
    {
      id: 'u-op1',
      username: 'op1',
      displayName: 'Carlos Operador',
      role: 'operador',
      supervisorId: 'u-sup1',
      supervisorName: 'Ana Supervisora',
      active: true,
    },
    {
      id: 'u-op2',
      username: 'op2',
      displayName: 'Julia Operadora',
      role: 'operador',
      supervisorId: 'u-sup2',
      supervisorName: 'Paulo Supervisor',
      active: true,
    },
    {
      id: 'u-op-inativo',
      username: 'opinativo',
      displayName: 'Operador Inativo',
      role: 'operador',
      supervisorId: 'u-sup1',
      supervisorName: 'Ana Supervisora',
      active: false,
    },
  ];

  it('bloqueia qualquer atribuição para usuário inativo, inclusive para admin ou próprio usuário', () => {
    const admin: GestaoActorLike = { id: 'u-admin', role: 'admin' };
    const inactiveTarget = teamUsers.find((u) => u.id === 'u-op-inativo')!;
    expect(canAssignTaskTo(admin, inactiveTarget)).toBe(false);
    expect(canAssignTaskTo({ id: 'u-op-inativo', role: 'operador' }, inactiveTarget)).toBe(false);
  });

  it('Admin pode atribuir para todos os usuários ativos de qualquer perfil', () => {
    const admin: GestaoActorLike = { id: 'u-admin', role: 'admin' };
    const assignableIds = getAssignableUsers(admin, teamUsers).map((u) => u.id);
    expect(assignableIds).toEqual([
      'u-admin',
      'u-gerente',
      'u-gerente-2',
      'u-sup1',
      'u-sup2',
      'u-op1',
      'u-op2',
    ]);
    expect(assignableIds).not.toContain('u-op-inativo');
  });

  it('Gerente pode atribuir para si mesmo, supervisores e operadores ativos (não para admin ou outro gerente)', () => {
    const gerente: GestaoActorLike = { id: 'u-gerente', role: 'gerente' };
    const assignableIds = getAssignableUsers(gerente, teamUsers).map((u) => u.id);
    expect(assignableIds).toEqual(['u-gerente', 'u-sup1', 'u-sup2', 'u-op1', 'u-op2']);
    expect(canAssignTaskTo(gerente, teamUsers[0])).toBe(false); // admin
    expect(canAssignTaskTo(gerente, teamUsers[2])).toBe(false); // outro gerente
  });

  it('Supervisor pode atribuir apenas para si mesmo e operadores ativos vinculados a ele', () => {
    const sup1: GestaoActorLike = { id: 'u-sup1', role: 'supervisor' };
    const assignableIds = getAssignableUsers(sup1, teamUsers).map((u) => u.id);
    expect(assignableIds).toEqual(['u-sup1', 'u-op1']);
    expect(canAssignTaskTo(sup1, teamUsers.find((u) => u.id === 'u-op2')!)).toBe(false); // outro supervisor
    expect(canAssignTaskTo(sup1, teamUsers.find((u) => u.id === 'u-sup2')!)).toBe(false);
    expect(canAssignTaskTo(sup1, teamUsers.find((u) => u.id === 'u-gerente')!)).toBe(false);
    expect(canAssignTaskTo(sup1, teamUsers.find((u) => u.id === 'u-op-inativo')!)).toBe(false);
  });

  it('Operador não tem acesso ao Hub de Gestão e não pode atribuir demandas (nem para si mesmo)', () => {
    const op1: GestaoActorLike = { id: 'u-op1', role: 'operador', supervisorId: 'u-sup1' };
    const assignableIds = getAssignableUsers(op1, teamUsers).map((u) => u.id);
    expect(assignableIds).toEqual([]);
    expect(canAssignTaskTo(op1, teamUsers.find((u) => u.id === 'u-op1')!)).toBe(false);
    expect(canAssignTaskTo(op1, teamUsers.find((u) => u.id === 'u-op2')!)).toBe(false);
    expect(canAssignTaskTo(op1, teamUsers.find((u) => u.id === 'u-sup1')!)).toBe(false);
  });
});

describe('Sincronização Kanban <-> Status e Validações de Datas/Horários', () => {
  it('sincroniza status da demanda a partir da coluna do Kanban', () => {
    expect(syncDemandStatusFromKanban('backlog')).toBe('aberta');
    expect(syncDemandStatusFromKanban('todo')).toBe('aberta');
    expect(syncDemandStatusFromKanban('in_progress')).toBe('em_andamento');
    expect(syncDemandStatusFromKanban('review')).toBe('em_revisao');
    expect(syncDemandStatusFromKanban('done')).toBe('concluida');
  });

  it('sincroniza coluna do Kanban a partir do status da demanda preservando backlog/bloqueada/cancelada', () => {
    expect(syncKanbanColumnFromStatus('concluida', 'todo')).toBe('done');
    expect(syncKanbanColumnFromStatus('em_andamento', 'backlog')).toBe('in_progress');
    expect(syncKanbanColumnFromStatus('em_revisao', 'in_progress')).toBe('review');
    expect(syncKanbanColumnFromStatus('aberta', 'backlog')).toBe('backlog');
    expect(syncKanbanColumnFromStatus('aberta', 'in_progress')).toBe('todo');
    expect(syncKanbanColumnFromStatus('bloqueada', 'review')).toBe('review');
    expect(syncKanbanColumnFromStatus('cancelada', 'in_progress')).toBe('in_progress');
  });

  it('valida datas ISO e intervalo de prazo (validateDateRange)', () => {
    expect(isValidIsoDate('2026-12-11')).toBe(true);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('11/12/2026')).toBe(false);

    expect(validateDateRange(null, null)).toBeNull();
    expect(validateDateRange('2026-12-01', '2026-12-10')).toBeNull();
    expect(validateDateRange('2026-12-10', '2026-12-10')).toBeNull();
    expect(validateDateRange('2026-13-01', '2026-12-10')).toBe(
      'Data de início inválida. Use o formato AAAA-MM-DD.'
    );
    expect(validateDateRange('2026-12-01', '2026-02-30')).toBe(
      'Data de término inválida. Use o formato AAAA-MM-DD.'
    );
    expect(validateDateRange('2026-12-10', '2026-12-05')).toBe(
      'O prazo de término não pode ser anterior ao prazo de início.'
    );
  });

  it('valida horários de início e término no cronograma (validateScheduleTimes)', () => {
    expect(validateScheduleTimes('2026-12-11', null, null)).toBeNull();
    expect(validateScheduleTimes('2026-12-11', '09:00', '10:30')).toBeNull();
    expect(validateScheduleTimes('2026-12-11', '09:00', '09:00')).toBeNull();
    expect(validateScheduleTimes('2026-12-11', '2026-12-11T09:00', '2026-12-11T11:15')).toBeNull();
    expect(validateScheduleTimes('2026-12-11', '09:00', '2026-12-12T01:00')).toBeNull();

    expect(validateScheduleTimes('2026-12-11', '25:00', '10:00')).toBe(
      'Data/hora de início inválida.'
    );
    expect(validateScheduleTimes('2026-12-11', '09:00', '10:75')).toBe(
      'Data/hora de término inválida.'
    );
    expect(validateScheduleTimes('2026-12-11', '2026-02-30T09:00', '10:00')).toBe(
      'Data/hora de início inválida.'
    );
    expect(validateScheduleTimes('2026-12-11', '14:00', '13:30')).toBe(
      'O horário de término não pode ser anterior ao horário de início.'
    );
    expect(
      validateScheduleTimes('2026-12-11', '2026-12-11T14:00', '2026-12-11T13:59')
    ).toBe('O horário de término não pode ser anterior ao horário de início.');
  });
});

describe('Demandas: Vencimento, Filtros e Ordenação', () => {
  it('identifica corretamente demandas em atraso (isDemandOverdue) e com vencimento hoje (isDemandDueToday)', () => {
    const today = '2026-12-11';
    expect(isDemandOverdue({ dueDate: '2026-12-10', status: 'aberta' }, today)).toBe(true);
    expect(isDemandOverdue({ dueDate: '2026-12-10', status: 'em_andamento' }, today)).toBe(true);
    expect(isDemandOverdue({ dueDate: '2026-12-10', status: 'concluida' }, today)).toBe(false);
    expect(isDemandOverdue({ dueDate: '2026-12-10', status: 'cancelada' }, today)).toBe(false);
    expect(isDemandOverdue({ dueDate: '2026-12-11', status: 'aberta' }, today)).toBe(false);
    expect(isDemandOverdue({ dueDate: null, status: 'aberta' }, today)).toBe(false);

    expect(isDemandDueToday({ dueDate: '2026-12-11', status: 'aberta' }, today)).toBe(true);
    expect(isDemandDueToday({ dueDate: '2026-12-11', status: 'concluida' }, today)).toBe(false);
    expect(isDemandDueToday({ dueDate: '2026-12-11', status: 'cancelada' }, today)).toBe(false);
    expect(isDemandDueToday({ dueDate: '2026-12-12', status: 'aberta' }, today)).toBe(false);
    expect(isDemandDueToday({ dueDate: null, status: 'aberta' }, today)).toBe(false);
  });

  it('filtra demandas por busca textual, dificuldade, prioridade, status, responsável, atraso e Kanban', () => {
    const d1 = makeDemand({
      id: 'd1',
      title: 'Auditoria URA',
      difficulty: 'critica',
      priority: 'alta',
      status: 'em_andamento',
      inKanban: true,
      dueDate: '2026-12-08',
      assignedUserId: 'u-op1',
      ownerUserId: 'u-sup1',
      popCode: 'POP-007',
      tags: ['ura', 'qualidade'],
    });
    const d2 = makeDemand({
      id: 'd2',
      title: 'Ajustar escala semanal',
      difficulty: 'simples',
      priority: 'baixa',
      status: 'concluida',
      inKanban: false,
      dueDate: '2026-12-05',
      assignedUserId: 'u-op2',
      ownerUserId: 'u-gerente',
      tags: ['escala'],
    });
    const d3 = makeDemand({
      id: 'd3',
      title: 'Atualizar POP de atendimento',
      difficulty: 'medio',
      priority: 'critica',
      status: 'aberta',
      inKanban: true,
      dueDate: '2026-12-20',
      assignedUserId: null,
      assignedName: null,
      ownerUserId: 'u-op1',
      popTitle: 'Atendimento N2',
      tags: ['documentacao'],
    });

    const list = [d1, d2, d3];

    expect(filterDemands(list, { difficulty: 'critica' }).map((d) => d.id)).toEqual(['d1']);
    expect(filterDemands(list, { priority: 'critica' }).map((d) => d.id)).toEqual(['d3']);
    expect(filterDemands(list, { status: 'concluida' }).map((d) => d.id)).toEqual(['d2']);
    expect(filterDemands(list, { assigneeId: 'u-op1' }).map((d) => d.id)).toEqual(['d1', 'd3']);
    expect(
      filterDemands(list, { onlyOverdue: true, todayIso: '2026-12-11' }).map((d) => d.id)
    ).toEqual(['d1']);
    expect(filterDemands(list, { onlyKanban: true }).map((d) => d.id)).toEqual(['d1', 'd3']);
    expect(filterDemands(list, { search: 'POP-007' }).map((d) => d.id)).toEqual(['d1']);
    expect(filterDemands(list, { search: 'atendimento n2' }).map((d) => d.id)).toEqual(['d3']);
    expect(filterDemands(list, { search: 'qualidade' }).map((d) => d.id)).toEqual(['d1']);
  });

  it('ordena demandas por prioridade, dificuldade, prazos, título e atualização sem mutar o array original', () => {
    const dA = makeDemand({
      id: 'a',
      title: 'Beta',
      priority: 'alta',
      difficulty: 'simples',
      dueDate: '2026-12-15',
      startDate: '2026-12-03',
      updatedAt: '2026-12-02T10:00:00Z',
    });
    const dB = makeDemand({
      id: 'b',
      title: 'Alfa',
      priority: 'alta',
      difficulty: 'critica',
      dueDate: null,
      startDate: null,
      updatedAt: '2026-12-05T10:00:00Z',
    });
    const dC = makeDemand({
      id: 'c',
      title: 'Gama',
      priority: 'procrastinar',
      difficulty: 'medio',
      dueDate: '2026-12-09',
      startDate: '2026-12-01',
      updatedAt: '2026-12-01T10:00:00Z',
    });

    const original = [dA, dB, dC];
    const snapshotIds = original.map((d) => d.id);

    expect(sortDemands(original, 'priority', 'desc').map((d) => d.id)).toEqual(['b', 'a', 'c']);
    expect(sortDemands(original, 'priority', 'asc').map((d) => d.id)).toEqual(['c', 'a', 'b']);
    expect(sortDemands(original, 'difficulty', 'desc').map((d) => d.id)).toEqual(['b', 'c', 'a']);
    expect(sortDemands(original, 'dueDate', 'asc').map((d) => d.id)).toEqual(['c', 'a', 'b']);
    expect(sortDemands(original, 'startDate', 'asc').map((d) => d.id)).toEqual(['c', 'a', 'b']);
    expect(sortDemands(original, 'title', 'asc').map((d) => d.id)).toEqual(['b', 'a', 'c']);
    expect(sortDemands(original, 'updatedAt', 'desc').map((d) => d.id)).toEqual(['b', 'a', 'c']);

    expect(original.map((d) => d.id)).toEqual(snapshotIds);
  });
});

describe('POPs e Fluxos (buildPopFlowSummary e formatPopAsMarkdown)', () => {
  const sampleSteps: PopStep[] = [
    {
      id: 's3',
      order: 3,
      type: 'decisao',
      title: 'Cliente validado?',
      description: 'Confirmar CPF e protocolo',
      responsibleRole: 'Operador',
      estimatedMinutes: 5,
      conditionYesLabel: 'Prosseguir atendimento',
      conditionNoLabel: 'Solicitar documento',
    },
    {
      id: 's1',
      order: 1,
      type: 'inicio',
      title: 'Receber chamado',
      description: '',
      responsibleRole: 'Triagem',
      estimatedMinutes: 3,
    },
    {
      id: 's4',
      order: 4,
      type: 'fim',
      title: 'Encerrar protocolo',
      description: 'Registrar tabulação final',
      responsibleRole: 'Operador',
      estimatedMinutes: null,
    },
    {
      id: 's2',
      order: 2,
      type: 'acao',
      title: 'Consultar sistema',
      description: 'Abrir histórico no CRM',
      responsibleRole: 'Operador',
      estimatedMinutes: 12,
    },
  ];

  it('ordena etapas e calcula métricas do fluxo em buildPopFlowSummary', () => {
    const stepsWithInvalidMinutes: PopStep[] = [
      ...sampleSteps,
      {
        id: 's5',
        order: 5,
        type: 'acao',
        title: 'Etapa com tempo inválido',
        description: '',
        responsibleRole: '',
        estimatedMinutes: -10,
      },
    ];

    const summary = buildPopFlowSummary(stepsWithInvalidMinutes);
    expect(summary.orderedSteps.map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4', 's5']);
    expect(summary.totalEstimatedMinutes).toBe(20);
    expect(summary.decisionCount).toBe(1);
    expect(summary.actionCount).toBe(2);
    // Não muta o array original
    expect(stepsWithInvalidMinutes[0].id).toBe('s3');
  });

  it('formata o POP completo em Markdown incluindo objetivo, etapas e ramificações de decisão', () => {
    const pop: GestaoPop = {
      id: 'pop-1',
      code: 'POP-001',
      title: 'Atendimento Prioritário',
      category: 'Atendimento',
      area: 'Operações',
      objective: 'Padronizar a triagem inicial.',
      ownerUserId: 'u-sup1',
      ownerName: 'Ana Supervisora',
      ownerRole: 'supervisor',
      version: '1.2',
      status: 'ativo',
      isShared: true,
      steps: sampleSteps,
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-10T10:00:00Z',
      canEdit: true,
      canDelete: true,
    };

    const md = formatPopAsMarkdown(pop);
    expect(md).toContain('# POP-001 — Atendimento Prioritário');
    expect(md).toContain('- **Área:** Operações | **Categoria:** Atendimento');
    expect(md).toContain('- **Versão:** 1.2 | **Status:** Ativo');
    expect(md).toContain('- **Responsável:** Ana Supervisora');
    expect(md).toContain('- **Tempo total estimado:** 20 min');
    expect(md).toContain('## Objetivo\nPadronizar a triagem inicial.');
    expect(md).toContain('1. **[Início] Receber chamado** (3 min) · Responsável: Triagem');
    expect(md).toContain('2. **[Ação / Processo] Consultar sistema** (12 min) · Responsável: Operador');
    expect(md).toContain('3. **[Decisão] Cliente validado?** (5 min) · Responsável: Operador');
    expect(md).toContain('   - Sim: Prosseguir atendimento');
    expect(md).toContain('   - Não: Solicitar documento');
    expect(md).toContain('4. **[Fim] Encerrar protocolo** · Responsável: Operador');
  });

  it('formata POP vazio sem objetivo e sem etapas com mensagens padrão', () => {
    const emptyPop: GestaoPop = {
      id: 'pop-2',
      code: 'POP-002',
      title: 'Rascunho Inicial',
      category: 'Geral',
      area: 'Operações',
      objective: '   ',
      ownerUserId: 'u-1',
      ownerName: 'Marina',
      ownerRole: 'gerente',
      version: '1.0',
      status: 'rascunho',
      isShared: false,
      steps: [],
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:00:00Z',
      canEdit: true,
      canDelete: true,
    };

    const md = formatPopAsMarkdown(emptyPop);
    expect(md).toContain('- **Tempo total estimado:** Não informado');
    expect(md).not.toContain('## Objetivo');
    expect(md).toContain('_Nenhuma etapa cadastrada._');
  });

  it('expõe os 8 tipos de etapa e formata Markdown com saltos, loops, ramos explícitos e subprocessos', () => {
    expect(POP_STEP_TYPES).toEqual([
      'inicio',
      'acao',
      'decisao',
      'espera',
      'alerta',
      'documento',
      'subpop',
      'fim',
    ]);
    expect(Object.keys(POP_STEP_TYPE_LABELS)).toHaveLength(8);
    expect(POP_STEP_TYPE_LABELS.espera).toBe('Espera / Prazo');
    expect(POP_STEP_TYPE_LABELS.alerta).toBe('Alerta / Risco');
    expect(POP_STEP_TYPE_LABELS.documento).toBe('Documento / Registro');
    expect(POP_STEP_TYPE_LABELS.subpop).toBe('Subprocesso (POP)');

    const advancedPop: GestaoPop = {
      id: 'pop-adv',
      code: 'POP-010',
      title: 'Fluxo Avançado',
      category: 'Qualidade',
      area: 'Operações',
      objective: '',
      ownerUserId: 'u-sup1',
      ownerName: 'Ana Supervisora',
      ownerRole: 'supervisor',
      version: '2.0',
      status: 'ativo',
      isShared: true,
      steps: [
        {
          id: 'st-1',
          order: 1,
          type: 'inicio',
          title: 'Receber solicitação',
          description: '',
          responsibleRole: 'Triagem',
          estimatedMinutes: 2,
          nextStepId: 'st-2', // sequencial -> não deve imprimir nota redundante de próxima etapa
        },
        {
          id: 'st-2',
          order: 2,
          type: 'decisao',
          title: 'Documentação completa?',
          description: '',
          responsibleRole: 'Analista',
          estimatedMinutes: 5,
          conditionYesLabel: 'Completa',
          conditionNoLabel: 'Pendente',
          conditionYesStepId: 'st-4',
          conditionNoStepId: 'st-3',
        },
        {
          id: 'st-3',
          order: 3,
          type: 'espera',
          title: 'Aguardar cliente',
          description: '',
          responsibleRole: 'Atendimento',
          estimatedMinutes: 15,
          nextStepId: 'st-2', // loop não-sequencial
        },
        {
          id: 'st-4',
          order: 4,
          type: 'alerta',
          title: 'Checar risco regulatório',
          description: '',
          responsibleRole: 'Compliance',
          estimatedMinutes: 5,
          nextStepId: 'st-6', // salto não-sequencial
        },
        {
          id: 'st-5',
          order: 5,
          type: 'documento',
          title: 'Gerar termo',
          description: '',
          responsibleRole: 'Analista',
          estimatedMinutes: 3,
        },
        {
          id: 'st-6',
          order: 6,
          type: 'subpop',
          title: 'Acionar revisão N2',
          description: '',
          responsibleRole: 'Supervisor',
          estimatedMinutes: 10,
          subPopId: 'pop-n2',
          nextStepId: 'st-7',
        },
        {
          id: 'st-7',
          order: 7,
          type: 'fim',
          title: 'Concluir fluxo',
          description: '',
          responsibleRole: 'Operador',
          estimatedMinutes: 0,
        },
      ],
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-10T10:00:00Z',
      canEdit: true,
      canDelete: true,
    };

    const md = formatPopAsMarkdown(advancedPop);
    expect(md).toContain(
      '1. **[Início] Receber solicitação** (2 min) · Responsável: Triagem\n2. **[Decisão] Documentação completa?**'
    );
    expect(md).toContain('2. **[Decisão] Documentação completa?** (5 min)');
    expect(md).toContain('   - Sim: Completa → Etapa #4');
    expect(md).toContain('   - Não: Pendente → Etapa #3');
    expect(md).toContain('3. **[Espera / Prazo] Aguardar cliente** (15 min)');
    expect(md).toContain('   - → Próxima: Etapa #2');
    expect(md).toContain('4. **[Alerta / Risco] Checar risco regulatório** (5 min)');
    expect(md).toContain('   - → Próxima: Etapa #6');
    expect(md).toContain('5. **[Documento / Registro] Gerar termo** (3 min)');
    expect(md).toContain('6. **[Subprocesso (POP)] Acionar revisão N2** (10 min)');
    expect(md).toContain('   - Subprocesso vinculado: pop-n2');
    expect(md).not.toContain('→ Próxima: Etapa #7');
    expect(md).toContain('7. **[Fim] Concluir fluxo**');
  });
});

describe('Calendário, Relatórios e Duração de Cronograma', () => {
  it('gera grade mensal de 42 células com isToday, isCurrentMonth e isWeekend corretos', () => {
    // Dezembro de 2026: 01/12/2026 é terça-feira (weekday = 2) -> começa em 29/11/2026 (domingo)
    const grid = buildCalendarMonthGrid(2026, 11, '2026-12-11');
    expect(grid).toHaveLength(42);

    expect(grid[0]).toEqual({
      dateIso: '2026-11-29',
      displayDateBr: '29/11/2026',
      dayNumber: 29,
      isCurrentMonth: false,
      isToday: false,
      isWeekend: true,
    });

    const dec1 = grid.find((c) => c.dateIso === '2026-12-01');
    expect(dec1).toMatchObject({
      dayNumber: 1,
      isCurrentMonth: true,
      isToday: false,
      isWeekend: false,
    });

    const dec11 = grid.find((c) => c.dateIso === '2026-12-11');
    expect(dec11).toMatchObject({
      displayDateBr: '11/12/2026',
      dayNumber: 11,
      isCurrentMonth: true,
      isToday: true,
      isWeekend: false,
    });

    const currentMonthDays = grid.filter((c) => c.isCurrentMonth);
    expect(currentMonthDays).toHaveLength(31);
    expect(grid.filter((c) => c.isToday)).toHaveLength(1);
  });

  it('filtra relatórios da Central de Relatórios por YYYY-MM-DD, DD/MM/YYYY e fallback createdAt', () => {
    const reports: SavedReport[] = [
      makeSavedReport({
        id: 'r-iso',
        displayDate: '2026-12-11',
        createdAt: '2026-12-10T23:00:00Z',
      }),
      makeSavedReport({
        id: 'r-br',
        displayDate: '11/12/2026',
        createdAt: '2026-12-09T10:00:00Z',
      }),
      makeSavedReport({
        id: 'r-fallback',
        displayDate: '',
        createdAt: '2026-12-11T15:20:00.000Z',
      }),
      makeSavedReport({
        id: 'r-other',
        displayDate: '10/12/2026',
        createdAt: '2026-12-10T15:20:00.000Z',
      }),
    ];

    expect(matchSavedReportsByDate(reports, '2026-12-11').map((r) => r.id)).toEqual([
      'r-iso',
      'r-br',
      'r-fallback',
    ]);
    expect(matchSavedReportsByDate(reports, '11/12/2026').map((r) => r.id)).toEqual([
      'r-iso',
      'r-br',
      'r-fallback',
    ]);
    expect(matchSavedReportsByDate(reports, 'invalida')).toEqual([]);
  });

  it('gera rascunho de relatório diário a partir dos itens do cronograma', () => {
    const emptyDraft = generateDailyReportDraftFromSchedule('2026-12-11', []);
    expect(emptyDraft.summary).toBe(
      'Registro diário de 11/12/2026. Nenhuma pendência cadastrada no cronograma.'
    );
    expect(emptyDraft.accomplishments).toBe('');
    expect(emptyDraft.blockers).toBe('');
    expect(emptyDraft.nextSteps).toBe('');

    const items: GestaoScheduleItem[] = [
      makeScheduleItem({
        id: 'i1',
        title: 'Conferência URA',
        status: 'concluida',
        startedAt: '2026-12-11T08:00',
        completedAt: '2026-12-11T09:15',
        qualification: 'excelente',
        qualificationScore: 5,
        qualificationNotes: 'Sem divergências',
      }),
      makeScheduleItem({
        id: 'i2',
        title: 'Atualizar planilha',
        status: 'parcial',
        startedAt: '09:30',
        completedAt: '10:30',
        qualification: 'parcial',
        qualificationScore: 3,
        qualificationNotes: 'Faltou aba de retorno',
      }),
      makeScheduleItem({
        id: 'i3',
        title: 'Integração externa',
        status: 'cancelada',
        qualification: 'nao_atendida',
        qualificationScore: 1,
        qualificationNotes: 'API indisponível',
      }),
      makeScheduleItem({
        id: 'i4',
        title: 'Revisar escalas',
        status: 'reagendada',
        qualification: null,
        qualificationScore: null,
        qualificationNotes: '',
      }),
    ];

    const draft = generateDailyReportDraftFromSchedule('2026-12-11', items);
    expect(draft.summary).toBe(
      'Relatório de 11/12/2026: 1 de 4 atividades concluídas, 1 parciais, 1 pendentes/reagendadas.'
    );
    expect(draft.accomplishments).toContain(
      '- [Concluída] Conferência URA [11/12 08:00 → 11/12 09:15] · Qualificação: Excelente (5/5) — Sem divergências'
    );
    expect(draft.accomplishments).toContain(
      '- [Parcial] Atualizar planilha [09:30 → 10:30] · Qualificação: Parcial (3/5) — Faltou aba de retorno'
    );
    expect(draft.blockers).toContain('- Integração externa: API indisponível');
    expect(draft.nextSteps).toContain('- Revisar escalas (Reagendada)');
  });

  it('calcula duração em minutos e formata durações corretamente', () => {
    expect(getScheduleDurationMinutes('2026-12-11', '09:00', '10:45')).toBe(105);
    expect(
      getScheduleDurationMinutes('2026-12-11', '2026-12-11T08:30', '2026-12-11T10:30')
    ).toBe(120);
    expect(getScheduleDurationMinutes('2026-12-11', '11:00', '10:00')).toBeNull();
    expect(getScheduleDurationMinutes('2026-12-11', null, '10:00')).toBeNull();
    expect(getScheduleDurationMinutes('2026-12-11', 'invalid', '10:00')).toBeNull();

    expect(formatDurationMinutes(null)).toBe('—');
    expect(formatDurationMinutes(undefined)).toBe('—');
    expect(formatDurationMinutes(-5)).toBe('—');
    expect(formatDurationMinutes(0)).toBe('0 min');
    expect(formatDurationMinutes(45)).toBe('45 min');
    expect(formatDurationMinutes(60)).toBe('1h');
    expect(formatDurationMinutes(120)).toBe('2h');
    expect(formatDurationMinutes(105)).toBe('1h 45min');
  });

  it('cobre utilitários auxiliares de data, normalização e formatação de relatório diário', () => {
    expect(getTodayIso(new Date(2026, 11, 11))).toBe('2026-12-11');
    expect(getMonthKeyFromIso('2026-12-11')).toBe('2026-12');
    expect(shiftIsoDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftIsoDate('2026-01-01', -1)).toBe('2025-12-31');
    expect(formatIsoToBr('2026-12-11')).toBe('11/12/2026');
    expect(formatIsoToBr(null)).toBe('—');
    expect(formatDateTimeCompact('2026-12-11T09:15:00')).toBe('11/12 09:15');
    expect(formatDateTimeCompact('09:15')).toBe('09:15');
    expect(normalizeReportDateToIso('11/12/2026')).toBe('2026-12-11');
    expect(normalizeReportDateToIso('2026-12-11T14:00:00Z')).toBe('2026-12-11');
    expect(normalizeReportDateToIso('texto')).toBeNull();

    const dailyReport: GestaoDailyReport = {
      id: 'dr-1',
      userId: 'u-op1',
      userName: 'Carlos Operador',
      userRole: 'operador',
      date: '2026-12-11',
      summary: 'Dia produtivo.',
      accomplishments: '- Finalizada conferência.',
      blockers: '',
      nextSteps: '- Iniciar lote B.',
      moodStatus: 'otimo',
      createdAt: '2026-12-11T18:00:00Z',
      updatedAt: '2026-12-11T18:00:00Z',
      canEdit: true,
      canDelete: true,
    };

    const text = formatDailyReportAsText(dailyReport);
    expect(text).toContain('RELATÓRIO DIÁRIO — 11/12/2026');
    expect(text).toContain('Responsável: Carlos Operador');
    expect(text).toContain('RESUMO:\nDia produtivo.');
    expect(text).toContain('ENTREGAS E ATIVIDADES REALIZADAS:\n- Finalizada conferência.');
    expect(text).not.toContain('IMPEDIMENTOS / OBSERVAÇÕES:');
    expect(text).toContain('PRÓXIMOS PASSOS:\n- Iniciar lote B.');
  });
});

function makeColumn(overrides: Partial<GestaoKanbanColumn> = {}): GestaoKanbanColumn {
  return {
    id: 'col-1',
    boardId: 'board-1',
    title: 'Coluna',
    description: '',
    color: null,
    mappedStatus: 'aberta',
    orderIndex: 0,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

function makeBoard(overrides: Partial<GestaoKanbanBoard> = {}): GestaoKanbanBoard {
  return {
    id: 'board-1',
    title: 'Quadro Projetos',
    description: '',
    ownerUserId: 'u-gerente',
    ownerName: 'Marina Gerente',
    ownerRole: 'gerente',
    isShared: true,
    isDefault: false,
    orderIndex: 1,
    columns: [],
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    canEdit: true,
    canDelete: true,
    ...overrides,
  };
}

describe('Kanban multi-quadros: contratos e constantes', () => {
  it('expõe o ID do quadro padrão, colunas padrão com mappedStatus/cor e paleta de cores com rótulos', () => {
    expect(DEFAULT_KANBAN_BOARD_ID).toBe('default');
    expect(KANBAN_COLUMN_IDS).toEqual(['backlog', 'todo', 'in_progress', 'review', 'done']);
    expect(KANBAN_COLUMNS.map((c) => c.id)).toEqual([...KANBAN_COLUMN_IDS]);
    expect(KANBAN_COLUMNS.map((c) => c.mappedStatus)).toEqual([
      'aberta',
      'aberta',
      'em_andamento',
      'em_revisao',
      'concluida',
    ]);
    for (const col of KANBAN_COLUMNS) {
      expect(KANBAN_COLUMN_COLORS).toContain(col.color);
      // mappedStatus das colunas padrão é coerente com a sincronização legada
      expect(syncDemandStatusFromKanban(col.id)).toBe(col.mappedStatus);
    }
    expect(KANBAN_COLUMN_COLORS).toHaveLength(8);
    for (const color of KANBAN_COLUMN_COLORS) {
      expect(KANBAN_COLUMN_COLOR_LABELS[color]).toBeTruthy();
    }
  });

  it('identifica IDs de colunas legadas (isDefaultKanbanColumnId)', () => {
    expect(isDefaultKanbanColumnId('backlog')).toBe(true);
    expect(isDefaultKanbanColumnId('done')).toBe(true);
    expect(isDefaultKanbanColumnId('col-custom')).toBe(false);
    expect(isDefaultKanbanColumnId('')).toBe(false);
    expect(isDefaultKanbanColumnId(null)).toBe(false);
    expect(isDefaultKanbanColumnId(undefined)).toBe(false);
  });

  it('mantém compatibilidade de syncDemandStatusFromKanban/syncKanbanColumnFromStatus com IDs customizados', () => {
    expect(syncDemandStatusFromKanban('col-custom')).toBe('aberta');
    expect(syncKanbanColumnFromStatus('bloqueada', 'col-custom')).toBe('col-custom');
    expect(syncKanbanColumnFromStatus('aberta', 'col-custom')).toBe('todo');
  });
});

describe('resolveKanbanColumnForStatus', () => {
  const columns = [
    { id: 'c-ideias', mappedStatus: 'aberta' as const },
    { id: 'c-triagem', mappedStatus: 'aberta' as const },
    { id: 'c-exec', mappedStatus: 'em_andamento' as const },
    { id: 'c-qa', mappedStatus: 'em_revisao' as const },
    { id: 'c-ok', mappedStatus: 'concluida' as const },
  ];

  it('mantém a coluna atual quando ela pertence ao quadro e já mapeia o status', () => {
    expect(resolveKanbanColumnForStatus(columns, 'aberta', 'c-triagem')).toBe('c-triagem');
    expect(resolveKanbanColumnForStatus(columns, 'em_andamento', 'c-exec')).toBe('c-exec');
  });

  it('move para a primeira coluna do quadro com o mappedStatus correspondente', () => {
    expect(resolveKanbanColumnForStatus(columns, 'aberta', 'c-exec')).toBe('c-ideias');
    expect(resolveKanbanColumnForStatus(columns, 'concluida', 'c-ideias')).toBe('c-ok');
    expect(resolveKanbanColumnForStatus(columns, 'em_revisao')).toBe('c-qa');
    // coluna atual fora do quadro, mas há coluna com o status
    expect(resolveKanbanColumnForStatus(columns, 'em_andamento', 'in_progress')).toBe('c-exec');
  });

  it('mantém a coluna atual (nunca perde o card) quando nenhuma coluna mapeia o status', () => {
    expect(resolveKanbanColumnForStatus(columns, 'bloqueada', 'c-qa')).toBe('c-qa');
    expect(resolveKanbanColumnForStatus(columns, 'cancelada', 'c-exec')).toBe('c-exec');
  });

  it('cai para a primeira coluna do quadro, ou "todo" se o quadro não tiver colunas', () => {
    expect(resolveKanbanColumnForStatus(columns, 'bloqueada', 'nao-existe')).toBe('c-ideias');
    expect(resolveKanbanColumnForStatus(columns, 'bloqueada')).toBe('c-ideias');
    expect(resolveKanbanColumnForStatus([], 'aberta', 'c-x')).toBe('todo');
    expect(resolveKanbanColumnForStatus([], 'concluida')).toBe('todo');
  });

  it('reproduz o comportamento legado no quadro padrão', () => {
    const defaults = KANBAN_COLUMNS.map((c) => ({ id: c.id, mappedStatus: c.mappedStatus }));
    expect(resolveKanbanColumnForStatus(defaults, 'concluida', 'todo')).toBe('done');
    expect(resolveKanbanColumnForStatus(defaults, 'em_andamento', 'backlog')).toBe('in_progress');
    expect(resolveKanbanColumnForStatus(defaults, 'aberta', 'backlog')).toBe('backlog');
    expect(resolveKanbanColumnForStatus(defaults, 'aberta', 'todo')).toBe('todo');
    expect(resolveKanbanColumnForStatus(defaults, 'bloqueada', 'review')).toBe('review');
  });
});

describe('resolveDemandStatusFromColumn', () => {
  const columns = [
    { id: 'c-ideias', mappedStatus: 'aberta' as const },
    { id: 'c-bloq', mappedStatus: 'bloqueada' as const },
    { id: 'c-ok', mappedStatus: 'concluida' as const },
    // coluna customizada que reaproveita um ID legado com outro mapeamento
    { id: 'done', mappedStatus: 'em_revisao' as const },
  ];

  it('retorna o mappedStatus da coluna encontrada (prioritário sobre o mapeamento legado)', () => {
    expect(resolveDemandStatusFromColumn(columns, 'c-ideias')).toBe('aberta');
    expect(resolveDemandStatusFromColumn(columns, 'c-bloq', 'em_andamento')).toBe('bloqueada');
    expect(resolveDemandStatusFromColumn(columns, 'c-ok')).toBe('concluida');
    expect(resolveDemandStatusFromColumn(columns, 'done')).toBe('em_revisao');
  });

  it('usa syncDemandStatusFromKanban para IDs legados ausentes do quadro', () => {
    expect(resolveDemandStatusFromColumn(columns, 'in_progress', 'cancelada')).toBe('em_andamento');
    expect(resolveDemandStatusFromColumn(columns, 'review')).toBe('em_revisao');
    expect(resolveDemandStatusFromColumn([], 'done')).toBe('concluida');
    expect(resolveDemandStatusFromColumn([], 'backlog', 'bloqueada')).toBe('aberta');
  });

  it('usa fallbackStatus (ou "aberta") para colunas desconhecidas', () => {
    expect(resolveDemandStatusFromColumn(columns, 'col-removida', 'em_andamento')).toBe('em_andamento');
    expect(resolveDemandStatusFromColumn(columns, 'col-removida')).toBe('aberta');
    expect(resolveDemandStatusFromColumn([], '')).toBe('aberta');
  });
});

describe('findDemandKanbanLocation', () => {
  const defaultBoard = makeBoard({
    id: 'default',
    title: 'Quadro Geral',
    isDefault: true,
    orderIndex: 0,
    columns: KANBAN_COLUMNS.map((c, idx) =>
      makeColumn({
        id: c.id,
        boardId: 'default',
        title: c.label,
        description: c.description,
        color: c.color,
        mappedStatus: c.mappedStatus,
        orderIndex: idx,
      })
    ),
  });
  const projectBoard = makeBoard({
    id: 'board-proj',
    title: 'Projetos 2027',
    columns: [
      makeColumn({ id: 'p-ideias', boardId: 'board-proj', title: 'Ideias', orderIndex: 0 }),
      makeColumn({
        id: 'p-exec',
        boardId: 'board-proj',
        title: 'Execução',
        mappedStatus: 'em_andamento',
        orderIndex: 1,
      }),
    ],
  });
  const boards = [defaultBoard, projectBoard];

  it('localiza quadro e coluna customizados', () => {
    const loc = findDemandKanbanLocation({ kanbanBoardId: 'board-proj', kanbanColumn: 'p-exec' }, boards);
    expect(loc.board?.id).toBe('board-proj');
    expect(loc.column?.id).toBe('p-exec');
    expect(loc.boardTitle).toBe('Projetos 2027');
    expect(loc.columnTitle).toBe('Execução');
  });

  it('localiza o quadro padrão e usa DEFAULT_KANBAN_BOARD_ID quando kanbanBoardId está vazio', () => {
    const loc = findDemandKanbanLocation({ kanbanBoardId: '', kanbanColumn: 'review' }, boards);
    expect(loc.board?.id).toBe('default');
    expect(loc.column?.id).toBe('review');
    expect(loc.boardTitle).toBe('Quadro Geral');
    expect(loc.columnTitle).toBe('Em Revisão');
  });

  it('faz fallback para KANBAN_COLUMNS quando o quadro padrão não está carregado', () => {
    const loc = findDemandKanbanLocation({ kanbanBoardId: 'default', kanbanColumn: 'in_progress' }, []);
    expect(loc.board).toBeNull();
    expect(loc.column).toBeNull();
    expect(loc.boardTitle).toBe('Quadro Padrão');
    expect(loc.columnTitle).toBe('Em Andamento');
  });

  it('trata quadro removido e coluna inexistente sem lançar erro', () => {
    const removed = findDemandKanbanLocation({ kanbanBoardId: 'board-x', kanbanColumn: 'col-x' }, boards);
    expect(removed.board).toBeNull();
    expect(removed.column).toBeNull();
    expect(removed.boardTitle).toBe('Quadro removido');
    expect(removed.columnTitle).toBe('col-x');

    const missingColumn = findDemandKanbanLocation(
      { kanbanBoardId: 'board-proj', kanbanColumn: 'done' },
      boards
    );
    expect(missingColumn.board?.id).toBe('board-proj');
    expect(missingColumn.column).toBeNull();
    expect(missingColumn.boardTitle).toBe('Projetos 2027');
    expect(missingColumn.columnTitle).toBe('Concluído');

    const emptyColumn = findDemandKanbanLocation({ kanbanBoardId: 'board-proj', kanbanColumn: '' }, boards);
    expect(emptyColumn.columnTitle).toBe('—');
  });
});

describe('filterDemands com kanbanBoardId', () => {
  const dDefault = makeDemand({ id: 'd-default', inKanban: true, kanbanBoardId: 'default' });
  const dLegacy = makeDemand({
    id: 'd-legacy',
    inKanban: true,
    kanbanBoardId: undefined as unknown as string,
  });
  const dProj = makeDemand({
    id: 'd-proj',
    inKanban: true,
    kanbanBoardId: 'board-proj',
    kanbanColumn: 'p-exec',
    priority: 'critica',
  });
  const dProjOff = makeDemand({
    id: 'd-proj-off',
    inKanban: false,
    kanbanBoardId: 'board-proj',
  });
  const list = [dDefault, dLegacy, dProj, dProjOff];

  it('não filtra por quadro quando kanbanBoardId é omitido ou "all"', () => {
    expect(filterDemands(list, {}).map((d) => d.id)).toEqual(['d-default', 'd-legacy', 'd-proj', 'd-proj-off']);
    expect(filterDemands(list, { kanbanBoardId: 'all' }).map((d) => d.id)).toEqual([
      'd-default',
      'd-legacy',
      'd-proj',
      'd-proj-off',
    ]);
  });

  it('filtra pelo quadro informado tratando kanbanBoardId ausente como quadro padrão', () => {
    expect(filterDemands(list, { kanbanBoardId: 'default' }).map((d) => d.id)).toEqual([
      'd-default',
      'd-legacy',
    ]);
    expect(filterDemands(list, { kanbanBoardId: 'board-proj' }).map((d) => d.id)).toEqual([
      'd-proj',
      'd-proj-off',
    ]);
    expect(filterDemands(list, { kanbanBoardId: 'board-inexistente' })).toEqual([]);
  });

  it('combina kanbanBoardId com onlyKanban e demais filtros', () => {
    expect(
      filterDemands(list, { kanbanBoardId: 'board-proj', onlyKanban: true }).map((d) => d.id)
    ).toEqual(['d-proj']);
    expect(
      filterDemands(list, { kanbanBoardId: 'board-proj', priority: 'critica' }).map((d) => d.id)
    ).toEqual(['d-proj']);
    expect(filterDemands(list, { kanbanBoardId: 'default', priority: 'critica' })).toEqual([]);
  });
});
