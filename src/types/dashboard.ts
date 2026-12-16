export type DashboardUserRole = 'admin' | 'gerente' | 'supervisor' | 'operador';

export type DashboardAlertSeverity = 'critical' | 'warning' | 'info';

export type DashboardAlertSource =
  | 'whatsapp'
  | 'tarefas'
  | 'gestao'
  | 'escala'
  | 'bencalls';

export interface DashboardHoliday {
  data: string;
  descricao: string;
}

export interface DashboardActionItem {
  id: string;
  severity: DashboardAlertSeverity;
  source: DashboardAlertSource;
  title: string;
  description: string;
  targetToolId: string;
  badge?: string;
  timestamp?: string | null;
}

export interface DashboardKpis {
  pendingTasks: number;
  inProgressTasks: number;
  overdueTasks: number;
  overdueAssignedTasks: number;
  overdueTargetToolId: string;
  unreadNotes: number;
  gestaoOpenDemands: number | null;
  gestaoOverdueDemands: number | null;
  gestaoCriticalDemands: number | null;
  gestaoScheduleDone: number | null;
  gestaoScheduleTotal: number | null;
  reportsToday: number;
  reportsTotal: number;
  whatsappAttentionCount: number | null;
  bencallsOpenCount: number | null;
}

export interface DashboardDraftSummary {
  activeTemplateId: string;
  activeTemplateTitle: string;
  activeTaskCount: number;
  totalDraftTasks: number;
  filledFieldsCount: number;
  hasContent: boolean;
}

export interface DashboardWhatsappSummary {
  ok: number;
  banido: number;
  analise: number;
  analiseAtrasada: number;
  permanente: number;
  restringido: number;
  vencidas: number;
  naoTem: number;
  vagasVazias: number;
  celulares: number;
  totalMonitored: number;
  attentionCount: number;
  mesaCount: number;
  manutencaoAtiva: boolean;
  atualizadoEm: string | null;
  bencallsOpenCount: number;
}

export interface DashboardOperationsEscala {
  totalBases: number;
  totalPessoas: number;
  semLoteCount: number;
  semLoteBases: string[];
  hasTodayDraw: boolean;
  todayAssignmentsCount: number;
  lastDrawDate: string | null;
}

export interface DashboardOperationsUra {
  latestDate: string;
  leads: number;
  vendas: number;
  clientes: number;
  custo: number;
  tma: number;
  operatorsCount: number;
}

export interface DashboardOperationsRanking {
  dia: string;
  geradoEm: string;
  portabilidade: number;
  projecao: number;
  andamento: number;
  margemCartao: number;
  elegiveis: number;
  vendedoresCount: number;
  metaGeral: number | null;
  progressPct: number | null;
}

export interface DashboardOperationsBencalls {
  entradaAtiva: boolean;
  saidaAtiva: boolean;
  pendentes: number;
  ultimoEnvio: string | null;
  ultimoErro: string | null;
}

export interface DashboardOperationsSummary {
  escala: DashboardOperationsEscala;
  ura: DashboardOperationsUra | null;
  ranking: DashboardOperationsRanking | null;
  consolidatedBasesCount: number;
  latestBaseName: string | null;
  latestBaseAt: string | null;
  activeUsersCount: number;
  totalUsersCount: number;
  bencalls: DashboardOperationsBencalls;
}

export interface DashboardRecentTask {
  id: string;
  title: string;
  status: 'pendente' | 'em_execucao' | 'completo';
  durationMinutes: number;
  assigneeName: string;
  createdByName: string;
  isOverdue: boolean;
  updatedAt: string;
}

export interface DashboardRecentNote {
  id: string;
  title: string;
  category: string;
  color: string;
  authorName: string;
  commentsCount: number;
  unreadCommentsCount: number;
  updatedAt: string;
}

export interface DashboardRecentReport {
  id: string;
  title: string;
  authorName: string;
  templateId: string;
  templateTitle: string;
  displayDate: string;
  displayTime: string;
  taskCount: number;
  updatedAt: string;
}

export interface DashboardSummary {
  generatedAt: string;
  todayIso: string;
  user: {
    id: string;
    username: string;
    displayName: string;
    role: DashboardUserRole;
    supervisorName: string | null;
  };
  todayHoliday: DashboardHoliday | null;
  nextHoliday: DashboardHoliday | null;
  kpis: DashboardKpis;
  draft: DashboardDraftSummary;
  actionQueue: DashboardActionItem[];
  whatsapp: DashboardWhatsappSummary | null;
  operations: DashboardOperationsSummary | null;
  recentTasks: DashboardRecentTask[];
  recentNotes: DashboardRecentNote[];
  recentReports: DashboardRecentReport[];
}
