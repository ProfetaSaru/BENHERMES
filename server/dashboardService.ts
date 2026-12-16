import type { AppDatabase, PublicUser } from './db.ts';
import type { criarIntegracaoBenCalls } from './integracaoBenCalls.ts';
import { canAccessGestao } from '../src/types/auth.ts';
import type {
  DashboardActionItem,
  DashboardAlertSeverity,
  DashboardHoliday,
  DashboardOperationsRanking,
  DashboardOperationsSummary,
  DashboardOperationsUra,
  DashboardSummary,
  DashboardWhatsappSummary,
} from '../src/types/dashboard.ts';

type IntegracaoBenCalls = ReturnType<typeof criarIntegracaoBenCalls>;

const BUILTIN_TEMPLATE_TITLES: Record<string, string> = {
  'atividades-padrao': 'Relatório de Atividades Padrão',
  'produtividade-atendimento': 'Relatório de Produtividade & TMA',
  'atividades-tabela': 'Relatório de Atividades em Tabela',
  'passagem-plantao': 'Passagem de Plantão & Troca de Turno',
  'novo-colaborador': 'Novo Colaborador (TI / Acessos)',
  'comunicado-geral': 'Comunicado Geral & Aviso Interno',
  'relatorio-incidente': 'Relatório de Incidente / Pós-Mortem',
};

const HORA_MS = 3_600_000;
const STALE_TASK_MS = 48 * HORA_MS;
const MAX_ACTION_ITEMS = 20;
const MAX_RECENT_ITEMS = 5;

const SEVERITY_ORDER: Record<DashboardAlertSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

function formatLocalIsoDate(now: Date): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function normalizeDateToIso(rawDate: string | null | undefined): string | null {
  if (!rawDate) return null;
  const trimmed = rawDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (brMatch) return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  const isoPrefix = /^(\d{4}-\d{2}-\d{2})T/.exec(trimmed);
  if (isoPrefix) return isoPrefix[1];
  return null;
}

function resolveTemplateTitle(templateId: string, customTemplates: any[]): string {
  if (BUILTIN_TEMPLATE_TITLES[templateId]) {
    return BUILTIN_TEMPLATE_TITLES[templateId];
  }
  if (Array.isArray(customTemplates)) {
    const found = customTemplates.find((t) => t && t.id === templateId && typeof t.title === 'string');
    if (found) return found.title;
  }
  return templateId || 'Relatório de Atividades Padrão';
}

function isMesaDoSupervisor(mesa: any, user: PublicUser): boolean {
  if (!mesa) return false;
  if (mesa.supervisorUserId && user.id) {
    return mesa.supervisorUserId === user.id;
  }
  const supName = String(mesa.supervisor || '').trim().toLowerCase();
  if (!supName) return false;
  return (
    (Boolean(user.displayName) && supName === user.displayName.trim().toLowerCase()) ||
    (Boolean(user.username) && supName === user.username.trim().toLowerCase())
  );
}

function getPosicoesAtivas(mesa: any): string[] {
  const centro = mesa.centro === 'SUPSUB' ? ['SUP', 'SUB'] : mesa.centro === 'SUP' ? ['SUP'] : [];
  const esqCount = Math.max(0, Number(mesa.esq) || 0);
  const dirCount = Math.max(0, Number(mesa.dir) || 0);
  const esq = Array.from({ length: esqCount }, (_, i) => `E${i + 1}`);
  const dir = Array.from({ length: dirCount }, (_, i) => `D${i + 1}`);
  const desativadas = new Set<string>(Array.isArray(mesa.desativadas) ? mesa.desativadas : []);
  return [...centro, ...esq, ...dir].filter((p) => !desativadas.has(p));
}

function getPosicoesQueContam(mesa: any): string[] {
  return getPosicoesAtivas(mesa).filter(
    (p) => p !== 'SUB' && (p !== 'SUP' || mesa.whatsappSupervisor !== 'NAO_TEM')
  );
}

function isAnaliseAtrasada(estado: any, nowMs: number): boolean {
  if (!estado || estado.situacao !== 'ANALISE' || !estado.analisePedidaEm) return false;
  const askedMs = Date.parse(estado.analisePedidaEm);
  return Number.isFinite(askedMs) && nowMs - askedMs >= 24 * HORA_MS;
}

