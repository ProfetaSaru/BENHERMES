import React, { useCallback, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckSquare,
  GitBranch,
  Kanban,
  Layers,
  ListTodo,
  RefreshCw,
  Users,
} from 'lucide-react';
import { AuthUser, ROLE_LABELS } from '../../types/auth';
import { NotificationType, SavedReport } from '../../types/task';
import type { OnOpenResourceOrigin, ResourceLinkSummary } from '../../types/resourceLinks';
import {
  DEFAULT_KANBAN_BOARD_ID,
  type GestaoDemand,
  type GestaoSubTab,
} from '../../types/gestao';
import { useGestao } from '../../hooks/useGestao';
import { formatIsoToBr, isDemandOverdue } from '../../utils/gestao';
import { DemandasView } from './DemandasView';
import { KanbanView } from './KanbanView';
import { PopsFluxosView } from './PopsFluxosView';
import { CronogramaDiarioView } from './CronogramaDiarioView';
import { CalendarioRelatoriosView } from './CalendarioRelatoriosView';

export interface GestaoHubProps {
  currentUser: AuthUser;
  savedReports: SavedReport[];
  onNotify: (message: string, type?: NotificationType) => void;
  onDemandsChanged?: () => void;
  onOpenResourceOrigin?: OnOpenResourceOrigin;
}

const SUB_TABS: { id: GestaoSubTab; label: string; icon: React.ReactNode }[] = [
  { id: 'demandas', label: 'Demandas', icon: <ListTodo size={16} /> },
  { id: 'kanban', label: 'Kanban', icon: <Kanban size={16} /> },
  { id: 'pops', label: 'POPs & Fluxos', icon: <GitBranch size={16} /> },
  { id: 'cronograma', label: 'Cronograma Diário', icon: <CheckSquare size={16} /> },
  { id: 'calendario', label: 'Calendário & Relatórios', icon: <CalendarDays size={16} /> },
];

