import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Download,
  Link2,
  Play,
  Plus,
  SlidersHorizontal,
  Star,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { ROLE_LABELS, type AuthUser } from '../../types/auth';
import {
  ACTIVITY_QUALIFICATIONS,
  ACTIVITY_QUALIFICATION_LABELS,
  DEMAND_DIFFICULTIES,
  DEMAND_DIFFICULTY_LABELS,
  DEMAND_PRIORITIES,
  DEMAND_PRIORITY_LABELS,
  DEMAND_STATUS_LABELS,
  SCHEDULE_STATUSES,
  SCHEDULE_STATUS_LABELS,
  validateScheduleTimes,
  type ActivityQualification,
  type CreateScheduleItemInput,
  type DemandDifficulty,
  type DemandPriority,
  type GestaoDemand,
  type GestaoScheduleItem,
  type GestaoTeamUser,
  type ScheduleItemStatus,
  type UpdateScheduleItemInput,
} from '../../types/gestao';
import type { NotificationType } from '../../types/task';
import type { OnOpenResourceOrigin, ResourceLinkSummary } from '../../types/resourceLinks';
import {
  formatDateTimeCompact,
  formatDurationMinutes,
  formatIsoToBr,
  getScheduleDurationMinutes,
  getTodayIso,
  shiftIsoDate,
} from '../../utils/gestao';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { ResourceLinksSection } from '../links/ResourceLinksSection';

export interface CronogramaDiarioViewProps {
  currentUser: AuthUser;
  selectedDate: string;
  onSelectDate: (dateIso: string) => void;
  scheduleItems: GestaoScheduleItem[];
  demands: GestaoDemand[];
  assignableUsers: GestaoTeamUser[];
  saving: boolean;
  onCreateItem: (input: CreateScheduleItemInput) => Promise<GestaoScheduleItem>;
  onUpdateItem: (id: string, input: UpdateScheduleItemInput) => Promise<GestaoScheduleItem>;
  onDeleteItem: (id: string) => Promise<void>;
  onOpenDayInCalendar: (dateIso: string) => void;
  onOpenResourceOrigin?: OnOpenResourceOrigin;
  onScheduleLinksChanged?: (itemId: string, links: ResourceLinkSummary[]) => void;
  onNotify: (message: string, type?: NotificationType) => void;
}

const WEEKDAY_NAMES_PT = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
] as const;