function isRestricaoVencida(estado: any, nowMs: number): boolean {
  if (!estado || estado.situacao !== 'RESTRINGIDO' || !estado.restritoAte) return false;
  const untilMs = Date.parse(estado.restritoAte);
  return Number.isFinite(untilMs) && untilMs <= nowMs;
}

function summarizeWhatsapp(
  mapa: any | null,
  user: PublicUser,
  bencallsOpenCount: number,
  nowMs: number
): { summary: DashboardWhatsappSummary; alerts: DashboardActionItem[] } {
  const summary: DashboardWhatsappSummary = {
    ok: 0,
    banido: 0,
    analise: 0,
    analiseAtrasada: 0,
    permanente: 0,
    restringido: 0,
    vencidas: 0,
    naoTem: 0,
    vagasVazias: 0,
    celulares: 0,
    totalMonitored: 0,
    attentionCount: 0,
    mesaCount: 0,
    manutencaoAtiva: Boolean(mapa?.manutencaoAtual),
    atualizadoEm: typeof mapa?.atualizadoEm === 'string' ? mapa.atualizadoEm : null,
    bencallsOpenCount,
  };
  const alerts: DashboardActionItem[] = [];

  if (!mapa || typeof mapa !== 'object') {
    return { summary, alerts };
  }

  const salas: any[] = Array.isArray(mapa.salas) ? mapa.salas : [];
  const allMesas: any[] = salas.flatMap((s) => (Array.isArray(s?.mesas) ? s.mesas : []));
  const visibleMesas =
    user.role === 'supervisor' ? allMesas.filter((m) => isMesaDoSupervisor(m, user)) : allMesas;
  const visibleMesaIds = new Set(visibleMesas.map((m) => m.id));
  summary.mesaCount = visibleMesas.length;

  const tallyEstado = (estado: any, onde: string, quem: string, keyId: string) => {
    if (!estado || typeof estado !== 'object') return;
    const sit = estado.situacao;
    summary.totalMonitored++;

    if (sit === 'OK') summary.ok++;
    else if (sit === 'BANIDO') {
      summary.banido++;
      alerts.push({
        id: `wpp-ban-${keyId}`,
        severity: 'critical',
        source: 'whatsapp',
        title: `${onde} (${quem}) banido`,
        description: 'Aguardando pedido de análise no WhatsApp.',
        targetToolId: 'whatsapp',
        badge: 'Pedir análise',
        timestamp: estado.mudouEm ?? null,
      });
    } else if (sit === 'ANALISE') {
      summary.analise++;
      if (isAnaliseAtrasada(estado, nowMs)) {
        summary.analiseAtrasada++;
        alerts.push({
          id: `wpp-ana-${keyId}`,
          severity: 'critical',
          source: 'whatsapp',
          title: `${onde} (${quem}) em análise há +24h`,
          description: 'Pedido de análise ultrapassou 24 horas sem retorno.',
          targetToolId: 'whatsapp',
          badge: 'Análise > 24h',
          timestamp: estado.analisePedidaEm ?? estado.mudouEm ?? null,
        });
      }
    } else if (sit === 'PERMANENTE') {
      summary.permanente++;
      alerts.push({
        id: `wpp-perm-${keyId}`,
        severity: 'warning',
        source: 'whatsapp',
        title: `${onde} (${quem}) perdido`,
        description: 'Número perdido permanentemente — requer troca de chip.',
        targetToolId: 'whatsapp',
        badge: 'Perdido',
        timestamp: estado.mudouEm ?? null,
      });
    } else if (sit === 'RESTRINGIDO') {
      summary.restringido++;
      if (isRestricaoVencida(estado, nowMs)) {
        summary.vencidas++;
        alerts.push({
          id: `wpp-rest-${keyId}`,
          severity: 'critical',
          source: 'whatsapp',
          title: `${onde} (${quem}) com restrição vencida`,
          description: 'O prazo da restrição venceu e precisa de conferência.',
          targetToolId: 'whatsapp',
          badge: 'Restrição vencida',
          timestamp: estado.restritoAte ?? estado.mudouEm ?? null,
        });
      }
    } else if (sit === 'NAO_TEM') {
      summary.naoTem++;
    }
  };

  for (const mesa of visibleMesas) {
    const lugares = mesa?.lugares && typeof mesa.lugares === 'object' ? mesa.lugares : {};
    for (const posicao of getPosicoesQueContam(mesa)) {
      const lugar = lugares[posicao];
      if (!lugar) continue;
      const quem =
        posicao === 'SUP'
          ? String(mesa.supervisor || '').trim() || 'Supervisor'
          : String(lugar.operador || '').trim() || 'Vaga vazia';
      const onde = `${mesa.sigla || mesa.nome || 'Mesa'}-${posicao}`;
      tallyEstado(lugar.whatsapp, onde, quem, `${mesa.id}-${posicao}`);
      if (/^[ED]\d+$/.test(posicao) && !String(lugar.operador || '').trim()) {
        summary.vagasVazias++;
      }
    }
  }

  const allCelulares: any[] = Array.isArray(mapa.celulares) ? mapa.celulares : [];
  const visibleCelulares =
    user.role === 'supervisor'
      ? allCelulares.filter((c) => c?.mesaId !== null && visibleMesaIds.has(c.mesaId))
      : allCelulares;
  summary.celulares = visibleCelulares.length;

  for (const celular of visibleCelulares) {
    const vagas: any[] = Array.isArray(celular?.vagas) ? celular.vagas : [];
    for (const vaga of vagas) {
      if (vaga?.baia !== null) continue;
      const onde = `${celular.apelido || celular.cor || 'Celular'} · ${vaga.rotulo || 'Backup'}`;
      const quem = String(celular.nomeBackup || 'Backup');
      tallyEstado(vaga.whatsapp, onde, quem, `${celular.id}-${vaga.id}`);
    }
  }

  summary.attentionCount =
    summary.banido + summary.analiseAtrasada + summary.vencidas + summary.permanente;

  return { summary, alerts };
}

