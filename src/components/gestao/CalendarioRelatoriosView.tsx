import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Save,
  Sparkles,
  Star,
  Trash2,
  User,
} from 'lucide-react';
import { ROLE_LABELS, type AuthUser } from '../../types/auth';
import { copyTextToClipboard } from '../../utils/clipboard';
import {
  ACTIVITY_QUALIFICATION_LABELS,
  DAILY_MOOD_LABELS,
  DAILY_MOOD_STATUSES,
  SCHEDULE_STATUS_LABELS,
  canAssignTaskTo,
  type DailyMoodStatus,
  type GestaoDailyReport,
  type GestaoScheduleItem,
  type GestaoTeamUser,
  type UpsertDailyReportInput,
} from '../../types/gestao';
import type { NotificationType, SavedReport } from '../../types/task';
import {
  buildCalendarMonthGrid,
  formatDailyReportAsText,
  formatDateTimeCompact,
  formatDurationMinutes,
  formatIsoToBr,
  generateDailyReportDraftFromSchedule,
  getMonthKeyFromIso,
  getScheduleDurationMinutes,
  getTodayIso,
  matchSavedReportsByDate,
} from '../../utils/gestao';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';

export interface CalendarioRelatoriosViewProps {
  currentUser: AuthUser;
  selectedDate: string;
  selectedMonth: string; // YYYY-MM
  selectedUserId: string; // 'all' or userId
  onSelectDate: (dateIso: string) => void;
  onSelectMonth: (monthKey: string) => void;
  scheduleItems: GestaoScheduleItem[];
  dailyReports: GestaoDailyReport[];
  savedReports: SavedReport[];
  teamUsers: GestaoTeamUser[];
  saving: boolean;
  onUpsertDailyReport: (input: UpsertDailyReportInput) => Promise<GestaoDailyReport>;
  onDeleteDailyReport: (id: string) => Promise<void>;
  onOpenDayInSchedule: (dateIso: string) => void;
  onNotify: (message: string, type?: NotificationType) => void;
}

const WEEKDAY_HEADERS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;

const WEEKDAY_NAMES_PT = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
] as const;

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
] as const;

function parseMonthKey(monthKey: string): { year: number; monthZeroBased: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month >= 1 && month <= 12) {
      return { year, monthZeroBased: month - 1 };
    }
  }
  const now = new Date();
  return { year: now.getFullYear(), monthZeroBased: now.getMonth() };
}

function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const { year, monthZeroBased } = parseMonthKey(monthKey);
  const dt = new Date(year, monthZeroBased + deltaMonths, 1);
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

function formatMonthTitle(monthKey: string): string {
  const { year, monthZeroBased } = parseMonthKey(monthKey);
  return `${MONTH_NAMES_PT[monthZeroBased]} de ${year}`;
}

function getWeekdayLabel(dateIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return '';
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return WEEKDAY_NAMES_PT[dt.getDay()] ?? '';
}

