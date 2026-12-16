import React from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  CheckSquare,
  FileText,
  Layers,
  StickyNote,
} from 'lucide-react';
import { UserRole, canSeeTool } from '../../types/auth';
import { DashboardKpis } from '../../types/dashboard';

interface DashboardKpiGridProps {
  kpis: DashboardKpis;
  role: UserRole;
  onSelectTool: (toolId: string) => void;
}

export const DashboardKpiGrid: React.FC<DashboardKpiGridProps> = ({
  kpis,
  role,
  onSelectTool,
}) => {
  const showGestao = canSeeTool(role, 'gestao') && kpis.gestaoOpenDemands !== null;
  const openDemands = kpis.gestaoOpenDemands ?? 0;
  const overdueDemands = kpis.gestaoOverdueDemands ?? 0;
  const criticalDemands = kpis.gestaoCriticalDemands ?? 0;
  const scheduleDone = kpis.gestaoScheduleDone ?? 0;
  const scheduleTotal = kpis.gestaoScheduleTotal ?? 0;

  const schedulePct =
    scheduleTotal > 0 ? Math.round((scheduleDone / scheduleTotal) * 100) : null;

  const cards = [
    {
      id: 'pending-tasks',
      label: 'Tarefas Pendentes',
      value: String(kpis.pendingTasks),
      meta:
        kpis.inProgressTasks > 0
          ? `${kpis.inProgressTasks} em execução`
          : 'Atribuídas para você',
      icon: <CheckSquare size={18} />,
      tone: kpis.pendingTasks > 0 ? 'blue' : 'neutral',
      targetToolId: 'tarefas',
    },
    {
      id: 'overdue-tasks',
      label: 'Atrasadas / Urgentes',
      value: String(kpis.overdueTasks),
      meta:
        kpis.overdueTasks > 0
          ? showGestao
            ? `${overdueDemands} demanda(s) · ${kpis.overdueAssignedTasks} tarefa(s)`
            : `${kpis.overdueAssignedTasks} tarefa(s) atrasada(s)`
          : 'Nenhum prazo vencido',
      icon: <AlertTriangle size={18} />,
      tone: kpis.overdueTasks > 0 ? 'red' : 'green',
      targetToolId: showGestao ? kpis.overdueTargetToolId || 'gestao' : 'tarefas',
    },
    {
      id: 'unread-notes',
      label: 'Anotações Não Lidas',
      value: String(kpis.unreadNotes),
      meta: kpis.unreadNotes > 0 ? 'Novos comentários no mural' : 'Mural em dia',
      icon: <StickyNote size={18} />,
      tone: kpis.unreadNotes > 0 ? 'amber' : 'neutral',
      targetToolId: 'anotacoes',
    },
    ...(showGestao
      ? [
          {
            id: 'gestao-demands',
            label: 'Demandas Abertas',
            value: String(openDemands),
            meta:
              criticalDemands > 0
                ? `${criticalDemands} crítica(s)`
                : 'Fluxo Gestão & Kanban',
            icon: <Layers size={18} />,
            tone: criticalDemands > 0 ? 'amber' : 'blue',
            targetToolId: 'gestao',
          },
          {
            id: 'gestao-schedule',
            label: 'Cronograma Hoje',
            value: `${scheduleDone}/${scheduleTotal}`,
            meta: schedulePct !== null ? `${schedulePct}% concluído hoje` : 'Sem itens hoje',
            icon: <CalendarCheck2 size={18} />,
            tone:
              scheduleTotal > 0 && scheduleDone === scheduleTotal
                ? 'green'
                : 'neutral',
            targetToolId: 'gestao',
          },
        ]
      : []),
    {
      id: 'reports-today',
      label: 'Relatórios Hoje',
      value: String(kpis.reportsToday),
      meta: `${kpis.reportsTotal} salvo(s) no histórico`,
      icon: <FileText size={18} />,
      tone: kpis.reportsToday > 0 ? 'green' : 'neutral',
      targetToolId: 'relatorios',
    },
  ];

  return (
    <section
      className={`dash-kpi-grid${!showGestao ? ' is-compact' : ''}`}
      aria-label="Indicadores principais"
    >
      {cards.map((card) => (
        <button
          key={card.id}
          type="button"
          className={`dash-kpi-card tone-${card.tone}`}
          onClick={() => onSelectTool(card.targetToolId)}
        >
          <div className="dash-kpi-top">
            <span className="dash-kpi-label">{card.label}</span>
            <span className="dash-kpi-icon">{card.icon}</span>
          </div>
          <strong className="dash-kpi-value">{card.value}</strong>
          <span className="dash-kpi-meta">{card.meta}</span>
        </button>
      ))}
    </section>
  );
};