function buildOperationsSummary(
  appDb: AppDatabase,
  integracao: IntegracaoBenCalls,
  todayIso: string
): { operations: DashboardOperationsSummary; escalaAlerts: DashboardActionItem[] } {
  const escalaAlerts: DashboardActionItem[] = [];

  // 1. Escala de Bases
  const escalaRaw = appDb.getAppState<any | null>('escala_bases', null);
  const basesList: string[] = Array.isArray(escalaRaw?.cadastro?.bases)
    ? escalaRaw.cadastro.bases
    : [];
  const pessoasList: string[] = Array.isArray(escalaRaw?.cadastro?.pessoas)
    ? escalaRaw.cadastro.pessoas
    : [];
  const semLoteList: string[] = Array.isArray(escalaRaw?.cadastro?.semLote)
    ? escalaRaw.cadastro.semLote.filter((b: unknown) => typeof b === 'string' && b.trim())
    : [];
  const resultadosObj =
    escalaRaw?.resultados && typeof escalaRaw.resultados === 'object' ? escalaRaw.resultados : {};
  const historicoEscala: any[] = Array.isArray(escalaRaw?.historico) ? escalaRaw.historico : [];

  const todayResultado = resultadosObj[todayIso];
  const todayHistorico = historicoEscala.filter((h) => h?.data === todayIso);
  const hasTodayDraw = Boolean(todayResultado) || todayHistorico.length > 0;
  const todayAssignmentsCount = Array.isArray(todayResultado?.atribuicoes)
    ? todayResultado.atribuicoes.length
    : todayHistorico.length;

  const drawDates = [
    ...Object.keys(resultadosObj),
    ...historicoEscala.map((h) => h?.data).filter((d): d is string => typeof d === 'string'),
  ].sort();
  const lastDrawDate = drawDates.length > 0 ? drawDates[drawDates.length - 1] : null;

  if (semLoteList.length > 0) {
    escalaAlerts.push({
      id: 'escala-sem-lote',
      severity: 'warning',
      source: 'escala',
      title: `${semLoteList.length} base(s) sem lote na Escala`,
      description: `Bases aguardando lote novo: ${semLoteList.slice(0, 5).join(', ')}${
        semLoteList.length > 5 ? ` (+${semLoteList.length - 5})` : ''
      }.`,
      targetToolId: 'escala',
      badge: 'Sem lote',
      timestamp: null,
    });
  }

  // 2. Relatório URA
  const uraRaw = appDb.getAppState<any | null>('relatorio_ura', null);
  const uraHist: any[] = Array.isArray(uraRaw?.historico) ? uraRaw.historico : [];
  let uraSummary: DashboardOperationsUra | null = null;
  if (uraHist.length > 0) {
    const dates = uraHist
      .map((r) => r?.data)
      .filter((d): d is string => typeof d === 'string' && d.length > 0)
      .sort();
    const latestDate = dates[dates.length - 1];
    if (latestDate) {
      const dayRows = uraHist.filter((r) => r?.data === latestDate);
      const totalRow =
        dayRows.find((r) => r.tipo === 'total_geral') ||
        dayRows.find((r) => r.tipo === 'total_operadores');
      const opRows = dayRows.filter((r) => r.tipo === 'operador');

      if (totalRow) {
        uraSummary = {
          latestDate,
          leads: Number(totalRow.leads || 0),
          vendas: Number(totalRow.vendas || 0),
          clientes: Number(totalRow.clientes || 0),
          custo: Number(totalRow.custo || 0),
          tma: Number(totalRow.tma || 0),
          operatorsCount: opRows.length,
        };
      } else if (opRows.length > 0) {
        const leads = opRows.reduce((acc, r) => acc + Number(r.leads || 0), 0);
        const vendas = opRows.reduce((acc, r) => acc + Number(r.vendas || 0), 0);
        const clientes = opRows.reduce((acc, r) => acc + Number(r.clientes || 0), 0);
        const custo = opRows.reduce((acc, r) => acc + Number(r.custo || 0), 0);
        const tmaAvg =
          opRows.reduce((acc, r) => acc + Number(r.tma || 0), 0) / opRows.length;
        uraSummary = {
          latestDate,
          leads,
          vendas,
          clientes,
          custo,
          tma: Math.round(tmaAvg),
          operatorsCount: opRows.length,
        };
      }
    }
  }

  // 3. Ranking
  const rankingConfig = appDb.getAppState<any | null>('ranking_config', null);
  const rankingHist = appDb.getAppState<any[]>('ranking_historico', []);
  let rankingSummary: DashboardOperationsRanking | null = null;
  if (Array.isArray(rankingHist) && rankingHist.length > 0) {
    const sorted = [...rankingHist]
      .filter((r) => r && r.relatorio && r.relatorio.total)
      .sort((a, b) => String(b.geradoEm || b.dia || '').localeCompare(String(a.geradoEm || a.dia || '')));
    const latest = sorted[0];
    if (latest) {
      const total = latest.relatorio.total;
      const metaGeralRaw = Number(rankingConfig?.metas?.meta_geral);
      const metaGeral = Number.isFinite(metaGeralRaw) && metaGeralRaw > 0 ? metaGeralRaw : null;
      const projecao = Number(total.projecao || 0);
      const portabilidade = Number(total.portabilidade || 0);
      const progressPct =
        metaGeral !== null ? Math.min(999, Math.round((projecao / metaGeral) * 100)) : null;

      rankingSummary = {
        dia: String(latest.dia || latest.relatorio.dia || ''),
        geradoEm: String(latest.geradoEm || ''),
        portabilidade,
        projecao,
        andamento: Number(total.andamento || 0),
        margemCartao: Number(total.margemCartao || 0),
        elegiveis: Number(total.elegiveis || 0),
        vendedoresCount: Array.isArray(latest.relatorio.vendedores)
          ? latest.relatorio.vendedores.length
          : 0,
        metaGeral,
        progressPct,
      };
    }
  }

  // 4. Bases consolidadas & usuários
  const bases = appDb.listGeneratedBases();
  const users = appDb.listUsers();
  const activeUsersCount = users.filter((u) => u.active).length;

  // 5. Status integração BenCalls
  const bcStatus = integracao.status();

  return {
    operations: {
      escala: {
        totalBases: basesList.length,
        totalPessoas: pessoasList.length,
        semLoteCount: semLoteList.length,
        semLoteBases: semLoteList.slice(0, 10),
        hasTodayDraw,
        todayAssignmentsCount,
        lastDrawDate,
      },
      ura: uraSummary,
      ranking: rankingSummary,
      consolidatedBasesCount: bases.length,
      latestBaseName: bases[0]?.name ?? null,
      latestBaseAt: bases[0]?.createdAt ?? null,
      activeUsersCount,
      totalUsersCount: users.length,
      bencalls: {
        entradaAtiva: integracao.entradaAtiva,
        saidaAtiva: integracao.saidaAtiva,
        pendentes: integracao.pendentes(),
        ultimoEnvio: bcStatus.ultimoEnvio ?? null,
        ultimoErro: bcStatus.ultimoErro ?? null,
      },
    },
    escalaAlerts,
  };
}

