import React, { useMemo } from 'react';
import {
  CalendarHeart,
  FilePlus2,
  FileText,
  Layers,
  LayoutDashboard,
  MessageCircle,
  PlayCircle,
  RefreshCw,
  Shuffle,
  StickyNote,
  Trophy,
  CheckSquare,
} from 'lucide-react';
import { AuthUser, ROLE_LABELS, canSeeTool } from '../../types/auth';
import { NotificationType } from '../../types/task';
import { useDashboardSummary } from '../../hooks/useDashboardSummary';
import { DashboardKpiGrid } from './DashboardKpiGrid';
import { DashboardActionQueue } from './DashboardActionQueue';
import { DashboardWhatsappCard } from './DashboardWhatsappCard';
import { DashboardOperationsCard } from './DashboardOperationsCard';
import { DashboardRecentLists } from './DashboardRecentLists';

export interface DashboardHubProps {
  currentUser: AuthUser;
  onSelectTool: (toolId: string) => void;
  onNotify?: (message: string, type?: NotificationType) => void;
  liveDraftTaskCount?: number;
  liveTemplateTitle?: string;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function formatCurrentDatePtBr(): string {
  const formatted = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function formatIsoShortBr(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  return `${match[3]}/${match[2]}`;
}

export const DashboardHub: React.FC<DashboardHubProps> = ({
  currentUser,
  onSelectTool,
  onNotify,
  liveDraftTaskCount,
  liveTemplateTitle,
}) => {
  const { summary, isLoading, isRefreshing, error, refresh } = useDashboardSummary(currentUser.id);

  const firstName = useMemo(() => {
    const raw = (currentUser.displayName || currentUser.username || '').trim();
    return raw.split(/\s+/)[0] || 'Colaborador';
  }, [currentUser.displayName, currentUser.username]);

  const quickActions = useMemo(() => {
    const candidates = [
      { id: 'relatorios', label: 'Novo Relatório', icon: <FilePlus2 size={15} />, primary: true },
      { id: 'gestao', label: 'Gestão', icon: <Layers size={15} />, primary: false },
      { id: 'tarefas', label: 'Tarefas', icon: <CheckSquare size={15} />, primary: false },
      { id: 'anotacoes', label: 'Anotações', icon: <StickyNote size={15} />, primary: false },
      { id: 'whatsapp', label: 'WhatsApps', icon: <MessageCircle size={15} />, primary: false },
      { id: 'escala', label: 'Escala', icon: <Shuffle size={15} />, primary: false },
      { id: 'ranking', label: 'Ranking', icon: <Trophy size={15} />, primary: false },
    ];
    return candidates.filter((a) => canSeeTool(currentUser.role, a.id));
  }, [currentUser.role]);

  const handleRefresh = async () => {
    await refresh();
    onNotify?.('Painel atualizado.', 'info');
  };

  if (isLoading && !summary) {
    return (
      <div className="dash-hub">
        <div className="dash-loading-card">
          <RefreshCw size={22} className="dash-spin" />
          <span>Carregando visão geral do BenHermes...</span>
        </div>
      </div>
    );
  }

  if (error && !summary) {
    return (
      <div className="dash-hub">
        <div className="dash-error-card">
          <p>{error}</p>
          <button type="button" className="btn btn-primary" onClick={() => void refresh()}>
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  if (!summary) return null;

  const draftTaskCount =
    liveDraftTaskCount !== undefined ? liveDraftTaskCount : summary.draft.activeTaskCount;
  const draftTemplateTitle = liveTemplateTitle || summary.draft.activeTemplateTitle;
  const draftHasContent =
    draftTaskCount > 0 || summary.draft.filledFieldsCount > 0 || summary.draft.totalDraftTasks > 0;

  const draftCard = (
    <section
      className={`dash-card dash-draft-card${
        currentUser.role === 'operador' ? ' is-featured' : ''
      }`}
      aria-label="Continuar de onde parei"
    >
      <div className="dash-draft-content">
        <div className="dash-card-title-icon">
          <span className="dash-icon-box is-blue">
            <FileText size={18} />
          </span>
          <div>
            <span className="dash-draft-kicker">Continuar de onde parei</span>
            <h2 className="dash-card-title">{draftTemplateTitle}</h2>
            <p className="dash-card-subtitle">
              {draftHasContent
                ? `${draftTaskCount} tarefa(s) no rascunho atual${
                    summary.draft.filledFieldsCount > 0
                      ? ` · ${summary.draft.filledFieldsCount} campo(s) preenchido(s)`
                      : ''
                  }`
                : 'Nenhum rascunho em andamento no modelo ativo.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-primary dash-draft-cta"
          onClick={() => onSelectTool('relatorios')}
        >
          <PlayCircle size={16} />
          {draftHasContent ? 'Continuar relatório' : 'Iniciar relatório'}
        </button>
      </div>
    </section>
  );

  const isOperador = currentUser.role === 'operador';

  return (
    <div className="dash-hub">
      {/* Header / Command Bar */}
      <header className="dash-header">
        <div className="dash-header-left">
          <div className="dash-hero-icon">
            <LayoutDashboard size={22} />
          </div>
          <div>
            <div className="dash-greeting-row">
              <h1 className="dash-title">
                {getGreeting()}, {firstName}
              </h1>
              <span className="dash-role-badge">{ROLE_LABELS[currentUser.role]}</span>
              {summary.todayHoliday && (
                <span
                  className="dash-holiday-badge is-today"
                  title={`Feriado local hoje: ${summary.todayHoliday.descricao}`}
                >
                  <CalendarHeart size={14} />
                  Feriado hoje: {summary.todayHoliday.descricao}
                </span>
              )}
              {!summary.todayHoliday && summary.nextHoliday && (
                <span
                  className="dash-holiday-badge"
                  title={`Próximo feriado local em ${formatIsoShortBr(summary.nextHoliday.data)}`}
                >
                  <CalendarHeart size={14} />
                  Próx. feriado: {formatIsoShortBr(summary.nextHoliday.data)} ·{' '}
                  {summary.nextHoliday.descricao}
                </span>
              )}
            </div>
            <p className="dash-date-line">
              {formatCurrentDatePtBr()}
              {currentUser.supervisorName ? ` · Supervisor: ${currentUser.supervisorName}` : ''}
            </p>
          </div>
        </div>

        <div className="dash-header-actions">
          <div className="dash-quick-actions" role="group" aria-label="Atalhos rápidos">
            {quickActions.map((action) => (
              <button
                key={action.id}
                type="button"
                className={`dash-quick-btn ${action.primary ? 'is-primary' : ''}`}
                onClick={() => onSelectTool(action.id)}
              >
                {action.icon}
                <span>{action.label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn btn-secondary dash-refresh-btn"
            onClick={() => void handleRefresh()}
            disabled={isRefreshing}
            title="Atualizar dados do painel"
          >
            <RefreshCw size={15} className={isRefreshing ? 'dash-spin' : ''} />
            <span>{isRefreshing ? 'Atualizando...' : 'Atualizar'}</span>
          </button>
        </div>
      </header>

      {/* KPI Grid */}
      <DashboardKpiGrid kpis={summary.kpis} role={currentUser.role} onSelectTool={onSelectTool} />

      {/* Para Operador: destaque imediato no rascunho antes da fila */}
      {isOperador && draftCard}

      {/* Painel Principal: Fila de Atenção + Saúde/Operações */}
      <div className={`dash-main-grid${isOperador ? ' is-single' : ''}`}>
        <DashboardActionQueue items={summary.actionQueue} onSelectTool={onSelectTool} />

        {!isOperador && (
          <div className="dash-side-stack">
            {draftCard}

            {summary.whatsapp && (
              <DashboardWhatsappCard
                whatsapp={summary.whatsapp}
                role={currentUser.role}
                onSelectTool={onSelectTool}
              />
            )}

            {summary.operations && (
              <DashboardOperationsCard
                operations={summary.operations}
                onSelectTool={onSelectTool}
              />
            )}
          </div>
        )}
      </div>

      {/* Listas Recentes (Top 5) */}
      <DashboardRecentLists
        recentTasks={summary.recentTasks}
        recentNotes={summary.recentNotes}
        recentReports={summary.recentReports}
        onSelectTool={onSelectTool}
      />
    </div>
  );
};
