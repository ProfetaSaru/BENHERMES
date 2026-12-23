import { useState, useCallback, useEffect } from 'react';
import { Task, SavedReport, SaveReportParams } from '../types/task';
import { AuthUser, formatOperatorReportTitle } from '../types/auth';
import { apiRequest } from '../utils/apiClient';

function padZero(num: number): string {
  return String(num).padStart(2, '0');
}

export function getFormattedDate(d: Date): string {
  return `${d.getFullYear()}-${padZero(d.getMonth() + 1)}-${padZero(d.getDate())}`;
}

export function getFormattedTime(d: Date): string {
  return `${padZero(d.getHours())}:${padZero(d.getMinutes())}`;
}

export function formatPeriodSummary(tasks: Task[]): string {
  if (!tasks || tasks.length === 0) return 'Sem tarefas';
  const first = tasks[0]?.start || '--:--';
  const last = tasks[tasks.length - 1]?.end || '--:--';
  return `${first} às ${last}`;
}

export function extractBaseTitle(title: string): string {
  if (!title) return '';
  return title
    .replace(/\s*-\s*\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?:\s*(?:às|-)\s*\d{1,2}:\d{2})?$/i, '')
    .trim();
}

export function updateReportTitleWithCurrentTimestamp(
  originalTitle: string,
  templateTitle: string,
  dateStr: string,
  timeStr: string,
  currentUser?: AuthUser | null
): string {
  if (currentUser?.role === 'operador') {
    return formatOperatorReportTitle(currentUser, dateStr, timeStr);
  }
  const base = extractBaseTitle(originalTitle) || templateTitle || 'Relatório';
  const [yyyy, mm, dd] = dateStr.split('-');
  return `${base} - ${dd}/${mm}/${yyyy} às ${timeStr}`;
}

function buildReportPayload(
  params: SaveReportParams,
  isCustom = false,
  currentUser?: AuthUser | null
): SavedReport {
  const now = new Date();
  const dateStr = isCustom && params.date ? params.date : getFormattedDate(now);
  const timeStr = isCustom && params.time ? params.time : getFormattedTime(now);
  const [yyyy, mm, dd] = dateStr.split('-');

  let finalTitle: string;
  if (currentUser?.role === 'operador') {
    finalTitle = formatOperatorReportTitle(currentUser, dateStr, timeStr);
  } else {
    const fallbackTitle = params.isExpandable
      ? `${params.templateTitle || 'Relatório'} - ${dd}/${mm}/${yyyy} às ${timeStr}`
      : `${params.templateTitle || 'Relatório'} - ${dd}/${mm} às ${timeStr}`;
    finalTitle = params.title?.trim() || fallbackTitle;
  }
  const tasks = params.tasks || [];

  return {
    id: params.id || crypto.randomUUID(),
    title: finalTitle,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    displayDate: dateStr,
    displayTime: timeStr,
    templateId: params.templateId,
    templateTitle: params.templateTitle,
    templateCategory: params.templateCategory,
    isExpandable: params.isExpandable,
    fieldValues: params.fieldValues ? { ...params.fieldValues } : {},
    tasks: [...tasks],
    reportText: params.reportText,
    taskCount: tasks.length,
    periodSummary: formatPeriodSummary(tasks),
    note: params.note?.trim() || undefined,
  };
}

