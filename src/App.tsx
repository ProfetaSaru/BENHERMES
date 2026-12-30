import React, { useState, useEffect, useRef, useCallback, Suspense, lazy } from 'react';
import { useTasks } from './hooks/useTasks';
import { useTaskForm } from './hooks/useTaskForm';
import { useNotification } from './hooks/useNotification';
import { AvisoFlutuante, avisoFlutuanteNaTela } from './components/common/AvisoFlutuante';
import { useTheme, ThemeMode } from './hooks/useTheme';
import { extractShareTokenFromPathname } from './types/shareLinks';
import {
  useSavedReports,
  getFormattedTime,
  getFormattedDate,
  updateReportTitleWithCurrentTimestamp,
} from './hooks/useSavedReports';
import { useMarkdownTemplates } from './hooks/useMarkdownTemplates';
import { Sidebar } from './components/layout/Sidebar';
import { TopNavbar } from './components/layout/TopNavbar';
import { ToolPlaceholder } from './components/layout/ToolPlaceholder';
import { ReportsHub } from './components/reports/ReportsHub';
import { LoginScreen } from './components/auth/LoginScreen';
import {
  PostLoginLoadingScreen,
  POST_LOGIN_EXIT_DURATION_MS,
  POST_LOGIN_MAX_DURATION_MS,
  POST_LOGIN_MIN_DURATION_MS,
} from './components/auth/PostLoginLoadingScreen';
import { Modal } from './components/common/Modal';
import { NewReportChoiceModal } from './components/common/NewReportChoiceModal';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { ConfirmDialogProvider, useConfirm } from './components/common/ConfirmDialogProvider';
import { Task, SavedReport, SaveReportParams } from './types/task';
import { AuthUser, canSeeTool, isTemplateAllowedForRole, formatOperatorReportTitle } from './types/auth';
import type { OpenResourceOriginTarget } from './types/resourceLinks';
import { getNavigationItems } from './utils/navigationItems';
import { renderTemplate } from './utils/markdownTemplateParser';
import { AUTH_EXPIRED_EVENT, apiRequest, setStoredAuthToken } from './utils/apiClient';

// Lazy loading das ferramentas secundárias para otimização de bundle e code-splitting
const DashboardHub = lazy(() =>
  import('./components/dashboard/DashboardHub').then((m) => ({ default: m.DashboardHub }))
);
const ReportsHistoryHub = lazy(() =>
  import('./components/history/ReportsHistoryHub').then((m) => ({ default: m.ReportsHistoryHub }))
);
const EscalaBasesHub = lazy(() =>
  import('./components/escala/EscalaBasesHub').then((m) => ({ default: m.EscalaBasesHub }))
);
const RelatorioUraHub = lazy(() =>
  import('./components/relatorioUra/RelatorioUraHub').then((m) => ({ default: m.RelatorioUraHub }))
);
const RankingHub = lazy(() =>
  import('./components/ranking/RankingHub').then((m) => ({ default: m.RankingHub }))
);
const BasesHub = lazy(() =>
  import('./components/bases/BasesHub').then((m) => ({ default: m.BasesHub }))
);
const ConfiguracoesHub = lazy(() =>
  import('./components/configuracoes/ConfiguracoesHub').then((m) => ({ default: m.ConfiguracoesHub }))
);
const UsersManagementHub = lazy(() =>
  import('./components/users/UsersManagementHub').then((m) => ({ default: m.UsersManagementHub }))
);
const AuditLogHub = lazy(() =>
  import('./components/audit/AuditLogHub').then((m) => ({ default: m.AuditLogHub }))
);
const NotesHub = lazy(() =>
  import('./components/notes/NotesHub').then((m) => ({ default: m.NotesHub }))
);
const FilesHub = lazy(() =>
  import('./components/files/FilesHub').then((m) => ({ default: m.FilesHub }))
);
const AssignedTasksHub = lazy(() =>
  import('./components/tasks/AssignedTasksHub').then((m) => ({ default: m.AssignedTasksHub }))
);
const BadgesHub = lazy(() =>
  import('./components/badges/BadgesHub').then((m) => ({ default: m.BadgesHub }))
);
const GestaoHub = lazy(() =>
  import('./components/gestao/GestaoHub').then((m) => ({ default: m.GestaoHub }))
);
const SharedResourcePage = lazy(() =>
  import('./components/share/SharedResourcePage').then((m) => ({ default: m.SharedResourcePage }))
);

