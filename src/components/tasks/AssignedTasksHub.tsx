import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useConfirm } from '../common/ConfirmDialogProvider';
import {
  CheckSquare,
  Search,
  RefreshCw,
  Clock,
  Play,
  CheckCircle2,
  RotateCcw,
  Edit3,
  Trash2,
  User,
  UserCheck,
  Calendar,
  Timer,
  X,
  ListChecks,
  ArrowUpRight,
  Kanban,
} from 'lucide-react';
import { AuthUser, ROLE_LABELS, canCreateTasks } from '../../types/auth';
import { NotificationType } from '../../types/task';
import { DEFAULT_KANBAN_BOARD_ID } from '../../types/gestao';
import {
  AssignedTask,
  TaskStatus,
  TASK_STATUS_LABELS,
  VALID_TASK_STATUSES,
  TASK_TITLE_MAX_LENGTH,
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_DURATION_MIN_MINUTES,
  TASK_DURATION_MAX_MINUTES,
  getAssignableTargets,
  canTransitionTaskStatus,
  canEditOrDeleteAssignedTask,
  canChangeTaskKanbanColumn,
  canManageTaskResourceLinks,
  validateAssignedTaskPayload,
  formatTaskDuration,
} from '../../types/assignedTask';
import type { OnOpenResourceOrigin, ResourceLinkSummary } from '../../types/resourceLinks';
import { apiRequest } from '../../utils/apiClient';
import { Modal } from '../common/Modal';
import { ResourceLinksSection } from '../links/ResourceLinksSection';

interface AssignedTasksHubProps {
  currentUser: AuthUser;
  onNotify?: (message: string, type?: NotificationType) => void;
  onPendingCountChanged?: () => void;
  onNavigateToGestao?: () => void;
  onOpenResourceOrigin?: OnOpenResourceOrigin;
}

type TaskScopeTab = 'all' | 'mine' | 'created';

const DURATION_PRESETS = [15, 30, 45, 60, 120, 240] as const;

