import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useConfirm } from '../common/ConfirmDialogProvider';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  CalendarPlus,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Edit3,
  FileText,
  Kanban,
  ListChecks,
  Lock,
  Plus,
  Search,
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
  CreateKanbanBoardInput,
  CreateKanbanColumnDraft,
  CreateKanbanColumnInput,
  DEFAULT_KANBAN_BOARD_ID,
  DEMAND_DIFFICULTIES,
  DEMAND_DIFFICULTY_LABELS,
  DEMAND_PRIORITIES,
  DEMAND_PRIORITY_LABELS,
  DEMAND_STATUSES,
  DEMAND_STATUS_LABELS,
  DeleteKanbanBoardInput,
  DeleteKanbanColumnInput,
  DemandDifficulty,
  DemandPriority,
  DemandStatus,
  GestaoDemand,
  GestaoKanbanBoard,
  GestaoKanbanColumn,
  GestaoPop,
  GestaoTeamUser,
  KANBAN_COLUMNS,
  KANBAN_COLUMN_COLORS,
  KANBAN_COLUMN_COLOR_LABELS,
  KanbanChecklistItem,
  KanbanColumnColor,
  KanbanColumnId,
  UpdateDemandInput,
  UpdateKanbanBoardInput,
  UpdateKanbanColumnInput,
  UpdateKanbanInput,
  resolveKanbanColumnForStatus,
  validateDateRange,
} from '../../types/gestao';
import {
  attachDraftResourceLinks,
  filterDemands,
  formatIsoToBr,
  getTodayIso,
  isDemandDueToday,
  isDemandOverdue,
} from '../../utils/gestao';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { ResourceLinksSection } from '../links/ResourceLinksSection';

export interface KanbanViewProps {
  currentUser: AuthUser;
  demands: GestaoDemand[];
  pops: GestaoPop[];
  teamUsers: GestaoTeamUser[];
  assignableUsers: GestaoTeamUser[];
  kanbanBoards: GestaoKanbanBoard[];
  selectedBoardId: string;
  onSelectBoardId: (boardId: string) => void;
  onCreateBoard: (input: CreateKanbanBoardInput) => Promise<GestaoKanbanBoard>;
  onUpdateBoard: (boardId: string, input: UpdateKanbanBoardInput) => Promise<GestaoKanbanBoard>;
  onDeleteBoard: (
    boardId: string,
    options?: DeleteKanbanBoardInput
  ) => Promise<{ movedCount: number; unlinkedCount: number }>;
  onCreateColumn: (
    boardId: string,
    input: CreateKanbanColumnInput
  ) => Promise<{ board: GestaoKanbanBoard; column: GestaoKanbanColumn }>;
  onUpdateColumn: (
    boardId: string,
    columnId: string,
    input: UpdateKanbanColumnInput
  ) => Promise<{ board: GestaoKanbanBoard; column: GestaoKanbanColumn }>;
  onReorderColumns: (boardId: string, columnIds: string[]) => Promise<GestaoKanbanBoard>;
  onDeleteColumn: (
    boardId: string,
    columnId: string,
    options?: DeleteKanbanColumnInput
  ) => Promise<{ board: GestaoKanbanBoard; movedCount: number }>;
  selectedDate: string;
  saving: boolean;
  onCreateDemand: (input: CreateDemandInput) => Promise<GestaoDemand>;
  onUpdateDemand: (id: string, input: UpdateDemandInput) => Promise<GestaoDemand>;
  onUpdateKanban: (id: string, input: UpdateKanbanInput) => Promise<GestaoDemand>;
  onDeleteDemand: (id: string) => Promise<void>;
  onAddToSchedule: (demand: GestaoDemand, targetDate: string, targetUserId?: string) => Promise<void>;
  onOpenResourceOrigin?: OnOpenResourceOrigin;
  onDemandLinksChanged?: (demandId: string, links: ResourceLinkSummary[]) => void;
  onNotify: (message: string, type?: NotificationType) => void;
}

interface ComplexTaskFormState {
  title: string;
  description: string;
  difficulty: DemandDifficulty;
  priority: DemandPriority;
  kanbanBoardId: string;
  kanbanColumn: KanbanColumnId;
  startDate: string;
  dueDate: string;
  assignedUserId: string;
  popId: string;
  tagsText: string;
  initialChecklistText: string;
}

interface DraftColumnRow {
  localId: string;
  title: string;
  mappedStatus: DemandStatus;
  color: KanbanColumnColor;
}

interface BoardFormState {
  title: string;
  description: string;
  isShared: boolean;
  useDefaultColumns: boolean;
  columns: DraftColumnRow[];
}

interface ColumnFormState {
  title: string;
  description: string;
  mappedStatus: DemandStatus;
  color: KanbanColumnColor;
}

function createLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createDefaultDraftColumns(): DraftColumnRow[] {
  return [
    { localId: createLocalId('col'), title: 'A Fazer', mappedStatus: 'aberta', color: 'blue' },
    { localId: createLocalId('col'), title: 'Em Andamento', mappedStatus: 'em_andamento', color: 'amber' },
    { localId: createLocalId('col'), title: 'Concluído', mappedStatus: 'concluida', color: 'emerald' },
  ];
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

function parseInitialChecklist(raw: string): KanbanChecklistItem[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((text) => ({
      id: createLocalId('chk'),
      text,
      done: false,
    }));
}

function getSortedBoardColumns(board: GestaoKanbanBoard | null | undefined): GestaoKanbanColumn[] {
  if (!board || !Array.isArray(board.columns)) return [];
  return [...board.columns].sort((a, b) => a.orderIndex - b.orderIndex);
}

export const KanbanView: React.FC<KanbanViewProps> = ({
  currentUser,
  demands,
  pops,
  teamUsers,
  assignableUsers,
  kanbanBoards,
  selectedBoardId,
  onSelectBoardId,
  onCreateBoard,
  onUpdateBoard,
  onDeleteBoard,
  onCreateColumn,
  onUpdateColumn,
  onReorderColumns,
  onDeleteColumn,
  selectedDate,
  saving,
  onCreateDemand,
  onUpdateDemand,
  onUpdateKanban,
  onDeleteDemand,
  onAddToSchedule,
  onOpenResourceOrigin,
  onDemandLinksChanged,
  onNotify,
}) => {
  const todayIso = useMemo(() => getTodayIso(), []);
  const canDelegate = currentUser.role !== 'operador' && assignableUsers.length > 0;

  // Quadro ativo com fallback automático caso o quadro selecionado tenha sido excluído
  const activeBoard = useMemo(
    () => kanbanBoards.find((b) => b.id === selectedBoardId) ?? kanbanBoards[0] ?? null,
    [kanbanBoards, selectedBoardId]
  );

  useEffect(() => {
    if (kanbanBoards.length === 0) return;
    if (!kanbanBoards.some((b) => b.id === selectedBoardId)) {
      onSelectBoardId(kanbanBoards[0]?.id || DEFAULT_KANBAN_BOARD_ID);
    }
  }, [kanbanBoards, selectedBoardId, onSelectBoardId]);

  const activeColumns = useMemo(() => {
    const cols = getSortedBoardColumns(activeBoard);
    if (cols.length > 0) return cols;
    // Fallback defensivo caso kanbanBoards ainda esteja vazio
    return KANBAN_COLUMNS.map((c, idx) => ({
      id: c.id,
      boardId: activeBoard?.id || DEFAULT_KANBAN_BOARD_ID,
      title: c.label,
      description: c.description,
      color: c.color,
      mappedStatus: c.mappedStatus,
      orderIndex: idx,
      createdAt: '',
      updatedAt: '',
    })) as GestaoKanbanColumn[];
  }, [activeBoard]);

  const cardCountByBoard = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of demands) {
      if (!d.inKanban) continue;
      const bId = d.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID;
      counts[bId] = (counts[bId] || 0) + 1;
    }
    return counts;
  }, [demands]);

  // Filtros do quadro
  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<DemandPriority | 'all'>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<DemandDifficulty | 'all'>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');

  // Drag-and-drop
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<KanbanColumnId | null>(null);

  // Estado inline de subtarefas/checklist
  const [expandedChecklistIds, setExpandedChecklistIds] = useState<Record<string, boolean>>({});
  const [newSubtaskDrafts, setNewSubtaskDrafts] = useState<Record<string, string>>({});
  const [busyCardId, setBusyCardId] = useState<string | null>(null);
  const [busyColumnId, setBusyColumnId] = useState<string | null>(null);

  // Modal de criação/edição de tarefa complexa
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<GestaoDemand | null>(null);
  const [draftLinks, setDraftLinks] = useState<PendingResourceLinkDraft[]>([]);
  const [submittingTask, setSubmittingTask] = useState(false);
  const [taskFormError, setTaskFormError] = useState<string | null>(null);
  const [taskForm, setTaskForm] = useState<ComplexTaskFormState>({
    title: '',
    description: '',
    difficulty: 'alta',
    priority: 'alta',
    kanbanBoardId: DEFAULT_KANBAN_BOARD_ID,
    kanbanColumn: 'backlog',
    startDate: '',
    dueDate: '',
    assignedUserId: currentUser.id,
    popId: '',
    tagsText: '',
    initialChecklistText: '',
  });

  // Modal de promover demanda existente ao Kanban
  const [isPromoteModalOpen, setIsPromoteModalOpen] = useState(false);
  const [promoteDemandId, setPromoteDemandId] = useState('');
  const [promoteBoardId, setPromoteBoardId] = useState(DEFAULT_KANBAN_BOARD_ID);
  const [promoteColumn, setPromoteColumn] = useState<KanbanColumnId>('todo');
  const [promoting, setPromoting] = useState(false);

  // Modal de criar/editar Quadro
  const [isBoardModalOpen, setIsBoardModalOpen] = useState(false);
  const [editingBoard, setEditingBoard] = useState<GestaoKanbanBoard | null>(null);
  const [submittingBoard, setSubmittingBoard] = useState(false);
  const [boardFormError, setBoardFormError] = useState<string | null>(null);
  const [boardForm, setBoardForm] = useState<BoardFormState>({
    title: '',
    description: '',
    isShared: true,
    useDefaultColumns: true,
    columns: createDefaultDraftColumns(),
  });

  // Modal de excluir Quadro
  const [boardToDelete, setBoardToDelete] = useState<GestaoKanbanBoard | null>(null);
  const [deleteBoardAction, setDeleteBoardAction] = useState<'unlink' | 'move'>('unlink');
  const [deleteBoardTargetId, setDeleteBoardTargetId] = useState<string>('');
  const [deletingBoard, setDeletingBoard] = useState(false);

  // Modal de criar/editar Coluna
  const [isColumnModalOpen, setIsColumnModalOpen] = useState(false);
  const [editingColumn, setEditingColumn] = useState<GestaoKanbanColumn | null>(null);
  const [submittingColumn, setSubmittingColumn] = useState(false);
  const [columnFormError, setColumnFormError] = useState<string | null>(null);
  const [columnForm, setColumnForm] = useState<ColumnFormState>({
    title: '',
    description: '',
    mappedStatus: 'aberta',
    color: 'blue',
  });

  // Modal de excluir Coluna
  const [columnToDelete, setColumnToDelete] = useState<GestaoKanbanColumn | null>(null);
  const [deleteColumnTargetId, setDeleteColumnTargetId] = useState<string>('');
  const [deletingColumn, setDeletingColumn] = useState(false);

  // Modal de confirmação de exclusão de tarefa
  const [cardToDelete, setCardToDelete] = useState<GestaoDemand | null>(null);

  // Escape fecha modais customizados (com guarda de alterações não salvas nos formulários)
  const confirm = useConfirm();
  const taskSnapshotRef = useRef('');
  const boardSnapshotRef = useRef('');
  const columnSnapshotRef = useRef('');
  useEffect(() => {
    if (isTaskModalOpen) taskSnapshotRef.current = JSON.stringify({ taskForm, links: draftLinks.length });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTaskModalOpen]);
  useEffect(() => {
    if (isBoardModalOpen) boardSnapshotRef.current = JSON.stringify(boardForm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isBoardModalOpen]);
  useEffect(() => {
    if (isColumnModalOpen) columnSnapshotRef.current = JSON.stringify(columnForm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isColumnModalOpen]);

  const confirmDiscard = () =>
    confirm({
      title: 'Descartar alterações?',
      message: 'Existem alterações não salvas neste formulário. Deseja fechar e descartar?',
      confirmLabel: 'Descartar',
      cancelLabel: 'Continuar editando',
      variant: 'danger',
    });

  const requestCloseTaskModal = async () => {
    if (submittingTask) return;
    if (JSON.stringify({ taskForm, links: draftLinks.length }) !== taskSnapshotRef.current) {
      if (!(await confirmDiscard())) return;
    }
    setIsTaskModalOpen(false);
  };
  const requestCloseBoardModal = async () => {
    if (submittingBoard) return;
    if (JSON.stringify(boardForm) !== boardSnapshotRef.current) {
      if (!(await confirmDiscard())) return;
    }
    setIsBoardModalOpen(false);
  };
  const requestCloseColumnModal = async () => {
    if (submittingColumn) return;
    if (JSON.stringify(columnForm) !== columnSnapshotRef.current) {
      if (!(await confirmDiscard())) return;
    }
    setIsColumnModalOpen(false);
  };
  const closeHandlersRef = useRef({ requestCloseTaskModal, requestCloseBoardModal, requestCloseColumnModal });
  closeHandlersRef.current = { requestCloseTaskModal, requestCloseBoardModal, requestCloseColumnModal };

  useEffect(() => {
    const hasOpenCustomModal =
      isTaskModalOpen ||
      isPromoteModalOpen ||
      isBoardModalOpen ||
      Boolean(boardToDelete) ||
      isColumnModalOpen ||
      Boolean(columnToDelete);
    if (!hasOpenCustomModal) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (isTaskModalOpen) void closeHandlersRef.current.requestCloseTaskModal();
      if (isPromoteModalOpen && !promoting) setIsPromoteModalOpen(false);
      if (isBoardModalOpen) void closeHandlersRef.current.requestCloseBoardModal();
      if (boardToDelete && !deletingBoard) setBoardToDelete(null);
      if (isColumnModalOpen) void closeHandlersRef.current.requestCloseColumnModal();
      if (columnToDelete && !deletingColumn) setColumnToDelete(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isTaskModalOpen,
    isPromoteModalOpen,
    isBoardModalOpen,
    boardToDelete,
    isColumnModalOpen,
    columnToDelete,
    promoting,
    deletingBoard,
    deletingColumn,
  ]);

  const promotableDemands = useMemo(
    () => demands.filter((d) => !d.inKanban && d.canEdit),
    [demands]
  );

  const filteredKanbanCards = useMemo(() => {
    return filterDemands(demands, {
      search,
      priority: priorityFilter,
      difficulty: difficultyFilter,
      assigneeId: assigneeFilter,
      onlyKanban: true,
      kanbanBoardId: activeBoard?.id || DEFAULT_KANBAN_BOARD_ID,
      todayIso,
    });
  }, [demands, search, priorityFilter, difficultyFilter, assigneeFilter, activeBoard?.id, todayIso]);

  const cardsByColumn = useMemo(() => {
    const grouped: Record<string, GestaoDemand[]> = {};
    for (const col of activeColumns) {
      grouped[col.id] = [];
    }
    const fallbackColId = activeColumns[0]?.id;

    for (const card of filteredKanbanCards) {
      if (grouped[card.kanbanColumn]) {
        grouped[card.kanbanColumn].push(card);
      } else if (fallbackColId) {
        grouped[fallbackColId].push(card);
      }
    }

    for (const col of activeColumns) {
      grouped[col.id].sort((a, b) => {
        if (a.kanbanOrder !== b.kanbanOrder) {
          return a.kanbanOrder - b.kanbanOrder;
        }
        return b.updatedAt.localeCompare(a.updatedAt);
      });
    }
    return grouped;
  }, [filteredKanbanCards, activeColumns]);

  const taskFormBoardColumns = useMemo(() => {
    const board =
      kanbanBoards.find((b) => b.id === taskForm.kanbanBoardId) ?? activeBoard;
    const cols = getSortedBoardColumns(board);
    return cols.length > 0 ? cols : activeColumns;
  }, [kanbanBoards, taskForm.kanbanBoardId, activeBoard, activeColumns]);

  const promoteBoardColumns = useMemo(() => {
    const board =
      kanbanBoards.find((b) => b.id === promoteBoardId) ?? activeBoard;
    const cols = getSortedBoardColumns(board);
    return cols.length > 0 ? cols : activeColumns;
  }, [kanbanBoards, promoteBoardId, activeBoard, activeColumns]);

  const hasActiveFilters =
    search.trim() !== '' ||
    priorityFilter !== 'all' ||
    difficultyFilter !== 'all' ||
    assigneeFilter !== 'all';

  const clearFilters = () => {
    setSearch('');
    setPriorityFilter('all');
    setDifficultyFilter('all');
    setAssigneeFilter('all');
  };

  // --- Handlers: Quadros ---
  const openCreateBoardModal = () => {
    setEditingBoard(null);
    setBoardFormError(null);
    setBoardForm({
      title: '',
      description: '',
      isShared: true,
      useDefaultColumns: true,
      columns: createDefaultDraftColumns(),
    });
    setIsBoardModalOpen(true);
  };

  const openEditBoardModal = (board: GestaoKanbanBoard) => {
    setEditingBoard(board);
    setBoardFormError(null);
    setBoardForm({
      title: board.title,
      description: board.description || '',
      isShared: board.isShared,
      useDefaultColumns: true,
      columns: createDefaultDraftColumns(),
    });
    setIsBoardModalOpen(true);
  };

  const handleBoardFormSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = boardForm.title.trim();
    if (!title) {
      setBoardFormError('Informe um título para o quadro.');
      return;
    }

    let customColumns: CreateKanbanColumnDraft[] | undefined;
    if (!editingBoard && !boardForm.useDefaultColumns) {
      const cleaned = boardForm.columns
        .map((c) => ({
          title: c.title.trim(),
          mappedStatus: c.mappedStatus,
          color: c.color,
        }))
        .filter((c) => c.title.length > 0);
      if (cleaned.length === 0) {
        setBoardFormError('Adicione ao menos uma coluna com título.');
        return;
      }
      if (cleaned.length !== boardForm.columns.length) {
        setBoardFormError('Todas as colunas iniciais precisam de um título.');
        return;
      }
      customColumns = cleaned;
    }

    setBoardFormError(null);
    setSubmittingBoard(true);
    try {
      if (editingBoard) {
        const updated = await onUpdateBoard(editingBoard.id, {
          title,
          description: boardForm.description.trim(),
          ...(editingBoard.isDefault ? {} : { isShared: boardForm.isShared }),
        });
        onNotify(`Quadro "${updated.title}" atualizado.`, 'success');
      } else {
        const created = await onCreateBoard({
          title,
          description: boardForm.description.trim(),
          isShared: boardForm.isShared,
          useDefaultColumns: boardForm.useDefaultColumns,
          columns: customColumns,
        });
        onSelectBoardId(created.id);
        onNotify(`Quadro "${created.title}" criado com sucesso.`, 'success');
      }
      setIsBoardModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível salvar o quadro.';
      setBoardFormError(msg);
      onNotify(msg, 'error');
    } finally {
      setSubmittingBoard(false);
    }
  };

  const openDeleteBoardModal = (board: GestaoKanbanBoard) => {
    const otherBoards = kanbanBoards.filter((b) => b.id !== board.id);
    setBoardToDelete(board);
    setDeleteBoardAction('unlink');
    setDeleteBoardTargetId(otherBoards[0]?.id || '');
  };

  const handleConfirmDeleteBoard = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!boardToDelete) return;
    const cardsInBoard = cardCountByBoard[boardToDelete.id] || 0;
    if (cardsInBoard > 0 && deleteBoardAction === 'move' && !deleteBoardTargetId) {
      onNotify('Selecione o quadro de destino para mover os cards.', 'error');
      return;
    }

    setDeletingBoard(true);
    try {
      const options: DeleteKanbanBoardInput | undefined =
        cardsInBoard > 0
          ? {
              cardAction: deleteBoardAction,
              targetBoardId: deleteBoardAction === 'move' ? deleteBoardTargetId : undefined,
            }
          : undefined;
      const result = await onDeleteBoard(boardToDelete.id, options);
      const fallback = kanbanBoards.find((b) => b.id !== boardToDelete.id);
      if (selectedBoardId === boardToDelete.id) {
        onSelectBoardId(
          deleteBoardAction === 'move' && deleteBoardTargetId
            ? deleteBoardTargetId
            : fallback?.id || DEFAULT_KANBAN_BOARD_ID
        );
      }
      const extra =
        result.movedCount > 0
          ? ` (${result.movedCount} card(s) movido(s))`
          : result.unlinkedCount > 0
          ? ` (${result.unlinkedCount} card(s) mantido(s) em Demandas)`
          : '';
      onNotify(`Quadro "${boardToDelete.title}" excluído${extra}.`, 'success');
      setBoardToDelete(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao excluir quadro.';
      onNotify(msg, 'error');
    } finally {
      setDeletingBoard(false);
    }
  };

  // --- Handlers: Colunas ---
  const openCreateColumnModal = () => {
    if (!activeBoard) return;
    setEditingColumn(null);
    setColumnFormError(null);
    setColumnForm({
      title: '',
      description: '',
      mappedStatus: 'aberta',
      color: 'blue',
    });
    setIsColumnModalOpen(true);
  };

  const openEditColumnModal = (col: GestaoKanbanColumn) => {
    setEditingColumn(col);
    setColumnFormError(null);
    setColumnForm({
      title: col.title,
      description: col.description || '',
      mappedStatus: col.mappedStatus,
      color: col.color || 'slate',
    });
    setIsColumnModalOpen(true);
  };

  const handleColumnFormSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeBoard) return;
    const title = columnForm.title.trim();
    if (!title) {
      setColumnFormError('Informe um título para a coluna.');
      return;
    }

    setColumnFormError(null);
    setSubmittingColumn(true);
    try {
      if (editingColumn) {
        await onUpdateColumn(activeBoard.id, editingColumn.id, {
          title,
          description: columnForm.description.trim(),
          mappedStatus: columnForm.mappedStatus,
          color: columnForm.color,
        });
        onNotify(`Coluna "${title}" atualizada.`, 'success');
      } else {
        await onCreateColumn(activeBoard.id, {
          title,
          description: columnForm.description.trim(),
          mappedStatus: columnForm.mappedStatus,
          color: columnForm.color,
        });
        onNotify(`Coluna "${title}" adicionada ao quadro.`, 'success');
      }
      setIsColumnModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível salvar a coluna.';
      setColumnFormError(msg);
      onNotify(msg, 'error');
    } finally {
      setSubmittingColumn(false);
    }
  };

  const handleMoveColumn = async (columnId: string, delta: -1 | 1) => {
    if (!activeBoard || !activeBoard.canEdit) return;
    const idx = activeColumns.findIndex((c) => c.id === columnId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= activeColumns.length) return;

    const nextIds = activeColumns.map((c) => c.id);
    const [moved] = nextIds.splice(idx, 1);
    nextIds.splice(targetIdx, 0, moved);

    setBusyColumnId(columnId);
    try {
      await onReorderColumns(activeBoard.id, nextIds);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao reordenar colunas.';
      onNotify(msg, 'error');
    } finally {
      setBusyColumnId(null);
    }
  };

  const openDeleteColumnModal = (col: GestaoKanbanColumn) => {
    if (activeColumns.length <= 1) return;
    const remaining = activeColumns.filter((c) => c.id !== col.id);
    setColumnToDelete(col);
    setDeleteColumnTargetId(remaining[0]?.id || '');
  };

  const handleConfirmDeleteColumn = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeBoard || !columnToDelete) return;

    const cardsCount = demands.filter(
      (d) =>
        d.inKanban &&
        (d.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID) === activeBoard.id &&
        d.kanbanColumn === columnToDelete.id
    ).length;

    if (cardsCount > 0 && !deleteColumnTargetId) {
      onNotify('Selecione a coluna de destino para os cards.', 'error');
      return;
    }

    setDeletingColumn(true);
    try {
      const res = await onDeleteColumn(
        activeBoard.id,
        columnToDelete.id,
        cardsCount > 0 ? { targetColumnId: deleteColumnTargetId } : undefined
      );
      const movedMsg = res.movedCount > 0 ? ` (${res.movedCount} card(s) migrado(s))` : '';
      onNotify(`Coluna "${columnToDelete.title}" excluída${movedMsg}.`, 'success');
      setColumnToDelete(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao excluir coluna.';
      onNotify(msg, 'error');
    } finally {
      setDeletingColumn(false);
    }
  };

  // --- Handlers: Cards & Tarefas ---
  const openCreateComplexModal = () => {
    const defaultAssignee = canDelegate
      ? assignableUsers.find((u) => u.id === currentUser.id)?.id ||
        assignableUsers[0]?.id ||
        currentUser.id
      : currentUser.id;
    const boardId = activeBoard?.id || DEFAULT_KANBAN_BOARD_ID;
    const firstColId = activeColumns[0]?.id || 'backlog';

    setEditingCard(null);
    setDraftLinks([]);
    setTaskFormError(null);
    setTaskForm({
      title: '',
      description: '',
      difficulty: 'alta',
      priority: 'alta',
      kanbanBoardId: boardId,
      kanbanColumn: firstColId,
      startDate: selectedDate || todayIso,
      dueDate: '',
      assignedUserId: defaultAssignee,
      popId: '',
      tagsText: '',
      initialChecklistText: '',
    });
    setIsTaskModalOpen(true);
  };

  const openEditCardModal = (card: GestaoDemand) => {
    const boardId = card.kanbanBoardId || activeBoard?.id || DEFAULT_KANBAN_BOARD_ID;
    const board = kanbanBoards.find((b) => b.id === boardId) ?? activeBoard;
    const cols = getSortedBoardColumns(board);
    const resolvedCol = cols.length > 0
      ? resolveKanbanColumnForStatus(cols, card.status, card.kanbanColumn)
      : card.kanbanColumn;

    setEditingCard(card);
    setDraftLinks([]);
    setTaskFormError(null);
    setTaskForm({
      title: card.title,
      description: card.description,
      difficulty: card.difficulty,
      priority: card.priority,
      kanbanBoardId: board?.id || boardId,
      kanbanColumn: resolvedCol,
      startDate: card.startDate || '',
      dueDate: card.dueDate || '',
      assignedUserId: card.assignedUserId || currentUser.id,
      popId: card.popId || '',
      tagsText: card.tags.join(', '),
      initialChecklistText: '',
    });
    setIsTaskModalOpen(true);
  };

  const openPromoteModal = () => {
    if (promotableDemands.length === 0) return;
    const firstDemand = promotableDemands[0];
    const boardId = activeBoard?.id || DEFAULT_KANBAN_BOARD_ID;
    const cols = getSortedBoardColumns(activeBoard);
    const resolvedCol =
      cols.length > 0
        ? resolveKanbanColumnForStatus(cols, firstDemand.status)
        : 'todo';

    setPromoteDemandId(firstDemand.id);
    setPromoteBoardId(boardId);
    setPromoteColumn(resolvedCol);
    setIsPromoteModalOpen(true);
  };

  const handleTaskFormSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedTitle = taskForm.title.trim();
    if (!trimmedTitle) {
      setTaskFormError('Informe um título para a tarefa complexa.');
      return;
    }

    const startDate = taskForm.startDate.trim() || null;
    const dueDate = taskForm.dueDate.trim() || null;
    const dateError = validateDateRange(startDate, dueDate);
    if (dateError) {
      setTaskFormError(dateError);
      onNotify(dateError, 'error');
      return;
    }

    const assignedUserId = canDelegate
      ? taskForm.assignedUserId || currentUser.id
      : currentUser.id;
    const tags = parseTagsInput(taskForm.tagsText);
    const popId = taskForm.popId.trim() || null;
    const targetBoardId = taskForm.kanbanBoardId || activeBoard?.id || DEFAULT_KANBAN_BOARD_ID;

    setTaskFormError(null);
    setSubmittingTask(true);
    try {
      if (editingCard) {
        await onUpdateDemand(editingCard.id, {
          title: trimmedTitle,
          description: taskForm.description.trim(),
          difficulty: taskForm.difficulty,
          priority: taskForm.priority,
          kanbanBoardId: targetBoardId,
          kanbanColumn: taskForm.kanbanColumn,
          startDate,
          dueDate,
          assignedUserId,
          popId,
          tags,
        });
        onNotify('Tarefa Kanban atualizada com sucesso.', 'success');
      } else {
        const checklist = parseInitialChecklist(taskForm.initialChecklistText);
        const created = await onCreateDemand({
          title: trimmedTitle,
          description: taskForm.description.trim(),
          difficulty: taskForm.difficulty,
          priority: taskForm.priority,
          inKanban: true,
          kanbanBoardId: targetBoardId,
          kanbanColumn: taskForm.kanbanColumn,
          checklist,
          startDate,
          dueDate,
          assignedUserId,
          popId,
          tags,
        });
        if (targetBoardId !== activeBoard?.id) {
          onSelectBoardId(targetBoardId);
        }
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
              `Tarefa complexa adicionada ao Kanban, mas ${failedCount} referência(s) não puderam ser vinculadas.`,
              'error'
            );
          } else {
            onNotify('Tarefa complexa adicionada ao Kanban.', 'success');
          }
        } else {
          onNotify('Tarefa complexa adicionada ao Kanban.', 'success');
        }
      }
      setIsTaskModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível salvar a tarefa.';
      setTaskFormError(msg);
      onNotify(msg, 'error');
    } finally {
      setSubmittingTask(false);
    }
  };

  const handlePromoteSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!promoteDemandId) return;
    setPromoting(true);
    try {
      const targetBoardId = promoteBoardId || activeBoard?.id || DEFAULT_KANBAN_BOARD_ID;
      const targetColCardsCount = demands.filter(
        (d) =>
          d.inKanban &&
          (d.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID) === targetBoardId &&
          d.kanbanColumn === promoteColumn
      ).length;
      await onUpdateKanban(promoteDemandId, {
        inKanban: true,
        kanbanBoardId: targetBoardId,
        kanbanColumn: promoteColumn,
        kanbanOrder: targetColCardsCount,
      });
      if (targetBoardId !== activeBoard?.id) {
        onSelectBoardId(targetBoardId);
      }
      onNotify('Demanda promovida ao quadro Kanban.', 'success');
      setIsPromoteModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao promover demanda ao Kanban.';
      onNotify(msg, 'error');
    } finally {
      setPromoting(false);
    }
  };

  const moveCardToColumn = async (card: GestaoDemand, targetColumn: KanbanColumnId) => {
    if (!card.canEdit || card.kanbanColumn === targetColumn) return;
    const nextOrder = (cardsByColumn[targetColumn] || []).length;
    setBusyCardId(card.id);
    try {
      await onUpdateKanban(card.id, {
        kanbanBoardId: activeBoard?.id || card.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID,
        kanbanColumn: targetColumn,
        kanbanOrder: nextOrder,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível mover o card.';
      onNotify(msg, 'error');
    } finally {
      setBusyCardId(null);
    }
  };

  const handleDragStart = (event: React.DragEvent<HTMLElement>, card: GestaoDemand) => {
    if (!card.canEdit || saving) {
      event.preventDefault();
      return;
    }
    setDraggedCardId(card.id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', card.id);
  };

  const handleDragEnd = () => {
    setDraggedCardId(null);
    setDragOverColumn(null);
  };

  const handleColumnDragOver = (event: React.DragEvent<HTMLDivElement>, columnId: KanbanColumnId) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverColumn !== columnId) {
      setDragOverColumn(columnId);
    }
  };

  const handleColumnDragLeave = (event: React.DragEvent<HTMLDivElement>, columnId: KanbanColumnId) => {
    const related = event.relatedTarget as Node | null;
    if (related && event.currentTarget.contains(related)) return;
    if (dragOverColumn === columnId) {
      setDragOverColumn(null);
    }
  };

  const handleColumnDrop = async (event: React.DragEvent<HTMLDivElement>, columnId: KanbanColumnId) => {
    event.preventDefault();
    const cardId = event.dataTransfer.getData('text/plain') || draggedCardId;
    setDraggedCardId(null);
    setDragOverColumn(null);
    if (!cardId) return;

    const activeBoardId = activeBoard?.id || DEFAULT_KANBAN_BOARD_ID;
    const card = demands.find(
      (d) =>
        d.id === cardId &&
        d.inKanban &&
        (d.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID) === activeBoardId
    );
    if (!card || !card.canEdit || card.kanbanColumn === columnId) return;
    await moveCardToColumn(card, columnId);
  };

  const toggleChecklistExpanded = (cardId: string) => {
    setExpandedChecklistIds((prev) => ({
      ...prev,
      [cardId]: !prev[cardId],
    }));
  };

  const handleToggleChecklistItem = async (card: GestaoDemand, itemId: string) => {
    if (!card.canEdit) return;
    const nextChecklist = card.checklist.map((item) =>
      item.id === itemId ? { ...item, done: !item.done } : item
    );
    setBusyCardId(card.id);
    try {
      await onUpdateKanban(card.id, { checklist: nextChecklist });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao atualizar subtarefa.';
      onNotify(msg, 'error');
    } finally {
      setBusyCardId(null);
    }
  };

  const handleRemoveChecklistItem = async (card: GestaoDemand, itemId: string) => {
    if (!card.canEdit) return;
    const nextChecklist = card.checklist.filter((item) => item.id !== itemId);
    setBusyCardId(card.id);
    try {
      await onUpdateKanban(card.id, { checklist: nextChecklist });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao remover subtarefa.';
      onNotify(msg, 'error');
    } finally {
      setBusyCardId(null);
    }
  };

  const handleAddChecklistItem = async (card: GestaoDemand) => {
    if (!card.canEdit) return;
    const text = (newSubtaskDrafts[card.id] || '').trim();
    if (!text) return;

    const nextChecklist: KanbanChecklistItem[] = [
      ...card.checklist,
      { id: createLocalId('chk'), text, done: false },
    ];
    setBusyCardId(card.id);
    try {
      await onUpdateKanban(card.id, { checklist: nextChecklist });
      setNewSubtaskDrafts((prev) => ({ ...prev, [card.id]: '' }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao adicionar subtarefa.';
      onNotify(msg, 'error');
    } finally {
      setBusyCardId(null);
    }
  };

  const handleRemoveFromKanban = async (card: GestaoDemand) => {
    if (!card.canEdit) return;
    setBusyCardId(card.id);
    try {
      await onUpdateKanban(card.id, { inKanban: false });
      onNotify(`"${card.title}" removida do quadro Kanban.`, 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao remover card do Kanban.';
      onNotify(msg, 'error');
    } finally {
      setBusyCardId(null);
    }
  };

  const handleAddToScheduleClick = async (card: GestaoDemand) => {
    setBusyCardId(card.id);
    try {
      await onAddToSchedule(card, selectedDate, card.assignedUserId || currentUser.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao agendar tarefa no dia.';
      onNotify(msg, 'error');
    } finally {
      setBusyCardId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!cardToDelete) return;
    const target = cardToDelete;
    setCardToDelete(null);
    setBusyCardId(target.id);
    try {
      await onDeleteDemand(target.id);
      onNotify(`Tarefa "${target.title}" excluída.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao excluir tarefa.';
      onNotify(msg, 'error');
    } finally {
      setBusyCardId(null);
    }
  };

  const editingAssigneeMissing =
    Boolean(editingCard?.assignedUserId) &&
    !assignableUsers.some((u) => u.id === editingCard?.assignedUserId);

  const liveEditingCard = useMemo(
    () =>
      editingCard
        ? demands.find((d) => d.id === editingCard.id) ?? editingCard
        : null,
    [editingCard, demands]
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

  const cardsInColumnToDelete = useMemo(() => {
    if (!activeBoard || !columnToDelete) return 0;
    return demands.filter(
      (d) =>
        d.inKanban &&
        (d.kanbanBoardId || DEFAULT_KANBAN_BOARD_ID) === activeBoard.id &&
        d.kanbanColumn === columnToDelete.id
    ).length;
  }, [demands, activeBoard, columnToDelete]);

  const remainingColumnsForDelete = useMemo(() => {
    if (!columnToDelete) return [];
    return activeColumns.filter((c) => c.id !== columnToDelete.id);
  }, [activeColumns, columnToDelete]);

  const cardsInBoardToDelete = boardToDelete ? cardCountByBoard[boardToDelete.id] || 0 : 0;
  const otherBoardsForDelete = useMemo(() => {
    if (!boardToDelete) return [];
    return kanbanBoards.filter((b) => b.id !== boardToDelete.id);
  }, [kanbanBoards, boardToDelete]);

  return (
    <section className="gestao-section" aria-label="Quadro Kanban de Tarefas Complexas">
      {/* Barra seletora de quadros */}
      <div className="gestao-kanban-boards-bar" role="region" aria-label="Quadros Kanban">
        <div className="gestao-kanban-board-tabs" role="tablist" aria-label="Selecionar quadro Kanban">
          {kanbanBoards.map((board) => {
            const isActive = activeBoard?.id === board.id;
            const count = cardCountByBoard[board.id] || 0;
            return (
              <button
                key={board.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`gestao-kanban-board-tab${isActive ? ' is-active' : ''}`}
                onClick={() => onSelectBoardId(board.id)}
                title={board.description || board.title}
              >
                <span>{board.title}</span>
                {!board.isShared && (
                  <span className="gestao-board-private-tag" title="Quadro privado">
                    <Lock size={10} />
                    <span>Privado</span>
                  </span>
                )}
                <span className="gestao-kanban-board-tab-count">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="gestao-kanban-board-actions">
          <button
            type="button"
            className="gestao-btn gestao-btn-secondary gestao-btn-sm"
            onClick={openCreateBoardModal}
            disabled={saving}
          >
            <Plus size={14} />
            <span>Novo Quadro</span>
          </button>

          {activeBoard?.canEdit && (
            <>
              <button
                type="button"
                className="gestao-btn gestao-btn-secondary gestao-btn-sm"
                onClick={() => openEditBoardModal(activeBoard)}
                disabled={saving}
              >
                <Edit3 size={14} />
                <span>Editar Quadro</span>
              </button>
              <button
                type="button"
                className="gestao-btn gestao-btn-secondary gestao-btn-sm"
                onClick={openCreateColumnModal}
                disabled={saving}
              >
                <Plus size={14} />
                <span>Nova Coluna</span>
              </button>
            </>
          )}

          {activeBoard?.canDelete && (
            <button
              type="button"
              className="gestao-btn gestao-btn-danger gestao-btn-sm"
              onClick={() => openDeleteBoardModal(activeBoard)}
              disabled={saving}
            >
              <Trash2 size={14} />
              <span>Excluir Quadro</span>
            </button>
          )}
        </div>

        {activeBoard && (activeBoard.description || !activeBoard.isShared) && (
          <p className="gestao-kanban-board-meta">
            {activeBoard.description}
            {!activeBoard.isShared && activeBoard.ownerName
              ? `${activeBoard.description ? ' · ' : ''}Privado de ${activeBoard.ownerName} (visível para criador, Admin e Gerente)`
              : ''}
          </p>
        )}
      </div>

      {/* Barra superior e filtros */}
      <div className="gestao-toolbar">
        <div className="gestao-toolbar-top">
          <div className="gestao-toolbar-title">
            <Kanban size={20} />
            <div>
              <h3>{activeBoard ? activeBoard.title : 'Kanban de Tarefas Complexas'}</h3>
              <p className="gestao-toolbar-subtitle">
                Arraste os cards ou use as setas para avançar etapas, personalize colunas e agende no dia.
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
            {promotableDemands.length > 0 && (
              <button
                type="button"
                className="gestao-btn gestao-btn-secondary"
                onClick={openPromoteModal}
                disabled={saving}
              >
                <ArrowUpRight size={15} />
                <span>+ Promover Demanda ao Kanban</span>
              </button>
            )}
            <Button
              variant="primary"
              className="gestao-btn gestao-btn-primary"
              icon={<Plus size={16} />}
              onClick={openCreateComplexModal}
              disabled={saving}
            >
              Nova Tarefa Complexa
            </Button>
          </div>
        </div>

        <div className="gestao-filters-grid">
          <div className="gestao-filter-field gestao-filter-search">
            <label htmlFor="kanban-search">Buscar no quadro</label>
            <div className="gestao-search-wrapper">
              <Search size={15} className="gestao-search-icon" />
              <input
                id="kanban-search"
                type="text"
                className="input-control gestao-search-input"
                placeholder="Título, descrição, POP, tag ou responsável..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="gestao-filter-field">
            <label htmlFor="kanban-filter-priority">Prioridade</label>
            <select
              id="kanban-filter-priority"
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
            <label htmlFor="kanban-filter-difficulty">Dificuldade</label>
            <select
              id="kanban-filter-difficulty"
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

          {teamUsers.length > 1 && (
            <div className="gestao-filter-field">
              <label htmlFor="kanban-filter-assignee">Responsável</label>
              <select
                id="kanban-filter-assignee"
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
        </div>
      </div>

      {/* Quadro horizontal dinâmico */}
      <div className="gestao-kanban-board">
        {activeColumns.map((col, colIndex) => {
          const columnCards = cardsByColumn[col.id] || [];
          const isDropTarget = dragOverColumn === col.id;
          const prevCol = colIndex > 0 ? activeColumns[colIndex - 1] : null;
          const nextCol = colIndex < activeColumns.length - 1 ? activeColumns[colIndex + 1] : null;
          const colorKey = col.color || 'slate';
          const isColBusy = saving || busyColumnId === col.id;

          return (
            <div
              key={col.id}
              className={`gestao-kanban-col gestao-kcolor-${colorKey}${isDropTarget ? ' is-drag-over' : ''}`}
              onDragOver={(e) => handleColumnDragOver(e, col.id)}
              onDragLeave={(e) => handleColumnDragLeave(e, col.id)}
              onDrop={(e) => void handleColumnDrop(e, col.id)}
              aria-label={`Coluna ${col.title}`}
            >
              <div className="gestao-kanban-col-header">
                <div className="gestao-kanban-col-title-row">
                  <div className="gestao-kanban-col-title-main">
                    <span className="gestao-kanban-col-dot" aria-hidden="true" />
                    <h4 className="gestao-kanban-col-title" title={col.title}>
                      {col.title}
                    </h4>
                  </div>
                  <span className="gestao-kanban-col-count">{columnCards.length}</span>
                </div>

                <span className="gestao-kanban-col-status-pill">
                  Status: {DEMAND_STATUS_LABELS[col.mappedStatus]}
                </span>

                {col.description && <p className="gestao-kanban-col-desc">{col.description}</p>}

                {activeBoard?.canEdit && (
                  <div className="gestao-kanban-col-actions">
                    <button
                      type="button"
                      className="gestao-icon-btn"
                      disabled={colIndex === 0 || isColBusy}
                      onClick={() => void handleMoveColumn(col.id, -1)}
                      title="Mover coluna para a esquerda"
                      aria-label={`Mover coluna ${col.title} para a esquerda`}
                    >
                      <ArrowLeft size={13} />
                    </button>
                    <button
                      type="button"
                      className="gestao-icon-btn"
                      disabled={colIndex === activeColumns.length - 1 || isColBusy}
                      onClick={() => void handleMoveColumn(col.id, 1)}
                      title="Mover coluna para a direita"
                      aria-label={`Mover coluna ${col.title} para a direita`}
                    >
                      <ArrowRight size={13} />
                    </button>
                    <button
                      type="button"
                      className="gestao-icon-btn"
                      disabled={isColBusy}
                      onClick={() => openEditColumnModal(col)}
                      title="Editar coluna"
                      aria-label={`Editar coluna ${col.title}`}
                    >
                      <Edit3 size={13} />
                    </button>
                    <button
                      type="button"
                      className="gestao-icon-btn gestao-icon-btn-danger"
                      disabled={activeColumns.length <= 1 || isColBusy}
                      onClick={() => openDeleteColumnModal(col)}
                      title={
                        activeColumns.length <= 1
                          ? 'O quadro precisa manter ao menos uma coluna'
                          : 'Excluir coluna'
                      }
                      aria-label={`Excluir coluna ${col.title}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                )}
              </div>

              <div className="gestao-kanban-col-body">
                {columnCards.length === 0 ? (
                  <div className="gestao-kanban-col-empty">
                    <span>Nenhum card em {col.title}</span>
                  </div>
                ) : (
                  columnCards.map((card) => {
                    const overdue = isDemandOverdue(card, todayIso);
                    const dueToday = isDemandDueToday(card, todayIso);
                    const isDelegated =
                      card.ownerUserId !== card.assignedUserId ||
                      card.ownerUserId !== currentUser.id;
                    const totalSubtasks = card.checklist.length;
                    const doneSubtasks = card.checklist.filter((item) => item.done).length;
                    const progressPct =
                      totalSubtasks > 0 ? Math.round((doneSubtasks / totalSubtasks) * 100) : 0;
                    const isChecklistOpen = Boolean(expandedChecklistIds[card.id]);
                    const isCardBusy = saving || busyCardId === card.id;
                    const isDragging = draggedCardId === card.id;

                    return (
                      <article
                        key={card.id}
                        className={`gestao-kanban-card${isDragging ? ' is-dragging' : ''}${
                          overdue ? ' is-overdue' : ''
                        }${dueToday ? ' is-due-today' : ''}`}
                        draggable={card.canEdit && !saving}
                        onDragStart={(e) => handleDragStart(e, card)}
                        onDragEnd={handleDragEnd}
                      >
                        <div className="gestao-kanban-card-top">
                          <div className="gestao-demand-badges">
                            <span className={`gestao-badge gestao-badge-diff-${card.difficulty}`}>
                              {DEMAND_DIFFICULTY_LABELS[card.difficulty]}
                            </span>
                            <span className={`gestao-badge gestao-badge-prio-${card.priority}`}>
                              {DEMAND_PRIORITY_LABELS[card.priority]}
                            </span>
                          </div>

                          <div className="gestao-kanban-move-group">
                            <button
                              type="button"
                              className="gestao-icon-btn"
                              disabled={!prevCol || !card.canEdit || isCardBusy}
                              onClick={() => prevCol && void moveCardToColumn(card, prevCol.id)}
                              title={prevCol ? `Mover para ${prevCol.title}` : 'Primeira coluna'}
                              aria-label={
                                prevCol
                                  ? `Mover ${card.title} para ${prevCol.title}`
                                  : `Sem coluna anterior para ${card.title}`
                              }
                            >
                              <ArrowLeft size={14} />
                            </button>
                            <button
                              type="button"
                              className="gestao-icon-btn"
                              disabled={!nextCol || !card.canEdit || isCardBusy}
                              onClick={() => nextCol && void moveCardToColumn(card, nextCol.id)}
                              title={nextCol ? `Mover para ${nextCol.title}` : 'Última coluna'}
                              aria-label={
                                nextCol
                                  ? `Mover ${card.title} para ${nextCol.title}`
                                  : `Sem próxima coluna para ${card.title}`
                              }
                            >
                              <ArrowRight size={14} />
                            </button>
                          </div>
                        </div>

                        <h5 className="gestao-kanban-card-title">{card.title}</h5>
                        {card.description && (
                          <p className="gestao-kanban-card-desc">{card.description}</p>
                        )}

                        <div className="gestao-kanban-card-meta">
                          <span className="gestao-meta-item">
                            <UserCheck size={13} />
                            <span>{card.assignedName || 'Não atribuída'}</span>
                          </span>

                          {isDelegated && (
                            <span className="gestao-badge gestao-badge-delegation">
                              <UserPlus size={11} />
                              <span>Delegada por {card.ownerName}</span>
                            </span>
                          )}

                          {(card.startDate || card.dueDate) && (
                            <span
                              className={`gestao-meta-item gestao-deadline-badge${
                                overdue ? ' is-overdue' : dueToday ? ' is-due-today' : ''
                              }`}
                            >
                              {overdue ? <AlertTriangle size={13} /> : <Calendar size={13} />}
                              <span>
                                {formatIsoToBr(card.startDate)} → {formatIsoToBr(card.dueDate)}
                              </span>
                              {overdue && <strong>(Atrasada)</strong>}
                              {!overdue && dueToday && <strong>(Hoje)</strong>}
                            </span>
                          )}

                          {card.popId && card.popTitle && (
                            <span className="gestao-badge gestao-badge-pop">
                              <FileText size={11} />
                              <span>{card.popCode || card.popTitle}</span>
                            </span>
                          )}
                        </div>

                        {/* Barra de progresso de subtarefas */}
                        <div className="gestao-checklist-progress">
                          <div className="gestao-checklist-progress-header">
                            <span>
                              <CheckSquare size={12} /> Subtarefas ({doneSubtasks}/{totalSubtasks})
                            </span>
                            <span>{progressPct}%</span>
                          </div>
                          <div className="gestao-checklist-progress-track">
                            <div
                              className="gestao-checklist-progress-bar"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          className="gestao-btn gestao-btn-ghost gestao-btn-sm gestao-checklist-toggle"
                          onClick={() => toggleChecklistExpanded(card.id)}
                          aria-expanded={isChecklistOpen}
                        >
                          <ListChecks size={14} />
                          <span>
                            {isChecklistOpen ? 'Ocultar subtarefas' : 'Gerenciar subtarefas'}
                          </span>
                          {isChecklistOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </button>

                        {isChecklistOpen && (
                          <div className="gestao-checklist-inline">
                            {card.checklist.length === 0 ? (
                              <p className="gestao-checklist-empty">
                                Nenhuma subtarefa cadastrada.
                              </p>
                            ) : (
                              <ul className="gestao-checklist-items">
                                {card.checklist.map((item) => (
                                  <li
                                    key={item.id}
                                    className={`gestao-checklist-item${
                                      item.done ? ' is-done' : ''
                                    }`}
                                  >
                                    <label className="gestao-checklist-label">
                                      <input
                                        type="checkbox"
                                        checked={item.done}
                                        disabled={!card.canEdit || isCardBusy}
                                        onChange={() =>
                                          void handleToggleChecklistItem(card, item.id)
                                        }
                                      />
                                      <span>{item.text}</span>
                                    </label>
                                    {card.canEdit && (
                                      <button
                                        type="button"
                                        className="gestao-icon-btn gestao-icon-btn-danger"
                                        disabled={isCardBusy}
                                        onClick={() =>
                                          void handleRemoveChecklistItem(card, item.id)
                                        }
                                        title="Remover subtarefa"
                                        aria-label={`Remover subtarefa ${item.text}`}
                                      >
                                        <X size={13} />
                                      </button>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}

                            {card.canEdit && (
                              <div className="gestao-checklist-add">
                                <input
                                  type="text"
                                  className="input-control"
                                  placeholder="Nova subtarefa..."
                                  value={newSubtaskDrafts[card.id] || ''}
                                  disabled={isCardBusy}
                                  onChange={(e) =>
                                    setNewSubtaskDrafts((prev) => ({
                                      ...prev,
                                      [card.id]: e.target.value,
                                    }))
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void handleAddChecklistItem(card);
                                    }
                                  }}
                                />
                                <button
                                  type="button"
                                  className="gestao-btn gestao-btn-secondary gestao-btn-sm"
                                  disabled={
                                    isCardBusy || !(newSubtaskDrafts[card.id] || '').trim()
                                  }
                                  onClick={() => void handleAddChecklistItem(card)}
                                >
                                  <Plus size={13} />
                                  <span>Adicionar</span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Referências vinculadas */}
                        <div
                          className="gestao-kanban-card-links"
                          draggable={false}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => e.stopPropagation()}
                          onDragStart={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                        >
                          <ResourceLinksSection
                            compact
                            entityType="demand"
                            entityId={card.id}
                            links={card.resourceLinks}
                            canAdd={card.canEdit}
                            currentUser={currentUser}
                            onLinksChanged={(links) => onDemandLinksChanged?.(card.id, links)}
                            onOpenOrigin={onOpenResourceOrigin}
                            onNotify={onNotify}
                          />
                        </div>

                        <div className="gestao-kanban-card-actions">
                          <button
                            type="button"
                            className="gestao-btn gestao-btn-secondary gestao-btn-sm"
                            disabled={isCardBusy}
                            onClick={() => void handleAddToScheduleClick(card)}
                            title={`Agendar no cronograma de ${formatIsoToBr(selectedDate)}`}
                          >
                            <CalendarPlus size={13} />
                            <span>Agendar no Dia</span>
                          </button>

                          {card.canEdit && (
                            <button
                              type="button"
                              className="gestao-btn gestao-btn-ghost gestao-btn-sm"
                              disabled={isCardBusy}
                              onClick={() => void handleRemoveFromKanban(card)}
                              title="Remover card do Kanban (mantém na lista de demandas)"
                            >
                              <span>Remover do Kanban</span>
                            </button>
                          )}

                          {card.canEdit && (
                            <button
                              type="button"
                              className="gestao-icon-btn"
                              disabled={isCardBusy}
                              onClick={() => openEditCardModal(card)}
                              title="Editar tarefa"
                              aria-label={`Editar ${card.title}`}
                            >
                              <Edit3 size={14} />
                            </button>
                          )}

                          {card.canDelete && (
                            <button
                              type="button"
                              className="gestao-icon-btn gestao-icon-btn-danger"
                              disabled={isCardBusy}
                              onClick={() => setCardToDelete(card)}
                              title="Excluir tarefa"
                              aria-label={`Excluir ${card.title}`}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}

        {activeBoard?.canEdit && (
          <button
            type="button"
            className="gestao-kanban-add-col-card"
            onClick={openCreateColumnModal}
            disabled={saving}
          >
            <Plus size={20} />
            <span>Adicionar Coluna</span>
          </button>
        )}
      </div>

      {/* Modal Criar / Editar Quadro */}
      {isBoardModalOpen && (
        <div
          className="modal-overlay gestao-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gestao-board-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              void requestCloseBoardModal();
            }
          }}
        >
          <div className="modal-card gestao-modal-card">
            <div className="gestao-modal-header">
              <div>
                <p className="section-kicker">Quadros Kanban</p>
                <h2 id="gestao-board-modal-title" className="gestao-modal-title">
                  {editingBoard ? 'Editar Quadro Kanban' : 'Novo Quadro Kanban'}
                </h2>
              </div>
              <button
                type="button"
                className="gestao-modal-close"
                onClick={() => void requestCloseBoardModal()}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <form className="gestao-form" onSubmit={handleBoardFormSubmit}>
              {boardFormError && (
                <div className="gestao-form-error" role="alert">
                  <AlertTriangle size={15} />
                  <span>{boardFormError}</span>
                </div>
              )}

              <div className="gestao-form-grid">
                <div className="gestao-form-field gestao-form-field-full">
                  <label htmlFor="board-form-title">Título do Quadro *</label>
                  <input
                    id="board-form-title"
                    type="text"
                    className="input-control"
                    placeholder="Ex.: Operações N2, Projetos Internos"
                    value={boardForm.title}
                    onChange={(e) =>
                      setBoardForm((prev) => ({ ...prev, title: e.target.value }))
                    }
                    required
                    autoFocus
                  />
                </div>

                <div className="gestao-form-field gestao-form-field-full">
                  <label htmlFor="board-form-description">Descrição</label>
                  <textarea
                    id="board-form-description"
                    className="textarea-control"
                    rows={2}
                    placeholder="Finalidade do quadro ou equipe responsável..."
                    value={boardForm.description}
                    onChange={(e) =>
                      setBoardForm((prev) => ({ ...prev, description: e.target.value }))
                    }
                  />
                </div>

                <div className="gestao-form-field gestao-form-field-full">
                  <label className="gestao-filter-checkbox">
                    <input
                      type="checkbox"
                      checked={boardForm.isShared}
                      disabled={Boolean(editingBoard?.isDefault)}
                      onChange={(e) =>
                        setBoardForm((prev) => ({ ...prev, isShared: e.target.checked }))
                      }
                    />
                    <span>
                      {boardForm.isShared
                        ? 'Compartilhado com a equipe de gestão'
                        : 'Privado (somente eu, Admin e Gerente)'}
                      {editingBoard?.isDefault ? ' — O quadro padrão é sempre compartilhado' : ''}
                    </span>
                  </label>
                </div>

                {!editingBoard && (
                  <div className="gestao-form-field gestao-form-field-full">
                    <label>Estrutura inicial de colunas</label>
                    <div className="gestao-radio-group">
                      <label
                        className={`gestao-radio-option${
                          boardForm.useDefaultColumns ? ' is-selected' : ''
                        }`}
                      >
                        <input
                          type="radio"
                          name="board-cols-mode"
                          checked={boardForm.useDefaultColumns}
                          onChange={() =>
                            setBoardForm((prev) => ({ ...prev, useDefaultColumns: true }))
                          }
                        />
                        <span>
                          <strong>Usar as 5 colunas padrão</strong>
                          <small>Backlog, A Fazer, Em Andamento, Em Revisão e Concluído</small>
                        </span>
                      </label>

                      <label
                        className={`gestao-radio-option${
                          !boardForm.useDefaultColumns ? ' is-selected' : ''
                        }`}
                      >
                        <input
                          type="radio"
                          name="board-cols-mode"
                          checked={!boardForm.useDefaultColumns}
                          onChange={() =>
                            setBoardForm((prev) => ({ ...prev, useDefaultColumns: false }))
                          }
                        />
                        <span>
                          <strong>Personalizar colunas iniciais</strong>
                          <small>Defina nomes, status mapeado e cores do seu fluxo</small>
                        </span>
                      </label>
                    </div>
                  </div>
                )}

                {!editingBoard && !boardForm.useDefaultColumns && (
                  <div className="gestao-form-field gestao-form-field-full">
                    <div className="gestao-columns-editor">
                      {boardForm.columns.map((row, index) => (
                        <div
                          key={row.localId}
                          className={`gestao-columns-editor-row gestao-kcolor-${row.color}`}
                        >
                          <input
                            type="text"
                            className="input-control"
                            placeholder={`Nome da coluna ${index + 1}`}
                            value={row.title}
                            onChange={(e) => {
                              const value = e.target.value;
                              setBoardForm((prev) => ({
                                ...prev,
                                columns: prev.columns.map((c) =>
                                  c.localId === row.localId ? { ...c, title: value } : c
                                ),
                              }));
                            }}
                            aria-label={`Título da coluna ${index + 1}`}
                          />

                          <select
                            className="input-control"
                            value={row.mappedStatus}
                            onChange={(e) => {
                              const value = e.target.value as DemandStatus;
                              setBoardForm((prev) => ({
                                ...prev,
                                columns: prev.columns.map((c) =>
                                  c.localId === row.localId ? { ...c, mappedStatus: value } : c
                                ),
                              }));
                            }}
                            aria-label={`Status mapeado da coluna ${index + 1}`}
                          >
                            {DEMAND_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {DEMAND_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </select>

                          <div
                            className="gestao-color-swatches gestao-color-swatches--compact"
                            role="radiogroup"
                            aria-label={`Cor da coluna ${index + 1}`}
                          >
                            {KANBAN_COLUMN_COLORS.map((color) => (
                              <button
                                key={color}
                                type="button"
                                className={`gestao-color-swatch gestao-kcolor-${color}${
                                  row.color === color ? ' is-selected' : ''
                                }`}
                                onClick={() =>
                                  setBoardForm((prev) => ({
                                    ...prev,
                                    columns: prev.columns.map((c) =>
                                      c.localId === row.localId ? { ...c, color } : c
                                    ),
                                  }))
                                }
                                title={KANBAN_COLUMN_COLOR_LABELS[color]}
                                aria-label={KANBAN_COLUMN_COLOR_LABELS[color]}
                                aria-checked={row.color === color}
                                role="radio"
                              />
                            ))}
                          </div>

                          <button
                            type="button"
                            className="gestao-icon-btn gestao-icon-btn-danger"
                            disabled={boardForm.columns.length <= 1}
                            onClick={() =>
                              setBoardForm((prev) => ({
                                ...prev,
                                columns: prev.columns.filter((c) => c.localId !== row.localId),
                              }))
                            }
                            title="Remover coluna"
                            aria-label={`Remover coluna ${index + 1}`}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}

                      <div>
                        <button
                          type="button"
                          className="gestao-btn gestao-btn-secondary gestao-btn-sm"
                          onClick={() =>
                            setBoardForm((prev) => ({
                              ...prev,
                              columns: [
                                ...prev.columns,
                                {
                                  localId: createLocalId('col'),
                                  title: '',
                                  mappedStatus: 'aberta',
                                  color: 'indigo',
                                },
                              ],
                            }))
                          }
                        >
                          <Plus size={14} />
                          <span>Adicionar coluna</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="gestao-modal-actions">
                <Button
                  variant="secondary"
                  className="gestao-btn gestao-btn-secondary"
                  onClick={() => void requestCloseBoardModal()}
                  disabled={submittingBoard}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  className="gestao-btn gestao-btn-primary"
                  disabled={submittingBoard || saving}
                >
                  {submittingBoard
                    ? 'Salvando...'
                    : editingBoard
                    ? 'Salvar Quadro'
                    : 'Criar Quadro'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Excluir Quadro */}
      {boardToDelete && (
        <div
          className="modal-overlay gestao-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gestao-delete-board-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingBoard) {
              setBoardToDelete(null);
            }
          }}
        >
          <div className="modal-card gestao-modal-card gestao-modal-narrow">
            <div className="gestao-modal-header">
              <div>
                <p className="section-kicker">Excluir Quadro</p>
                <h2 id="gestao-delete-board-title" className="gestao-modal-title">
                  Excluir "{boardToDelete.title}"?
                </h2>
              </div>
              <button
                type="button"
                className="gestao-modal-close"
                onClick={() => !deletingBoard && setBoardToDelete(null)}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <form className="gestao-form" onSubmit={handleConfirmDeleteBoard}>
              <p className="gestao-modal-note">
                {cardsInBoardToDelete > 0 ? (
                  <>
                    Este quadro possui <strong>{cardsInBoardToDelete}</strong> card(s). Escolha o
                    que fazer com eles antes de excluir:
                  </>
                ) : (
                  'Este quadro não possui cards ativos. A exclusão removerá permanentemente o quadro e suas colunas.'
                )}
              </p>

              {cardsInBoardToDelete > 0 && (
                <div className="gestao-radio-group">
                  <label
                    className={`gestao-radio-option${
                      deleteBoardAction === 'unlink' ? ' is-selected' : ''
                    }`}
                  >
                    <input
                      type="radio"
                      name="delete-board-action"
                      checked={deleteBoardAction === 'unlink'}
                      onChange={() => setDeleteBoardAction('unlink')}
                    />
                    <span>
                      <strong>Remover cards do Kanban (manter em Demandas)</strong>
                      <small>Os cards deixam o Kanban, mas continuam listados na aba Demandas.</small>
                    </span>
                  </label>

                  <label
                    className={`gestao-radio-option${
                      deleteBoardAction === 'move' ? ' is-selected' : ''
                    }`}
                  >
                    <input
                      type="radio"
                      name="delete-board-action"
                      disabled={otherBoardsForDelete.length === 0}
                      checked={deleteBoardAction === 'move'}
                      onChange={() => setDeleteBoardAction('move')}
                    />
                    <span>
                      <strong>Mover cards para outro quadro</strong>
                      <small>Os cards serão migrados preservando coluna compatível com o status.</small>
                    </span>
                  </label>

                  {deleteBoardAction === 'move' && otherBoardsForDelete.length > 0 && (
                    <div className="gestao-form-field">
                      <label htmlFor="delete-board-target">Quadro de destino *</label>
                      <select
                        id="delete-board-target"
                        className="input-control"
                        value={deleteBoardTargetId}
                        onChange={(e) => setDeleteBoardTargetId(e.target.value)}
                        required
                      >
                        {otherBoardsForDelete.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div className="gestao-modal-actions">
                <Button
                  variant="secondary"
                  className="gestao-btn gestao-btn-secondary"
                  onClick={() => setBoardToDelete(null)}
                  disabled={deletingBoard}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant="danger"
                  className="gestao-btn gestao-btn-danger"
                  disabled={deletingBoard || saving}
                >
                  {deletingBoard ? 'Excluindo...' : 'Excluir Quadro'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Criar / Editar Coluna */}
      {isColumnModalOpen && (
        <div
          className="modal-overlay gestao-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gestao-column-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              void requestCloseColumnModal();
            }
          }}
        >
          <div className="modal-card gestao-modal-card gestao-modal-narrow">
            <div className="gestao-modal-header">
              <div>
                <p className="section-kicker">{activeBoard?.title || 'Quadro Kanban'}</p>
                <h2 id="gestao-column-modal-title" className="gestao-modal-title">
                  {editingColumn ? 'Editar Coluna' : 'Nova Coluna'}
                </h2>
              </div>
              <button
                type="button"
                className="gestao-modal-close"
                onClick={() => void requestCloseColumnModal()}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <form className="gestao-form" onSubmit={handleColumnFormSubmit}>
              {columnFormError && (
                <div className="gestao-form-error" role="alert">
                  <AlertTriangle size={15} />
                  <span>{columnFormError}</span>
                </div>
              )}

              <div className="gestao-form-grid">
                <div className="gestao-form-field gestao-form-field-full">
                  <label htmlFor="column-form-title">Título da Coluna *</label>
                  <input
                    id="column-form-title"
                    type="text"
                    className="input-control"
                    placeholder="Ex.: Aguardando Cliente"
                    value={columnForm.title}
                    onChange={(e) =>
                      setColumnForm((prev) => ({ ...prev, title: e.target.value }))
                    }
                    required
                    autoFocus
                  />
                </div>

                <div className="gestao-form-field gestao-form-field-full">
                  <label htmlFor="column-form-description">Descrição</label>
                  <input
                    id="column-form-description"
                    type="text"
                    className="input-control"
                    placeholder="Critérios para cards nesta etapa..."
                    value={columnForm.description}
                    onChange={(e) =>
                      setColumnForm((prev) => ({ ...prev, description: e.target.value }))
                    }
                  />
                </div>

                <div className="gestao-form-field gestao-form-field-full">
                  <label htmlFor="column-form-status">Status mapeado *</label>
                  <select
                    id="column-form-status"
                    className="input-control"
                    value={columnForm.mappedStatus}
                    onChange={(e) =>
                      setColumnForm((prev) => ({
                        ...prev,
                        mappedStatus: e.target.value as DemandStatus,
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

                <div className="gestao-form-field gestao-form-field-full">
                  <label>Cor de destaque</label>
                  <div className="gestao-color-swatches" role="radiogroup" aria-label="Cor da coluna">
                    {KANBAN_COLUMN_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        className={`gestao-color-swatch gestao-kcolor-${color}${
                          columnForm.color === color ? ' is-selected' : ''
                        }`}
                        onClick={() => setColumnForm((prev) => ({ ...prev, color }))}
                        title={KANBAN_COLUMN_COLOR_LABELS[color]}
                        aria-label={KANBAN_COLUMN_COLOR_LABELS[color]}
                        aria-checked={columnForm.color === color}
                        role="radio"
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="gestao-modal-actions">
                <Button
                  variant="secondary"
                  className="gestao-btn gestao-btn-secondary"
                  onClick={() => void requestCloseColumnModal()}
                  disabled={submittingColumn}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  className="gestao-btn gestao-btn-primary"
                  disabled={submittingColumn || saving}
                >
                  {submittingColumn
                    ? 'Salvando...'
                    : editingColumn
                    ? 'Salvar Coluna'
                    : 'Criar Coluna'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Excluir Coluna */}
      {columnToDelete && (
        <div
          className="modal-overlay gestao-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gestao-delete-column-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingColumn) {
              setColumnToDelete(null);
            }
          }}
        >
          <div className="modal-card gestao-modal-card gestao-modal-narrow">
            <div className="gestao-modal-header">
              <div>
                <p className="section-kicker">Excluir Coluna</p>
                <h2 id="gestao-delete-column-title" className="gestao-modal-title">
                  Excluir "{columnToDelete.title}"?
                </h2>
              </div>
              <button
                type="button"
                className="gestao-modal-close"
                onClick={() => !deletingColumn && setColumnToDelete(null)}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <form className="gestao-form" onSubmit={handleConfirmDeleteColumn}>
              <p className="gestao-modal-note">
                {cardsInColumnToDelete > 0 ? (
                  <>
                    Esta coluna contém <strong>{cardsInColumnToDelete}</strong> card(s). Selecione
                    para qual coluna os cards serão movidos:
                  </>
                ) : (
                  'Esta coluna está vazia e será removida permanentemente do quadro.'
                )}
              </p>

              {cardsInColumnToDelete > 0 && (
                <div className="gestao-form-field">
                  <label htmlFor="delete-column-target">Mover cards para a coluna *</label>
                  <select
                    id="delete-column-target"
                    className="input-control"
                    value={deleteColumnTargetId}
                    onChange={(e) => setDeleteColumnTargetId(e.target.value)}
                    required
                  >
                    {remainingColumnsForDelete.map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.title} ({DEMAND_STATUS_LABELS[col.mappedStatus]})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="gestao-modal-actions">
                <Button
                  variant="secondary"
                  className="gestao-btn gestao-btn-secondary"
                  onClick={() => setColumnToDelete(null)}
                  disabled={deletingColumn}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant="danger"
                  className="gestao-btn gestao-btn-danger"
                  disabled={deletingColumn || saving}
                >
                  {deletingColumn ? 'Excluindo...' : 'Excluir Coluna'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Nova Tarefa Complexa / Edição */}
      {isTaskModalOpen && (
        <div
          className="modal-overlay gestao-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gestao-kanban-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              void requestCloseTaskModal();
            }
          }}
        >
          <div className="modal-card gestao-modal-card">
            <div className="gestao-modal-header">
              <div>
                <p className="section-kicker">Quadro Kanban</p>
                <h2 id="gestao-kanban-modal-title" className="gestao-modal-title">
                  {editingCard ? 'Editar Tarefa Kanban' : 'Nova Tarefa Complexa'}
                </h2>
              </div>
              <button
                type="button"
                className="gestao-modal-close"
                onClick={() => void requestCloseTaskModal()}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <form className="gestao-form" onSubmit={handleTaskFormSubmit}>
              {taskFormError && (
                <div className="gestao-form-error" role="alert">
                  <AlertTriangle size={15} />
                  <span>{taskFormError}</span>
                </div>
              )}

              <div className="gestao-form-grid">
                <div className="gestao-form-field gestao-form-field-full">
                  <label htmlFor="kanban-form-title">Título *</label>
                  <input
                    id="kanban-form-title"
                    type="text"
                    className="input-control"
                    placeholder="Ex.: Migração da rotina de auditoria"
                    value={taskForm.title}
                    onChange={(e) =>
                      setTaskForm((prev) => ({ ...prev, title: e.target.value }))
                    }
                    required
                    autoFocus
                  />
                </div>

                <div className="gestao-form-field gestao-form-field-full">
                  <label htmlFor="kanban-form-description">Descrição</label>
                  <textarea
                    id="kanban-form-description"
                    className="textarea-control"
                    rows={3}
                    placeholder="Escopo técnico, dependências e critérios de aceite..."
                    value={taskForm.description}
                    onChange={(e) =>
                      setTaskForm((prev) => ({ ...prev, description: e.target.value }))
                    }
                  />
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="kanban-form-difficulty">Dificuldade *</label>
                  <select
                    id="kanban-form-difficulty"
                    className="input-control"
                    value={taskForm.difficulty}
                    onChange={(e) =>
                      setTaskForm((prev) => ({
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
                  <label htmlFor="kanban-form-priority">Prioridade *</label>
                  <select
                    id="kanban-form-priority"
                    className="input-control"
                    value={taskForm.priority}
                    onChange={(e) =>
                      setTaskForm((prev) => ({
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
                  <label htmlFor="kanban-form-board">Quadro Kanban</label>
                  <select
                    id="kanban-form-board"
                    className="input-control"
                    value={taskForm.kanbanBoardId}
                    onChange={(e) => {
                      const nextBoardId = e.target.value;
                      const nextBoard = kanbanBoards.find((b) => b.id === nextBoardId);
                      const cols = getSortedBoardColumns(nextBoard);
                      const nextCol =
                        cols.length > 0
                          ? resolveKanbanColumnForStatus(
                              cols,
                              editingCard?.status ?? 'aberta',
                              taskForm.kanbanColumn
                            )
                          : taskForm.kanbanColumn;
                      setTaskForm((prev) => ({
                        ...prev,
                        kanbanBoardId: nextBoardId,
                        kanbanColumn: nextCol,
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
                  <label htmlFor="kanban-form-column">Coluna Kanban</label>
                  <select
                    id="kanban-form-column"
                    className="input-control"
                    value={
                      taskFormBoardColumns.some((c) => c.id === taskForm.kanbanColumn)
                        ? taskForm.kanbanColumn
                        : taskFormBoardColumns[0]?.id ?? ''
                    }
                    onChange={(e) =>
                      setTaskForm((prev) => ({
                        ...prev,
                        kanbanColumn: e.target.value as KanbanColumnId,
                      }))
                    }
                  >
                    {taskFormBoardColumns.map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="kanban-form-assignee">Responsável</label>
                  {canDelegate ? (
                    <select
                      id="kanban-form-assignee"
                      className="input-control"
                      value={taskForm.assignedUserId}
                      onChange={(e) =>
                        setTaskForm((prev) => ({ ...prev, assignedUserId: e.target.value }))
                      }
                    >
                      {editingAssigneeMissing && editingCard?.assignedUserId && (
                        <option value={editingCard.assignedUserId}>
                          {editingCard.assignedName || 'Responsável atual'} (
                          {editingCard.assignedRole
                            ? ROLE_LABELS[editingCard.assignedRole]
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
                    <div id="kanban-form-assignee" className="gestao-readonly-field">
                      {currentUser.displayName} ({ROLE_LABELS[currentUser.role]})
                    </div>
                  )}
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="kanban-form-pop">POP vinculado (opcional)</label>
                  <select
                    id="kanban-form-pop"
                    className="input-control"
                    value={taskForm.popId}
                    onChange={(e) =>
                      setTaskForm((prev) => ({ ...prev, popId: e.target.value }))
                    }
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
                  <label htmlFor="kanban-form-start-date">Prazo de Início</label>
                  <input
                    id="kanban-form-start-date"
                    type="date"
                    className="input-control"
                    value={taskForm.startDate}
                    onChange={(e) =>
                      setTaskForm((prev) => ({ ...prev, startDate: e.target.value }))
                    }
                  />
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="kanban-form-due-date">Prazo de Término</label>
                  <input
                    id="kanban-form-due-date"
                    type="date"
                    className="input-control"
                    value={taskForm.dueDate}
                    onChange={(e) =>
                      setTaskForm((prev) => ({ ...prev, dueDate: e.target.value }))
                    }
                  />
                </div>

                <div className="gestao-form-field gestao-form-field-full">
                  <label htmlFor="kanban-form-tags">Tags (separadas por vírgula)</label>
                  <input
                    id="kanban-form-tags"
                    type="text"
                    className="input-control"
                    placeholder="Ex.: integracao, backend"
                    value={taskForm.tagsText}
                    onChange={(e) =>
                      setTaskForm((prev) => ({ ...prev, tagsText: e.target.value }))
                    }
                  />
                </div>

                {!editingCard && (
                  <div className="gestao-form-field gestao-form-field-full">
                    <label htmlFor="kanban-form-checklist">
                      Subtarefas iniciais (uma por linha, opcional)
                    </label>
                    <textarea
                      id="kanban-form-checklist"
                      className="textarea-control"
                      rows={3}
                      placeholder={'Mapear requisitos\nValidar com supervisor\nPublicar entrega'}
                      value={taskForm.initialChecklistText}
                      onChange={(e) =>
                        setTaskForm((prev) => ({
                          ...prev,
                          initialChecklistText: e.target.value,
                        }))
                      }
                    />
                  </div>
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
                  {liveEditingCard ? (
                    <ResourceLinksSection
                      entityType="demand"
                      entityId={liveEditingCard.id}
                      links={liveEditingCard.resourceLinks}
                      canAdd={liveEditingCard.canEdit}
                      currentUser={currentUser}
                      onLinksChanged={(links) =>
                        onDemandLinksChanged?.(liveEditingCard.id, links)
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
                  onClick={() => void requestCloseTaskModal()}
                  disabled={submittingTask}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  className="gestao-btn gestao-btn-primary"
                  disabled={submittingTask || saving}
                >
                  {submittingTask
                    ? 'Salvando...'
                    : editingCard
                    ? 'Salvar Alterações'
                    : 'Criar no Kanban'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Promover Demanda existente ao Kanban */}
      {isPromoteModalOpen && (
        <div
          className="modal-overlay gestao-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gestao-promote-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !promoting) {
              setIsPromoteModalOpen(false);
            }
          }}
        >
          <div className="modal-card gestao-modal-card">
            <div className="gestao-modal-header">
              <div>
                <p className="section-kicker">Quadro Kanban</p>
                <h2 id="gestao-promote-modal-title" className="gestao-modal-title">
                  Promover Demanda ao Kanban
                </h2>
              </div>
              <button
                type="button"
                className="gestao-modal-close"
                onClick={() => !promoting && setIsPromoteModalOpen(false)}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <form className="gestao-form" onSubmit={handlePromoteSubmit}>
              <div className="gestao-form-grid">
                <div className="gestao-form-field gestao-form-field-full">
                  <label htmlFor="promote-demand-select">Selecione a demanda *</label>
                  <select
                    id="promote-demand-select"
                    className="input-control"
                    value={promoteDemandId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setPromoteDemandId(nextId);
                      const dem = promotableDemands.find((d) => d.id === nextId);
                      if (dem && promoteBoardColumns.length > 0) {
                        setPromoteColumn(resolveKanbanColumnForStatus(promoteBoardColumns, dem.status));
                      }
                    }}
                    required
                  >
                    {promotableDemands.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title} ({DEMAND_DIFFICULTY_LABELS[d.difficulty]} ·{' '}
                        {DEMAND_PRIORITY_LABELS[d.priority]})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="gestao-form-field">
                  <label htmlFor="promote-board-select">Quadro de destino</label>
                  <select
                    id="promote-board-select"
                    className="input-control"
                    value={promoteBoardId}
                    onChange={(e) => {
                      const nextBoardId = e.target.value;
                      setPromoteBoardId(nextBoardId);
                      const nextBoard = kanbanBoards.find((b) => b.id === nextBoardId);
                      const cols = getSortedBoardColumns(nextBoard);
                      const dem = promotableDemands.find((d) => d.id === promoteDemandId);
                      if (cols.length > 0) {
                        setPromoteColumn(
                          resolveKanbanColumnForStatus(cols, dem?.status ?? 'aberta')
                        );
                      }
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
                  <label htmlFor="promote-column-select">Coluna inicial</label>
                  <select
                    id="promote-column-select"
                    className="input-control"
                    value={
                      promoteBoardColumns.some((c) => c.id === promoteColumn)
                        ? promoteColumn
                        : promoteBoardColumns[0]?.id ?? ''
                    }
                    onChange={(e) => setPromoteColumn(e.target.value as KanbanColumnId)}
                  >
                    {promoteBoardColumns.map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="gestao-modal-actions">
                <Button
                  variant="secondary"
                  className="gestao-btn gestao-btn-secondary"
                  onClick={() => setIsPromoteModalOpen(false)}
                  disabled={promoting}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  className="gestao-btn gestao-btn-primary"
                  disabled={promoting || saving || !promoteDemandId}
                >
                  {promoting ? 'Promovendo...' : 'Enviar para o Kanban'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de confirmação de exclusão */}
      <Modal
        isOpen={Boolean(cardToDelete)}
        kicker="Excluir Tarefa"
        title={`Deseja excluir "${cardToDelete?.title || ''}"?`}
        message={
          cardToDelete?.assignedUserId || cardToDelete?.taskId
            ? 'Essa ação removerá permanentemente a demanda do sistema e também excluirá a tarefa sincronizada na aba Tarefas (mantendo os registros vinculados no cronograma intactos).'
            : 'Essa ação removerá permanentemente a tarefa do sistema e não poderá ser desfeita.'
        }
        confirmLabel="Excluir Tarefa"
        cancelLabel="Cancelar"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setCardToDelete(null)}
      />
    </section>
  );
};