interface ServerUserDrafts {
  activeTemplateId: string;
  tasksByTemplate: Record<string, Task[]>;
  fieldsByTemplate: Record<string, Record<string, string>>;
  activeReportIds: Record<string, string>;
  theme?: 'light' | 'dark';
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'benhermes:sidebar-collapsed';

function readToolIdFromHash(): string {
  if (typeof window === 'undefined') return 'dashboard';
  const raw = window.location.hash || '';
  const cleaned = raw.replace(/^#\/?/, '').trim();
  return cleaned || 'dashboard';
}

interface AuthenticatedDashboardProps {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
}

const AuthenticatedDashboard: React.FC<AuthenticatedDashboardProps> = ({
  theme,
  setTheme,
  toggleTheme,
}) => {
  const confirm = useConfirm();
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [postLoginPhase, setPostLoginPhase] = useState<'idle' | 'loading' | 'exiting'>('idle');
  const postLoginStartedAtRef = useRef<number>(0);
  const [loginInitialError, setLoginInitialError] = useState<string>('');
  const [draftsHydratedForUser, setDraftsHydratedForUser] = useState<string | null>(null);
  const [draftsLoadError, setDraftsLoadError] = useState<string | null>(null);
  const [draftsSyncError, setDraftsSyncError] = useState<string | null>(null);
  const [draftsReloadNonce, setDraftsReloadNonce] = useState(0);
  const draftsSyncNotifiedRef = useRef(false);

  const templateControls = useMarkdownTemplates(currentUser?.role);
  const {
    tasks,
    tasksByTemplate,
    addTask,
    updateTask,
    deleteTask,
    clearAllTasks,
    restoreTasks,
    replaceAllTasksByTemplate,
    resetAllTasks,
    getTemplateTaskCount,
  } = useTasks(templateControls.activeTemplateId);

  const {
    savedReports,
    refreshReports,
    autoSaveReport,
    saveReportQuick,
    saveReportCustom,
    deleteReport,
    renameReport,
    clearAllReports,
  } = useSavedReports(currentUser);

  const {
    formData,
    editingTaskId,
    isEditing,
    setFieldValue,
    startEditing,
    resetForm,
    validate,
  } = useTaskForm();

  const [activeReportIds, setActiveReportIds] = useState<Record<string, string>>({});
  const [restoredTracking, setRestoredTracking] = useState<
    Record<string, { originalTitle: string; pendingNameUpdate: boolean }>
  >({});
  const [isNewReportChoiceModalOpen, setIsNewReportChoiceModalOpen] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null);
  const [autoSaveRetryNonce, setAutoSaveRetryNonce] = useState(0);
  const [lastAutoSavedTime, setLastAutoSavedTime] = useState<string | null>(null);
  const [unreadNotesCount, setUnreadNotesCount] = useState(0);
  const [pendingAssignedTasksCount, setPendingAssignedTasksCount] = useState(0);
  const lastSignatureByTemplateRef = useRef<Record<string, string>>({});

  const clearWorkingReportState = useCallback(() => {
    setDraftsHydratedForUser(null);
    setDraftsLoadError(null);
    setDraftsSyncError(null);
    draftsSyncNotifiedRef.current = false;
    resetAllTasks();
    templateControls.resetAllDrafts();
    setActiveReportIds({});
    setRestoredTracking({});
    setIsNewReportChoiceModalOpen(false);
    lastSignatureByTemplateRef.current = {};
    setAutoSaveStatus('idle');
    setAutoSaveError(null);
    setLastAutoSavedTime(null);
    resetForm();
  }, [resetAllTasks, templateControls.resetAllDrafts, resetForm]);

  useEffect(() => {
    let active = true;
    apiRequest<{ user: AuthUser }>('/api/auth/me')
      .then((res) => {
        if (active && res.user) {
          setCurrentUser(res.user);
        }
      })
      .catch(() => {
        if (active) {
          setCurrentUser(null);
        }
      })
      .finally(() => {
        if (active) {
          setAuthChecking(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const retryLoadDrafts = useCallback(() => {
    setDraftsLoadError(null);
    setDraftsReloadNonce((n) => n + 1);
  }, []);

  // Carrega os rascunhos isolados da conta logada a partir do banco SQLite (/api/drafts)
  useEffect(() => {
    if (!currentUser) {
      clearWorkingReportState();
      return;
    }

    let active = true;
    clearWorkingReportState();

    apiRequest<{ drafts: ServerUserDrafts }>('/api/drafts')
      .then((res) => {
        if (!active) return;
        const d = res?.drafts;
        if (d) {
          const nextTasks = d.tasksByTemplate && typeof d.tasksByTemplate === 'object' ? d.tasksByTemplate : {};
          const nextFields = d.fieldsByTemplate && typeof d.fieldsByTemplate === 'object' ? d.fieldsByTemplate : {};
          const nextIds = d.activeReportIds && typeof d.activeReportIds === 'object' ? d.activeReportIds : {};

          if (d.theme === 'light' || d.theme === 'dark') {
            setTheme(d.theme);
          }

          // Registra assinatura inicial de cada modelo para evitar auto-save duplicado ao abrir
          const initialSignatures: Record<string, string> = {};
          const allTemplateIds = new Set([
            ...Object.keys(nextTasks),
            ...Object.keys(nextFields),
            d.activeTemplateId || 'atividades-padrao',
          ]);
          for (const tplId of allTemplateIds) {
            initialSignatures[tplId] = JSON.stringify({
              tasks: nextTasks[tplId] || [],
              fields: nextFields[tplId] || {},
            });
          }
          lastSignatureByTemplateRef.current = initialSignatures;

          templateControls.hydrateDrafts(d.activeTemplateId, nextFields);
          replaceAllTasksByTemplate(nextTasks);
          setActiveReportIds(nextIds);
        }
        setDraftsLoadError(null);
        setDraftsHydratedForUser(currentUser.id);
      })
      .catch((err) => {
        if (!active) return;
        const msg = err instanceof Error && err.message ? err.message : 'Falha ao carregar rascunhos do servidor.';
        setDraftsLoadError(msg);
      });

    return () => {
      active = false;
    };
  }, [currentUser?.id, draftsReloadNonce, clearWorkingReportState, templateControls.hydrateDrafts, replaceAllTasksByTemplate, setTheme]);

  // Sincroniza o rascunho exclusivo do usuário logado no servidor (/api/drafts)
  useEffect(() => {
    if (!currentUser || draftsHydratedForUser !== currentUser.id) return;

    const timer = window.setTimeout(() => {
      void apiRequest('/api/drafts', {
        method: 'PUT',
        body: {
          activeTemplateId: templateControls.activeTemplateId,
          tasksByTemplate,
          fieldsByTemplate: templateControls.fieldsByTemplate,
          activeReportIds,
          theme,
        },
      })
        .then(() => {
          setDraftsSyncError(null);
          draftsSyncNotifiedRef.current = false;
        })
        .catch((err) => {
          const msg = err instanceof Error && err.message ? err.message : 'Falha ao sincronizar rascunhos com o servidor.';
          setDraftsSyncError(msg);
          if (!draftsSyncNotifiedRef.current) {
            draftsSyncNotifiedRef.current = true;
            notify(msg, 'error');
          }
        });
    }, 400);

    return () => window.clearTimeout(timer);
  }, [
    currentUser,
    draftsHydratedForUser,
    templateControls.activeTemplateId,
    tasksByTemplate,
    templateControls.fieldsByTemplate,
    activeReportIds,
    theme,
  ]);

  const {
    notification,
    notify,
    clearNotification,
    pauseNotification,
    resumeNotification,
  } = useNotification();
  const [isClearModalOpen, setIsClearModalOpen] = useState(false);

  const handleLogout = useCallback(async () => {
    const hasUnsavedWork =
      autoSaveStatus === 'saving' ||
      Boolean(draftsSyncError) ||
      isEditing ||
      Boolean(formData.title.trim() || formData.description.trim());

    if (hasUnsavedWork) {
      const confirmed = await confirm({
        title: 'Sair da conta?',
        kicker: 'Alterações não salvas',
        message:
          'Existem alterações em andamento ou não sincronizadas. Deseja realmente sair da conta agora?',
        confirmLabel: 'Sair mesmo assim',
        cancelLabel: 'Continuar no sistema',
        variant: 'danger',
      });
      if (!confirmed) return;
    }

    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout network error
    }
    setStoredAuthToken(null);
    clearWorkingReportState();
    setLoginInitialError('');
    setCurrentUser(null);
  }, [
    autoSaveStatus,
    draftsSyncError,
    isEditing,
    formData.title,
    formData.description,
    confirm,
    clearWorkingReportState,
  ]);

  useEffect(() => {
    const handleAuthExpired = () => {
      if (!currentUser) return;
      setStoredAuthToken(null);
      clearWorkingReportState();
      setLoginInitialError('Sua sessão expirou. Faça login novamente para continuar.');
      setCurrentUser(null);
      notify('Sua sessão expirou. Faça login novamente para continuar.', 'error');
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
  }, [currentUser, clearWorkingReportState, notify]);

  useEffect(() => {
    if (!currentUser) return;
    const hasPendingExitRisk =
      autoSaveStatus === 'saving' ||
      isEditing ||
      Boolean(formData.title.trim() || formData.description.trim()) ||
      Boolean(draftsSyncError);
    if (!hasPendingExitRisk) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [currentUser, autoSaveStatus, isEditing, formData.title, formData.description, draftsSyncError]);

  // Reseta o formulário de cadastro de tarefas ao mudar de modelo
  useEffect(() => {
    resetForm();
  }, [templateControls.activeTemplateId, resetForm]);

  // Navegação e Layout
  const [activeToolId, setActiveToolId] = useState<string>(() => readToolIdFromHash());
  const [filesInitialFolderId, setFilesInitialFolderId] = useState<string | null>(null);
  const [filesInitialFileId, setFilesInitialFileId] = useState<string | null>(null);
  const [notesInitialNoteId, setNotesInitialNoteId] = useState<string | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(isSidebarCollapsed));
    } catch {
      // ignore storage errors
    }
  }, [isSidebarCollapsed]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (extractShareTokenFromPathname(window.location.pathname)) return;
    const expectedHash = `#/${activeToolId}`;
    if (window.location.hash !== expectedHash) {
      window.location.hash = expectedHash;
    }
  }, [activeToolId]);

  useEffect(() => {
    const handleHashChange = () => {
      const nextTool = readToolIdFromHash();
      if (currentUser && !canSeeTool(currentUser.role, nextTool)) {
        setActiveToolId('dashboard');
        return;
      }
      setActiveToolId(nextTool);
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [currentUser]);

  const handleConsumeFilesInitialFolder = useCallback(() => {
    setFilesInitialFolderId(null);
  }, []);

  const handleConsumeFilesInitialFile = useCallback(() => {
    setFilesInitialFileId(null);
  }, []);

  const handleConsumeNotesInitialNote = useCallback(() => {
    setNotesInitialNoteId(null);
  }, []);

  const handleOpenResourceOrigin = useCallback(
    (target: OpenResourceOriginTarget) => {
      if (!currentUser) return;
      if (target.resourceType === 'note') {
        if (!canSeeTool(currentUser.role, 'anotacoes')) return;
        setNotesInitialNoteId(target.resourceId);
        setActiveToolId('anotacoes');
        return;
      }
      if (!canSeeTool(currentUser.role, 'arquivos')) return;
      if (target.resourceType === 'folder') {
        setFilesInitialFileId(null);
        setFilesInitialFolderId(target.folderId ?? target.resourceId);
        setActiveToolId('arquivos');
        return;
      }
      if (target.resourceType === 'file') {
        setFilesInitialFolderId(target.folderId ?? null);
        setFilesInitialFileId(target.resourceId);
        setActiveToolId('arquivos');
      }
    },
    [currentUser]
  );

  // Garante que a aba ativa seja permitida para o perfil logado
  useEffect(() => {
    if (currentUser && !canSeeTool(currentUser.role, activeToolId)) {
      setActiveToolId('dashboard');
    }
  }, [currentUser, activeToolId]);

  // Atualiza a lista de relatórios sempre que abrir a aba Histórico ou Gestão (Calendário)
  useEffect(() => {
    if (
      currentUser &&
      (activeToolId === 'historico' ||
        (activeToolId === 'gestao' && canSeeTool(currentUser.role, 'gestao')))
    ) {
      void refreshReports();
    }
  }, [currentUser, activeToolId, refreshReports]);

  // --- SALVAMENTO AUTOMÁTICO DE RELATÓRIOS (ISOLADO POR CONTA LOGADA) ---
  const getOrAssignActiveReportId = useCallback(
    (templateId: string): string => {
      if (activeReportIds[templateId]) {
        return activeReportIds[templateId];
      }
      const newId = crypto.randomUUID();
      setActiveReportIds((prev) => ({ ...prev, [templateId]: newId }));
      return newId;
    },
    [activeReportIds]
  );

  useEffect(() => {
    if (!currentUser || draftsHydratedForUser !== currentUser.id) return;

    const tplId = templateControls.activeTemplateId;
    const fields = templateControls.fieldValues;
    const signature = JSON.stringify({ tasks, fields });

    // Inicializa a assinatura na primeira leitura do modelo para só salvar quando houver alteração
    if (lastSignatureByTemplateRef.current[tplId] === undefined) {
      lastSignatureByTemplateRef.current[tplId] = signature;
      return;
    }

    if (lastSignatureByTemplateRef.current[tplId] === signature) {
      return;
    }

    const hasTasks = tasks.length > 0;
    const hasFields = Object.values(fields).some((v) => typeof v === 'string' && v.trim().length > 0);
    if (!hasTasks && !hasFields) {
      lastSignatureByTemplateRef.current[tplId] = signature;
      return;
    }

    setAutoSaveStatus('saving');
    setAutoSaveError(null);
    const timer = window.setTimeout(async () => {
      const reportId = getOrAssignActiveReportId(tplId);
      const parsed = templateControls.parsedActiveTemplate;
      const compiledText = renderTemplate(parsed.templateBody, fields, tasks, parsed.meta.id);

      let titleToUse: string | undefined = undefined;
      if (restoredTracking[tplId]?.pendingNameUpdate) {
        const now = new Date();
        const dateStr = getFormattedDate(now);
        const timeStr = getFormattedTime(now);
        titleToUse = updateReportTitleWithCurrentTimestamp(
          restoredTracking[tplId].originalTitle,
          parsed.meta.title,
          dateStr,
          timeStr,
          currentUser
        );
        setRestoredTracking((prev) => ({
          ...prev,
          [tplId]: {
            originalTitle: titleToUse!,
            pendingNameUpdate: false,
          },
        }));
      }

      const res = await autoSaveReport({
        id: reportId,
        templateId: parsed.meta.id,
        templateTitle: parsed.meta.title,
        templateCategory: parsed.meta.category,
        isExpandable: parsed.meta.expandable === true,
        fieldValues: fields,
        tasks,
        reportText: compiledText,
        title: titleToUse,
      });

      if (!res.synced) {
        const msg = res.error || 'Falha ao salvar automaticamente.';
        setAutoSaveStatus('error');
        setAutoSaveError(msg);
        notify(msg, 'error');
        return;
      }

      if (res.report && res.report.id && res.report.id !== reportId) {
        setActiveReportIds((prev) => ({ ...prev, [tplId]: res.report.id }));
      }

      lastSignatureByTemplateRef.current[tplId] = signature;
      setAutoSaveError(null);
      setAutoSaveStatus('saved');
      setLastAutoSavedTime(getFormattedTime(new Date()));
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [
    currentUser,
    draftsHydratedForUser,
    tasks,
    templateControls.activeTemplateId,
    templateControls.fieldValues,
    templateControls.parsedActiveTemplate,
    getOrAssignActiveReportId,
    autoSaveReport,
    restoredTracking,
    autoSaveRetryNonce,
    notify,
  ]);

  const retryAutoSave = useCallback(() => {
    const tplId = templateControls.activeTemplateId;
    delete lastSignatureByTemplateRef.current[tplId];
    setAutoSaveError(null);
    setAutoSaveRetryNonce((n) => n + 1);
  }, [templateControls.activeTemplateId]);

  const handleStartNewReport = useCallback(() => {
    const tplId = templateControls.activeTemplateId;
    const hasData =
      tasks.length > 0 ||
      Object.values(templateControls.fieldValues).some((v) => v && v.trim().length > 0);

    if (hasData) {
      setIsNewReportChoiceModalOpen(true);
      return;
    }

    const freshId = crypto.randomUUID();
    setActiveReportIds((prev) => ({ ...prev, [tplId]: freshId }));
    setRestoredTracking((prev) => {
      const copy = { ...prev };
      delete copy[tplId];
      return copy;
    });
    lastSignatureByTemplateRef.current[tplId] = JSON.stringify({ tasks: [], fields: {} });
    setAutoSaveStatus('idle');
    notify('Novo relatório pronto para preenchimento!', 'info');
  }, [
    templateControls.activeTemplateId,
    templateControls.fieldValues,
    tasks.length,
    notify,
  ]);

  const handleConfirmNewReportKeepData = useCallback(() => {
    const tplId = templateControls.activeTemplateId;
    const freshId = crypto.randomUUID();
    setActiveReportIds((prev) => ({ ...prev, [tplId]: freshId }));
    setRestoredTracking((prev) => {
      const copy = { ...prev };
      delete copy[tplId];
      return copy;
    });
    lastSignatureByTemplateRef.current[tplId] = '';
    notify(
      'Novo relatório iniciado mantendo os dados atuais como base. Ao salvar, um novo relatório será criado no Histórico.',
      'success'
    );
  }, [templateControls.activeTemplateId, notify]);

  const handleConfirmNewReportClearData = useCallback(() => {
    const tplId = templateControls.activeTemplateId;
    const freshId = crypto.randomUUID();
    setActiveReportIds((prev) => ({ ...prev, [tplId]: freshId }));
    setRestoredTracking((prev) => {
      const copy = { ...prev };
      delete copy[tplId];
      return copy;
    });
    clearAllTasks();
    templateControls.resetFieldValues();
    resetForm();
    lastSignatureByTemplateRef.current[tplId] = JSON.stringify({ tasks: [], fields: {} });
    setAutoSaveStatus('idle');
    notify('Novo relatório em branco iniciado!', 'info');
  }, [
    templateControls,
    clearAllTasks,
    resetForm,
    notify,
  ]);

  const refreshUnreadNotes = useCallback(() => {
    if (!currentUser) {
      setUnreadNotesCount(0);
      return;
    }
    apiRequest<{ unreadCount: number }>('/api/notes/unread-count')
      .then((res) => {
        setUnreadNotesCount(res.unreadCount || 0);
      })
      .catch(() => {});
  }, [currentUser]);

  useEffect(() => {
    refreshUnreadNotes();
    const interval = setInterval(refreshUnreadNotes, 30000);
    return () => clearInterval(interval);
  }, [refreshUnreadNotes]);

  const refreshPendingAssignedTasks = useCallback(() => {
    if (!currentUser) {
      setPendingAssignedTasksCount(0);
      return;
    }
    apiRequest<{ pendingCount: number }>('/api/tasks/pending-count')
      .then((res) => {
        setPendingAssignedTasksCount(res.pendingCount || 0);
      })
      .catch(() => {});
  }, [currentUser]);

  useEffect(() => {
    refreshPendingAssignedTasks();
    const interval = setInterval(refreshPendingAssignedTasks, 30000);
    return () => clearInterval(interval);
  }, [refreshPendingAssignedTasks]);

  const navItems = currentUser
    ? getNavigationItems(
        tasks.length,
        savedReports.length,
        currentUser.role,
        unreadNotesCount,
        pendingAssignedTasksCount
      )
    : [];
  const activeItem = navItems.find((item) => item.id === activeToolId) || navItems[0];

  const handleSaveReportQuick = async (params: SaveReportParams) => {
    const reportId = getOrAssignActiveReportId(params.templateId);
    const now = new Date();
    const dateStr = getFormattedDate(now);
    const timeStr = getFormattedTime(now);

    let reportTitle: string | undefined;
    if (restoredTracking[params.templateId]?.pendingNameUpdate) {
      reportTitle = updateReportTitleWithCurrentTimestamp(
        restoredTracking[params.templateId].originalTitle,
        params.templateTitle,
        dateStr,
        timeStr,
        currentUser
      );
    } else if (currentUser?.role === 'operador') {
      reportTitle = formatOperatorReportTitle(currentUser, dateStr, timeStr);
    } else {
      reportTitle = params.title;
    }

    const res = await saveReportQuick({ ...params, id: reportId, title: reportTitle });
    if (!res.ok) {
      notify(res.error || 'Falha ao salvar relatório.', 'error');
      return;
    }

    if (restoredTracking[params.templateId]?.pendingNameUpdate && reportTitle) {
      setRestoredTracking((prev) => ({
        ...prev,
        [params.templateId]: {
          originalTitle: reportTitle!,
          pendingNameUpdate: false,
        },
      }));
    }
    if (res.report?.id) {
      setActiveReportIds((prev) => ({ ...prev, [params.templateId]: res.report!.id }));
    }
    setAutoSaveError(null);
    setAutoSaveStatus('saved');
    setLastAutoSavedTime(getFormattedTime(now));
    notify('Relatório salvo com sucesso no Histórico!', 'success');
  };

  const handleSaveReportCustom = async (params: SaveReportParams) => {
    const res = await saveReportCustom(params);
    if (!res.ok) {
      notify(res.error || 'Falha ao salvar relatório.', 'error');
      return;
    }

    if (res.report?.id) {
      setActiveReportIds((prev) => ({ ...prev, [params.templateId]: res.report!.id }));
    }
    setRestoredTracking((prev) => {
      const copy = { ...prev };
      delete copy[params.templateId];
      return copy;
    });
    setAutoSaveError(null);
    setAutoSaveStatus('saved');
    setLastAutoSavedTime(getFormattedTime(new Date()));
    notify('Novo relatório salvo no Histórico com sucesso!', 'success');
  };

  /**
   * Restauração universal de um relatório no gerador da conta atual.
   * Se o relatório pertencer a outro usuário (ex.: Admin/Supervisor visualizando histórico),
   * gera um novo ID próprio para não sobrescrever o relatório da outra conta.
   */
  const handleRestoreReport = async (report: SavedReport) => {
    if (currentUser?.role === 'operador' && !isTemplateAllowedForRole('operador', report.templateId)) {
      notify('Operadores só têm acesso aos relatórios de Atividades e TMA.', 'error');
      return;
    }

    const hasCurrentData =
      tasks.length > 0 || Object.keys(templateControls.fieldValues).length > 0;

    if (hasCurrentData) {
      const confirmed = await confirm({
        title: `Restaurar "${report.title}"?`,
        kicker: 'Substituir rascunho atual',
        message: `O modelo correspondente ("${report.templateTitle}") será selecionado e os dados atuais do formulário serão substituídos.`,
        confirmLabel: 'Restaurar relatório',
        cancelLabel: 'Cancelar',
        variant: 'primary',
      });
      if (!confirmed) return;
    }

    const isOwnReport = !report.userId || report.userId === currentUser?.id;
    const targetReportId = isOwnReport ? report.id : crypto.randomUUID();

    setActiveReportIds((prev) => ({ ...prev, [report.templateId]: targetReportId }));
    setRestoredTracking((prev) => ({
      ...prev,
      [report.templateId]: {
        originalTitle: report.title,
        pendingNameUpdate: true,
      },
    }));

    lastSignatureByTemplateRef.current[report.templateId] = JSON.stringify({
      tasks: report.tasks || [],
      fields: report.fieldValues || {},
    });
    templateControls.restoreTemplateState(report.templateId, report.fieldValues || {});
    restoreTasks(report.templateId, report.tasks || []);
    resetForm();
    setActiveToolId('relatorios');
    notify(`Relatório "${report.title}" restaurado com sucesso!`, 'success');
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    const validationResult = validate();
    if (!validationResult.valid) {
      notify(validationResult.error || 'Erro na validação.', 'error');
      return;
    }

    if (editingTaskId) {
      updateTask(editingTaskId, formData);
      notify('Tarefa atualizada.', 'success');
      resetForm();
      return;
    }

    addTask(formData);
    notify('Tarefa adicionada.', 'success');
    resetForm();
  };

  const handleEditTask = (task: Task) => {
    startEditing(task);
  };

  const handleDeleteTask = async (id: string, title: string) => {
    const confirmed = await confirm({
      title: 'Excluir tarefa?',
      kicker: 'Atenção',
      message: `Deseja realmente excluir a tarefa "${title}"?`,
      confirmLabel: 'Excluir',
      cancelLabel: 'Cancelar',
      variant: 'danger',
    });
    if (!confirmed) {
      return;
    }

    deleteTask(id);
    if (editingTaskId === id) {
      resetForm();
    }
    notify('Tarefa excluída.', 'success');
  };

  const handleOpenClearModal = () => {
    if (tasks.length === 0) {
      return;
    }
    setIsClearModalOpen(true);
  };

  const handleConfirmClear = () => {
    clearAllTasks();
    resetForm();
    setIsClearModalOpen(false);
    notify('Todas as tarefas foram excluídas.', 'success');
  };

  const isPostLoginDataReady = Boolean(
    currentUser && (draftsHydratedForUser === currentUser.id || draftsLoadError)
  );

  useEffect(() => {
    if (postLoginPhase !== 'loading' || !currentUser) return;

    const elapsed = Date.now() - postLoginStartedAtRef.current;
    const maxRemaining = Math.max(0, POST_LOGIN_MAX_DURATION_MS - elapsed);

    const safetyTimer = window.setTimeout(() => {
      setPostLoginPhase('exiting');
    }, maxRemaining);

    let readyTimer: number | undefined;
    if (isPostLoginDataReady) {
      const minRemaining = Math.max(0, POST_LOGIN_MIN_DURATION_MS - elapsed);
      readyTimer = window.setTimeout(() => {
        setPostLoginPhase('exiting');
      }, minRemaining);
    }

    return () => {
      window.clearTimeout(safetyTimer);
      if (readyTimer !== undefined) {
        window.clearTimeout(readyTimer);
      }
    };
  }, [postLoginPhase, currentUser, isPostLoginDataReady]);

  useEffect(() => {
    if (postLoginPhase !== 'exiting') return;
    const exitTimer = window.setTimeout(() => {
      setPostLoginPhase('idle');
    }, POST_LOGIN_EXIT_DURATION_MS);
    return () => window.clearTimeout(exitTimer);
  }, [postLoginPhase]);

  if (authChecking) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--bg-page)',
          color: 'var(--muted)',
        }}
      >
        Carregando BENHERMES...
      </div>
    );
  }

  if (!currentUser) {
    return (
      <LoginScreen
        onLoginSuccess={(user) => {
          postLoginStartedAtRef.current = Date.now();
          setPostLoginPhase('loading');
          clearWorkingReportState();
          setLoginInitialError('');
          setCurrentUser(user);
          setActiveToolId((prev) => (canSeeTool(user.role, prev) ? prev : 'dashboard'));
        }}
        theme={theme}
        onToggleTheme={toggleTheme}
        initialError={loginInitialError}
      />
    );
  }

  return (
    <>
      {postLoginPhase !== 'idle' && (
        <PostLoginLoadingScreen
          user={currentUser}
          isDataReady={isPostLoginDataReady}
          isExiting={postLoginPhase === 'exiting'}
        />
      )}
      <div className="dashboard-root" aria-hidden={postLoginPhase !== 'idle'}>
      <Sidebar
        items={navItems}
        activeToolId={activeToolId}
        onSelectTool={(toolId) => {
          if (canSeeTool(currentUser.role, toolId)) {
            setActiveToolId(toolId);
          }
        }}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        theme={theme}
        onToggleTheme={toggleTheme}
        currentUser={currentUser}
      />

      <div className="dashboard-main">
        {activeItem && (
          <TopNavbar
            activeItem={activeItem}
            onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
            taskCount={tasks.length}
            currentUser={currentUser}
            onLogout={handleLogout}
            syncError={draftsSyncError || draftsLoadError || autoSaveError}
          />
        )}

        <div className="dashboard-content-area">
          {draftsLoadError && (
            <div className="container page-container" style={{ marginBottom: '1rem' }}>
              <div className="sync-error-banner" role="alert">
                <span className="sync-error-banner__message">
                  Não foi possível carregar seus rascunhos salvos: {draftsLoadError}
                </span>
                <button type="button" onClick={retryLoadDrafts}>
                  Tentar novamente
                </button>
              </div>
            </div>
          )}

          <ErrorBoundary
            moduleName={activeItem?.fullName || activeItem?.name}
            resetKey={activeToolId}
            onGoHome={() => setActiveToolId('dashboard')}
          >
            {activeToolId === 'relatorios' || activeToolId === 'modelos' ? (
              <main className="container page-container">
                <ReportsHub
                  tasks={tasks}
                  formData={formData}
                  isEditing={isEditing}
                  onFieldChange={setFieldValue}
                  onSubmitTask={handleSubmit}
                  onCancelEditTask={resetForm}
                  onEditTask={handleEditTask}
                  onDeleteTask={handleDeleteTask}
                  onRequestClearAll={handleOpenClearModal}
                  onSaveReportQuick={handleSaveReportQuick}
                  onSaveReportCustom={handleSaveReportCustom}
                  notification={notification}
                  onNotify={notify}
                  templateControls={templateControls}
                  getTemplateTaskCount={getTemplateTaskCount}
                  autoSaveStatus={autoSaveStatus}
                  autoSaveError={autoSaveError}
                  onRetryAutoSave={retryAutoSave}
                  lastAutoSavedTime={lastAutoSavedTime}
                  onStartNewReport={handleStartNewReport}
                  currentUser={currentUser}
                />
              </main>
            ) : (
            <Suspense
              fallback={
                <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--muted)' }}>
                  Carregando módulo...
                </div>
              }
            >
              {activeToolId === 'dashboard' ? (
                <main className="container page-container">
                  <DashboardHub
                    currentUser={currentUser}
                    onSelectTool={(toolId) => {
                      if (canSeeTool(currentUser.role, toolId)) {
                        setActiveToolId(toolId);
                      }
                    }}
                    onNotify={notify}
                    liveDraftTaskCount={tasks.length}
                    liveTemplateTitle={templateControls.activeTemplate.title}
                  />
                </main>
              ) : activeToolId === 'arquivos' && currentUser.role !== 'operador' ? (
                <main className="container page-container">
                  <FilesHub
                    currentUser={currentUser}
                    onNotify={notify}
                    initialFolderId={filesInitialFolderId}
                    onInitialFolderConsumed={handleConsumeFilesInitialFolder}
                    initialFileId={filesInitialFileId}
                    onInitialFileConsumed={handleConsumeFilesInitialFile}
                  />
                </main>
              ) : activeToolId === 'historico' ? (
                <main className="container page-container page-container--narrow">
                  <ReportsHistoryHub
                    savedReports={savedReports}
                    onDeleteReport={deleteReport}
                    onRenameReport={renameReport}
                    onClearAllReports={clearAllReports}
                    onRestoreReport={handleRestoreReport}
                    onNotify={notify}
                    onNavigateToGenerator={() => setActiveToolId('relatorios')}
                    currentUser={currentUser}
                  />
                </main>
              ) : activeToolId === 'tarefas' ? (
                <main className="container page-container">
                  <AssignedTasksHub
                    currentUser={currentUser}
                    onNotify={notify}
                    onPendingCountChanged={refreshPendingAssignedTasks}
                    onNavigateToGestao={
                      canSeeTool(currentUser.role, 'gestao')
                        ? () => setActiveToolId('gestao')
                        : undefined
                    }
                    onOpenResourceOrigin={handleOpenResourceOrigin}
                  />
                </main>
              ) : activeToolId === 'anotacoes' ? (
                <main className="container page-container">
                  <NotesHub
                    currentUser={currentUser}
                    onNotify={notify}
                    onUnreadCountChanged={refreshUnreadNotes}
                    initialNoteId={notesInitialNoteId}
                    onInitialNoteConsumed={handleConsumeNotesInitialNote}
                  />
                </main>
              ) : activeToolId === 'usuarios' && currentUser.role === 'admin' ? (
                <main className="container page-container">
                  <UsersManagementHub currentUser={currentUser} onNotify={notify} />
                </main>
              ) : activeToolId === 'auditoria' && currentUser.role === 'admin' ? (
                <main className="container page-container">
                  <AuditLogHub onNotify={notify} />
                </main>
              ) : activeToolId === 'configuracoes' ? (
                <main className="container page-container page-container--narrow">
                  <ConfiguracoesHub
                    onNotify={notify}
                    currentUser={currentUser}
                    theme={theme}
                    onToggleTheme={toggleTheme}
                  />
                </main>
              ) : activeToolId === 'escala' && currentUser.role === 'admin' ? (
                <main className="container page-container page-container--narrow">
                  <EscalaBasesHub onNotify={notify} />
                </main>
              ) : activeToolId === 'relatorio-ura' && currentUser.role === 'admin' ? (
                <main className="container page-container">
                  <RelatorioUraHub onNotify={notify} />
                </main>
              ) : activeToolId === 'ranking' && currentUser.role === 'admin' ? (
                <main className="container page-container">
                  <RankingHub onNotify={notify} usuario={currentUser.displayName || currentUser.username} />
                </main>
              ) : activeToolId === 'bases' && currentUser.role === 'admin' ? (
                <main className="container page-container">
                  <BasesHub onNotify={notify} />
                </main>
              ) : activeToolId === 'gestao' && canSeeTool(currentUser.role, 'gestao') ? (
                <main className="container page-container">
                  <GestaoHub
                    currentUser={currentUser}
                    savedReports={savedReports}
                    onNotify={notify}
                    onDemandsChanged={refreshPendingAssignedTasks}
                    onOpenResourceOrigin={handleOpenResourceOrigin}
                  />
                </main>
              ) : activeToolId === 'crachas' && currentUser.role === 'admin' ? (
                <main className="container page-container">
                  <BadgesHub
                    currentUser={currentUser}
                    onNotify={notify}
                    onOpenFilesTab={(folderId) => {
                      setFilesInitialFolderId(folderId ?? null);
                      setActiveToolId('arquivos');
                    }}
                  />
                </main>
              ) : activeItem ? (
                <ToolPlaceholder
                  tool={activeItem}
                  onBackToReports={() => setActiveToolId('relatorios')}
                />
              ) : null}
            </Suspense>
          )}
          </ErrorBoundary>
        </div>
      </div>

      {avisoFlutuanteNaTela(activeToolId) && (
        <AvisoFlutuante
          notification={notification}
          onClose={clearNotification}
          onMouseEnter={pauseNotification}
          onMouseLeave={resumeNotification}
        />
      )}

      <Modal
        isOpen={isClearModalOpen}
        kicker="Atenção"
        title={`Excluir tarefas de "${templateControls.activeTemplate.title}"?`}
        message={`Essa ação removerá todas as tarefas salvas no rascunho de "${templateControls.activeTemplate.title}". Os rascunhos dos demais modelos serão mantidos.`}
        confirmLabel="Excluir tarefas"
        cancelLabel="Cancelar"
        onConfirm={handleConfirmClear}
        onCancel={() => setIsClearModalOpen(false)}
      />

      <NewReportChoiceModal
        isOpen={isNewReportChoiceModalOpen}
        onClose={() => setIsNewReportChoiceModalOpen(false)}
        onKeepData={handleConfirmNewReportKeepData}
        onClearData={handleConfirmNewReportClearData}
      />
      </div>
    </>
  );
};

export const App: React.FC = () => {
  const { theme, setTheme, toggleTheme } = useTheme();
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  useEffect(() => {
    const handlePopState = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const shareToken = extractShareTokenFromPathname(pathname);

  const handleGoHome = useCallback(() => {
    window.history.pushState({}, '', '/');
    setPathname('/');
  }, []);

  if (shareToken) {
    return (
      <ErrorBoundary>
        <ConfirmDialogProvider>
          <Suspense
            fallback={
              <div
                style={{
                  minHeight: '100vh',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'var(--bg-page)',
                  color: 'var(--muted)',
                }}
              >
                Carregando conteúdo compartilhado...
              </div>
            }
          >
            <SharedResourcePage
              token={shareToken}
              theme={theme}
              onToggleTheme={toggleTheme}
              onGoHome={handleGoHome}
            />
          </Suspense>
        </ConfirmDialogProvider>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <ConfirmDialogProvider>
        <AuthenticatedDashboard
          theme={theme}
          setTheme={setTheme}
          toggleTheme={toggleTheme}
        />
      </ConfirmDialogProvider>
    </ErrorBoundary>
  );
};

export default App;