export const CalendarioRelatoriosView: React.FC<CalendarioRelatoriosViewProps> = ({
  currentUser,
  selectedDate,
  selectedMonth,
  selectedUserId,
  onSelectDate,
  onSelectMonth,
  scheduleItems,
  dailyReports,
  savedReports,
  teamUsers,
  saving,
  onUpsertDailyReport,
  onDeleteDailyReport,
  onOpenDayInSchedule,
  onNotify,
}) => {
  const todayIso = getTodayIso();
  const { year, monthZeroBased } = useMemo(() => parseMonthKey(selectedMonth), [selectedMonth]);

  const calendarCells = useMemo(
    () => buildCalendarMonthGrid(year, monthZeroBased, todayIso),
    [year, monthZeroBased, todayIso]
  );

  // Filtragem defensiva por usuário selecionado quando !== 'all'
  const scopedScheduleItems = useMemo(() => {
    if (selectedUserId === 'all') return scheduleItems;
    return scheduleItems.filter((item) => item.userId === selectedUserId);
  }, [scheduleItems, selectedUserId]);

  const scopedDailyReports = useMemo(() => {
    if (selectedUserId === 'all') return dailyReports;
    return dailyReports.filter((report) => report.userId === selectedUserId);
  }, [dailyReports, selectedUserId]);

  // Índices por data para a grade 6x7
  const scheduleCountByDate = useMemo(() => {
    const map = new Map<string, { total: number; completed: number }>();
    for (const item of scopedScheduleItems) {
      const current = map.get(item.date) ?? { total: 0, completed: 0 };
      current.total += 1;
      if (item.status === 'concluida') {
        current.completed += 1;
      }
      map.set(item.date, current);
    }
    return map;
  }, [scopedScheduleItems]);

  const dailyReportCountByDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const report of scopedDailyReports) {
      map.set(report.date, (map.get(report.date) ?? 0) + 1);
    }
    return map;
  }, [scopedDailyReports]);

  const savedReportsByCellDate = useMemo(() => {
    const map = new Map<string, SavedReport[]>();
    for (const cell of calendarCells) {
      map.set(cell.dateIso, matchSavedReportsByDate(savedReports, cell.dateIso));
    }
    return map;
  }, [calendarCells, savedReports]);

  // Dados do dia selecionado
  const selectedDayScheduleItems = useMemo(() => {
    return scopedScheduleItems
      .filter((item) => item.date === selectedDate)
      .sort((a, b) => {
        if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex;
        return a.createdAt.localeCompare(b.createdAt);
      });
  }, [scopedScheduleItems, selectedDate]);

  const selectedDayCompletedCount = useMemo(
    () => selectedDayScheduleItems.filter((item) => item.status === 'concluida').length,
    [selectedDayScheduleItems]
  );

  const selectedDayTeamReports = useMemo(() => {
    return scopedDailyReports.filter((r) => r.date === selectedDate);
  }, [scopedDailyReports, selectedDate]);

  const selectedDaySavedReports = useMemo(
    () => matchSavedReportsByDate(savedReports, selectedDate),
    [savedReports, selectedDate]
  );

  // Alvo do editor de Relatório Diário
  const editorUserId = selectedUserId !== 'all' ? selectedUserId : currentUser.id;
  const editorTargetUser = useMemo(
    () => teamUsers.find((u) => u.id === editorUserId) ?? null,
    [teamUsers, editorUserId]
  );

  const existingEditorReport = useMemo(
    () =>
      dailyReports.find((r) => r.date === selectedDate && r.userId === editorUserId) ?? null,
    [dailyReports, selectedDate, editorUserId]
  );

  const canEditEditorReport = useMemo(() => {
    if (existingEditorReport) return existingEditorReport.canEdit;
    if (editorUserId === currentUser.id) return true;
    if (editorTargetUser) {
      return canAssignTaskTo(currentUser, editorTargetUser);
    }
    return currentUser.role === 'admin' || currentUser.role === 'gerente';
  }, [existingEditorReport, editorUserId, currentUser, editorTargetUser]);

  // Estado do formulário do Relatório Diário
  const [moodStatus, setMoodStatus] = useState<DailyMoodStatus>('estavel');
  const [summary, setSummary] = useState('');
  const [accomplishments, setAccomplishments] = useState('');
  const [blockers, setBlockers] = useState('');
  const [nextSteps, setNextSteps] = useState('');

  // Preview de relatório da equipe (quando selectedUserId === 'all' e há múltiplos relatórios)
  const [selectedTeamPreviewId, setSelectedTeamPreviewId] = useState<string | null>(null);

  // Expansão dos relatórios da Central de Relatórios
  const [expandedSavedReportIds, setExpandedSavedReportIds] = useState<Record<string, boolean>>({});

  // Modal de confirmação de exclusão do relatório diário
  const [reportToDelete, setReportToDelete] = useState<GestaoDailyReport | null>(null);

  useEffect(() => {
    if (existingEditorReport) {
      setMoodStatus(existingEditorReport.moodStatus);
      setSummary(existingEditorReport.summary);
      setAccomplishments(existingEditorReport.accomplishments);
      setBlockers(existingEditorReport.blockers);
      setNextSteps(existingEditorReport.nextSteps);
    } else {
      setMoodStatus('estavel');
      setSummary('');
      setAccomplishments('');
      setBlockers('');
      setNextSteps('');
    }
  }, [selectedDate, editorUserId, existingEditorReport]);

  useEffect(() => {
    if (selectedDayTeamReports.length === 0) {
      setSelectedTeamPreviewId(null);
      return;
    }
    setSelectedTeamPreviewId((prev) => {
      if (prev && selectedDayTeamReports.some((r) => r.id === prev)) {
        return prev;
      }
      const otherReport = selectedDayTeamReports.find((r) => r.userId !== currentUser.id);
      return otherReport ? otherReport.id : selectedDayTeamReports[0].id;
    });
  }, [selectedDayTeamReports, currentUser.id]);

  const showTeamReportsSwitcher =
    selectedUserId === 'all' &&
    (selectedDayTeamReports.length > 1 ||
      selectedDayTeamReports.some((r) => r.userId !== currentUser.id));

  const activeTeamPreviewReport = useMemo(() => {
    if (!showTeamReportsSwitcher || !selectedTeamPreviewId) return null;
    return selectedDayTeamReports.find((r) => r.id === selectedTeamPreviewId) ?? null;
  }, [showTeamReportsSwitcher, selectedTeamPreviewId, selectedDayTeamReports]);

  const handleGoToToday = () => {
    const today = getTodayIso();
    onSelectMonth(getMonthKeyFromIso(today));
    onSelectDate(today);
  };

  const handleSelectCellDate = (dateIso: string) => {
    const cellMonth = getMonthKeyFromIso(dateIso);
    if (cellMonth !== selectedMonth) {
      onSelectMonth(cellMonth);
    }
    onSelectDate(dateIso);
  };

  const handleGenerateDraft = () => {
    const ownItems = scheduleItems.filter(
      (item) => item.date === selectedDate && item.userId === editorUserId
    );
    const targetItems =
      ownItems.length > 0
        ? ownItems
        : selectedUserId === 'all'
        ? selectedDayScheduleItems
        : ownItems;

    const draft = generateDailyReportDraftFromSchedule(selectedDate, targetItems);
    setSummary(draft.summary);
    setAccomplishments(draft.accomplishments);
    setBlockers(draft.blockers);
    setNextSteps(draft.nextSteps);
    onNotify(
      targetItems.length > 0
        ? `Rascunho preenchido a partir de ${targetItems.length} atividade(s) do cronograma.`
        : 'Rascunho padrão preenchido (nenhuma atividade no cronograma nesta data).',
      'info'
    );
  };

  const handleSaveDailyReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditEditorReport) return;

    const trimmedSummary = summary.trim();
    if (!trimmedSummary) {
      onNotify('Preencha o resumo do dia ou gere um rascunho antes de salvar.', 'error');
      return;
    }

    try {
      await onUpsertDailyReport({
        userId: editorUserId,
        date: selectedDate,
        summary: trimmedSummary,
        accomplishments: accomplishments.trim(),
        blockers: blockers.trim(),
        nextSteps: nextSteps.trim(),
        moodStatus,
      });
      onNotify(`Relatório diário de ${formatIsoToBr(selectedDate)} salvo com sucesso.`, 'success');
    } catch (err: any) {
      onNotify(err?.message || 'Erro ao salvar relatório diário.', 'error');
    }
  };

  const handleCopyText = async (text: string, label = 'Texto') => {
    const copied = await copyTextToClipboard(text);
    if (copied) {
      onNotify(`${label} copiado para a área de transferência.`, 'success');
    } else {
      onNotify('Não foi possível copiar automaticamente. Verifique as permissões do navegador.', 'error');
    }
  };

  const handleCopyCurrentDailyReport = () => {
    const reportForCopy: GestaoDailyReport = existingEditorReport
      ? {
          ...existingEditorReport,
          summary: summary.trim() || existingEditorReport.summary,
          accomplishments: accomplishments.trim(),
          blockers: blockers.trim(),
          nextSteps: nextSteps.trim(),
          moodStatus,
        }
      : {
          id: 'draft',
          userId: editorUserId,
          userName: editorTargetUser?.displayName ?? currentUser.displayName,
          userRole: editorTargetUser?.role ?? currentUser.role,
          date: selectedDate,
          summary: summary.trim(),
          accomplishments: accomplishments.trim(),
          blockers: blockers.trim(),
          nextSteps: nextSteps.trim(),
          moodStatus,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          canEdit: canEditEditorReport,
          canDelete: false,
        };

    void handleCopyText(formatDailyReportAsText(reportForCopy), 'Relatório diário');
  };

  const handleConfirmDeleteDailyReport = async () => {
    if (!reportToDelete) return;
    try {
      await onDeleteDailyReport(reportToDelete.id);
      setReportToDelete(null);
      onNotify(`Relatório diário de ${formatIsoToBr(selectedDate)} excluído.`, 'success');
    } catch (err: any) {
      onNotify(err?.message || 'Erro ao excluir relatório diário.', 'error');
    }
  };

  const toggleExpandSavedReport = (id: string) => {
    setExpandedSavedReportIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  return (
    <div className="gestao-calendario-view">
      {/* Toolbar de navegação mensal */}
      <div className="gestao-toolbar gestao-calendar-toolbar">
        <div className="gestao-month-nav">
          <Button
            variant="secondary"
            icon={<ChevronLeft size={16} />}
            onClick={() => onSelectMonth(shiftMonthKey(selectedMonth, -1))}
          >
            Mês anterior
          </Button>
          <h3 className="gestao-month-title">{formatMonthTitle(selectedMonth)}</h3>
          <Button
            variant="secondary"
            onClick={() => onSelectMonth(shiftMonthKey(selectedMonth, 1))}
          >
            Próximo mês
            <ChevronRight size={16} />
          </Button>
        </div>

        <div className="gestao-calendar-legend-actions">
          <div className="gestao-calendar-legend" aria-label="Legenda de indicadores">
            <span className="gestao-legend-item">
              <span className="gestao-dot gestao-dot-schedule" /> Cronograma
            </span>
            <span className="gestao-legend-item">
              <span className="gestao-dot gestao-dot-daily" /> Relatório Diário
            </span>
            <span className="gestao-legend-item">
              <span className="gestao-dot gestao-dot-saved" /> Central de Relatórios
            </span>
          </div>
          <Button variant="primary" icon={<Calendar size={16} />} onClick={handleGoToToday}>
            Ir para Hoje
          </Button>
        </div>
      </div>

      <div className="gestao-calendar-layout">
        {/* Grade Mensal 6x7 */}
        <section className="panel gestao-calendar-grid-panel">
          <div className="gestao-calendar-weekdays">
            {WEEKDAY_HEADERS.map((weekday) => (
              <div key={weekday} className="gestao-calendar-weekday">
                {weekday}
              </div>
            ))}
          </div>

          <div className="gestao-calendar-grid" role="grid" aria-label={formatMonthTitle(selectedMonth)}>
            {calendarCells.map((cell) => {
              const scheduleStats = scheduleCountByDate.get(cell.dateIso);
              const dailyCount = dailyReportCountByDate.get(cell.dateIso) ?? 0;
              const cellSavedReports = savedReportsByCellDate.get(cell.dateIso) ?? [];
              const isSelected = cell.dateIso === selectedDate;

              const cellClasses = [
                'gestao-calendar-cell',
                !cell.isCurrentMonth ? 'is-outside' : '',
                cell.isToday ? 'is-today' : '',
                isSelected ? 'is-selected' : '',
                cell.isWeekend ? 'is-weekend' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <button
                  key={cell.dateIso}
                  type="button"
                  className={cellClasses}
                  onClick={() => handleSelectCellDate(cell.dateIso)}
                  aria-pressed={isSelected}
                  aria-label={`${cell.displayDateBr}${cell.isToday ? ' (Hoje)' : ''}`}
                >
                  <div className="gestao-calendar-cell-top">
                    <span className="gestao-calendar-day-num">{cell.dayNumber}</span>
                    {cell.isToday && <span className="gestao-today-pill">Hoje</span>}
                  </div>

                  <div className="gestao-calendar-indicators">
                    {scheduleStats && scheduleStats.total > 0 && (
                      <span
                        className={`gestao-cell-badge gestao-cell-schedule ${
                          scheduleStats.completed === scheduleStats.total ? 'is-all-done' : ''
                        }`}
                        title={`${scheduleStats.completed} de ${scheduleStats.total} atividades concluídas`}
                      >
                        <CheckCircle2 size={11} />
                        {scheduleStats.completed}/{scheduleStats.total}
                      </span>
                    )}

                    <div className="gestao-cell-dots">
                      {dailyCount > 0 && (
                        <span
                          className="gestao-cell-badge gestao-cell-daily"
                          title={`${dailyCount} relatório(s) diário(s) salvo(s)`}
                        >
                          <span className="gestao-dot gestao-dot-daily" />
                          Diário{dailyCount > 1 ? ` (${dailyCount})` : ''}
                        </span>
                      )}

                      {cellSavedReports.length > 0 && (
                        <span
                          className="gestao-cell-badge gestao-cell-saved"
                          title={`${cellSavedReports.length} relatório(s) da Central de Relatórios`}
                        >
                          <span className="gestao-dot gestao-dot-saved" />
                          Central ({cellSavedReports.length})
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Painel do Registro do Dia */}
        <aside className="gestao-day-panel">
          <div className="panel gestao-day-panel-header">
            <div>
              <span className="gestao-kicker">REGISTRO DO DIA</span>
              <h3 className="gestao-day-panel-title">
                {getWeekdayLabel(selectedDate)} · {formatIsoToBr(selectedDate)}
              </h3>
            </div>
            <Button
              variant="secondary"
              icon={<ExternalLink size={15} />}
              onClick={() => onOpenDayInSchedule(selectedDate)}
            >
              Abrir Cronograma deste Dia
            </Button>
          </div>

          {/* Seção A — Resumo do Cronograma do Dia */}
          <section className="panel gestao-day-section">
            <div className="gestao-section-head">
              <h4>
                Cronograma do Dia ({selectedDayCompletedCount}/{selectedDayScheduleItems.length}{' '}
                concluídas)
              </h4>
            </div>

            {selectedDayScheduleItems.length === 0 ? (
              <p className="gestao-empty-inline">
                Nenhuma atividade registrada no cronograma desta data.
              </p>
            ) : (
              <ul className="gestao-day-schedule-list">
                {selectedDayScheduleItems.map((item) => {
                  const durationMin = getScheduleDurationMinutes(
                    item.date,
                    item.startedAt,
                    item.completedAt
                  );
                  return (
                    <li key={item.id} className={`gestao-day-schedule-row status-${item.status}`}>
                      <div className="gestao-day-schedule-row-top">
                        <span className={`gestao-badge gestao-status-badge status-${item.status}`}>
                          {SCHEDULE_STATUS_LABELS[item.status]}
                        </span>
                        <strong className="gestao-day-schedule-title">{item.title}</strong>
                      </div>
                      <div className="gestao-day-schedule-row-meta">
                        {selectedUserId === 'all' && item.userId !== currentUser.id && (
                          <span className="gestao-meta-tag">
                            <User size={11} /> {item.userName}
                          </span>
                        )}
                        {(item.startedAt || item.completedAt) && (
                          <span className="gestao-meta-tag">
                            <Clock size={11} /> {formatDateTimeCompact(item.startedAt)} →{' '}
                            {formatDateTimeCompact(item.completedAt)}
                            {durationMin !== null && ` (${formatDurationMinutes(durationMin)})`}
                          </span>
                        )}
                        {item.qualification && (
                          <span className={`gestao-badge gestao-qual-badge qual-${item.qualification}`}>
                            {ACTIVITY_QUALIFICATION_LABELS[item.qualification]}
                          </span>
                        )}
                        {typeof item.qualificationScore === 'number' && item.qualificationScore > 0 && (
                          <span className="gestao-meta-tag">
                            <Star size={11} className="gestao-star-filled" />{' '}
                            {item.qualificationScore}/5
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Seção B — Relatório Diário no Registro do Dia */}
          <section className="panel gestao-day-section">
            <div className="gestao-section-head">
              <div>
                <h4>Relatório Diário</h4>
                {editorTargetUser && editorUserId !== currentUser.id && (
                  <span className="gestao-muted-inline">
                    Visualizando: {editorTargetUser.displayName} ({ROLE_LABELS[editorTargetUser.role]})
                  </span>
                )}
              </div>
              {canEditEditorReport && (
                <Button
                  variant="secondary"
                  icon={<Sparkles size={14} />}
                  onClick={handleGenerateDraft}
                  disabled={saving}
                >
                  Gerar rascunho a partir do Cronograma
                </Button>
              )}
            </div>

            {/* Cards / Abas da Equipe quando selectedUserId === 'all' e há múltiplos relatórios */}
            {showTeamReportsSwitcher && (
              <div className="gestao-team-reports-box">
                <span className="gestao-team-reports-label">
                  Relatórios da equipe nesta data ({selectedDayTeamReports.length}):
                </span>
                <div className="gestao-team-report-tabs">
                  {selectedDayTeamReports.map((rep) => {
                    const isActive = rep.id === selectedTeamPreviewId;
                    return (
                      <button
                        key={rep.id}
                        type="button"
                        className={`gestao-team-report-tab ${isActive ? 'is-active' : ''}`}
                        onClick={() => setSelectedTeamPreviewId(rep.id)}
                      >
                        <span className="gestao-team-tab-name">
                          {rep.userName}
                          {rep.userId === currentUser.id ? ' (Você)' : ''}
                        </span>
                        <span className={`gestao-badge gestao-mood-badge mood-${rep.moodStatus}`}>
                          {DAILY_MOOD_LABELS[rep.moodStatus]}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {activeTeamPreviewReport && activeTeamPreviewReport.userId !== editorUserId && (
                  <div className="gestao-team-report-preview">
                    <div className="gestao-team-preview-header">
                      <div>
                        <strong>{activeTeamPreviewReport.userName}</strong>
                        <span className="gestao-muted-inline">
                          {' '}
                          · {ROLE_LABELS[activeTeamPreviewReport.userRole]}
                        </span>
                      </div>
                      <div className="gestao-team-preview-actions">
                        <span
                          className={`gestao-badge gestao-mood-badge mood-${activeTeamPreviewReport.moodStatus}`}
                        >
                          {DAILY_MOOD_LABELS[activeTeamPreviewReport.moodStatus]}
                        </span>
                        <Button
                          variant="secondary"
                          icon={<Copy size={13} />}
                          onClick={() =>
                            handleCopyText(
                              formatDailyReportAsText(activeTeamPreviewReport),
                              `Relatório de ${activeTeamPreviewReport.userName}`
                            )
                          }
                        >
                          Copiar
                        </Button>
                      </div>
                    </div>
                    <p className="gestao-team-preview-text">{activeTeamPreviewReport.summary}</p>
                    {activeTeamPreviewReport.accomplishments && (
                      <div className="gestao-team-preview-block">
                        <span>Entregas:</span>
                        <pre className="gestao-pre-compact">
                          {activeTeamPreviewReport.accomplishments}
                        </pre>
                      </div>
                    )}
                    {activeTeamPreviewReport.blockers && (
                      <div className="gestao-team-preview-block">
                        <span>Impedimentos:</span>
                        <pre className="gestao-pre-compact">{activeTeamPreviewReport.blockers}</pre>
                      </div>
                    )}
                    {activeTeamPreviewReport.nextSteps && (
                      <div className="gestao-team-preview-block">
                        <span>Próximos passos:</span>
                        <pre className="gestao-pre-compact">
                          {activeTeamPreviewReport.nextSteps}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Editor do Relatório Diário */}
            <form onSubmit={handleSaveDailyReport} className="gestao-daily-report-form">
              <div className="gestao-field">
                <label>Status do dia</label>
                <div className="gestao-mood-pills">
                  {DAILY_MOOD_STATUSES.map((status) => (
                    <button
                      key={status}
                      type="button"
                      className={`gestao-mood-pill mood-${status} ${
                        moodStatus === status ? 'is-active' : ''
                      }`}
                      onClick={() => canEditEditorReport && setMoodStatus(status)}
                      disabled={!canEditEditorReport || saving}
                    >
                      {DAILY_MOOD_LABELS[status]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="gestao-field">
                <label htmlFor="gestao-daily-summary">Resumo do dia *</label>
                <textarea
                  id="gestao-daily-summary"
                  className="input-control"
                  rows={2}
                  placeholder="Visão geral do turno, volume atendido e principais resultados..."
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  disabled={!canEditEditorReport || saving}
                  required
                />
              </div>

              <div className="gestao-field">
                <label htmlFor="gestao-daily-accomplishments">
                  Entregas e atividades realizadas
                </label>
                <textarea
                  id="gestao-daily-accomplishments"
                  className="input-control"
                  rows={3}
                  placeholder="- Atividades concluídas, entregas e observações de qualificação..."
                  value={accomplishments}
                  onChange={(e) => setAccomplishments(e.target.value)}
                  disabled={!canEditEditorReport || saving}
                />
              </div>

              <div className="gestao-form-row-2">
                <div className="gestao-field">
                  <label htmlFor="gestao-daily-blockers">Impedimentos / Observações</label>
                  <textarea
                    id="gestao-daily-blockers"
                    className="input-control"
                    rows={2}
                    placeholder="Bloqueios, desvios ou pontos de atenção..."
                    value={blockers}
                    onChange={(e) => setBlockers(e.target.value)}
                    disabled={!canEditEditorReport || saving}
                  />
                </div>

                <div className="gestao-field">
                  <label htmlFor="gestao-daily-next-steps">Próximos passos</label>
                  <textarea
                    id="gestao-daily-next-steps"
                    className="input-control"
                    rows={2}
                    placeholder="Pendências reagendadas ou prioridades para o próximo dia..."
                    value={nextSteps}
                    onChange={(e) => setNextSteps(e.target.value)}
                    disabled={!canEditEditorReport || saving}
                  />
                </div>
              </div>

              <div className="gestao-daily-report-actions">
                <div className="gestao-daily-report-actions-left">
                  {canEditEditorReport && (
                    <Button
                      type="submit"
                      variant="primary"
                      icon={<Save size={15} />}
                      disabled={saving}
                    >
                      Salvar Relatório do Dia
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    icon={<Copy size={15} />}
                    onClick={handleCopyCurrentDailyReport}
                  >
                    Copiar Texto
                  </Button>
                </div>

                {existingEditorReport && existingEditorReport.canDelete && (
                  <Button
                    type="button"
                    variant="delete"
                    icon={<Trash2 size={15} />}
                    onClick={() => setReportToDelete(existingEditorReport)}
                    disabled={saving}
                  >
                    Excluir
                  </Button>
                )}
              </div>
            </form>
          </section>

          {/* Seção C — Relatórios da Central de Relatórios nesta Data */}
          <section className="panel gestao-day-section">
            <div className="gestao-section-head">
              <h4>
                Central de Relatórios nesta Data ({selectedDaySavedReports.length})
              </h4>
            </div>

            {selectedDaySavedReports.length === 0 ? (
              <p className="gestao-empty-inline">
                Nenhum relatório da Central de Relatórios encontrado para {formatIsoToBr(selectedDate)}.
              </p>
            ) : (
              <div className="gestao-saved-reports-list">
                {selectedDaySavedReports.map((report) => {
                  const isExpanded = Boolean(expandedSavedReportIds[report.id]);
                  return (
                    <article key={report.id} className="gestao-saved-report-card">
                      <div className="gestao-saved-report-header">
                        <div className="gestao-saved-report-info">
                          <div className="gestao-saved-report-title-row">
                            <FileText size={15} />
                            <strong>{report.title}</strong>
                          </div>
                          <div className="gestao-saved-report-meta">
                            <span className="gestao-badge">{report.templateTitle}</span>
                            {report.authorName && <span>Autor: {report.authorName}</span>}
                            {report.displayTime && <span>Hora: {report.displayTime}</span>}
                            <span>
                              {report.taskCount} {report.taskCount === 1 ? 'tarefa' : 'tarefas'}
                            </span>
                          </div>
                        </div>

                        <div className="gestao-saved-report-actions">
                          <Button
                            variant="secondary"
                            icon={<Copy size={13} />}
                            onClick={() => handleCopyText(report.reportText, 'Relatório')}
                          >
                            Copiar
                          </Button>
                          <Button
                            variant="secondary"
                            icon={isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            onClick={() => toggleExpandSavedReport(report.id)}
                          >
                            {isExpanded ? 'Ocultar' : 'Preview'}
                          </Button>
                        </div>
                      </div>

                      {isExpanded && (
                        <pre className="gestao-saved-report-preview">{report.reportText}</pre>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Modal de confirmação de exclusão do Relatório Diário */}
      <Modal
        isOpen={Boolean(reportToDelete)}
        title="Excluir relatório diário"
        kicker="Confirmação"
        message={
          reportToDelete
            ? `Tem certeza que deseja excluir o relatório diário de ${reportToDelete.userName} em ${formatIsoToBr(
                reportToDelete.date
              )}?`
            : ''
        }
        confirmLabel="Excluir relatório"
        cancelLabel="Cancelar"
        onConfirm={handleConfirmDeleteDailyReport}
        onCancel={() => setReportToDelete(null)}
      />
    </div>
  );
};