export function buildDashboardSummary(
  appDb: AppDatabase,
  currentUser: PublicUser,
  integracao: IntegracaoBenCalls,
  now: Date = new Date()
): DashboardSummary {
  const nowMs = now.getTime();
  const todayIso = formatLocalIsoDate(now);
  const currentMonth = todayIso.slice(0, 7);

  // Feriados locais
  const feriadosRaw = appDb.getAppState<any[]>('feriados_locais', []);
  const feriados: DashboardHoliday[] = (Array.isArray(feriadosRaw) ? feriadosRaw : [])
    .filter((f) => f && typeof f.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.data))
    .map((f) => ({
      data: f.data,
      descricao: String(f.descricao || 'Feriado').trim() || 'Feriado',
    }))
    .sort((a, b) => a.data.localeCompare(b.data));

  const todayHoliday = feriados.find((f) => f.data === todayIso) ?? null;
  const nextHoliday = feriados.find((f) => f.data > todayIso) ?? null;

  // Rascunho do usuário
  const drafts = appDb.getUserDrafts(currentUser.id);
  const activeTemplateId = drafts.activeTemplateId || 'atividades-padrao';
  const tasksByTemplate =
    drafts.tasksByTemplate && typeof drafts.tasksByTemplate === 'object' ? drafts.tasksByTemplate : {};
  const fieldsByTemplate =
    drafts.fieldsByTemplate && typeof drafts.fieldsByTemplate === 'object' ? drafts.fieldsByTemplate : {};
  const activeTasks = Array.isArray(tasksByTemplate[activeTemplateId])
    ? tasksByTemplate[activeTemplateId]
    : [];
  const activeFields = fieldsByTemplate[activeTemplateId] || {};
  const filledFieldsCount = Object.values(activeFields).filter(
    (v) => typeof v === 'string' && v.trim().length > 0
  ).length;
  const totalDraftTasks = Object.values(tasksByTemplate).reduce(
    (sum, list) => sum + (Array.isArray(list) ? list.length : 0),
    0
  );

  // Relatórios (RBAC-filtered)
  const reports = appDb.listReportsForUser(currentUser);
  const reportsToday = reports.filter((r) => {
    const displayIso = normalizeDateToIso(r.displayDate);
    if (displayIso === todayIso) return true;
    const updatedIso = typeof r.updatedAt === 'string' ? r.updatedAt.slice(0, 10) : null;
    return updatedIso === todayIso;
  }).length;

  const recentReports = reports.slice(0, MAX_RECENT_ITEMS).map((r) => ({
    id: r.id,
    title: r.title,
    authorName: r.authorName,
    templateId: r.templateId,
    templateTitle: r.templateTitle,
    displayDate: r.displayDate,
    displayTime: r.displayTime,
    taskCount: r.taskCount,
    updatedAt: r.updatedAt,
  }));

  // Tarefas atribuídas (RBAC-filtered)
  const pendingTasks = appDb.getPendingAssignedTasksCountForUser(currentUser);
  const visibleTasks = appDb.getAssignedTasksForUser(currentUser);
  const openTasks = visibleTasks.filter((t) => t.status !== 'completo');
  const inProgressTasks = openTasks.filter((t) => t.status === 'em_execucao').length;

  const actionQueue: DashboardActionItem[] = [];

  // Gestão & Produtividade (somente perfis gerenciais; operador nunca acessa Gestão)
  const hasGestaoAccess = canAccessGestao(currentUser.role);
  let gestaoOpenDemands: number | null = null;
  let gestaoOverdueDemands: number | null = null;
  let gestaoCriticalDemands: number | null = null;
  let gestaoScheduleDone: number | null = null;
  let gestaoScheduleTotal: number | null = null;
  const overdueDemandIds = new Set<string>();
  const alertedDemandIds = new Set<string>();

  if (hasGestaoAccess) {
    const gestaoOverview = appDb.gestao.getOverview(currentUser, {
      month: currentMonth,
      date: todayIso,
    });
    const openDemands = gestaoOverview.demands.filter(
      (d) => d.status !== 'concluida' && d.status !== 'cancelada'
    );
    const overdueDemands = openDemands.filter((d) => Boolean(d.dueDate) && d.dueDate! < todayIso);
    const criticalDemands = openDemands.filter(
      (d) => d.priority === 'critica' || d.difficulty === 'critica'
    );

    for (const d of overdueDemands) {
      overdueDemandIds.add(d.id);
    }

    for (const demand of openDemands) {
      const isOverdue = Boolean(demand.dueDate) && demand.dueDate! < todayIso;
      const isCritical = demand.priority === 'critica' || demand.difficulty === 'critica';
      const isBlocked = demand.status === 'bloqueada';

      if (isOverdue || isCritical || isBlocked) {
        alertedDemandIds.add(demand.id);
        const severity: DashboardAlertSeverity =
          isCritical || (isOverdue && demand.priority === 'alta') ? 'critical' : 'warning';
        const badge = isOverdue
          ? 'Prazo vencido'
          : isCritical
          ? 'Crítica'
          : 'Bloqueada';
        actionQueue.push({
          id: `gestao-${demand.id}`,
          severity,
          source: 'gestao',
          title: demand.title,
          description: demand.dueDate
            ? `Demanda ${demand.assignedName ? `de ${demand.assignedName} ` : ''}com prazo ${demand.dueDate}.`
            : `Demanda ${demand.assignedName ? `atribuída a ${demand.assignedName}` : 'em aberto'} (${badge.toLowerCase()}).`,
          targetToolId: 'gestao',
          badge,
          timestamp: demand.updatedAt,
        });
      }
    }

    const todaySchedule = gestaoOverview.scheduleItems.filter((item) => item.date === todayIso);
    gestaoOpenDemands = openDemands.length;
    gestaoOverdueDemands = overdueDemands.length;
    gestaoCriticalDemands = criticalDemands.length;
    gestaoScheduleTotal = todaySchedule.length;
    gestaoScheduleDone = todaySchedule.filter((item) => item.status === 'concluida').length;
  }

  const isAssignedTaskOverdue = (t: (typeof visibleTasks)[number]): boolean => {
    if (t.status === 'completo') return false;
    if (t.status === 'em_execucao') {
      const updatedMs = Date.parse(t.updatedAt);
      if (Number.isFinite(updatedMs) && nowMs - updatedMs > t.durationMinutes * 60_000) {
        return true;
      }
    }
    const createdMs = Date.parse(t.createdAt);
    return Number.isFinite(createdMs) && nowMs - createdMs >= STALE_TASK_MS;
  };

  let overdueAssignedTasks = 0;
  for (const task of openTasks) {
    const overdue = isAssignedTaskOverdue(task);
    if (overdue) {
      const linkedDemandId = task.demandId ?? null;
      if (!linkedDemandId || !overdueDemandIds.has(linkedDemandId)) {
        overdueAssignedTasks++;
      }
      if (!linkedDemandId || !alertedDemandIds.has(linkedDemandId)) {
        actionQueue.push({
          id: `task-overdue-${task.id}`,
          severity: 'warning',
          source: 'tarefas',
          title: task.title,
          description: `Tarefa atribuída a ${task.assigneeName} (${
            task.status === 'em_execucao' ? 'tempo estimado excedido' : 'pendente há +48h'
          }).`,
          targetToolId: 'tarefas',
          badge: 'Atrasada',
          timestamp: task.updatedAt,
        });
      }
    }
  }

  const recentTasks = openTasks.slice(0, MAX_RECENT_ITEMS).map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    durationMinutes: t.durationMinutes,
    assigneeName: t.assigneeName,
    createdByName: t.createdByName,
    isOverdue: isAssignedTaskOverdue(t),
    updatedAt: t.updatedAt,
  }));

  // Anotações (RBAC-filtered)
  const unreadNotes = appDb.getUnreadNotesCountForUser(currentUser);
  const notes = appDb.listNotesForUser(currentUser);
  const sortedNotes = [...notes].sort((a, b) => {
    const aUnread = a.unreadCommentsCount > 0 ? 1 : 0;
    const bUnread = b.unreadCommentsCount > 0 ? 1 : 0;
    if (aUnread !== bUnread) return bUnread - aUnread;
    return String(b.updatedAt).localeCompare(String(a.updatedAt));
  });
  const recentNotes = sortedNotes.slice(0, MAX_RECENT_ITEMS).map((n) => ({
    id: n.id,
    title: n.title,
    category: n.category,
    color: n.color,
    authorName: n.authorName,
    commentsCount: n.commentsCount,
    unreadCommentsCount: n.unreadCommentsCount,
    updatedAt: n.updatedAt,
  }));

  // WhatsApp & BenCalls (somente admin, gerente, supervisor; operador nunca recebe)
  let whatsapp: DashboardWhatsappSummary | null = null;
  let bencallsOpenCount: number | null = null;

  if (currentUser.role !== 'operador') {
    const chamados = integracao.listarChamados(currentUser);
    bencallsOpenCount = chamados.length;

    for (const c of chamados) {
      actionQueue.push({
        id: `bencalls-${c.id}`,
        severity: c.whatsapp === 'BANIDO' ? 'critical' : 'warning',
        source: 'bencalls',
        title: `Chamado #${c.numero} · ${c.codigo}`,
        description: `BenCalls: ${c.situacao}${c.whatsapp ? ` (${c.whatsapp})` : ''}.`,
        targetToolId: 'whatsapp',
        badge: `#${c.numero}`,
        timestamp: c.abertoEm,
      });
    }

    const mapa = appDb.getAppState<any | null>('whatsapp_mapa', null);
    const wpp = summarizeWhatsapp(mapa, currentUser, chamados.length, nowMs);
    whatsapp = wpp.summary;
    actionQueue.push(...wpp.alerts);
  }

  // Pulso Operacional (somente admin)
  let operations: DashboardOperationsSummary | null = null;
  if (currentUser.role === 'admin') {
    const ops = buildOperationsSummary(appDb, integracao, todayIso);
    operations = ops.operations;
    actionQueue.push(...ops.escalaAlerts);
  }

  // Ordenar fila de ações: critical -> warning -> info, depois timestamp mais antigo/recente
  actionQueue.sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    return String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
  });

  const overdueTasks = (gestaoOverdueDemands ?? 0) + overdueAssignedTasks;
  const overdueTargetToolId =
    hasGestaoAccess && (gestaoOverdueDemands ?? 0) > 0 && overdueAssignedTasks === 0
      ? 'gestao'
      : 'tarefas';

  return {
    generatedAt: now.toISOString(),
    todayIso,
    user: {
      id: currentUser.id,
      username: currentUser.username,
      displayName: currentUser.displayName,
      role: currentUser.role,
      supervisorName: currentUser.supervisorName,
    },
    todayHoliday,
    nextHoliday,
    kpis: {
      pendingTasks,
      inProgressTasks,
      overdueTasks,
      overdueAssignedTasks,
      overdueTargetToolId,
      unreadNotes,
      gestaoOpenDemands,
      gestaoOverdueDemands,
      gestaoCriticalDemands,
      gestaoScheduleDone,
      gestaoScheduleTotal,
      reportsToday,
      reportsTotal: reports.length,
      whatsappAttentionCount: whatsapp ? whatsapp.attentionCount : null,
      bencallsOpenCount,
    },
    draft: {
      activeTemplateId,
      activeTemplateTitle: resolveTemplateTitle(activeTemplateId, drafts.customTemplates),
      activeTaskCount: activeTasks.length,
      totalDraftTasks,
      filledFieldsCount,
      hasContent: activeTasks.length > 0 || filledFieldsCount > 0 || totalDraftTasks > 0,
    },
    actionQueue: actionQueue.slice(0, MAX_ACTION_ITEMS),
    whatsapp,
    operations,
    recentTasks,
    recentNotes,
    recentReports,
  };
}
