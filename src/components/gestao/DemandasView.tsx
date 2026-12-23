import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useConfirm } from '../common/ConfirmDialogProvider';
import {
  AlertTriangle,
  ArrowRightLeft,
  ArrowUpDown,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  Edit3,
  FileText,
  Kanban,
  Plus,
  Search,
  Tag,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { AuthUser, ROLE_LABELS } from '../../types/auth';
import { NotificationType } from '../../types/task';
import {
  buildResourceLinkKey,
  type OnOpenResourceOrigin,
  type PendingResourceLinkDraft,
  type ResourceLinkSummary,
  type ResourceLinkType,
} from '../../types/resourceLinks';
import {
  CreateDemandInput,
  DEFAULT_KANBAN_BOARD_ID,
  DEMAND_DIFFICULTIES,
  DEMAND_DIFFICULTY_LABELS,
  DEMAND_PRIORITIES,
  DEMAND_PRIORITY_LABELS,
  DEMAND_STATUSES,
  DEMAND_STATUS_LABELS,
  DemandDifficulty,
  DemandPriority,
  DemandStatus,
  GestaoDemand,
  GestaoKanbanBoard,
  GestaoPop,
  GestaoTeamUser,
  KANBAN_COLUMNS,
  KanbanColumnId,
  UpdateDemandInput,
  resolveKanbanColumnForStatus,
  validateDateRange,
} from '../../types/gestao';
import {
  DemandSortField,
  SortDirection,
  attachDraftResourceLinks,
  filterDemands,
  findDemandKanbanLocation,
  formatIsoToBr,
  getTodayIso,
  isDemandDueToday,
  isDemandOverdue,
  sortDemands,
} from '../../utils/gestao';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { ResourceLinksSection } from '../links/ResourceLinksSection';

export interface DemandasViewProps {
  currentUser: AuthUser;
  demands: GestaoDemand[];
  pops: GestaoPop[];
  teamUsers: GestaoTeamUser[];
  assignableUsers: GestaoTeamUser[];
  kanbanBoards: GestaoKanbanBoard[];
  selectedDate: string;
  saving: boolean;
  onCreateDemand: (input: CreateDemandInput) => Promise<GestaoDemand>;
  onUpdateDemand: (id: string, input: UpdateDemandInput) => Promise<GestaoDemand>;
  onDeleteDemand: (id: string) => Promise<void>;
  onOpenInKanban: (demand: GestaoDemand) => void;
  onMoveToKanban: (demand: GestaoDemand, boardId: string, columnId: string) => Promise<void>;
  onAddToSchedule: (demand: GestaoDemand, targetDate: string, targetUserId?: string) => Promise<void>;
  onOpenResourceOrigin?: OnOpenResourceOrigin;
  onDemandLinksChanged?: (demandId: string, links: ResourceLinkSummary[]) => void;
  onNotify: (message: string, type?: NotificationType) => void;
}

interface DemandFormState {
  title: string;
  description: string;
  difficulty: DemandDifficulty;
  priority: DemandPriority;
  status: DemandStatus;
  startDate: string;
  dueDate: string;
  assignedUserId: string;
  popId: string;
  tagsText: string;
  inKanban: boolean;
  kanbanBoardId: string;
  kanbanColumn: KanbanColumnId;
}

function parseTagsInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

export const DemandasView: React.FC<DemandasViewProps> = ({
  currentUser,
  demands,
  pops,
  teamUsers,
  assignableUsers,
  kanbanBoards,
  selectedDate,
  saving,
  onCreateDemand,
  onUpdateDemand,
  onDeleteDemand,
  onOpenInKanban,
  onMoveToKanban,
  onAddToSchedule,
  onOpenResourceOrigin,
  onDemandLinksChanged,
  onNotify,
}) => {
  const todayIso = useMemo(() => getTodayIso(), []);
  const canDelegate = currentUser.role !== 'operador' && assignableUsers.length > 0;

  // Filtros e ordenação
  const [search, setSearch] = useState('');
  const [difficultyFilter, setDifficultyFilter] = useState<DemandDifficulty | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<DemandPriority | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<DemandStatus | 'all'>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [sortBy, setSortBy] = useState<DemandSortField>('priority');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  // Estado de ação por linha
  const [busyDemandId, setBusyDemandId] = useState<string | null>(null);

  // Modal de criação/edição
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingDemand, setEditingDemand] = useState<GestaoDemand | null>(null);
  const [draftLinks, setDraftLinks] = useState<PendingResourceLinkDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formState, setFormState] = useState<DemandFormState>({
    title: '',
    description: '',
    difficulty: 'medio',
    priority: 'medio',
    status: 'aberta',
    startDate: '',
    dueDate: '',
    assignedUserId: currentUser.id,
    popId: '',
    tagsText: '',
    inKanban: false,
    kanbanBoardId: DEFAULT_KANBAN_BOARD_ID,
    kanbanColumn: 'todo',
  });

  // Modal de confirmação de exclusão
  const [demandToDelete, setDemandToDelete] = useState<GestaoDemand | null>(null);

  // Modal dedicado de seleção de Quadro Kanban e Coluna
  const [kanbanTargetDemand, setKanbanTargetDemand] = useState<GestaoDemand | null>(null);
  const [kanbanTargetBoardId, setKanbanTargetBoardId] = useState<string>(DEFAULT_KANBAN_BOARD_ID);
  const [kanbanTargetColumnId, setKanbanTargetColumnId] = useState<string>('todo');
  const [kanbanModalSubmitting, setKanbanModalSubmitting] = useState(false);
  const [kanbanModalError, setKanbanModalError] = useState<string | null>(null);

  // Escape fecha modal de formulário (com guarda de alterações não salvas)
  const confirm = useConfirm();
  const formSnapshotRef = useRef('');
  useEffect(() => {
    if (isFormOpen) formSnapshotRef.current = JSON.stringify({ formState, links: draftLinks.length });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFormOpen]);
  const requestCloseForm = async () => {
    if (submitting) return;
    if (JSON.stringify({ formState, links: draftLinks.length }) !== formSnapshotRef.current) {
      const discard = await confirm({
        title: 'Descartar alterações?',
        message: 'Existem alterações não salvas neste formulário. Deseja fechar e descartar?',
        confirmLabel: 'Descartar',
        cancelLabel: 'Continuar editando',
        variant: 'danger',
      });
      if (!discard) return;
    }
    setIsFormOpen(false);
  };
  const requestCloseFormRef = useRef(requestCloseForm);
  requestCloseFormRef.current = requestCloseForm;

  useEffect(() => {
    if (!isFormOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        void requestCloseFormRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFormOpen]);

  // Escape fecha modal de seleção de quadro/coluna Kanban
  useEffect(() => {
    if (!kanbanTargetDemand) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !kanbanModalSubmitting) {
        setKanbanTargetDemand(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [kanbanTargetDemand, kanbanModalSubmitting]);

  // KPIs de resumo
  const kpis = useMemo(() => {
    const total = demands.length;
    const highOrCritical = demands.filter(
      (d) =>
        (d.priority === 'critica' || d.priority === 'alta') &&
        d.status !== 'concluida' &&
        d.status !== 'cancelada'
    ).length;
    const overdue = demands.filter((d) => isDemandOverdue(d, todayIso)).length;
    const inKanban = demands.filter((d) => d.inKanban).length;
    const completed = demands.filter((d) => d.status === 'concluida').length;

    return { total, highOrCritical, overdue, inKanban, completed };
  }, [demands, todayIso]);

  const hasActiveFilters =
    search.trim() !== '' ||
    difficultyFilter !== 'all' ||
    priorityFilter !== 'all' ||
    statusFilter !== 'all' ||
    assigneeFilter !== 'all' ||
    onlyOverdue;

  const filteredAndSorted = useMemo(() => {
    const filtered = filterDemands(demands, {
      search,
      difficulty: difficultyFilter,
      priority: priorityFilter,
      status: statusFilter,
      assigneeId: assigneeFilter,
      onlyOverdue,
      todayIso,
    });
    return sortDemands(filtered, sortBy, sortDirection);
  }, [
    demands,
    search,
    difficultyFilter,
    priorityFilter,
    statusFilter,
    assigneeFilter,
    onlyOverdue,
    todayIso,
    sortBy,
    sortDirection,
  ]);

  const clearFilters = () => {
    setSearch('');
    setDifficultyFilter('all');
    setPriorityFilter('all');
    setStatusFilter('all');
    setAssigneeFilter('all');
    setOnlyOverdue(false);
  };

  const openCreateModal = () => {
    const defaultAssignee = canDelegate
      ? assignableUsers.find((u) => u.id === currentUser.id)?.id || assignableUsers[0]?.id || currentUser.id
      : currentUser.id;
    const defaultBoard =
      kanbanBoards.find((b) => b.id === DEFAULT_KANBAN_BOARD_ID) ?? kanbanBoards[0];
    const defaultBoardId = defaultBoard?.id ?? DEFAULT_KANBAN_BOARD_ID;
    const defaultColumn = defaultBoard
      ? resolveKanbanColumnForStatus(defaultBoard.columns, 'aberta')
      : 'todo';

    setEditingDemand(null);
    setDraftLinks([]);
    setFormError(null);
    setFormState({
      title: '',
      description: '',
      difficulty: 'medio',
      priority: 'medio',
      status: 'aberta',
      startDate: selectedDate || todayIso,
      dueDate: '',
      assignedUserId: defaultAssignee,
      popId: '',
      tagsText: '',
      inKanban: false,
      kanbanBoardId: defaultBoardId,
      kanbanColumn: defaultColumn,
    });
    setIsFormOpen(true);
  };

  const openEditModal = (demand: GestaoDemand) => {
    const boardId = demand.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID;
    const board =
      kanbanBoards.find((b) => b.id === boardId) ??
      kanbanBoards.find((b) => b.id === DEFAULT_KANBAN_BOARD_ID) ??
      kanbanBoards[0];
    const resolvedBoardId = board?.id ?? boardId;
    const resolvedColumn = board
      ? resolveKanbanColumnForStatus(board.columns, demand.status, demand.kanbanColumn)
      : demand.kanbanColumn || 'todo';

    setEditingDemand(demand);
    setDraftLinks([]);
    setFormError(null);
    setFormState({
      title: demand.title,
      description: demand.description,
      difficulty: demand.difficulty,
      priority: demand.priority,
      status: demand.status,
      startDate: demand.startDate || '',
      dueDate: demand.dueDate || '',
      assignedUserId: demand.assignedUserId || currentUser.id,
      popId: demand.popId || '',
      tagsText: demand.tags.join(', '),
      inKanban: demand.inKanban,
      kanbanBoardId: resolvedBoardId,
      kanbanColumn: resolvedColumn,
    });
    setIsFormOpen(true);
  };

  const handleSortChange = (nextField: DemandSortField) => {
    if (nextField === sortBy) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortBy(nextField);
    if (nextField === 'dueDate' || nextField === 'startDate' || nextField === 'title') {
      setSortDirection('asc');
    } else {
      setSortDirection('desc');
    }
  };

  const handleFormSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedTitle = formState.title.trim();
    if (!trimmedTitle) {
      setFormError('Informe um título para a demanda.');
      return;
    }

    const startDate = formState.startDate.trim() || null;
    const dueDate = formState.dueDate.trim() || null;
    const dateError = validateDateRange(startDate, dueDate);
    if (dateError) {
      setFormError(dateError);
      onNotify(dateError, 'error');
      return;
    }

    const assignedUserId = canDelegate
      ? formState.assignedUserId || currentUser.id
      : currentUser.id;
    const tags = parseTagsInput(formState.tagsText);
    const popId = formState.popId.trim() || null;

    setFormError(null);
    setSubmitting(true);
    try {
      if (editingDemand) {
        await onUpdateDemand(editingDemand.id, {
          title: trimmedTitle,
          description: formState.description.trim(),
          difficulty: formState.difficulty,
          priority: formState.priority,
          status: formState.status,
          startDate,
          dueDate,
          assignedUserId,
          popId,
          tags,
          inKanban: formState.inKanban,
          ...(formState.inKanban
            ? {
                kanbanBoardId: formState.kanbanBoardId,
                kanbanColumn: formState.kanbanColumn,
              }
            : {}),
        });
        onNotify('Demanda atualizada com sucesso.', 'success');
      } else {
        const created = await onCreateDemand({
          title: trimmedTitle,
          description: formState.description.trim(),
          difficulty: formState.difficulty,
          priority: formState.priority,
          status: formState.status,
          startDate,
          dueDate,
          assignedUserId,
          popId,
          tags,
          inKanban: formState.inKanban,
          ...(formState.inKanban
            ? {
                kanbanBoardId: formState.kanbanBoardId,
                kanbanColumn: formState.kanbanColumn,
              }
            : {}),
        });
        if (draftLinks.length > 0) {
          const { attachedLinks, failedCount } = await attachDraftResourceLinks(
            'demand',
            created.id,
            draftLinks,
            created.resourceLinks ?? []
          );
          if (attachedLinks.length > 0) {
            onDemandLinksChanged?.(created.id, attachedLinks);
          }
          setDraftLinks([]);
          if (failedCount > 0) {
            onNotify(
              `Demanda criada, mas ${failedCount} referência(s) não puderam ser vinculadas.`,
              'error'
            );
          } else {
            onNotify('Demanda criada com sucesso.', 'success');
          }
        } else {
          onNotify('Demanda criada com sucesso.', 'success');
        }
      }
      setIsFormOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível salvar a demanda.';
      setFormError(msg);
      onNotify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInlineStatusChange = async (demand: GestaoDemand, nextStatus: DemandStatus) => {
    if (!demand.canEdit || demand.status === nextStatus) return;
    setBusyDemandId(demand.id);
    try {
      await onUpdateDemand(demand.id, { status: nextStatus });
      onNotify(`Status atualizado para "${DEMAND_STATUS_LABELS[nextStatus]}".`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao atualizar status da demanda.';
      onNotify(msg, 'error');
    } finally {
      setBusyDemandId(null);
    }
  };

  const openKanbanPickerModal = (demand: GestaoDemand) => {
    const preferredBoardId = demand.inKanban
      ? demand.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID
      : DEFAULT_KANBAN_BOARD_ID;
    const initialBoard =
      kanbanBoards.find((b) => b.id === preferredBoardId) ??
      kanbanBoards.find((b) => b.id === DEFAULT_KANBAN_BOARD_ID) ??
      kanbanBoards[0];
    const resolvedBoardId = initialBoard?.id ?? DEFAULT_KANBAN_BOARD_ID;
    const sortedCols = initialBoard
      ? [...initialBoard.columns].sort((a, b) => a.orderIndex - b.orderIndex)
      : KANBAN_COLUMNS.map((c) => ({ id: c.id, mappedStatus: c.mappedStatus }));
    const resolvedColumnId = resolveKanbanColumnForStatus(
      sortedCols,
      demand.status,
      demand.inKanban ? demand.kanbanColumn : undefined
    );

    setKanbanTargetDemand(demand);
    setKanbanTargetBoardId(resolvedBoardId);
    setKanbanTargetColumnId(resolvedColumnId);
    setKanbanModalError(null);
  };

  const handleKanbanModalSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!kanbanTargetDemand) return;
    const boardId = selectedKanbanModalBoard?.id ?? kanbanTargetBoardId;
    const columnId = selectedKanbanModalColumns.some((c) => c.id === kanbanTargetColumnId)
      ? kanbanTargetColumnId
      : selectedKanbanModalColumns[0]?.id ?? 'todo';

    setKanbanModalError(null);
    setKanbanModalSubmitting(true);
    setBusyDemandId(kanbanTargetDemand.id);
    try {
      await onMoveToKanban(kanbanTargetDemand, boardId, columnId);
      setKanbanTargetDemand(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao mover demanda no Kanban.';
      setKanbanModalError(msg);
      onNotify(msg, 'error');
    } finally {
      setKanbanModalSubmitting(false);
      setBusyDemandId(null);
    }
  };

  const handleAddToScheduleClick = async (demand: GestaoDemand) => {
    setBusyDemandId(demand.id);
    try {
      await onAddToSchedule(demand, selectedDate, demand.assignedUserId || currentUser.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao agendar demanda no cronograma.';
      onNotify(msg, 'error');
    } finally {
      setBusyDemandId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!demandToDelete) return;
    const target = demandToDelete;
    setDemandToDelete(null);
    setBusyDemandId(target.id);
    try {
      await onDeleteDemand(target.id);
      onNotify(`Demanda "${target.title}" excluída.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao excluir demanda.';
      onNotify(msg, 'error');
    } finally {
      setBusyDemandId(null);
    }
  };

  const editingAssigneeMissing =
    Boolean(editingDemand?.assignedUserId) &&
    !assignableUsers.some((u) => u.id === editingDemand?.assignedUserId);

  const liveEditingDemand = useMemo(
    () =>
      editingDemand
        ? demands.find((d) => d.id === editingDemand.id) ?? editingDemand
        : null,
    [editingDemand, demands]
  );

  const handleAddDraftLink = (draft: PendingResourceLinkDraft) => {
    const key = buildResourceLinkKey(draft.resourceType, draft.resourceId);
    setDraftLinks((prev) =>
      prev.some((item) => buildResourceLinkKey(item.resourceType, item.resourceId) === key)
        ? prev
        : [...prev, draft]
    );
  };

  const handleRemoveDraftLink = (resourceType: ResourceLinkType, resourceId: string) => {
    setDraftLinks((prev) =>
      prev.filter(
        (item) => !(item.resourceType === resourceType && item.resourceId === resourceId)
      )
    );
  };

  const selectedFormBoard = useMemo(
    () =>
      kanbanBoards.find((b) => b.id === formState.kanbanBoardId) ??
      kanbanBoards.find((b) => b.id === DEFAULT_KANBAN_BOARD_ID) ??
      kanbanBoards[0] ??
      null,
    [kanbanBoards, formState.kanbanBoardId]
  );

  const selectedFormBoardColumns = useMemo(() => {
    if (selectedFormBoard && selectedFormBoard.columns.length > 0) {
      return [...selectedFormBoard.columns].sort((a, b) => a.orderIndex - b.orderIndex);
    }
    return KANBAN_COLUMNS.map((c) => ({ id: c.id, title: c.label, mappedStatus: c.mappedStatus }));
  }, [selectedFormBoard]);

  const selectedKanbanModalBoard = useMemo(
    () =>
      kanbanBoards.find((b) => b.id === kanbanTargetBoardId) ??
      kanbanBoards.find((b) => b.id === DEFAULT_KANBAN_BOARD_ID) ??
      kanbanBoards[0] ??
      null,
    [kanbanBoards, kanbanTargetBoardId]
  );

  const selectedKanbanModalColumns = useMemo(() => {
    if (selectedKanbanModalBoard && selectedKanbanModalBoard.columns.length > 0) {
      return [...selectedKanbanModalBoard.columns].sort((a, b) => a.orderIndex - b.orderIndex);
    }
    return KANBAN_COLUMNS.map((c) => ({
      id: c.id,
      title: c.label,
      mappedStatus: c.mappedStatus,
    }));
  }, [selectedKanbanModalBoard]);

  const selectedKanbanModalColumn = useMemo(
    () =>
      selectedKanbanModalColumns.find((c) => c.id === kanbanTargetColumnId) ??
      selectedKanbanModalColumns[0] ??
      null,
    [selectedKanbanModalColumns, kanbanTargetColumnId]
  );

  return (
    <section className="gestao-section" aria-label="Gestão de Demandas">
      {/* KPIs de resumo */}
      <div className="gestao-kpi-grid">
        <div className="gestao-kpi-card">
          <span className="gestao-kpi-label">Total de Demandas</span>
          <strong className="gestao-kpi-value">{kpis.total}</strong>
          <span className="gestao-kpi-meta">Carteira visível</span>
        </div>

        <div className="gestao-kpi-card is-warning">
          <span className="gestao-kpi-label">Críticas / Alta Prioridade</span>
          <strong className="gestao-kpi-value">{kpis.highOrCritical}</strong>
          <span className="gestao-kpi-meta">Em aberto</span>
        </div>

        <div className="gestao-kpi-card is-danger">
          <span className="gestao-kpi-label">Atrasadas</span>
          <strong className="gestao-kpi-value">{kpis.overdue}</strong>
          <span className="gestao-kpi-meta">Prazo vencido</span>
        </div>

        <div className="gestao-kpi-card is-info">
          <span className="gestao-kpi-label">No Kanban</span>
          <strong className="gestao-kpi-value">{kpis.inKanban}</strong>
          <span className="gestao-kpi-meta">Tarefas complexas</span>
        </div>

        <div className="gestao-kpi-card is-success">
          <span className="gestao-kpi-label">Concluídas</span>
          <strong className="gestao-kpi-value">{kpis.completed}</strong>
          <span className="gestao-kpi-meta">Finalizadas</span>
        </div>
      </div>

      {/* Barra de cabeçalho e filtros */}
      <div className="gestao-toolbar">
        <div className="gestao-toolbar-top">
          <div className="gestao-toolbar-title">
            <ClipboardList size={20} />
            <div>
              <h3>Demandas &amp; Delegação</h3>
              <p className="gestao-toolbar-subtitle">
                Classifique dificuldade, prioridade, prazos e delegue demandas conforme sua hierarquia.
              </p>
            </div>
          </div>

          <div className="gestao-toolbar-actions">
            {hasActiveFilters && (
              <button
                type="button"
                className="gestao-btn gestao-btn-ghost gestao-btn-sm"
                onClick={clearFilters}
              >
                Limpar filtros
              </button>
            )}
            <Button
              variant="primary"
              className="gestao-btn gestao-btn-primary"
              icon={<Plus size={16} />}
              onClick={openCreateModal}
              disabled={saving}
            >
              Nova Demanda
            </Button>
          </div>
        </div>

        <div className="gestao-filters-grid">
          <div className="gestao-filter-field gestao-filter-search">
            <label htmlFor="demandas-search">Buscar</label>
            <div className="gestao-search-wrapper">
              <Search size={15} className="gestao-search-icon" />
              <input
                id="demandas-search"
                type="text"
                className="input-control gestao-search-input"
                placeholder="Título, descrição, POP, tag ou pessoa..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="gestao-filter-field">
            <label htmlFor="demandas-filter-difficulty">Dificuldade</label>
            <select
              id="demandas-filter-difficulty"
              className="input-control"
              value={difficultyFilter}
              onChange={(e) => setDifficultyFilter(e.target.value as DemandDifficulty | 'all')}
            >
              <option value="all">Todas</option>
              {DEMAND_DIFFICULTIES.map((diff) => (
                <option key={diff} value={diff}>
                  {DEMAND_DIFFICULTY_LABELS[diff]}
                </option>
              ))}
            </select>
          </div>

          <div className="gestao-filter-field">
            <label htmlFor="demandas-filter-priority">Prioridade</label>
            <select
              id="demandas-filter-priority"
              className="input-control"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as DemandPriority | 'all')}
            >
              <option value="all">Todas</option>
              {DEMAND_PRIORITIES.map((prio) => (
                <option key={prio} value={prio}>
                  {DEMAND_PRIORITY_LABELS[prio]}
                </option>
              ))}
            </select>
          </div>

          <div className="gestao-filter-field">
            <label htmlFor="demandas-filter-status">Status</label>
            <select
              id="demandas-filter-status"
              className="input-control"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as DemandStatus | 'all')}
            >
              <option value="all">Todos</option>
              {DEMAND_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {DEMAND_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>

          {teamUsers.length > 1 && (
            <div className="gestao-filter-field">
              <label htmlFor="demandas-filter-assignee">Responsável</label>
              <select
                id="demandas-filter-assignee"
                className="input-control"
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
              >
                <option value="all">Todos</option>
                {teamUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName} ({ROLE_LABELS[u.role]})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="gestao-filter-field">
            <label htmlFor="demandas-sort-by">Ordenar por</label>
            <div className="gestao-sort-row">
              <select
                id="demandas-sort-by"
                className="input-control"
                value={sortBy}
                onChange={(e) => handleSortChange(e.target.value as DemandSortField)}
              >
                <option value="priority">Prioridade</option>
                <option value="difficulty">Dificuldade</option>
                <option value="dueDate">Prazo término</option>
                <option value="startDate">Prazo início</option>
                <option value="updatedAt">Recentes</option>
              </select>
              <button
                type="button"
                className="gestao-icon-btn"
                onClick={() => setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                title={sortDirection === 'asc' ? 'Ordem crescente' : 'Ordem decrescente'}
                aria-label="Alternar direção da ordenação"
              >
                <ArrowUpDown size={15} />
              </button>
            </div>
          </div>
        </div>

        <div className="gestao-filters-footer">
          <label className="gestao-filter-checkbox">
            <input
              type="checkbox"
              checked={onlyOverdue}
              onChange={(e) => setOnlyOverdue(e.target.checked)}
            />
            <span>Apenas atrasadas</span>
          </label>
          <span className="gestao-results-count">
            Exibindo <strong>{filteredAndSorted.length}</strong> de {demands.length} demandas
          </span>
        </div>
      </div>

      {/* Lista rica de demandas */}
      {filteredAndSorted.length === 0 ? (
        <div className="gestao-empty-state">
          <ClipboardList size={34} />
          <h4>Nenhuma demanda encontrada</h4>
          <p>
            {hasActiveFilters
              ? 'Nenhuma demanda corresponde aos filtros selecionados.'
              : 'Crie a primeira demanda para organizar entregas, prazos e delegações.'}
          </p>
          {hasActiveFilters ? (
            <button
              type="button"
              className="gestao-btn gestao-btn-secondary"
              onClick={clearFilters}
            >
              Limpar filtros
            </button>
          ) : (
            <button
              type="button"
              className="gestao-btn gestao-btn-primary"
              onClick={openCreateModal}
            >
              <Plus size={15} />
              <span>Nova Demanda</span>
            </button>
          )}
        </div>
      ) : (
        <div className="gestao-demands-list">
          {filteredAndSorted.map((demand) => {
            const overdue = isDemandOverdue(demand, todayIso);
            const dueToday = isDemandDueToday(demand, todayIso);
            const isDelegated =
              demand.ownerUserId !== demand.assignedUserId ||
              demand.ownerUserId !== currentUser.id;
            const isRowBusy = saving || busyDemandId === demand.id;

            return (
              <article
                key={demand.id}
                className={`gestao-card gestao-demand-card${overdue ? ' is-overdue' : ''}${
                  dueToday ? ' is-due-today' : ''
                }`}
              >
                <div className="gestao-demand-header">
                  <div className="gestao-demand-title-group">
                    <div className="gestao-demand-badges">
                      <span className={`gestao-badge gestao-badge-diff-${demand.difficulty}`}>
                        Dificuldade: {DEMAND_DIFFICULTY_LABELS[demand.difficulty]}
                      </span>
                      <span className={`gestao-badge gestao-badge-prio-${demand.priority}`}>
                        Prioridade: {DEMAND_PRIORITY_LABELS[demand.priority]}
                      </span>
                      <span className={`gestao-badge gestao-badge-status-${demand.status}`}>
                        {DEMAND_STATUS_LABELS[demand.status]}
                      </span>
                      {demand.inKanban && (() => {
                        const loc = findDemandKanbanLocation(demand, kanbanBoards);
                        const isDefaultBoard =
                          (demand.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID) ===
                          DEFAULT_KANBAN_BOARD_ID;
                        const label = isDefaultBoard
                          ? `Kanban · ${loc.columnTitle}`
                          : `${loc.boardTitle} · ${loc.columnTitle}`;
                        return (
                          <span className="gestao-badge gestao-badge-kanban">
                            <Kanban size={12} />
                            <span>{label}</span>
                          </span>
                        );
                      })()}
                      {isDelegated && (
                        <span
                          className="gestao-badge gestao-badge-delegation"
                          title={`Criada por ${demand.ownerName} (${ROLE_LABELS[demand.ownerRole]})`}
                        >
                          <UserPlus size={12} />
                          <span>Criada por {demand.ownerName}</span>
                        </span>
                      )}
                    </div>

                    <h4 className="gestao-demand-title">{demand.title}</h4>
                    {demand.description && (
                      <p className="gestao-demand-desc">{demand.description}</p>
                    )}
                  </div>

                  <div className="gestao-demand-actions">
                    {demand.canEdit && (
                      <select
                        className="gestao-inline-select"
                        value={demand.status}
                        disabled={isRowBusy}
                        onChange={(e) =>
                          void handleInlineStatusChange(demand, e.target.value as DemandStatus)
                        }
                        aria-label={`Alterar status de ${demand.title}`}
                        title="Alterar status"
                      >
                        {DEMAND_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {DEMAND_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </select>
                    )}

                    {demand.canEdit && (
                      <button
                        type="button"
                        className="gestao-btn gestao-btn-secondary gestao-btn-sm"
                        disabled={isRowBusy}
                        onClick={() => openEditModal(demand)}
                        title="Editar demanda"
                      >
                        <Edit3 size={14} />
                        <span>Editar</span>
                      </button>
                    )}

                    {demand.inKanban && (
                      <button
                        type="button"
                        className="gestao-btn gestao-btn-secondary gestao-btn-sm"
                        disabled={isRowBusy}
                        onClick={() => onOpenInKanban(demand)}
                        title="Visualizar no Quadro Kanban"
                      >
                        <Kanban size={14} />
                        <span>Ver no Kanban</span>
                      </button>
                    )}

                    {demand.canEdit && (
                      <button
                        type="button"
                        className="gestao-btn gestao-btn-secondary gestao-btn-sm"
                        disabled={isRowBusy}
                        onClick={() => openKanbanPickerModal(demand)}
                        title={
                          demand.inKanban
                            ? 'Mover para outro Quadro Kanban ou coluna'
                            : 'Enviar para um Quadro Kanban'
                        }
                      >
                        {demand.inKanban ? <ArrowRightLeft size={14} /> : <Kanban size={14} />}
                        <span>{demand.inKanban ? 'Trocar Quadro' : 'Enviar ao Kanban'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="gestao-btn gestao-btn-secondary gestao-btn-sm"
                      disabled={isRowBusy}
                      onClick={() => void handleAddToScheduleClick(demand)}
                      title={`Agendar no cronograma de ${formatIsoToBr(selectedDate)}`}
                    >
                      <CalendarPlus size={14} />
                      <span>Agendar no Cronograma</span>
                    </button>

                    {demand.canDelete && (
                      <button
                        type="button"
                        className="gestao-btn gestao-btn-danger gestao-btn-sm"
                        disabled={isRowBusy}
                        onClick={() => setDemandToDelete(demand)}
                        title="Excluir demanda"
                        aria-label={`Excluir demanda ${demand.title}`}
                      >
                        <Trash2 size={14} />
                        <span>Excluir</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="gestao-demand-meta">
                  <span className="gestao-meta-item">
                    <UserCheck size={14} />
                    <span>Responsável:</span>
                    <strong>{demand.assignedName || 'Não atribuída'}</strong>
                    {demand.assignedRole && (
                      <span className="gestao-role-pill">{ROLE_LABELS[demand.assignedRole]}</span>
                    )}
                  </span>

                  <span
                    className={`gestao-meta-item gestao-deadline-badge${
                      overdue ? ' is-overdue' : dueToday ? ' is-due-today' : ''
                    }`}
                  >
                    {overdue ? <AlertTriangle size={14} /> : <Calendar size={14} />}
                    <span>
                      Prazo: {formatIsoToBr(demand.startDate)} → {formatIsoToBr(demand.dueDate)}
                    </span>
                    {overdue && <strong>(Atrasada)</strong>}
                    {!overdue && dueToday && <strong>(Vence hoje)</strong>}
                  </span>

                  {demand.popId && demand.popTitle && (
                    <span className="gestao-meta-item gestao-badge gestao-badge-pop">
                      <FileText size={13} />
                      <span>
                        POP: {demand.popCode ? `${demand.popCode} — ` : ''}
                        {demand.popTitle}
                      </span>
                    </span>
                  )}

                  {demand.completedAt && (
                    <span className="gestao-meta-item gestao-meta-completed">
                      <CheckCircle2 size={14} />
                      <span>Concluída em {formatIsoToBr(demand.completedAt)}</span>
                    </span>
                  )}
                </div>

                {demand.tags.length > 0 && (
                  <div className="gestao-tags-list">
                    {demand.tags.map((tag) => (
                      <span key={tag} className="gestao-tag">
                        <Tag size={11} />
                        <span>{tag}</span>
                      </span>
                    ))}
                  </div>
                )}

                <ResourceLinksSection
                  entityType="demand"
                  entityId={demand.id}
                  links={demand.resourceLinks}
                  canAdd={demand.canEdit}
                  currentUser={currentUser}
                  onLinksChanged={(links) => onDemandLinksChanged?.(demand.id, links)}
                  onOpenOrigin={onOpenResourceOrigin}
                  onNotify={onNotify}
                />
              </article>
            );
          })}
        </div>
      )}

      {/* Modal de Criação / Edição de Demanda */}
      {isFormOpen && (
        <div
          className="modal-overlay gestao-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gestao-demand-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              void requestCloseForm();
            }
          }}
        >
          <div className="modal-card gestao-modal-card">
            <div className="gestao-modal-header">
              <div>
                <p className="section-kicker">Gestão de Demandas</p>
                <h2 id="gestao-demand-modal-title" className="gestao-modal-title">
                  {editingDemand ? 'Editar Demanda' : 'Nova Demanda'}
                </h2>
              </div>
              <button
                type="button"
                className="gestao-modal-close"
                onClick={() => void requestCloseForm()}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <form className="gestao-form" onSubmit={handleFormSubmit}>
              {formError && (
                <div className="gestao-form-error" role="alert">
                  <AlertTriangle size={15} />
                  <span>{formError}</span>
                </div>
              )}

              <div className="gestao-form-grid">
                <div className="gestao-form-field gestao-form-field-full">
                  <label htmlFor="demand-form-title">Título *</label>
                  <input
                    id="demand-form-title"
                    type="text"
                    className="input-control"
                    placeholder="Ex.: Revisar SLA de chamados críticos"
                    value={formState.title}
                    onChange={(e) => setFormState((prev) => ({ ...prev, title: e.target.value }))}
                    required
                    autoFocus
                  />
                </div>

                <div className="gestao-form-field gestao-form-field-full">
                  <label htmlFor="demand-form-description">Descrição</label>
                  <textarea
                    id="demand-form-description"
                    className="textarea-control"
                    rows={3}
                    placeholder="Contexto, critérios de entrega e observações..."
                    value={formState.description}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, description: e.target.value }))
                    }
                  />
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="demand-form-difficulty">Dificuldade *</label>
                  <select
                    id="demand-form-difficulty"
                    className="input-control"
                    value={formState.difficulty}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        difficulty: e.target.value as DemandDifficulty,
                      }))
                    }
                  >
                    {DEMAND_DIFFICULTIES.map((diff) => (
                      <option key={diff} value={diff}>
                        {DEMAND_DIFFICULTY_LABELS[diff]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="demand-form-priority">Prioridade *</label>
                  <select
                    id="demand-form-priority"
                    className="input-control"
                    value={formState.priority}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        priority: e.target.value as DemandPriority,
                      }))
                    }
                  >
                    {DEMAND_PRIORITIES.map((prio) => (
                      <option key={prio} value={prio}>
                        {DEMAND_PRIORITY_LABELS[prio]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="demand-form-status">Status *</label>
                  <select
                    id="demand-form-status"
                    className="input-control"
                    value={formState.status}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        status: e.target.value as DemandStatus,
                      }))
                    }
                  >
                    {DEMAND_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {DEMAND_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="demand-form-assignee">Responsável</label>
                  {canDelegate ? (
                    <select
                      id="demand-form-assignee"
                      className="input-control"
                      value={formState.assignedUserId}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, assignedUserId: e.target.value }))
                      }
                    >
                      {editingAssigneeMissing && editingDemand?.assignedUserId && (
                        <option value={editingDemand.assignedUserId}>
                          {editingDemand.assignedName || 'Responsável atual'} (
                          {editingDemand.assignedRole
                            ? ROLE_LABELS[editingDemand.assignedRole]
                            : 'Atual'}
                          )
                        </option>
                      )}
                      {assignableUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName} ({ROLE_LABELS[u.role]}
                          {u.id === currentUser.id ? ' — Você' : ''})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div id="demand-form-assignee" className="gestao-readonly-field">
                      {currentUser.displayName} ({ROLE_LABELS[currentUser.role]})
                    </div>
                  )}
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="demand-form-start-date">Prazo de Início</label>
                  <input
                    id="demand-form-start-date"
                    type="date"
                    className="input-control"
                    value={formState.startDate}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, startDate: e.target.value }))
                    }
                  />
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="demand-form-due-date">Prazo de Término</label>
                  <input
                    id="demand-form-due-date"
                    type="date"
                    className="input-control"
                    value={formState.dueDate}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, dueDate: e.target.value }))
                    }
                  />
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="demand-form-pop">POP vinculado (opcional)</label>
                  <select
                    id="demand-form-pop"
                    className="input-control"
                    value={formState.popId}
                    onChange={(e) => setFormState((prev) => ({ ...prev, popId: e.target.value }))}
                  >
                    <option value="">Nenhum POP vinculado</option>
                    {pops.map((pop) => (
                      <option key={pop.id} value={pop.id}>
                        {pop.code ? `${pop.code} — ` : ''}
                        {pop.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="demand-form-tags">Tags (separadas por vírgula)</label>
                  <input
                    id="demand-form-tags"
                    type="text"
                    className="input-control"
                    placeholder="Ex.: urgente, cliente-vip, sla"
                    value={formState.tagsText}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, tagsText: e.target.value }))
                    }
                  />
                </div>

                <div className="gestao-form-field gestao-form-field-full">
                  <label className="gestao-filter-checkbox">
                    <input
                      type="checkbox"
                      checked={formState.inKanban}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setFormState((prev) => {
                          if (!checked) return { ...prev, inKanban: false };
                          const board =
                            kanbanBoards.find((b) => b.id === prev.kanbanBoardId) ??
                            kanbanBoards.find((b) => b.id === DEFAULT_KANBAN_BOARD_ID) ??
                            kanbanBoards[0];
                          const nextBoardId = board?.id ?? DEFAULT_KANBAN_BOARD_ID;
                          const nextColumn = board
                            ? resolveKanbanColumnForStatus(
                                board.columns,
                                prev.status,
                                prev.kanbanColumn
                              )
                            : prev.kanbanColumn || 'todo';
                          return {
                            ...prev,
                            inKanban: true,
                            kanbanBoardId: nextBoardId,
                            kanbanColumn: nextColumn,
                          };
                        });
                      }}
                    />
                    <span>Incluir no Quadro Kanban de Tarefas Complexas</span>
                  </label>
                </div>

                {formState.inKanban && (
                  <>
                    <div className="gestao-form-field">
                      <label htmlFor="demand-form-kanban-board">Quadro Kanban</label>
                      <select
                        id="demand-form-kanban-board"
                        className="input-control"
                        value={selectedFormBoard?.id ?? formState.kanbanBoardId}
                        onChange={(e) => {
                          const nextBoardId = e.target.value;
                          const nextBoard = kanbanBoards.find((b) => b.id === nextBoardId);
                          const nextColumn = nextBoard
                            ? resolveKanbanColumnForStatus(nextBoard.columns, formState.status)
                            : 'todo';
                          setFormState((prev) => ({
                            ...prev,
                            kanbanBoardId: nextBoardId,
                            kanbanColumn: nextColumn,
                          }));
                        }}
                      >
                        {kanbanBoards.length === 0 ? (
                          <option value={DEFAULT_KANBAN_BOARD_ID}>Quadro Padrão</option>
                        ) : (
                          kanbanBoards.map((board) => (
                            <option key={board.id} value={board.id}>
                              {board.title}
                              {!board.isShared ? ' (Privado)' : ''}
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    <div className="gestao-form-field">
                      <label htmlFor="demand-form-kanban-column">Coluna Kanban</label>
                      <select
                        id="demand-form-kanban-column"
                        className="input-control"
                        value={
                          selectedFormBoardColumns.some((c) => c.id === formState.kanbanColumn)
                            ? formState.kanbanColumn
                            : selectedFormBoardColumns[0]?.id ?? ''
                        }
                        onChange={(e) =>
                          setFormState((prev) => ({
                            ...prev,
                            kanbanColumn: e.target.value,
                          }))
                        }
                      >
                        {selectedFormBoardColumns.map((col) => (
                          <option key={col.id} value={col.id}>
                            {col.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                <div
                  className="gestao-form-field gestao-form-field-full"
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      (e.target as HTMLElement | null)?.classList.contains('rl-search-input')
                    ) {
                      e.preventDefault();
                    }
                  }}
                >
                  {liveEditingDemand ? (
                    <ResourceLinksSection
                      entityType="demand"
                      entityId={liveEditingDemand.id}
                      links={liveEditingDemand.resourceLinks}
                      canAdd={liveEditingDemand.canEdit}
                      currentUser={currentUser}
                      onLinksChanged={(links) =>
                        onDemandLinksChanged?.(liveEditingDemand.id, links)
                      }
                      onOpenOrigin={onOpenResourceOrigin}
                      onNotify={onNotify}
                    />
                  ) : (
                    <ResourceLinksSection
                      entityType="demand"
                      draftLinks={draftLinks}
                      canAdd={true}
                      currentUser={currentUser}
                      onAddDraft={handleAddDraftLink}
                      onRemoveDraft={handleRemoveDraftLink}
                      onOpenOrigin={onOpenResourceOrigin}
                      onNotify={onNotify}
                    />
                  )}
                </div>
              </div>

              <div className="gestao-modal-actions">
                <Button
                  variant="secondary"
                  className="gestao-btn gestao-btn-secondary"
                  onClick={() => void requestCloseForm()}
                  disabled={submitting}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  className="gestao-btn gestao-btn-primary"
                  disabled={submitting || saving}
                >
                  {submitting
                    ? 'Salvando...'
                    : editingDemand
                    ? 'Salvar Alterações'
                    : 'Criar Demanda'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Seleção de Quadro Kanban e Coluna */}
      {kanbanTargetDemand && (
        <div
          className="modal-overlay gestao-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gestao-kanban-picker-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !kanbanModalSubmitting) {
              setKanbanTargetDemand(null);
            }
          }}
        >
          <div className="modal-card gestao-modal-card gestao-modal-narrow">
            <div className="gestao-modal-header">
              <div>
                <p className="section-kicker">Quadro Kanban</p>
                <h2 id="gestao-kanban-picker-title" className="gestao-modal-title">
                  {kanbanTargetDemand.inKanban
                    ? 'Mover para Quadro Kanban'
                    : 'Enviar para Quadro Kanban'}
                </h2>
              </div>
              <button
                type="button"
                className="gestao-modal-close"
                onClick={() => !kanbanModalSubmitting && setKanbanTargetDemand(null)}
                disabled={kanbanModalSubmitting}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <form className="gestao-form" onSubmit={handleKanbanModalSubmit}>
              <p className="gestao-modal-note">
                Escolha o quadro e a coluna de destino para{' '}
                <strong>{kanbanTargetDemand.title}</strong>.
              </p>

              {kanbanModalError && (
                <div className="gestao-form-error" role="alert">
                  <AlertTriangle size={15} />
                  <span>{kanbanModalError}</span>
                </div>
              )}

              <div className="gestao-modal-body-stack">
                <div className="gestao-form-field">
                  <label htmlFor="kanban-picker-board">Quadro Kanban *</label>
                  <select
                    id="kanban-picker-board"
                    className="input-control"
                    value={selectedKanbanModalBoard?.id ?? kanbanTargetBoardId}
                    disabled={kanbanModalSubmitting}
                    onChange={(e) => {
                      const nextBoardId = e.target.value;
                      const nextBoard = kanbanBoards.find((b) => b.id === nextBoardId);
                      const sortedCols = nextBoard
                        ? [...nextBoard.columns].sort((a, b) => a.orderIndex - b.orderIndex)
                        : KANBAN_COLUMNS.map((c) => ({
                            id: c.id,
                            mappedStatus: c.mappedStatus,
                          }));
                      const nextColumn = resolveKanbanColumnForStatus(
                        sortedCols,
                        kanbanTargetDemand.status
                      );
                      setKanbanTargetBoardId(nextBoardId);
                      setKanbanTargetColumnId(nextColumn);
                    }}
                  >
                    {kanbanBoards.length === 0 ? (
                      <option value={DEFAULT_KANBAN_BOARD_ID}>Quadro Padrão</option>
                    ) : (
                      kanbanBoards.map((board) => (
                        <option key={board.id} value={board.id}>
                          {board.title}
                          {!board.isShared ? ' (Privado)' : ''}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="kanban-picker-column">Coluna de destino *</label>
                  <select
                    id="kanban-picker-column"
                    className="input-control"
                    value={
                      selectedKanbanModalColumns.some((c) => c.id === kanbanTargetColumnId)
                        ? kanbanTargetColumnId
                        : selectedKanbanModalColumns[0]?.id ?? ''
                    }
                    disabled={kanbanModalSubmitting}
                    onChange={(e) => setKanbanTargetColumnId(e.target.value)}
                  >
                    {selectedKanbanModalColumns.map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.title}
                      </option>
                    ))}
                  </select>
                  {selectedKanbanModalColumn && (
                    <span className="gestao-modal-note">
                      Status vinculado à coluna:{' '}
                      <strong>
                        {DEMAND_STATUS_LABELS[selectedKanbanModalColumn.mappedStatus]}
                      </strong>
                    </span>
                  )}
                </div>
              </div>

              <div className="gestao-modal-actions">
                <Button
                  variant="secondary"
                  className="gestao-btn gestao-btn-secondary"
                  onClick={() => setKanbanTargetDemand(null)}
                  disabled={kanbanModalSubmitting}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  className="gestao-btn gestao-btn-primary"
                  disabled={kanbanModalSubmitting || saving}
                >
                  {kanbanModalSubmitting
                    ? 'Salvando...'
                    : kanbanTargetDemand.inKanban
                    ? 'Mover no Kanban'
                    : 'Enviar ao Kanban'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de confirmação de exclusão */}
      <Modal
        isOpen={Boolean(demandToDelete)}
        kicker="Excluir Demanda"
        title={`Deseja excluir "${demandToDelete?.title || ''}"?`}
        message={
          demandToDelete?.assignedUserId || demandToDelete?.taskId
            ? 'Essa ação removerá permanentemente a demanda e também excluirá a tarefa sincronizada na aba Tarefas (mantendo os registros vinculados no cronograma intactos).'
            : 'Essa ação removerá permanentemente a demanda e não poderá ser desfeita.'
        }
        confirmLabel="Excluir Demanda"
        cancelLabel="Cancelar"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDemandToDelete(null)}
      />
    </section>
  );
};