function getCurrentDateTimeLocal(now: Date = new Date()): string {
  const date = getTodayIso(now);
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${date}T${hh}:${mm}`;
}

function toDateTimeLocalValue(value: string | null | undefined, fallbackDate: string): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (/^\d{2}:\d{2}$/.test(trimmed)) {
    return `${fallbackDate}T${trimmed}`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 16);
  }
  return '';
}

function getWeekdayLabel(dateIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return '';
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return WEEKDAY_NAMES_PT[dt.getDay()] ?? '';
}

export const CronogramaDiarioView: React.FC<CronogramaDiarioViewProps> = ({
  currentUser,
  selectedDate,
  onSelectDate,
  scheduleItems,
  demands,
  assignableUsers,
  saving,
  onCreateItem,
  onUpdateItem,
  onDeleteItem,
  onOpenDayInCalendar,
  onOpenResourceOrigin,
  onScheduleLinksChanged,
  onNotify,
}) => {
  const todayIso = getTodayIso();
  const canDelegate = assignableUsers.length > 1;

  const defaultAssigneeId = useMemo(() => {
    if (assignableUsers.some((u) => u.id === currentUser.id)) {
      return currentUser.id;
    }
    return assignableUsers[0]?.id ?? currentUser.id;
  }, [assignableUsers, currentUser.id]);

  // Criação rápida
  const [quickTitle, setQuickTitle] = useState('');
  const [quickPriority, setQuickPriority] = useState<DemandPriority>('medio');
  const [quickDifficulty, setQuickDifficulty] = useState<DemandDifficulty>('medio');
  const [quickNotes, setQuickNotes] = useState('');
  const [quickAssigneeId, setQuickAssigneeId] = useState<string>(defaultAssigneeId);

  // Modal de importação de Demandas/Kanban
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [demandSearch, setDemandSearch] = useState('');
  const [onlyKanbanDemands, setOnlyKanbanDemands] = useState(false);
  const [importAssigneeId, setImportAssigneeId] = useState<string>(defaultAssigneeId);

  // Modal de Qualificação / Detalhes
  const [editingItem, setEditingItem] = useState<GestaoScheduleItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editStatus, setEditStatus] = useState<ScheduleItemStatus>('pendente');
  const [editStartedAt, setEditStartedAt] = useState('');
  const [editCompletedAt, setEditCompletedAt] = useState('');
  const [editQualification, setEditQualification] = useState<ActivityQualification | ''>('');
  const [editQualificationScore, setEditQualificationScore] = useState<number | null>(null);
  const [editQualificationNotes, setEditQualificationNotes] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  // Modal de confirmação de exclusão
  const [itemToDelete, setItemToDelete] = useState<GestaoScheduleItem | null>(null);

  const dayItems = useMemo(() => {
    return scheduleItems
      .filter((item) => item.date === selectedDate)
      .sort((a, b) => {
        if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex;
        return a.createdAt.localeCompare(b.createdAt);
      });
  }, [scheduleItems, selectedDate]);

  const progressMetrics = useMemo(() => {
    const total = dayItems.length;
    const completed = dayItems.filter((item) => item.status === 'concluida').length;
    const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;
    const scored = dayItems.filter(
      (item) =>
        typeof item.qualificationScore === 'number' &&
        item.qualificationScore >= 1 &&
        item.qualificationScore <= 5
    );
    const averageScore =
      scored.length > 0
        ? (
            scored.reduce((sum, item) => sum + (item.qualificationScore ?? 0), 0) / scored.length
          ).toFixed(1)
        : null;

    return { total, completed, percentage, averageScore, scoredCount: scored.length };
  }, [dayItems]);

  const availableDemands = useMemo(() => {
    const q = demandSearch.trim().toLowerCase();
    return demands.filter((d) => {
      if (d.status === 'concluida' || d.status === 'cancelada') return false;
      if (onlyKanbanDemands && !d.inKanban) return false;
      if (q) {
        const hay = `${d.title} ${d.description} ${d.assignedName ?? ''} ${d.ownerName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [demands, demandSearch, onlyKanbanDemands]);

  const linkedDemandIdsOnDate = useMemo(() => {
    return new Set(dayItems.map((item) => item.demandId).filter((id): id is string => Boolean(id)));
  }, [dayItems]);

  const effectiveQuickAssignee = assignableUsers.some((u) => u.id === quickAssigneeId)
    ? quickAssigneeId
    : defaultAssigneeId;

  const effectiveImportAssignee = assignableUsers.some((u) => u.id === importAssigneeId)
    ? importAssigneeId
    : defaultAssigneeId;

  const openQualificationModal = (item: GestaoScheduleItem) => {
    setEditingItem(item);
    setEditTitle(item.title);
    setEditNotes(item.notes || '');
    setEditStatus(item.status);
    setEditStartedAt(toDateTimeLocalValue(item.startedAt, item.date));
    setEditCompletedAt(toDateTimeLocalValue(item.completedAt, item.date));
    setEditQualification(item.qualification ?? '');
    setEditQualificationScore(item.qualificationScore ?? null);
    setEditQualificationNotes(item.qualificationNotes || '');
    setEditError(null);
  };

  const closeQualificationModal = () => {
    if (saving) return;
    setEditingItem(null);
    setEditError(null);
  };

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickTitle.trim();
    if (!trimmed) {
      onNotify('Informe o título da atividade para adicionar ao cronograma.', 'error');
      return;
    }

    try {
      await onCreateItem({
        userId: canDelegate ? effectiveQuickAssignee : currentUser.id,
        date: selectedDate,
        title: trimmed,
        notes: quickNotes.trim(),
        priority: quickPriority,
        difficulty: quickDifficulty,
        orderIndex: dayItems.length,
      });
      setQuickTitle('');
      setQuickNotes('');
      setQuickPriority('medio');
      setQuickDifficulty('medio');
      onNotify('Pendência adicionada ao cronograma do dia.', 'success');
    } catch (err: any) {
      onNotify(err?.message || 'Não foi possível adicionar a pendência.', 'error');
    }
  };

  const handleImportDemand = async (demand: GestaoDemand) => {
    try {
      await onCreateItem({
        userId: canDelegate ? effectiveImportAssignee : currentUser.id,
        date: selectedDate,
        title: demand.title,
        notes: demand.description ? demand.description.slice(0, 400) : '',
        demandId: demand.id,
        priority: demand.priority,
        difficulty: demand.difficulty,
        orderIndex: dayItems.length,
      });
      onNotify(`Demanda "${demand.title}" adicionada ao dia ${formatIsoToBr(selectedDate)}.`, 'success');
    } catch (err: any) {
      onNotify(err?.message || 'Erro ao puxar demanda para o cronograma.', 'error');
    }
  };

  const handleStartNow = async (item: GestaoScheduleItem) => {
    if (!item.canEdit) return;
    const nowLocal = getCurrentDateTimeLocal();
    const nextStartedAt = item.startedAt || nowLocal;
    try {
      await onUpdateItem(item.id, {
        status: 'em_andamento',
        startedAt: nextStartedAt,
      });
      onNotify(`Atividade "${item.title}" iniciada.`, 'info');
    } catch (err: any) {
      onNotify(err?.message || 'Erro ao iniciar atividade.', 'error');
    }
  };

  const handleToggleComplete = async (item: GestaoScheduleItem) => {
    if (!item.canEdit || saving) return;

    if (item.status === 'concluida') {
      try {
        await onUpdateItem(item.id, { status: 'pendente' });
        onNotify(`Atividade "${item.title}" marcada como pendente.`, 'info');
      } catch (err: any) {
        onNotify(err?.message || 'Erro ao atualizar status da atividade.', 'error');
      }
      return;
    }

    const nowLocal = getCurrentDateTimeLocal();
    let completedAtToSave = item.completedAt || nowLocal;
    if (item.startedAt) {
      const timeErr = validateScheduleTimes(item.date, item.startedAt, completedAtToSave);
      if (timeErr) {
        completedAtToSave = toDateTimeLocalValue(item.startedAt, item.date) || nowLocal;
      }
    }

    try {
      const updated = await onUpdateItem(item.id, {
        status: 'concluida',
        completedAt: completedAtToSave,
      });
      onNotify('Atividade concluída! Registre a qualificação se desejar.', 'success');
      openQualificationModal(updated);
    } catch (err: any) {
      onNotify(err?.message || 'Erro ao concluir atividade.', 'error');
    }
  };

  const handleSaveQualification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;

    const trimmedTitle = editTitle.trim();
    if (!trimmedTitle) {
      setEditError('O título da atividade é obrigatório.');
      return;
    }

    const startVal = editStartedAt.trim() || null;
    const endVal = editCompletedAt.trim() || null;
    const validationError = validateScheduleTimes(editingItem.date, startVal, endVal);
    if (validationError) {
      setEditError(validationError);
      return;
    }

    setEditError(null);
    try {
      await onUpdateItem(editingItem.id, {
        title: trimmedTitle,
        notes: editNotes.trim(),
        status: editStatus,
        startedAt: startVal,
        completedAt: endVal,
        qualification: editQualification ? editQualification : null,
        qualificationScore: editQualificationScore,
        qualificationNotes: editQualificationNotes.trim(),
      });
      setEditingItem(null);
      onNotify('Atividade e qualificação atualizadas com sucesso.', 'success');
    } catch (err: any) {
      setEditError(err?.message || 'Erro ao salvar alterações da atividade.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!itemToDelete) return;
    try {
      await onDeleteItem(itemToDelete.id);
      onNotify(`Atividade "${itemToDelete.title}" removida do cronograma.`, 'success');
      setItemToDelete(null);
    } catch (err: any) {
      onNotify(err?.message || 'Erro ao excluir atividade.', 'error');
    }
  };

  const editDurationPreview = useMemo(() => {
    if (!editingItem) return null;
    return getScheduleDurationMinutes(
      editingItem.date,
      editStartedAt.trim() || null,
      editCompletedAt.trim() || null
    );
  }, [editingItem, editStartedAt, editCompletedAt]);

  const editLiveTimeError = useMemo(() => {
    if (!editingItem) return null;
    return validateScheduleTimes(
      editingItem.date,
      editStartedAt.trim() || null,
      editCompletedAt.trim() || null
    );
  }, [editingItem, editStartedAt, editCompletedAt]);

  const liveEditingItem = useMemo(
    () =>
      editingItem
        ? scheduleItems.find((s) => s.id === editingItem.id) ?? editingItem
        : null,
    [editingItem, scheduleItems]
  );

  return (
    <div className="gestao-cronograma-view">
      {/* Barra superior: Navegação de Data e Ação para Calendário */}
      <div className="gestao-toolbar gestao-cronograma-toolbar">
        <div className="gestao-date-nav">
          <Button
            variant="secondary"
            icon={<ChevronLeft size={16} />}
            onClick={() => onSelectDate(shiftIsoDate(selectedDate, -1))}
            title="Dia anterior"
          >
            Dia anterior
          </Button>
          <Button
            variant={selectedDate === todayIso ? 'primary' : 'secondary'}
            onClick={() => onSelectDate(todayIso)}
          >
            Hoje
          </Button>
          <Button
            variant="secondary"
            onClick={() => onSelectDate(shiftIsoDate(selectedDate, 1))}
            title="Próximo dia"
          >
            Próximo dia
            <ChevronRight size={16} />
          </Button>

          <div className="gestao-date-picker-wrap">
            <Calendar size={16} className="gestao-date-picker-icon" />
            <input
              type="date"
              className="input-control gestao-date-input"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) onSelectDate(e.target.value);
              }}
              aria-label="Selecionar data do cronograma"
            />
          </div>

          <span className="gestao-date-readable">
            {getWeekdayLabel(selectedDate)} · {formatIsoToBr(selectedDate)}
          </span>
        </div>

        <div className="gestao-cronograma-actions">
          <Button
            variant="secondary"
            icon={<Download size={16} />}
            onClick={() => {
              setImportAssigneeId(defaultAssigneeId);
              setIsImportModalOpen(true);
            }}
          >
            Puxar de Demandas / Kanban
          </Button>
          <Button
            variant="primary"
            icon={<Calendar size={16} />}
            onClick={() => onOpenDayInCalendar(selectedDate)}
          >
            Relatório do Dia no Calendário
          </Button>
        </div>
      </div>

      {/* Barra de Progresso do Dia */}
      <section className="panel gestao-schedule-progress-card">
        <div className="gestao-schedule-progress-header">
          <div>
            <span className="gestao-kicker">PRODUTIVIDADE DO DIA</span>
            <h3 className="gestao-progress-title">
              {progressMetrics.completed} de {progressMetrics.total} atividades concluídas (
              {progressMetrics.percentage}%)
            </h3>
          </div>
          <div className="gestao-progress-metrics">
            <span className="gestao-metric-pill">
              <Star size={14} />
              Média de qualificação:{' '}
              <strong>
                {progressMetrics.averageScore ? `${progressMetrics.averageScore} / 5` : '—'}
              </strong>
              {progressMetrics.scoredCount > 0 && (
                <span className="gestao-muted-inline">
                  ({progressMetrics.scoredCount} avaliada{progressMetrics.scoredCount > 1 ? 's' : ''})
                </span>
              )}
            </span>
          </div>
        </div>
        <div
          className="gestao-progress-track"
          role="progressbar"
          aria-valuenow={progressMetrics.percentage}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="gestao-progress-fill"
            style={{ width: `${progressMetrics.percentage}%` }}
          />
        </div>
      </section>

      {/* Criação Rápida de Pendência */}
      <section className="panel gestao-quick-create-card">
        <div className="gestao-section-head">
          <h4>Nova Pendência para {formatIsoToBr(selectedDate)}</h4>
        </div>
        <form onSubmit={handleQuickCreate} className="gestao-quick-create-form">
          <div className="gestao-quick-create-grid">
            <div className="gestao-field gestao-field-grow">
              <label htmlFor="gestao-quick-title">Título da atividade *</label>
              <input
                id="gestao-quick-title"
                type="text"
                className="input-control"
                placeholder="Ex.: Validar fila de chamados críticos da manhã"
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                disabled={saving}
                required
              />
            </div>

            <div className="gestao-field">
              <label htmlFor="gestao-quick-priority">Prioridade</label>
              <select
                id="gestao-quick-priority"
                className="input-control"
                value={quickPriority}
                onChange={(e) => setQuickPriority(e.target.value as DemandPriority)}
                disabled={saving}
              >
                {DEMAND_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {DEMAND_PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>

            <div className="gestao-field">
              <label htmlFor="gestao-quick-difficulty">Dificuldade</label>
              <select
                id="gestao-quick-difficulty"
                className="input-control"
                value={quickDifficulty}
                onChange={(e) => setQuickDifficulty(e.target.value as DemandDifficulty)}
                disabled={saving}
              >
                {DEMAND_DIFFICULTIES.map((d) => (
                  <option key={d} value={d}>
                    {DEMAND_DIFFICULTY_LABELS[d]}
                  </option>
                ))}
              </select>
            </div>

            {canDelegate && (
              <div className="gestao-field">
                <label htmlFor="gestao-quick-assignee">Atribuir para</label>
                <select
                  id="gestao-quick-assignee"
                  className="input-control"
                  value={effectiveQuickAssignee}
                  onChange={(e) => setQuickAssigneeId(e.target.value)}
                  disabled={saving}
                >
                  {assignableUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName} ({ROLE_LABELS[u.role]}
                      {u.id === currentUser.id ? ' — Você' : ''})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="gestao-quick-create-footer">
            <div className="gestao-field gestao-field-grow">
              <label htmlFor="gestao-quick-notes">Observação opcional</label>
              <input
                id="gestao-quick-notes"
                type="text"
                className="input-control"
                placeholder="Contexto, meta ou detalhes adicionais..."
                value={quickNotes}
                onChange={(e) => setQuickNotes(e.target.value)}
                disabled={saving}
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              icon={<Plus size={16} />}
              disabled={saving || !quickTitle.trim()}
            >
              Adicionar Pendência
            </Button>
          </div>
        </form>
      </section>

      {/* Checklist de Atividades do Dia */}
      <section className="panel gestao-checklist-panel">
        <div className="gestao-section-head">
          <h4>Checklist do Dia ({dayItems.length})</h4>
        </div>

        {dayItems.length === 0 ? (
          <div className="gestao-empty-state">
            <Clock size={28} />
            <p>Nenhuma pendência registrada para {formatIsoToBr(selectedDate)}.</p>
            <span>
              Adicione uma pendência acima ou clique em "Puxar de Demandas / Kanban".
            </span>
          </div>
        ) : (
          <div className="gestao-schedule-list">
            {dayItems.map((item) => {
              const isDone = item.status === 'concluida';
              const isDelegated = Boolean(item.createdByUserId && item.createdByUserId !== item.userId);
              const showExecutor = item.userId !== currentUser.id;
              const durationMinutes = getScheduleDurationMinutes(
                item.date,
                item.startedAt,
                item.completedAt
              );

              return (
                <article
                  key={item.id}
                  className={`gestao-schedule-item ${isDone ? 'is-completed' : ''} status-${item.status}`}
                >
                  <div className="gestao-schedule-item-main">
                    <button
                      type="button"
                      className={`gestao-check-btn ${isDone ? 'is-checked' : ''}`}
                      onClick={() => handleToggleComplete(item)}
                      disabled={!item.canEdit || saving}
                      title={isDone ? 'Reabrir atividade' : 'Concluir atividade'}
                      aria-label={isDone ? `Reabrir ${item.title}` : `Concluir ${item.title}`}
                    >
                      {isDone ? <CheckCircle2 size={20} /> : <Circle size={20} />}
                    </button>

                    <div className="gestao-schedule-item-content">
                      <div className="gestao-schedule-item-title-row">
                        <h5 className={`gestao-schedule-item-title ${isDone ? 'is-struck' : ''}`}>
                          {item.title}
                        </h5>

                        <div className="gestao-badge-group">
                          <span className={`gestao-badge gestao-status-badge status-${item.status}`}>
                            {SCHEDULE_STATUS_LABELS[item.status]}
                          </span>
                          <span className={`gestao-badge gestao-priority-badge priority-${item.priority}`}>
                            {DEMAND_PRIORITY_LABELS[item.priority]}
                          </span>
                          <span className={`gestao-badge gestao-difficulty-badge difficulty-${item.difficulty}`}>
                            {DEMAND_DIFFICULTY_LABELS[item.difficulty]}
                          </span>
                        </div>
                      </div>

                      {item.notes && <p className="gestao-schedule-item-notes">{item.notes}</p>}

                      <div className="gestao-schedule-item-meta">
                        {isDelegated && (
                          <span className="gestao-badge gestao-delegation-badge">
                            <UserCheck size={12} />
                            Atribuída por {item.createdByName || 'Gestor'}
                          </span>
                        )}

                        {showExecutor && (
                          <span className="gestao-badge gestao-executor-badge">
                            Executor: {item.userName}
                          </span>
                        )}

                        {item.demandTitle && (
                          <span className="gestao-badge gestao-demand-link-badge">
                            <Link2 size={12} />
                            {item.demandTitle}
                          </span>
                        )}

                        {(item.startedAt || item.completedAt) && (
                          <span className="gestao-time-chip">
                            <Clock size={12} />
                            {formatDateTimeCompact(item.startedAt)} →{' '}
                            {formatDateTimeCompact(item.completedAt)}
                            {durationMinutes !== null && (
                              <strong> ({formatDurationMinutes(durationMinutes)})</strong>
                            )}
                          </span>
                        )}

                        {item.qualification && (
                          <span
                            className={`gestao-badge gestao-qual-badge qual-${item.qualification}`}
                          >
                            {ACTIVITY_QUALIFICATION_LABELS[item.qualification]}
                          </span>
                        )}

                        {typeof item.qualificationScore === 'number' && item.qualificationScore > 0 && (
                          <span
                            className="gestao-stars-inline"
                            aria-label={`Nota ${item.qualificationScore} de 5`}
                          >
                            {[1, 2, 3, 4, 5].map((star) => (
                              <Star
                                key={star}
                                size={13}
                                className={
                                  star <= (item.qualificationScore ?? 0)
                                    ? 'gestao-star-filled'
                                    : 'gestao-star-empty'
                                }
                              />
                            ))}
                            <span className="gestao-star-score-label">
                              {item.qualificationScore}/5
                            </span>
                          </span>
                        )}
                      </div>

                      {item.qualificationNotes && (
                        <p className="gestao-qual-notes-preview">
                          <strong>Qualificação:</strong> {item.qualificationNotes}
                        </p>
                      )}

                      <ResourceLinksSection
                        compact
                        entityType="schedule_item"
                        entityId={item.id}
                        links={item.resourceLinks}
                        canAdd={item.canEdit}
                        currentUser={currentUser}
                        onLinksChanged={(links) => onScheduleLinksChanged?.(item.id, links)}
                        onOpenOrigin={onOpenResourceOrigin}
                        onNotify={onNotify}
                      />
                    </div>
                  </div>

                  <div className="gestao-schedule-item-actions">
                    {item.canEdit &&
                      item.status !== 'em_andamento' &&
                      item.status !== 'concluida' &&
                      item.status !== 'cancelada' && (
                        <Button
                          variant="secondary"
                          icon={<Play size={14} />}
                          onClick={() => handleStartNow(item)}
                          disabled={saving}
                        >
                          Iniciar agora
                        </Button>
                      )}

                    <Button
                      variant="edit"
                      icon={<SlidersHorizontal size={14} />}
                      onClick={() => openQualificationModal(item)}
                    >
                      Qualificar / Detalhes
                    </Button>

                    {item.canDelete && (
                      <Button
                        variant="delete"
                        icon={<Trash2 size={14} />}
                        onClick={() => setItemToDelete(item)}
                        disabled={saving}
                        title="Excluir atividade"
                        aria-label={`Excluir ${item.title}`}
                      >
                        Excluir
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Modal: Puxar de Demandas / Kanban */}
      {isImportModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gestao-import-demands-title"
          onClick={() => !saving && setIsImportModalOpen(false)}
        >
          <div
            className="modal-card gestao-modal-wide"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div className="modal-title-group">
                <span className="modal-kicker">INTEGRAÇÃO DEMANDAS &amp; KANBAN</span>
                <h2 id="gestao-import-demands-title" className="modal-title">
                  Puxar Demandas para {formatIsoToBr(selectedDate)}
                </h2>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => !saving && setIsImportModalOpen(false)}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <div className="modal-body gestao-modal-body-stack">
              <div className="gestao-import-filters">
                <input
                  type="search"
                  className="input-control"
                  placeholder="Buscar demanda por título, descrição ou responsável..."
                  value={demandSearch}
                  onChange={(e) => setDemandSearch(e.target.value)}
                />

                <label className="gestao-checkbox-label">
                  <input
                    type="checkbox"
                    checked={onlyKanbanDemands}
                    onChange={(e) => setOnlyKanbanDemands(e.target.checked)}
                  />
                  Somente demandas no Kanban
                </label>

                {canDelegate && (
                  <div className="gestao-field gestao-import-assignee-field">
                    <label htmlFor="gestao-import-assignee">Executor no cronograma</label>
                    <select
                      id="gestao-import-assignee"
                      className="input-control"
                      value={effectiveImportAssignee}
                      onChange={(e) => setImportAssigneeId(e.target.value)}
                    >
                      {assignableUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName} ({ROLE_LABELS[u.role]}
                          {u.id === currentUser.id ? ' — Você' : ''})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {availableDemands.length === 0 ? (
                <div className="gestao-empty-state">
                  <p>Nenhuma demanda aberta ou em andamento encontrada.</p>
                </div>
              ) : (
                <div className="gestao-import-demand-list">
                  {availableDemands.map((demand) => {
                    const alreadyAdded = linkedDemandIdsOnDate.has(demand.id);
                    return (
                      <div key={demand.id} className="gestao-import-demand-row">
                        <div className="gestao-import-demand-info">
                          <div className="gestao-import-demand-title-row">
                            <strong>{demand.title}</strong>
                            {demand.inKanban && (
                              <span className="gestao-badge gestao-kanban-badge">Kanban</span>
                            )}
                            <span className="gestao-badge">{DEMAND_STATUS_LABELS[demand.status]}</span>
                            <span className={`gestao-badge priority-${demand.priority}`}>
                              {DEMAND_PRIORITY_LABELS[demand.priority]}
                            </span>
                            <span className={`gestao-badge difficulty-${demand.difficulty}`}>
                              {DEMAND_DIFFICULTY_LABELS[demand.difficulty]}
                            </span>
                          </div>
                          <div className="gestao-import-demand-meta">
                            <span>Responsável: {demand.assignedName || demand.ownerName}</span>
                            {demand.dueDate && <span>Prazo: {formatIsoToBr(demand.dueDate)}</span>}
                            {alreadyAdded && (
                              <span className="gestao-already-linked-tag">
                                Já vinculada neste dia
                              </span>
                            )}
                          </div>
                        </div>

                        <Button
                          variant={alreadyAdded ? 'secondary' : 'primary'}
                          icon={<Plus size={14} />}
                          onClick={() => handleImportDemand(demand)}
                          disabled={saving}
                        >
                          {alreadyAdded ? 'Adicionar novamente' : 'Adicionar ao dia'}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="modal-footer">
              <Button variant="secondary" onClick={() => setIsImportModalOpen(false)}>
                Fechar
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Qualificação e Detalhes da Atividade */}
      {editingItem && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gestao-qualify-modal-title"
          onClick={closeQualificationModal}
        >
          <div
            className="modal-card gestao-modal-wide"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div className="modal-title-group">
                <span className="modal-kicker">
                  QUALIFICAÇÃO DE CONCLUSÃO · {formatIsoToBr(editingItem.date)}
                </span>
                <h2 id="gestao-qualify-modal-title" className="modal-title">
                  Qualificar &amp; Detalhes da Atividade
                </h2>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                onClick={closeQualificationModal}
                aria-label="Fechar modal"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveQualification} className="modal-body gestao-modal-body-stack">
              {(editError || editLiveTimeError) && (
                <div className="gestao-form-error" role="alert">
                  <AlertCircle size={16} />
                  <span>{editError || editLiveTimeError}</span>
                </div>
              )}

              <div className="gestao-field">
                <label htmlFor="gestao-edit-title">Título *</label>
                <input
                  id="gestao-edit-title"
                  type="text"
                  className="input-control"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  disabled={!editingItem.canEdit || saving}
                  required
                />
              </div>

              <div className="gestao-form-row-2">
                <div className="gestao-field">
                  <label htmlFor="gestao-edit-status">Status</label>
                  <select
                    id="gestao-edit-status"
                    className="input-control"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as ScheduleItemStatus)}
                    disabled={!editingItem.canEdit || saving}
                  >
                    {SCHEDULE_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {SCHEDULE_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="gestao-field">
                  <label htmlFor="gestao-edit-notes">Observação da atividade</label>
                  <input
                    id="gestao-edit-notes"
                    type="text"
                    className="input-control"
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    disabled={!editingItem.canEdit || saving}
                    placeholder="Detalhes operacionais..."
                  />
                </div>
              </div>

              {/* Horários Início / Término */}
              <div className="gestao-time-grid">
                <div className="gestao-field">
                  <div className="gestao-field-label-row">
                    <label htmlFor="gestao-edit-started-at">Data e hora de início</label>
                    {editingItem.canEdit && (
                      <div className="gestao-inline-shortcuts">
                        <button
                          type="button"
                          className="gestao-chip-btn"
                          onClick={() => setEditStartedAt(getCurrentDateTimeLocal())}
                        >
                          Agora
                        </button>
                        {editStartedAt && (
                          <button
                            type="button"
                            className="gestao-chip-btn"
                            onClick={() => setEditStartedAt('')}
                          >
                            Limpar
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <input
                    id="gestao-edit-started-at"
                    type="datetime-local"
                    className="input-control"
                    value={editStartedAt}
                    onChange={(e) => setEditStartedAt(e.target.value)}
                    disabled={!editingItem.canEdit || saving}
                  />
                </div>

                <div className="gestao-field">
                  <div className="gestao-field-label-row">
                    <label htmlFor="gestao-edit-completed-at">Data e hora de término</label>
                    {editingItem.canEdit && (
                      <div className="gestao-inline-shortcuts">
                        <button
                          type="button"
                          className="gestao-chip-btn"
                          onClick={() => setEditCompletedAt(getCurrentDateTimeLocal())}
                        >
                          Agora
                        </button>
                        {editCompletedAt && (
                          <button
                            type="button"
                            className="gestao-chip-btn"
                            onClick={() => setEditCompletedAt('')}
                          >
                            Limpar
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <input
                    id="gestao-edit-completed-at"
                    type="datetime-local"
                    className="input-control"
                    value={editCompletedAt}
                    onChange={(e) => setEditCompletedAt(e.target.value)}
                    disabled={!editingItem.canEdit || saving}
                  />
                </div>
              </div>

              {editDurationPreview !== null && (
                <div className="gestao-duration-preview">
                  <Clock size={14} />
                  <span>
                    Duração calculada: <strong>{formatDurationMinutes(editDurationPreview)}</strong>
                  </span>
                </div>
              )}

              {/* Seção de Qualificação */}
              <div className="gestao-qualification-box">
                <h4>Qualificação de Conclusão</h4>

                <div className="gestao-field">
                  <label>Selo de qualificação</label>
                  <div className="gestao-qual-pills">
                    {ACTIVITY_QUALIFICATIONS.map((q) => {
                      const active = editQualification === q;
                      return (
                        <button
                          key={q}
                          type="button"
                          className={`gestao-qual-pill qual-${q} ${active ? 'is-active' : ''}`}
                          onClick={() => setEditQualification(active ? '' : q)}
                          disabled={!editingItem.canEdit || saving}
                        >
                          {ACTIVITY_QUALIFICATION_LABELS[q]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="gestao-field">
                  <label>Nota (1 a 5 estrelas)</label>
                  <div className="gestao-star-picker">
                    {[1, 2, 3, 4, 5].map((starValue) => {
                      const filled =
                        editQualificationScore !== null && starValue <= editQualificationScore;
                      return (
                        <button
                          key={starValue}
                          type="button"
                          className={`gestao-star-btn ${filled ? 'is-filled' : ''}`}
                          onClick={() =>
                            setEditQualificationScore(
                              editQualificationScore === starValue ? null : starValue
                            )
                          }
                          disabled={!editingItem.canEdit || saving}
                          aria-label={`Nota ${starValue} estrela${starValue > 1 ? 's' : ''}`}
                        >
                          <Star size={20} />
                        </button>
                      );
                    })}
                    <span className="gestao-star-picker-text">
                      {editQualificationScore ? `${editQualificationScore} / 5` : 'Sem nota'}
                    </span>
                  </div>
                </div>

                <div className="gestao-field">
                  <label htmlFor="gestao-edit-qual-notes">Observações da qualificação</label>
                  <textarea
                    id="gestao-edit-qual-notes"
                    className="input-control"
                    rows={3}
                    placeholder="Descreva resultados obtidos, desvios, evidências ou aprendizados..."
                    value={editQualificationNotes}
                    onChange={(e) => setEditQualificationNotes(e.target.value)}
                    disabled={!editingItem.canEdit || saving}
                  />
                </div>
              </div>

              {liveEditingItem && (
                <div
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      (e.target as HTMLElement | null)?.classList.contains('rl-search-input')
                    ) {
                      e.preventDefault();
                    }
                  }}
                >
                  <ResourceLinksSection
                    entityType="schedule_item"
                    entityId={liveEditingItem.id}
                    links={liveEditingItem.resourceLinks}
                    canAdd={liveEditingItem.canEdit}
                    currentUser={currentUser}
                    onLinksChanged={(links) =>
                      onScheduleLinksChanged?.(liveEditingItem.id, links)
                    }
                    onOpenOrigin={onOpenResourceOrigin}
                    onNotify={onNotify}
                  />
                </div>
              )}

              <div className="modal-footer">
                <Button variant="secondary" onClick={closeQualificationModal} disabled={saving}>
                  {editingItem.canEdit ? 'Cancelar' : 'Fechar'}
                </Button>
                {editingItem.canEdit && (
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={saving || Boolean(editLiveTimeError)}
                  >
                    Salvar Qualificação
                  </Button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de confirmação de exclusão */}
      <Modal
        isOpen={Boolean(itemToDelete)}
        title="Excluir atividade do cronograma"
        kicker="Confirmação"
        message={
          itemToDelete
            ? `Tem certeza que deseja excluir "${itemToDelete.title}" do cronograma de ${formatIsoToBr(
                itemToDelete.date
              )}?`
            : ''
        }
        confirmLabel="Excluir atividade"
        cancelLabel="Cancelar"
        onConfirm={handleConfirmDelete}
        onCancel={() => setItemToDelete(null)}
      />
    </div>
  );
};