function formatDateTimePtBr(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getAssignmentScopeHint(role: AuthUser['role']): string {
  switch (role) {
    case 'admin':
      return 'Como Admin, você pode atribuir tarefas para qualquer usuário ativo (incluindo você mesmo).';
    case 'gerente':
      return 'Como Gerente, você pode atribuir tarefas para Supervisores e Operadores ativos.';
    case 'supervisor':
      return 'Como Supervisor, você pode atribuir tarefas apenas para Operadores ativos vinculados à sua equipe.';
    default:
      return '';
  }
}

export const AssignedTasksHub: React.FC<AssignedTasksHubProps> = ({
  currentUser,
  onNotify,
  onPendingCountChanged,
  onNavigateToGestao,
  onOpenResourceOrigin,
}) => {
  const userCanCreate = canCreateTasks(currentUser.role);
  const isOperator = currentUser.role === 'operador';

  const [tasks, setTasks] = useState<AssignedTask[]>([]);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  // Filtros
  const [activeScope, setActiveScope] = useState<TaskScopeTab>(isOperator ? 'mine' : 'all');
  const [statusFilter, setStatusFilter] = useState<TaskStatus | 'all'>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Modal de edição
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<AssignedTask | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formDuration, setFormDuration] = useState<string>('30');
  const [formAssigneeId, setFormAssigneeId] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Modal de confirmação de exclusão
  const [taskToDelete, setTaskToDelete] = useState<AssignedTask | null>(null);

  useEffect(() => {
    setActiveScope(isOperator ? 'mine' : 'all');
  }, [isOperator]);

  const fetchTasks = useCallback(async () => {
    try {
      setIsLoading(true);
      const res = await apiRequest<{ tasks: AssignedTask[] }>('/api/tasks');
      setTasks(res.tasks || []);
      onPendingCountChanged?.();
    } catch (err: any) {
      onNotify?.(err.message || 'Erro ao carregar tarefas.', 'error');
    } finally {
      setIsLoading(false);
    }
  }, [onNotify, onPendingCountChanged]);

  const fetchUsers = useCallback(async () => {
    if (!userCanCreate) {
      setUsers([]);
      return;
    }
    try {
      const res = await apiRequest<{ users: AuthUser[] }>('/api/users');
      setUsers(res.users || []);
    } catch {
      setUsers([]);
    }
  }, [userCanCreate]);

  useEffect(() => {
    void fetchTasks();
    void fetchUsers();
  }, [fetchTasks, fetchUsers]);

  // Fechar modal com tecla Escape (pede confirmação se houver alterações não salvas)
  const confirm = useConfirm();
  const formIsDirty =
    !!editingTask &&
    (formTitle !== editingTask.title ||
      formDescription !== editingTask.description ||
      formDuration !== String(editingTask.durationMinutes) ||
      formAssigneeId !== editingTask.assigneeId);
  const requestCloseForm = async () => {
    if (isSubmitting) return;
    if (formIsDirty) {
      const discard = await confirm({
        title: 'Descartar alterações?',
        message: 'Existem alterações não salvas neste formulário. Deseja fechar e descartar?',
        confirmLabel: 'Descartar',
        cancelLabel: 'Continuar editando',
        variant: 'danger',
      });
      if (!discard) return;
    }
    setIsFormModalOpen(false);
  };
  const requestCloseFormRef = useRef(requestCloseForm);
  requestCloseFormRef.current = requestCloseForm;

  useEffect(() => {
    if (!isFormModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void requestCloseFormRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFormModalOpen]);

  // Usuários permitidos pela matriz RBAC (canAssignTask)
  const assignableUsers = useMemo(
    () => getAssignableTargets(currentUser, users),
    [currentUser, users]
  );

  // Tarefas filtradas pelo escopo (antes dos filtros de status/busca) para contadores e métricas
  const scopeTasks = useMemo(() => {
    if (isOperator || activeScope === 'mine') {
      return tasks.filter((t) => t.assigneeId === currentUser.id);
    }
    if (activeScope === 'created') {
      return tasks.filter((t) => t.createdById === currentUser.id);
    }
    return tasks;
  }, [tasks, isOperator, activeScope, currentUser.id]);

  // Contagens por escopo
  const scopeCounts = useMemo(() => {
    const mine = tasks.filter((t) => t.assigneeId === currentUser.id).length;
    const created = tasks.filter((t) => t.createdById === currentUser.id).length;
    return {
      all: tasks.length,
      mine,
      created,
    };
  }, [tasks, currentUser.id]);

  // Métricas KPI do escopo ativo
  const metrics = useMemo(() => {
    let pendente = 0;
    let emExecucao = 0;
    let completo = 0;
    for (const t of scopeTasks) {
      if (t.status === 'pendente') pendente++;
      else if (t.status === 'em_execucao') emExecucao++;
      else if (t.status === 'completo') completo++;
    }
    return {
      total: scopeTasks.length,
      pendente,
      emExecucao,
      completo,
    };
  }, [scopeTasks]);

  // Lista única de responsáveis visíveis para filtro rápido
  const visibleAssignees = useMemo(() => {
    const map = new Map<string, { id: string; name: string; role: AuthUser['role'] }>();
    for (const t of tasks) {
      if (!map.has(t.assigneeId)) {
        map.set(t.assigneeId, { id: t.assigneeId, name: t.assigneeName, role: t.assigneeRole });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [tasks]);

  // Tarefas após todos os filtros
  const filteredTasks = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return scopeTasks.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!isOperator && assigneeFilter !== 'all' && t.assigneeId !== assigneeFilter) return false;
      if (term) {
        const linksText = (t.resourceLinks ?? []).map((l) => l.title).join(' ');
        const hay = `${t.title} ${t.description} ${t.assigneeName} ${t.createdByName} ${
          t.kanban?.boardTitle ?? ''
        } ${t.kanban?.columnTitle ?? ''} ${linksText}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [scopeTasks, statusFilter, assigneeFilter, searchTerm, isOperator]);

  const handleTaskLinksChanged = useCallback(
    (taskId: string, nextLinks: ResourceLinkSummary[]) => {
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, resourceLinks: nextLinks } : t))
      );
      setEditingTask((prev) =>
        prev && prev.id === taskId ? { ...prev, resourceLinks: nextLinks } : prev
      );
    },
    []
  );

  const handleOpenEditModal = (task: AssignedTask) => {
    setEditingTask(task);
    setFormTitle(task.title);
    setFormDescription(task.description);
    setFormDuration(String(task.durationMinutes));
    setFormAssigneeId(task.assigneeId);
    setFormError(null);
    setIsFormModalOpen(true);
    void fetchUsers();
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask) return;
    const durationNum = Number(formDuration);

    const validation = validateAssignedTaskPayload(
      {
        title: formTitle,
        description: formDescription,
        durationMinutes: formDuration.trim() === '' ? NaN : durationNum,
        assigneeId: formAssigneeId,
      },
      'create'
    );

    if (!validation.valid) {
      setFormError(validation.error);
      return;
    }

    try {
      setIsSubmitting(true);
      setFormError(null);

      const payload: Record<string, unknown> = {
        title: validation.sanitized.title,
        description: validation.sanitized.description,
        durationMinutes: validation.sanitized.durationMinutes,
      };
      if (validation.sanitized.assigneeId !== editingTask.assigneeId) {
        payload.assigneeId = validation.sanitized.assigneeId;
      }
      const res = await apiRequest<{ task: AssignedTask }>(
        `/api/tasks/${encodeURIComponent(editingTask.id)}`,
        {
          method: 'PATCH',
          body: payload,
        }
      );
      setTasks((prev) => prev.map((t) => (t.id === editingTask.id ? res.task : t)));
      onNotify?.('Tarefa atualizada com sucesso!', 'success');

      setIsFormModalOpen(false);
      onPendingCountChanged?.();
    } catch (err: any) {
      setFormError(err.message || 'Não foi possível salvar a tarefa.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStatusChange = async (task: AssignedTask, nextStatus: TaskStatus) => {
    if (task.status === nextStatus) return;
    if (!canTransitionTaskStatus(currentUser, task, nextStatus)) {
      onNotify?.('Você não tem permissão para realizar esta transição de estado.', 'error');
      return;
    }

    try {
      setUpdatingTaskId(task.id);
      const res = await apiRequest<{ task: AssignedTask }>(
        `/api/tasks/${encodeURIComponent(task.id)}`,
        {
          method: 'PATCH',
          body: { status: nextStatus },
        }
      );
      setTasks((prev) => prev.map((t) => (t.id === task.id ? res.task : t)));
      onNotify?.(`Status alterado para "${TASK_STATUS_LABELS[nextStatus]}".`, 'success');
      onPendingCountChanged?.();
    } catch (err: any) {
      onNotify?.(err.message || 'Erro ao atualizar estado da tarefa.', 'error');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleKanbanColumnChange = async (task: AssignedTask, nextColumnId: string) => {
    if (!task.kanban || task.kanban.columnId === nextColumnId) return;
    if (!canChangeTaskKanbanColumn(currentUser, task)) {
      onNotify?.('Você não tem permissão para alterar a coluna Kanban desta tarefa.', 'error');
      return;
    }
    const targetCol = task.kanban.columns.find((c) => c.id === nextColumnId);
    try {
      setUpdatingTaskId(task.id);
      const res = await apiRequest<{ task: AssignedTask }>(
        `/api/tasks/${encodeURIComponent(task.id)}`,
        {
          method: 'PATCH',
          body: { kanbanColumn: nextColumnId },
        }
      );
      setTasks((prev) => prev.map((t) => (t.id === task.id ? res.task : t)));
      const colLabel = res.task.kanban?.columnTitle || targetCol?.title || nextColumnId;
      onNotify?.(`Coluna Kanban alterada para "${colLabel}".`, 'success');
      onPendingCountChanged?.();
    } catch (err: any) {
      onNotify?.(err.message || 'Erro ao atualizar coluna Kanban da tarefa.', 'error');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!taskToDelete) return;
    try {
      await apiRequest(`/api/tasks/${encodeURIComponent(taskToDelete.id)}`, {
        method: 'DELETE',
      });
      setTasks((prev) => prev.filter((t) => t.id !== taskToDelete.id));
      onNotify?.(`Tarefa "${taskToDelete.title}" excluída.`, 'info');
      setTaskToDelete(null);
      onPendingCountChanged?.();
    } catch (err: any) {
      onNotify?.(err.message || 'Erro ao excluir tarefa.', 'error');
    }
  };

  const toggleMetricFilter = (target: TaskStatus | 'all') => {
    setStatusFilter((prev) => (prev === target ? 'all' : target));
  };

  const parsedFormDuration = Number(formDuration);
  const isDurationValidPreview =
    formDuration.trim() !== '' &&
    Number.isInteger(parsedFormDuration) &&
    parsedFormDuration >= TASK_DURATION_MIN_MINUTES &&
    parsedFormDuration <= TASK_DURATION_MAX_MINUTES;

  // Caso esteja editando uma tarefa cujo responsável original foi desativado, mantém como opção visível
  const editingAssigneeMissingFromList =
    Boolean(editingTask) &&
    !assignableUsers.some((u) => u.id === editingTask!.assigneeId);

  return (
    <div className="tasks-hub-root">
      {/* Cabeçalho */}
      <header className="tasks-hub-header">
        <div className="tasks-hub-header-left">
          <div className="tasks-hub-icon-box">
            <CheckSquare size={26} />
          </div>
          <div>
            <h1 className="tasks-hub-title">Gestão de Tarefas</h1>
            <p className="tasks-hub-subtitle">
              {isOperator
                ? 'Acompanhe e atualize o andamento das tarefas atribuídas a você.'
                : 'Acompanhe e gerencie o andamento das tarefas da sua equipe. Novas tarefas devem ser criadas na aba Gestão.'}
            </p>
          </div>
        </div>

        {onNavigateToGestao && (
          <button
            type="button"
            className="btn btn-secondary"
            style={{ width: 'auto', cursor: 'pointer', whiteSpace: 'nowrap' }}
            onClick={onNavigateToGestao}
          >
            <ArrowUpRight size={16} />
            <span>Criar na aba Gestão</span>
          </button>
        )}
      </header>

      {/* Cards de Métricas */}
      <section className="tasks-metrics-grid" aria-label="Resumo de tarefas">
        <button
          type="button"
          className={`tasks-metric-card ${statusFilter === 'all' ? 'active' : ''}`}
          onClick={() => setStatusFilter('all')}
        >
          <div className="tasks-metric-info">
            <span className="tasks-metric-label">Total</span>
            <span className="tasks-metric-value">{metrics.total}</span>
          </div>
          <div className="tasks-metric-icon total">
            <ListChecks size={20} />
          </div>
        </button>

        <button
          type="button"
          className={`tasks-metric-card ${statusFilter === 'pendente' ? 'active' : ''}`}
          onClick={() => toggleMetricFilter('pendente')}
        >
          <div className="tasks-metric-info">
            <span className="tasks-metric-label">Pendentes</span>
            <span className="tasks-metric-value">{metrics.pendente}</span>
          </div>
          <div className="tasks-metric-icon pendente">
            <Clock size={20} />
          </div>
        </button>

        <button
          type="button"
          className={`tasks-metric-card ${statusFilter === 'em_execucao' ? 'active' : ''}`}
          onClick={() => toggleMetricFilter('em_execucao')}
        >
          <div className="tasks-metric-info">
            <span className="tasks-metric-label">Em Execução</span>
            <span className="tasks-metric-value">{metrics.emExecucao}</span>
          </div>
          <div className="tasks-metric-icon em_execucao">
            <Play size={20} />
          </div>
        </button>

        <button
          type="button"
          className={`tasks-metric-card ${statusFilter === 'completo' ? 'active' : ''}`}
          onClick={() => toggleMetricFilter('completo')}
        >
          <div className="tasks-metric-info">
            <span className="tasks-metric-label">Completas</span>
            <span className="tasks-metric-value">{metrics.completo}</span>
          </div>
          <div className="tasks-metric-icon completo">
            <CheckCircle2 size={20} />
          </div>
        </button>
      </section>

      {/* Abas de Escopo e Barra de Filtros */}
      <section className="tasks-controls-card">
        <div className="tasks-scope-tabs" role="tablist" aria-label="Escopo das tarefas">
          {!isOperator && (
            <button
              type="button"
              role="tab"
              aria-selected={activeScope === 'all'}
              className={`tasks-scope-tab ${activeScope === 'all' ? 'active' : ''}`}
              onClick={() => setActiveScope('all')}
            >
              <span>Todas Visíveis</span>
              <span className="tasks-scope-count">{scopeCounts.all}</span>
            </button>
          )}

          <button
            type="button"
            role="tab"
            aria-selected={isOperator || activeScope === 'mine'}
            className={`tasks-scope-tab ${isOperator || activeScope === 'mine' ? 'active' : ''}`}
            onClick={() => setActiveScope('mine')}
          >
            <span>Minhas Tarefas</span>
            <span className="tasks-scope-count">{scopeCounts.mine}</span>
          </button>

          {!isOperator && (
            <button
              type="button"
              role="tab"
              aria-selected={activeScope === 'created'}
              className={`tasks-scope-tab ${activeScope === 'created' ? 'active' : ''}`}
              onClick={() => setActiveScope('created')}
            >
              <span>Criadas por Mim</span>
              <span className="tasks-scope-count">{scopeCounts.created}</span>
            </button>
          )}
        </div>

        <div className="tasks-toolbar-row">
          <div className="tasks-search-wrap">
            <Search size={15} className="tasks-search-icon" />
            <input
              type="text"
              className="tasks-search-input"
              placeholder="Buscar por título, descrição, responsável ou criador..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            {searchTerm && (
              <button
                type="button"
                className="tasks-search-clear"
                onClick={() => setSearchTerm('')}
                aria-label="Limpar busca"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="tasks-filter-select-wrap">
            <select
              className="tasks-filter-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as TaskStatus | 'all')}
              aria-label="Filtrar por estado"
            >
              <option value="all">Todos os Estados</option>
              {VALID_TASK_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {TASK_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>

          {!isOperator && visibleAssignees.length > 0 && (
            <div className="tasks-filter-select-wrap">
              <select
                className="tasks-filter-select"
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
                aria-label="Filtrar por responsável"
              >
                <option value="all">Todos os Responsáveis</option>
                {visibleAssignees.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({ROLE_LABELS[u.role]})
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            className="tasks-refresh-btn"
            onClick={() => void fetchTasks()}
            disabled={isLoading}
            title="Atualizar lista de tarefas"
            aria-label="Atualizar lista de tarefas"
          >
            <RefreshCw size={15} className={isLoading ? 'animate-spin' : ''} />
          </button>
        </div>
      </section>

      {/* Listagem de Tarefas */}
      <section aria-label="Lista de tarefas">
        {isLoading && tasks.length === 0 ? (
          <div className="tasks-empty-state">
            <RefreshCw size={26} className="animate-spin" />
            <p>Carregando tarefas do servidor...</p>
          </div>
        ) : filteredTasks.length === 0 ? (
          <div className="tasks-empty-state">
            <div className="tasks-empty-icon">
              <CheckSquare size={28} />
            </div>
            <h3>Nenhuma tarefa encontrada</h3>
            <p>
              {searchTerm || statusFilter !== 'all' || assigneeFilter !== 'all'
                ? 'Nenhuma tarefa corresponde aos filtros selecionados. Tente ajustar ou limpar os critérios.'
                : !isOperator
                ? 'Ainda não há tarefas neste escopo. Novas tarefas devem ser criadas na aba Gestão.'
                : 'Você ainda não possui tarefas atribuídas no momento.'}
            </p>
            {(searchTerm || statusFilter !== 'all' || assigneeFilter !== 'all') ? (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: 'auto', cursor: 'pointer', marginTop: '6px' }}
                onClick={() => {
                  setSearchTerm('');
                  setStatusFilter('all');
                  setAssigneeFilter('all');
                }}
              >
                Limpar Filtros
              </button>
            ) : (
              onNavigateToGestao && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ width: 'auto', cursor: 'pointer', marginTop: '6px' }}
                  onClick={onNavigateToGestao}
                >
                  <ArrowUpRight size={15} />
                  <span>Criar na aba Gestão</span>
                </button>
              )
            )}
          </div>
        ) : (
          <div className="tasks-list-grid">
            {filteredTasks.map((task) => {
              const isBusy = updatingTaskId === task.id;
              const canStart =
                task.status === 'pendente' &&
                canTransitionTaskStatus(currentUser, task, 'em_execucao');
              const canComplete =
                task.status === 'em_execucao' &&
                canTransitionTaskStatus(currentUser, task, 'completo');
              const canReopen =
                task.status === 'completo' &&
                canTransitionTaskStatus(currentUser, task, 'pendente');
              const canManage = canEditOrDeleteAssignedTask(currentUser, task);
              const hasKanbanColumns = Boolean(task.kanban && task.kanban.columns.length > 0);
              const canChangeKanban =
                hasKanbanColumns && canChangeTaskKanbanColumn(currentUser, task);

              return (
                <article
                  key={task.id}
                  className={`assigned-task-card status-${task.status}`}
                >
                  <div className="assigned-task-card-top">
                    <div className="assigned-task-badges">
                      <span className={`task-status-badge status-${task.status}`}>
                        {task.status === 'pendente' && <Clock size={13} />}
                        {task.status === 'em_execucao' && <Play size={13} />}
                        {task.status === 'completo' && <CheckCircle2 size={13} />}
                        <span>{TASK_STATUS_LABELS[task.status]}</span>
                      </span>

                      <span className="task-duration-pill" title="Duração estimada">
                        <Timer size={13} />
                        <span>{formatTaskDuration(task.durationMinutes)}</span>
                      </span>

                      {task.kanban && (
                        <span
                          className="task-kanban-pill"
                          title={`Quadro: ${task.kanban.boardTitle} · Coluna: ${task.kanban.columnTitle}`}
                        >
                          <Kanban size={13} />
                          <span>
                            {task.kanban.boardId === DEFAULT_KANBAN_BOARD_ID
                              ? `Kanban · ${task.kanban.columnTitle}`
                              : `${task.kanban.boardTitle} · ${task.kanban.columnTitle}`}
                          </span>
                        </span>
                      )}
                    </div>

                    <div className="assigned-task-actions">
                      {canStart && (
                        <button
                          type="button"
                          className="task-action-btn start"
                          disabled={isBusy}
                          onClick={() => void handleStatusChange(task, 'em_execucao')}
                        >
                          <Play size={13} />
                          <span>Iniciar</span>
                        </button>
                      )}

                      {canComplete && (
                        <button
                          type="button"
                          className="task-action-btn complete"
                          disabled={isBusy}
                          onClick={() => void handleStatusChange(task, 'completo')}
                        >
                          <CheckCircle2 size={13} />
                          <span>Concluir</span>
                        </button>
                      )}

                      {canReopen && (
                        <button
                          type="button"
                          className="task-action-btn reopen"
                          disabled={isBusy}
                          onClick={() => void handleStatusChange(task, 'pendente')}
                        >
                          <RotateCcw size={13} />
                          <span>Reabrir</span>
                        </button>
                      )}

                      {canChangeKanban && task.kanban && (
                        <select
                          className="task-status-inline-select"
                          value={task.kanban.columnId}
                          disabled={isBusy}
                          onChange={(e) => void handleKanbanColumnChange(task, e.target.value)}
                          aria-label={`Alterar coluna Kanban da tarefa ${task.title}`}
                          title={`Alterar coluna no quadro ${task.kanban.boardTitle}`}
                        >
                          {task.kanban.columns.map((col) => (
                            <option key={col.id} value={col.id}>
                              {col.title}
                            </option>
                          ))}
                        </select>
                      )}

                      {canManage && (
                        <>
                          {!hasKanbanColumns && (
                            <select
                              className="task-status-inline-select"
                              value={task.status}
                              disabled={isBusy}
                              onChange={(e) =>
                                void handleStatusChange(task, e.target.value as TaskStatus)
                              }
                              aria-label={`Alterar estado da tarefa ${task.title}`}
                              title="Alterar estado diretamente"
                            >
                              {VALID_TASK_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {TASK_STATUS_LABELS[st]}
                                </option>
                              ))}
                            </select>
                          )}

                          <button
                            type="button"
                            className="task-action-btn icon-only"
                            disabled={isBusy}
                            onClick={() => handleOpenEditModal(task)}
                            title="Editar tarefa"
                            aria-label={`Editar tarefa ${task.title}`}
                          >
                            <Edit3 size={14} />
                          </button>

                          <button
                            type="button"
                            className="task-action-btn icon-only danger"
                            disabled={isBusy}
                            onClick={() => setTaskToDelete(task)}
                            title="Excluir tarefa"
                            aria-label={`Excluir tarefa ${task.title}`}
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div>
                    <h3 className="assigned-task-title">{task.title}</h3>
                    {task.description && (
                      <p className="assigned-task-description">{task.description}</p>
                    )}
                  </div>

                  <div className="assigned-task-meta-row">
                    <span className="assigned-task-meta-item">
                      <UserCheck size={14} />
                      <span>Responsável:</span>
                      <strong>{task.assigneeName}</strong>
                      <span className="task-role-tag">{ROLE_LABELS[task.assigneeRole]}</span>
                    </span>

                    <span className="assigned-task-meta-item">
                      <User size={14} />
                      <span>Criada por:</span>
                      <strong>{task.createdByName}</strong>
                      <span className="task-role-tag">{ROLE_LABELS[task.createdByRole]}</span>
                    </span>

                    <span className="assigned-task-meta-item">
                      <Calendar size={14} />
                      <span>Criada em {formatDateTimePtBr(task.createdAt)}</span>
                    </span>

                    {task.completedAt && (
                      <span className="assigned-task-meta-item">
                        <CheckCircle2 size={14} style={{ color: 'var(--green)' }} />
                        <span>Concluída em {formatDateTimePtBr(task.completedAt)}</span>
                      </span>
                    )}
                  </div>

                  <ResourceLinksSection
                    entityType="task"
                    entityId={task.id}
                    links={task.resourceLinks}
                    canAdd={canManageTaskResourceLinks(currentUser, task)}
                    currentUser={currentUser}
                    onLinksChanged={(nextLinks) => handleTaskLinksChanged(task.id, nextLinks)}
                    onOpenOrigin={onOpenResourceOrigin}
                    onNotify={onNotify}
                  />
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Modal de Edição */}
      {isFormModalOpen && editingTask && (
        <div
          className="modal-backdrop"
          onClick={() => void requestCloseForm()}
          role="dialog"
          aria-modal="true"
          aria-labelledby="task-form-modal-title"
        >
          <div
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: '580px', width: '95%' }}
          >
            <div className="modal-header">
              <div className="modal-title-group">
                <span className="modal-kicker">GESTÃO DE TAREFAS</span>
                <h2 id="task-form-modal-title" className="modal-title">
                  Editar Tarefa
                </h2>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => void requestCloseForm()}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={handleSubmitForm}
              className="modal-body task-modal-form"
              style={{ padding: '20px 24px', overflowY: 'auto' }}
            >
              {formError && <div className="task-form-error">{formError}</div>}

              {/* Título */}
              <div className="task-form-field">
                <div className="task-form-label-row">
                  <label className="task-form-label" htmlFor="assigned-task-title">
                    Título *
                  </label>
                  <span className="task-form-counter">
                    {formTitle.length}/{TASK_TITLE_MAX_LENGTH}
                  </span>
                </div>
                <input
                  id="assigned-task-title"
                  type="text"
                  className="input-control"
                  maxLength={TASK_TITLE_MAX_LENGTH}
                  placeholder="Ex.: Conferir fila de atendimento do turno da tarde"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  required
                  autoFocus
                />
              </div>

              {/* Responsável */}
              <div className="task-form-field">
                <label className="task-form-label" htmlFor="assigned-task-assignee">
                  Responsável *
                </label>
                {assignableUsers.length === 0 && !editingAssigneeMissingFromList ? (
                  <div className="task-form-warning">
                    Nenhum usuário ativo elegível foi encontrado para atribuição pelo seu perfil.
                    {currentUser.role === 'supervisor'
                      ? ' Verifique se há operadores ativos vinculados à sua supervisão.'
                      : ''}
                  </div>
                ) : (
                  <select
                    id="assigned-task-assignee"
                    className="input-control"
                    value={formAssigneeId}
                    onChange={(e) => setFormAssigneeId(e.target.value)}
                    required
                  >
                    <option value="" disabled>
                      Selecione um responsável...
                    </option>
                    {editingAssigneeMissingFromList && editingTask && (
                      <option value={editingTask.assigneeId}>
                        {editingTask.assigneeName} ({ROLE_LABELS[editingTask.assigneeRole]} — atual)
                      </option>
                    )}
                    {assignableUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName} ({ROLE_LABELS[u.role]}
                        {u.id === currentUser.id ? ' — Você' : ''})
                      </option>
                    ))}
                  </select>
                )}
                <p className="task-form-hint">{getAssignmentScopeHint(currentUser.role)}</p>
              </div>

              {/* Duração */}
              <div className="task-form-field">
                <label className="task-form-label" htmlFor="assigned-task-duration">
                  Duração Estimada (minutos) *
                </label>
                <div className="task-duration-row">
                  <input
                    id="assigned-task-duration"
                    type="number"
                    className="input-control task-duration-input"
                    min={TASK_DURATION_MIN_MINUTES}
                    max={TASK_DURATION_MAX_MINUTES}
                    step={1}
                    value={formDuration}
                    onChange={(e) => setFormDuration(e.target.value)}
                    required
                  />
                  {isDurationValidPreview && (
                    <span className="task-duration-preview">
                      <Timer size={14} />
                      <span>{formatTaskDuration(parsedFormDuration)}</span>
                    </span>
                  )}
                </div>
                <div className="task-duration-presets" aria-label="Atalhos de duração">
                  {DURATION_PRESETS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      className={`task-preset-chip ${Number(formDuration) === mins ? 'active' : ''}`}
                      onClick={() => setFormDuration(String(mins))}
                    >
                      {formatTaskDuration(mins)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Descrição */}
              <div className="task-form-field">
                <div className="task-form-label-row">
                  <label className="task-form-label" htmlFor="assigned-task-description">
                    Descrição (opcional)
                  </label>
                  <span className="task-form-counter">
                    {formDescription.length}/{TASK_DESCRIPTION_MAX_LENGTH}
                  </span>
                </div>
                <textarea
                  id="assigned-task-description"
                  className="textarea-control"
                  maxLength={TASK_DESCRIPTION_MAX_LENGTH}
                  rows={4}
                  placeholder="Detalhe orientações, prioridades ou observações para execução..."
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                />
              </div>

              <div className="task-form-field">
                <ResourceLinksSection
                  entityType="task"
                  entityId={editingTask.id}
                  links={editingTask.resourceLinks}
                  canAdd={canManageTaskResourceLinks(currentUser, editingTask)}
                  currentUser={currentUser}
                  onLinksChanged={(nextLinks) => handleTaskLinksChanged(editingTask.id, nextLinks)}
                  onOpenOrigin={onOpenResourceOrigin}
                  onNotify={onNotify}
                />
              </div>

              <div className="task-modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void requestCloseForm()}
                  disabled={isSubmitting}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={
                    isSubmitting ||
                    (assignableUsers.length === 0 && !editingAssigneeMissingFromList)
                  }
                >
                  {isSubmitting ? 'Salvando...' : 'Salvar Alterações'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Confirmação de Exclusão */}
      <Modal
        isOpen={Boolean(taskToDelete)}
        kicker="Excluir Tarefa"
        title={`Deseja excluir "${taskToDelete?.title}"?`}
        message={
          !isOperator && taskToDelete?.demandId
            ? 'Essa ação removerá permanentemente a tarefa atribuída e também excluirá a demanda correspondente em Gestão. Esta ação não poderá ser desfeita.'
            : 'Essa ação removerá permanentemente a tarefa atribuída e não poderá ser desfeita.'
        }
        confirmLabel="Excluir Tarefa"
        cancelLabel="Cancelar"
        onConfirm={handleConfirmDelete}
        onCancel={() => setTaskToDelete(null)}
      />
    </div>
  );
};