export const GestaoHub: React.FC<GestaoHubProps> = ({
  currentUser,
  savedReports,
  onNotify,
  onDemandsChanged,
  onOpenResourceOrigin,
}) => {
  const [activeTab, setActiveTab] = useState<GestaoSubTab>('demandas');
  const [selectedKanbanBoardId, setSelectedKanbanBoardId] = useState<string>(DEFAULT_KANBAN_BOARD_ID);
  const gestao = useGestao(currentUser.id, { onDemandsChanged });
  const { setEntityResourceLinks } = gestao;

  const handleDemandLinksChanged = useCallback(
    (demandId: string, links: ResourceLinkSummary[]) => {
      setEntityResourceLinks('demand', demandId, links);
    },
    [setEntityResourceLinks]
  );

  const handlePopLinksChanged = useCallback(
    (popId: string, links: ResourceLinkSummary[]) => {
      setEntityResourceLinks('pop', popId, links);
    },
    [setEntityResourceLinks]
  );

  const handleScheduleLinksChanged = useCallback(
    (itemId: string, links: ResourceLinkSummary[]) => {
      setEntityResourceLinks('schedule_item', itemId, links);
    },
    [setEntityResourceLinks]
  );

  const canFilterTeam = currentUser.role !== 'operador' && gestao.teamUsers.length > 1;

  const stats = useMemo(() => {
    const openDemands = gestao.demands.filter(
      (d) => d.status !== 'concluida' && d.status !== 'cancelada'
    );
    const criticalOrOverdue = openDemands.filter(
      (d) => d.priority === 'critica' || d.difficulty === 'critica' || isDemandOverdue(d)
    );
    const kanbanActive = gestao.demands.filter(
      (d) => d.inKanban && d.status !== 'concluida' && d.status !== 'cancelada'
    );
    const activePops = gestao.pops.filter((p) => p.status === 'ativo');
    const todayItems = gestao.scheduleItems.filter((item) => item.date === gestao.selectedDate);
    const todayDone = todayItems.filter((item) => item.status === 'concluida');
    const monthReports = gestao.dailyReports.filter((r) => r.date.startsWith(gestao.selectedMonth));

    return {
      openDemandsCount: openDemands.length,
      criticalOrOverdueCount: criticalOrOverdue.length,
      kanbanActiveCount: kanbanActive.length,
      activePopsCount: activePops.length,
      todayDoneCount: todayDone.length,
      todayTotalCount: todayItems.length,
      monthReportsCount: monthReports.length,
    };
  }, [gestao.demands, gestao.pops, gestao.scheduleItems, gestao.dailyReports, gestao.selectedDate, gestao.selectedMonth]);

  const handleOpenInKanban = useCallback((demand: GestaoDemand) => {
    setSelectedKanbanBoardId(demand.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID);
    setActiveTab('kanban');
  }, []);

  const handleMoveToKanban = useCallback(
    async (demand: GestaoDemand, boardId: string, columnId: string) => {
      const wasInKanban = demand.inKanban;
      const targetBoard =
        gestao.kanbanBoards.find((b) => b.id === boardId) ??
        gestao.kanbanBoards.find((b) => b.id === DEFAULT_KANBAN_BOARD_ID) ??
        gestao.kanbanBoards[0];
      const targetBoardId = targetBoard?.id ?? boardId ?? DEFAULT_KANBAN_BOARD_ID;
      const targetColumnObj = targetBoard?.columns.find((c) => c.id === columnId);

      await gestao.updateDemandKanban(demand.id, {
        inKanban: true,
        kanbanBoardId: targetBoardId,
        kanbanColumn: columnId,
      });
      setSelectedKanbanBoardId(targetBoardId);

      const boardLabel = targetBoard?.title || 'Quadro Kanban';
      const colLabel = targetColumnObj?.title || columnId;
      onNotify(
        wasInKanban
          ? `"${demand.title}" movida para "${boardLabel}" · coluna "${colLabel}".`
          : `"${demand.title}" enviada para "${boardLabel}" · coluna "${colLabel}".`,
        'success'
      );
    },
    [gestao, onNotify]
  );

  const handleAddToSchedule = useCallback(
    async (demand: GestaoDemand, targetDate: string, targetUserId?: string) => {
      const resolvedUserId = targetUserId || demand.assignedUserId || currentUser.id;
      await gestao.createScheduleItem({
        userId: resolvedUserId,
        date: targetDate,
        title: demand.title,
        notes: demand.description || '',
        demandId: demand.id,
        priority: demand.priority,
        difficulty: demand.difficulty,
        status: 'pendente',
      });
      onNotify(
        `"${demand.title}" adicionada ao Cronograma de ${formatIsoToBr(targetDate)}.`,
        'success'
      );
    },
    [gestao, currentUser.id, onNotify]
  );

  const handleOpenDayInCalendar = useCallback(
    (dateIso: string) => {
      gestao.setSelectedDate(dateIso);
      setActiveTab('calendario');
    },
    [gestao]
  );

  const handleOpenDayInSchedule = useCallback(
    (dateIso: string) => {
      gestao.setSelectedDate(dateIso);
      setActiveTab('cronograma');
    },
    [gestao]
  );

  const tabCounts: Record<GestaoSubTab, string | null> = {
    demandas: String(gestao.demands.length),
    kanban: String(gestao.demands.filter((d) => d.inKanban).length),
    pops: String(gestao.pops.length),
    cronograma: `${stats.todayDoneCount}/${stats.todayTotalCount}`,
    calendario: String(stats.monthReportsCount),
  };

  return (
    <div className="gestao-hub">
      <header className="gestao-hub-header">
        <div className="gestao-hub-title-block">
          <div className="gestao-hub-icon">
            <Layers size={22} />
          </div>
          <div>
            <p className="gestao-kicker">BenHermes · Operação & Produtividade</p>
            <h1 className="gestao-hub-title">Hub de Gestão & Produtividade</h1>
            <p className="gestao-hub-subtitle">
              Demandas priorizadas, Kanban de tarefas complexas, POPs & fluxos, cronograma diário qualificado e calendário integrado.
            </p>
          </div>
        </div>

        <div className="gestao-hub-controls">
          {canFilterTeam && (
            <label className="gestao-team-filter">
              <Users size={15} aria-hidden="true" />
              <span className="gestao-team-filter-label">Escopo:</span>
              <select
                className="gestao-select"
                value={gestao.selectedUserId}
                onChange={(e) => gestao.setSelectedUserId(e.target.value)}
                aria-label="Filtrar visualização por colaborador"
              >
                <option value="all">Toda a equipe visível ({gestao.teamUsers.length})</option>
                <option value={currentUser.id}>Meu espaço ({currentUser.displayName})</option>
                {gestao.teamUsers
                  .filter((u) => u.id !== currentUser.id)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName} ({ROLE_LABELS[u.role]})
                    </option>
                  ))}
              </select>
            </label>
          )}

          <button
            type="button"
            className="gestao-btn gestao-btn-secondary"
            onClick={() => void gestao.refresh()}
            disabled={gestao.loading}
            title="Atualizar dados do Hub"
          >
            <RefreshCw size={15} className={gestao.loading ? 'gestao-spin' : ''} />
            Atualizar
          </button>
        </div>
      </header>

      <section className="gestao-hub-kpi-strip" aria-label="Indicadores do Hub de Gestão">
        <button
          type="button"
          className={`gestao-hub-kpi ${activeTab === 'demandas' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('demandas')}
        >
          <span className="gestao-hub-kpi-label">Demandas Abertas</span>
          <strong className="gestao-hub-kpi-value">{stats.openDemandsCount}</strong>
          <span className="gestao-hub-kpi-meta">
            {stats.criticalOrOverdueCount > 0
              ? `${stats.criticalOrOverdueCount} crítica(s) / atrasada(s)`
              : 'Sem pendências críticas'}
          </span>
        </button>

        <button
          type="button"
          className={`gestao-hub-kpi ${activeTab === 'kanban' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('kanban')}
        >
          <span className="gestao-hub-kpi-label">Kanban em Fluxo</span>
          <strong className="gestao-hub-kpi-value">{stats.kanbanActiveCount}</strong>
          <span className="gestao-hub-kpi-meta">Tarefas complexas ativas</span>
        </button>

        <button
          type="button"
          className={`gestao-hub-kpi ${activeTab === 'pops' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('pops')}
        >
          <span className="gestao-hub-kpi-label">POPs Ativos</span>
          <strong className="gestao-hub-kpi-value">{stats.activePopsCount}</strong>
          <span className="gestao-hub-kpi-meta">{gestao.pops.length} total catalogado(s)</span>
        </button>

        <button
          type="button"
          className={`gestao-hub-kpi ${activeTab === 'cronograma' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('cronograma')}
        >
          <span className="gestao-hub-kpi-label">Cronograma ({formatIsoToBr(gestao.selectedDate)})</span>
          <strong className="gestao-hub-kpi-value">
            {stats.todayDoneCount}/{stats.todayTotalCount}
          </strong>
          <span className="gestao-hub-kpi-meta">Pendências concluídas no dia</span>
        </button>

        <button
          type="button"
          className={`gestao-hub-kpi ${activeTab === 'calendario' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('calendario')}
        >
          <span className="gestao-hub-kpi-label">Relatórios no Mês</span>
          <strong className="gestao-hub-kpi-value">{stats.monthReportsCount}</strong>
          <span className="gestao-hub-kpi-meta">Registros salvos no calendário</span>
        </button>
      </section>

      <nav className="gestao-subtabs" role="tablist" aria-label="Módulos de Gestão">
        {SUB_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`gestao-subtab-btn ${isActive ? 'is-active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tabCounts[tab.id] && (
                <span className="gestao-subtab-count">{tabCounts[tab.id]}</span>
              )}
            </button>
          );
        })}
      </nav>

      {gestao.error && (
        <div className="gestao-error-banner" role="alert">
          <span>{gestao.error}</span>
          <button
            type="button"
            className="gestao-btn gestao-btn-secondary gestao-btn-sm"
            onClick={() => void gestao.refresh()}
          >
            Tentar novamente
          </button>
        </div>
      )}

      {gestao.loading && gestao.demands.length === 0 && gestao.pops.length === 0 && gestao.scheduleItems.length === 0 ? (
        <div className="gestao-loading-box">Carregando Hub de Gestão...</div>
      ) : (
        <div className="gestao-tab-panel">
          {activeTab === 'demandas' && (
            <DemandasView
              currentUser={currentUser}
              demands={gestao.demands}
              pops={gestao.pops}
              teamUsers={gestao.teamUsers}
              assignableUsers={gestao.assignableUsers}
              kanbanBoards={gestao.kanbanBoards}
              selectedDate={gestao.selectedDate}
              saving={gestao.saving}
              onCreateDemand={gestao.createDemand}
              onUpdateDemand={gestao.updateDemand}
              onDeleteDemand={gestao.deleteDemand}
              onOpenInKanban={handleOpenInKanban}
              onMoveToKanban={handleMoveToKanban}
              onAddToSchedule={handleAddToSchedule}
              onOpenResourceOrigin={onOpenResourceOrigin}
              onDemandLinksChanged={handleDemandLinksChanged}
              onNotify={onNotify}
            />
          )}

          {activeTab === 'kanban' && (
            <KanbanView
              currentUser={currentUser}
              demands={gestao.demands}
              pops={gestao.pops}
              teamUsers={gestao.teamUsers}
              assignableUsers={gestao.assignableUsers}
              kanbanBoards={gestao.kanbanBoards}
              selectedBoardId={selectedKanbanBoardId}
              onSelectBoardId={setSelectedKanbanBoardId}
              onCreateBoard={gestao.createKanbanBoard}
              onUpdateBoard={gestao.updateKanbanBoard}
              onDeleteBoard={gestao.deleteKanbanBoard}
              onCreateColumn={gestao.createKanbanColumn}
              onUpdateColumn={gestao.updateKanbanColumn}
              onReorderColumns={gestao.reorderKanbanColumns}
              onDeleteColumn={gestao.deleteKanbanColumn}
              selectedDate={gestao.selectedDate}
              saving={gestao.saving}
              onCreateDemand={gestao.createDemand}
              onUpdateDemand={gestao.updateDemand}
              onUpdateKanban={gestao.updateDemandKanban}
              onDeleteDemand={gestao.deleteDemand}
              onAddToSchedule={handleAddToSchedule}
              onOpenResourceOrigin={onOpenResourceOrigin}
              onDemandLinksChanged={handleDemandLinksChanged}
              onNotify={onNotify}
            />
          )}

          {activeTab === 'pops' && (
            <PopsFluxosView
              currentUser={currentUser}
              pops={gestao.pops}
              demands={gestao.demands}
              saving={gestao.saving}
              onCreatePop={gestao.createPop}
              onUpdatePop={gestao.updatePop}
              onDeletePop={gestao.deletePop}
              onOpenResourceOrigin={onOpenResourceOrigin}
              onPopLinksChanged={handlePopLinksChanged}
              onNotify={onNotify}
            />
          )}

          {activeTab === 'cronograma' && (
            <CronogramaDiarioView
              currentUser={currentUser}
              selectedDate={gestao.selectedDate}
              onSelectDate={gestao.setSelectedDate}
              scheduleItems={gestao.scheduleItems}
              demands={gestao.demands}
              assignableUsers={gestao.assignableUsers}
              saving={gestao.saving}
              onCreateItem={gestao.createScheduleItem}
              onUpdateItem={gestao.updateScheduleItem}
              onDeleteItem={gestao.deleteScheduleItem}
              onOpenDayInCalendar={handleOpenDayInCalendar}
              onOpenResourceOrigin={onOpenResourceOrigin}
              onScheduleLinksChanged={handleScheduleLinksChanged}
              onNotify={onNotify}
            />
          )}

          {activeTab === 'calendario' && (
            <CalendarioRelatoriosView
              currentUser={currentUser}
              selectedDate={gestao.selectedDate}
              selectedMonth={gestao.selectedMonth}
              selectedUserId={gestao.selectedUserId}
              onSelectDate={gestao.setSelectedDate}
              onSelectMonth={gestao.setSelectedMonth}
              scheduleItems={gestao.scheduleItems}
              dailyReports={gestao.dailyReports}
              savedReports={savedReports}
              teamUsers={gestao.teamUsers}
              saving={gestao.saving}
              onUpsertDailyReport={gestao.upsertDailyReport}
              onDeleteDailyReport={gestao.deleteDailyReport}
              onOpenDayInSchedule={handleOpenDayInSchedule}
              onNotify={onNotify}
            />
          )}
        </div>
      )}
    </div>
  );
};