export interface ReportSyncResult {
  ok: boolean;
  report?: SavedReport;
  error?: string;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function useSavedReports(currentUserOrId?: AuthUser | string | null) {
  const currentUser = typeof currentUserOrId === 'object' ? currentUserOrId : null;
  const currentUserId = typeof currentUserOrId === 'string' ? currentUserOrId : currentUser?.id;
  const [savedReports, setSavedReports] = useState<SavedReport[]>([]);
  const [syncError, setSyncError] = useState<string | null>(null);
  const clearSyncError = useCallback(() => setSyncError(null), []);

  const refreshReports = useCallback(async () => {
    if (!currentUserId) {
      setSavedReports([]);
      return;
    }
    try {
      const res = await apiRequest<{ reports: SavedReport[] }>('/api/reports');
      if (Array.isArray(res.reports)) {
        setSavedReports(res.reports);
      }
      setSyncError(null);
    } catch (err) {
      setSyncError(errorMessage(err, 'Não foi possível carregar os relatórios.'));
    }
  }, [currentUserId]);

  useEffect(() => {
    setSavedReports([]);
    void refreshReports();
  }, [currentUserId, refreshReports]);

  const upsertInState = useCallback((report: SavedReport) => {
    setSavedReports((prev) => {
      const idx = prev.findIndex((r) => r.id === report.id);
      if (idx !== -1) {
        const updated = [...prev];
        updated[idx] = report;
        return updated;
      }
      return [report, ...prev];
    });
  }, []);

  /**
   * Salvamento automático (atualiza o relatório ativo da conta logada ou cria um novo exclusivo dessa conta).
   */
  const autoSaveReport = useCallback(
    async (
      params: SaveReportParams
    ): Promise<{ report: SavedReport; synced: boolean; error?: string }> => {
      const payload = buildReportPayload(params, false, currentUser);
      try {
        const res = await apiRequest<{ report: SavedReport }>('/api/reports/autosave', {
          method: 'POST',
          body: payload,
        });
        const saved = res.report || payload;
        upsertInState(saved);
        return { report: saved, synced: true };
      } catch (err) {
        const msg = errorMessage(err, 'Não foi possível sincronizar o relatório.');
        setSyncError(msg);
        return { report: payload, synced: false, error: msg };
      }
    },
    [currentUser, upsertInState]
  );

  /**
   * Salvamento rápido (1 clique) com metadados estruturados.
   */
  const saveReportQuick = useCallback(
    async (params: SaveReportParams): Promise<ReportSyncResult> => {
      const newReport = buildReportPayload(params, false, currentUser);
      try {
        const res = await apiRequest<{ report?: SavedReport }>('/api/reports', {
          method: 'POST',
          body: newReport,
        });
        const saved = res.report || newReport;
        upsertInState(saved);
        return { ok: true, report: saved };
      } catch (err) {
        const msg = errorMessage(err, 'Não foi possível salvar o relatório.');
        setSyncError(msg);
        return { ok: false, error: msg };
      }
    },
    [currentUser, upsertInState]
  );

  /**
   * Salvamento customizado (Salvar Como): sempre cria um novo relatório com um novo ID exclusivo.
   */
  const saveReportCustom = useCallback(
    async (params: SaveReportParams): Promise<ReportSyncResult> => {
      const payloadParams: SaveReportParams = {
        ...params,
        id: crypto.randomUUID(),
      };
      const newReport = buildReportPayload(payloadParams, true, currentUser);
      try {
        const res = await apiRequest<{ report?: SavedReport }>('/api/reports', {
          method: 'POST',
          body: newReport,
        });
        const saved = res.report || newReport;
        upsertInState(saved);
        return { ok: true, report: saved };
      } catch (err) {
        const msg = errorMessage(err, 'Não foi possível salvar o relatório.');
        setSyncError(msg);
        return { ok: false, error: msg };
      }
    },
    [currentUser, upsertInState]
  );

  /**
   * Excluir relatório arquivado por ID.
   */
  const deleteReport = useCallback(async (id: string): Promise<ReportSyncResult> => {
    try {
      await apiRequest(`/api/reports/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setSavedReports((prev) => prev.filter((r) => r.id !== id));
      return { ok: true };
    } catch (err) {
      const msg = errorMessage(err, 'Não foi possível excluir o relatório.');
      setSyncError(msg);
      return { ok: false, error: msg };
    }
  }, []);

  /**
   * Renomear título de relatório arquivado.
   */
  const renameReport = useCallback(async (id: string, newTitle: string): Promise<ReportSyncResult> => {
    const trimmed = newTitle.trim();
    try {
      await apiRequest(`/api/reports/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: { title: trimmed },
      });
      setSavedReports((prev) =>
        prev.map((r) => (r.id === id ? { ...r, title: trimmed || r.title } : r))
      );
      return { ok: true };
    } catch (err) {
      const msg = errorMessage(err, 'Não foi possível renomear o relatório.');
      setSyncError(msg);
      return { ok: false, error: msg };
    }
  }, []);

  /**
   * Limpar todos os relatórios arquivados.
   */
  const clearAllReports = useCallback(async (): Promise<ReportSyncResult> => {
    try {
      await apiRequest('/api/reports', { method: 'DELETE' });
      setSavedReports([]);
      return { ok: true };
    } catch (err) {
      const msg = errorMessage(err, 'Não foi possível limpar os relatórios.');
      setSyncError(msg);
      return { ok: false, error: msg };
    }
  }, []);

  return {
    savedReports,
    syncError,
    clearSyncError,
    refreshReports,
    autoSaveReport,
    saveReportQuick,
    saveReportCustom,
    deleteReport,
    renameReport,
    clearAllReports,
  };
}
