import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Folder,
  FolderOpen,
  FolderPlus,
  UploadCloud,
  Search,
  LayoutGrid,
  List,
  ChevronRight,
  ArrowLeft,
  File,
  FileText,
  FileSpreadsheet,
  FileImage,
  FileArchive,
  FileAudio,
  FileVideo,
  FileCode,
  Download,
  Trash2,
  Edit2,
  Eye,
  X,
  AlertTriangle,
  HardDrive,
  Loader2,
  Info,
  StickyNote,
  Share2,
  Lock,
  ShieldAlert,
  Copy,
  Check,
} from 'lucide-react';
import { SharedFolder, SharedFile, SharedBreadcrumb, FolderStats } from '../../types/navigation';
import { AuthUser, ROLE_LABELS } from '../../types/auth';
import { getShareFilePreviewInfo } from '../../types/shareLinks';
import { apiRequest, getStoredAuthToken } from '../../utils/apiClient';
import { copyTextToClipboard } from '../../utils/shareApi';
import { ShareLinkModal } from '../share/ShareLinkModal';
import { useConfirm } from '../common/ConfirmDialogProvider';
export interface FilesHubProps {
  currentUser: AuthUser;
  onNotify: (message: string, type: 'success' | 'error' | '') => void;
  initialFolderId?: string | null;
  onInitialFolderConsumed?: () => void;
  initialFileId?: string | null;
  onInitialFileConsumed?: () => void;
}
const isProtectedFolder = (folder: SharedFolder | null | undefined): boolean =>
  Boolean(folder?.isSystem || folder?.systemKey?.toLowerCase() === 'crachas');
const isQuarantineFolder = (folder: SharedFolder | null | undefined): boolean =>
  Boolean(folder?.isQuarantine);
const DANGEROUS_FILE_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.vbs',
  '.vbe',
  '.msi',
  '.ps1',
  '.psm1',
  '.psd1',
  '.ps1xml',
  '.scr',
  '.com',
  '.pif',
  '.reg',
  '.dll',
  '.jar',
  '.hta',
  '.cpl',
  '.jse',
  '.wsf',
  '.wsh',
  '.msc',
  '.lnk',
]);
function getDisplayExtension(file: SharedFile): string | null {
  if (file.originalExtension && file.originalExtension.trim()) {
    return file.originalExtension.trim().toLowerCase();
  }
  const clean = (file.name || file.originalName || '').trim().replace(/[\s.]+$/g, '');
  const idx = clean.lastIndexOf('.');
  if (idx <= 0 || idx === clean.length - 1) return null;
  return clean.slice(idx).toLowerCase();
}
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}
function formatDateTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    return d.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}
function getFileMeta(fileName: string, mimeType: string) {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (ext === 'pdf' || mimeType.includes('pdf')) {
    return {
      icon: <FileText size={24} />,
      color: '#ef4444',
      bg: '#fee2e2',
      typeLabel: 'PDF',
      previewable: true,
      previewType: 'pdf',
    };
  }
  if (
    ['xls', 'xlsx', 'csv', 'ods'].includes(ext) ||
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel')
  ) {
    return {
      icon: <FileSpreadsheet size={24} />,
      color: '#10b981',
      bg: '#d1fae5',
      typeLabel: 'Planilha',
      previewable: false,
    };
  }
  if (
    ['doc', 'docx', 'odt', 'rtf'].includes(ext) ||
    mimeType.includes('word') ||
    mimeType.includes('document')
  ) {
    return {
      icon: <FileText size={24} />,
      color: '#3b82f6',
      bg: '#dbeafe',
      typeLabel: 'Documento',
      previewable: false,
    };
  }
  if (
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext) ||
    mimeType.startsWith('image/')
  ) {
    return {
      icon: <FileImage size={24} />,
      color: '#8b5cf6',
      bg: '#ede9fe',
      typeLabel: 'Imagem',
      previewable: true,
      previewType: 'image',
    };
  }
  if (
    ['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) ||
    mimeType.includes('zip') ||
    mimeType.includes('archive')
  ) {
    return {
      icon: <FileArchive size={24} />,
      color: '#f59e0b',
      bg: '#fef3c7',
      typeLabel: 'Arquivo ZIP',
      previewable: false,
    };
  }
  if (['mp3', 'wav', 'ogg', 'm4a'].includes(ext) || mimeType.startsWith('audio/')) {
    return {
      icon: <FileAudio size={24} />,
      color: '#06b6d4',
      bg: '#cffafe',
      typeLabel: 'Áudio',
      previewable: false,
    };
  }
  if (['mp4', 'mkv', 'avi', 'mov'].includes(ext) || mimeType.startsWith('video/')) {
    return {
      icon: <FileVideo size={24} />,
      color: '#ec4899',
      bg: '#fce7f3',
      typeLabel: 'Vídeo',
      previewable: false,
    };
  }
  if (['js', 'ts', 'tsx', 'jsx', 'json', 'html', 'css', 'py', 'sql'].includes(ext)) {
    return {
      icon: <FileCode size={24} />,
      color: '#6366f1',
      bg: '#e0e7ff',
      typeLabel: 'Código',
      previewable: false,
    };
  }
  return {
    icon: <File size={24} />,
    color: '#64748b',
    bg: '#f1f5f9',
    typeLabel: 'Arquivo',
    previewable: false,
  };
}
export const FilesHub: React.FC<FilesHubProps> = ({
  currentUser,
  onNotify,
  initialFolderId,
  onInitialFolderConsumed,
  initialFileId,
  onInitialFileConsumed,
}) => {
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(initialFolderId ?? null);
  const [currentFolder, setCurrentFolder] = useState<SharedFolder | null>(null);
  const isAdmin = currentUser.role === 'admin';
  const isInsideProtectedFolder = isProtectedFolder(currentFolder);
  const isInsideQuarantineFolder = isQuarantineFolder(currentFolder);
  const canCreateFolderHere = !isInsideProtectedFolder && (!isInsideQuarantineFolder || isAdmin);
  const canUploadHere = !isInsideProtectedFolder && (!isInsideQuarantineFolder || isAdmin);
  const [breadcrumbs, setBreadcrumbs] = useState<SharedBreadcrumb[]>([{ id: null, name: 'Início' }]);
  const [folders, setFolders] = useState<SharedFolder[]>([]);
  const [files, setFiles] = useState<SharedFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [lastLoadedKey, setLastLoadedKey] = useState<string | null>(null);
  const pendingFileIdRef = useRef<string | null>(null);
  const pendingFileFolderRef = useRef<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  // Drag and drop state
  const [isDragging, setIsDragging] = useState(false);
  const dragCounterRef = useRef(0);
  // Uploading state
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState({ current: 0, total: 0 });
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Modals state
  const [isNewFolderModalOpen, setIsNewFolderModalOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderNote, setNewFolderNote] = useState('');
  const [newFolderIsQuarantine, setNewFolderIsQuarantine] = useState(false);
  const [editingNoteItem, setEditingNoteItem] = useState<{
    id: string;
    type: 'folder' | 'file';
    name: string;
    note: string;
  } | null>(null);
  const [noteInputValue, setNoteInputValue] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [activeNoteTooltip, setActiveNoteTooltip] = useState<{
    id: string;
    name: string;
    note: string;
    placement: 'grid' | 'list';
    top: number;
    left: number;
    openAbove: boolean;
  } | null>(null);
  const [renamingItem, setRenamingItem] = useState<{
    id: string;
    type: 'folder' | 'file';
    name: string;
  } | null>(null);
  const [renameInputValue, setRenameInputValue] = useState('');
  const [deletingFolder, setDeletingFolder] = useState<{
    folder: SharedFolder;
    stats: FolderStats | null;
  } | null>(null);
  const [deletingFile, setDeletingFile] = useState<SharedFile | null>(null);
  const [previewFile, setPreviewFile] = useState<SharedFile | null>(null);
  const [inspectingQuarantineFile, setInspectingQuarantineFile] = useState<SharedFile | null>(null);
  const [quarantinePreviewText, setQuarantinePreviewText] = useState<string | null>(null);
  const [quarantinePreviewLoading, setQuarantinePreviewLoading] = useState(false);
  const [quarantinePreviewError, setQuarantinePreviewError] = useState<string | null>(null);
  const [copiedSha256, setCopiedSha256] = useState(false);
  const [confirmDownloadFile, setConfirmDownloadFile] = useState<SharedFile | null>(null);
  const [downloadingQuarantine, setDownloadingQuarantine] = useState(false);
  const confirm = useConfirm();
  const confirmDiscardFiles = () =>
    confirm({
      title: 'Descartar alterações?',
      message: 'Existem alterações não salvas neste formulário. Deseja fechar e descartar?',
      confirmLabel: 'Descartar',
      cancelLabel: 'Continuar editando',
      variant: 'danger',
    });

  const requestCloseNewFolder = async () => {
    if (
      newFolderName.trim() !== '' ||
      newFolderNote.trim() !== '' ||
      newFolderIsQuarantine !== isInsideQuarantineFolder
    ) {
      if (!(await confirmDiscardFiles())) return;
    }
    setIsNewFolderModalOpen(false);
  };
  const requestCloseRename = async () => {
    if (renamingItem && renameInputValue !== renamingItem.name) {
      if (!(await confirmDiscardFiles())) return;
    }
    setRenamingItem(null);
  };
  const requestCloseNote = async () => {
    if (savingNote) return;
    if (editingNoteItem && noteInputValue !== editingNoteItem.note) {
      if (!(await confirmDiscardFiles())) return;
    }
    setEditingNoteItem(null);
  };

  const escFilesRef = useRef<() => void>(() => {});
  escFilesRef.current = () => {
    if (confirmDownloadFile) {
      if (!downloadingQuarantine) setConfirmDownloadFile(null);
    } else if (inspectingQuarantineFile) {
      setInspectingQuarantineFile(null);
    } else if (previewFile) {
      setPreviewFile(null);
    } else if (deletingFile) {
      setDeletingFile(null);
    } else if (deletingFolder) {
      setDeletingFolder(null);
    } else if (editingNoteItem) {
      void requestCloseNote();
    } else if (renamingItem) {
      void requestCloseRename();
    } else if (isNewFolderModalOpen) {
      void requestCloseNewFolder();
    }
  };

  useEffect(() => {
    const anyOpen =
      Boolean(confirmDownloadFile) ||
      Boolean(inspectingQuarantineFile) ||
      Boolean(previewFile) ||
      Boolean(deletingFile) ||
      Boolean(deletingFolder) ||
      Boolean(editingNoteItem) ||
      Boolean(renamingItem) ||
      isNewFolderModalOpen;
    if (!anyOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') escFilesRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    confirmDownloadFile,
    inspectingQuarantineFile,
    previewFile,
    deletingFile,
    deletingFolder,
    editingNoteItem,
    renamingItem,
    isNewFolderModalOpen,
  ]);
  const [shareTarget, setShareTarget] = useState<{
    resourceType: 'file' | 'folder';
    resourceId: string;
    resourceTitle: string;
    resourcePreviewable?: boolean;
    isQuarantine?: boolean;
  } | null>(null);

  const canShareFolder = (folder: SharedFolder): boolean => {
    if (typeof folder.canShare === 'boolean') return folder.canShare;
    if (folder.isQuarantine || folder.isSystem || folder.systemKey?.toLowerCase() === 'crachas') {
      return isAdmin;
    }
    return Boolean(folder.canEdit);
  };

  const canShareFile = (file: SharedFile): boolean => {
    if (typeof file.canShare === 'boolean') return file.canShare;
    if (file.isQuarantined) return isAdmin;
    return Boolean(file.canEdit);
  };

  const canDownloadFile = (file: SharedFile): boolean => {
    if (typeof file.canDownload === 'boolean') return file.canDownload;
    if (file.isQuarantined) return isAdmin;
    return true;
  };

  const openShareFolderModal = (folder: SharedFolder) => {
    setShareTarget({
      resourceType: 'folder',
      resourceId: folder.id,
      resourceTitle: folder.name,
      isQuarantine: Boolean(folder.isQuarantine),
    });
  };

  const openShareFileModal = (file: SharedFile) => {
    setShareTarget({
      resourceType: 'file',
      resourceId: file.id,
      resourceTitle: file.name,
      resourcePreviewable: file.isQuarantined
        ? Boolean(file.canInspectText)
        : getShareFilePreviewInfo(file.name, file.mimeType).previewable,
      isQuarantine: Boolean(file.isQuarantined),
    });
  };
  // Carrega itens da pasta atual ou da busca
  const loadItems = useCallback(
    async (folderId: string | null, search = '') => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (folderId) params.set('folderId', folderId);
        if (search.trim()) params.set('search', search.trim());
        const res = await apiRequest<{
          currentFolder: SharedFolder | null;
          breadcrumbs: SharedBreadcrumb[];
          folders: SharedFolder[];
          files: SharedFile[];
        }>(`/api/files/items?${params.toString()}`);
        setFolders(res.folders || []);
        setFiles(res.files || []);
        setBreadcrumbs(res.breadcrumbs || [{ id: null, name: 'Início' }]);
        setCurrentFolder(res.currentFolder || null);
        setLastLoadedKey(`${folderId ?? '__root__'}::${search.trim()}`);
      } catch (err: any) {
        onNotify(err.message || 'Erro ao carregar arquivos.', 'error');
      } finally {
        setLoading(false);
      }
    },
    [onNotify]
  );
  useEffect(() => {
    if (initialFileId) {
      const targetFolder = initialFolderId ?? null;
      pendingFileIdRef.current = initialFileId;
      pendingFileFolderRef.current = targetFolder;
      setCurrentFolderId(targetFolder);
      setSearchQuery('');
      return;
    }

    if (initialFolderId) {
      setCurrentFolderId(initialFolderId);
      setSearchQuery('');
      onInitialFolderConsumed?.();
    }
  }, [initialFolderId, initialFileId, onInitialFolderConsumed]);

  useEffect(() => {
    const targetFileId = pendingFileIdRef.current;
    if (!targetFileId || loading) return;

    const expectedKey = `${pendingFileFolderRef.current ?? '__root__'}::`;
    if (lastLoadedKey !== expectedKey) return;

    pendingFileIdRef.current = null;
    pendingFileFolderRef.current = null;

    const found = files.find((f) => f.id === targetFileId);
    if (found) {
      if (found.isQuarantined) {
        setInspectingQuarantineFile(found);
      } else {
        const meta = getFileMeta(found.name, found.mimeType);
        if (meta.previewable) {
          setPreviewFile(found);
        } else {
          onNotify(`Arquivo "${found.name}" localizado na pasta atual.`, '');
        }
      }
    } else {
      onNotify('Não foi possível localizar o arquivo vinculado nesta pasta.', 'error');
    }
    onInitialFolderConsumed?.();
    onInitialFileConsumed?.();
  }, [files, loading, lastLoadedKey, onInitialFolderConsumed, onInitialFileConsumed, onNotify]);
  useEffect(() => {
    if (!canUploadHere) {
      dragCounterRef.current = 0;
      setIsDragging(false);
    }
  }, [canUploadHere]);
  useEffect(() => {
    setQuarantinePreviewText(null);
    setQuarantinePreviewError(null);
    setCopiedSha256(false);
    if (!inspectingQuarantineFile || !inspectingQuarantineFile.canInspectText) {
      setQuarantinePreviewLoading(false);
      return;
    }

    let cancelled = false;
    setQuarantinePreviewLoading(true);
    const token = getStoredAuthToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    fetch(`/api/files/${encodeURIComponent(inspectingQuarantineFile.id)}/view`, {
      method: 'GET',
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(
            data?.erro || `Inspeção bloqueada ou indisponível (HTTP ${res.status}).`
          );
        }
        return res.text();
      })
      .then((text) => {
        if (!cancelled) setQuarantinePreviewText(text);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setQuarantinePreviewError(
            err?.message || 'Não foi possível inspecionar o conteúdo deste arquivo.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setQuarantinePreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [inspectingQuarantineFile]);
  useEffect(() => {
    const timer = setTimeout(() => {
      void loadItems(currentFolderId, searchQuery);
    }, searchQuery ? 300 : 0);
    return () => clearTimeout(timer);
  }, [currentFolderId, searchQuery, loadItems]);
  useEffect(() => {
    if (!activeNoteTooltip) return;
    const dismiss = () => setActiveNoteTooltip(null);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [activeNoteTooltip]);
  const handleShowNoteTooltip = (
    e: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>,
    item: { id: string; name: string; note?: string | null },
    placement: 'grid' | 'list'
  ) => {
    const trimmedNote = item.note?.trim();
    if (!trimmedNote) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const tooltipWidth = 280;
    const margin = 12;
    const maxLeft = Math.max(margin, window.innerWidth - tooltipWidth - margin);
    const rawLeft = placement === 'grid' ? rect.right - tooltipWidth : rect.left;
    const left = Math.min(Math.max(margin, rawLeft), maxLeft);
    const openAbove = rect.bottom + 180 > window.innerHeight && rect.top > 180;
    const top = openAbove ? rect.top - 8 : rect.bottom + 8;
    setActiveNoteTooltip({
      id: item.id,
      name: item.name,
      note: trimmedNote,
      placement,
      top,
      left,
      openAbove,
    });
  };
  const handleHideNoteTooltip = () => {
    setActiveNoteTooltip(null);
  };
  const handleStartEditNote = (item: {
    id: string;
    type: 'folder' | 'file';
    name: string;
    note?: string | null;
  }) => {
    setActiveNoteTooltip(null);
    setEditingNoteItem({
      id: item.id,
      type: item.type,
      name: item.name,
      note: item.note || '',
    });
    setNoteInputValue(item.note || '');
  };
  const handleSaveNote = async (rawValue: string) => {
    if (!editingNoteItem || savingNote) return;
    const trimmed = rawValue.trim();
    setSavingNote(true);
    try {
      const endpoint =
        editingNoteItem.type === 'folder'
          ? `/api/files/folders/${editingNoteItem.id}/note`
          : `/api/files/${editingNoteItem.id}/note`;
      await apiRequest(endpoint, {
        method: 'PUT',
        body: { note: trimmed || null },
      });
      onNotify(
        trimmed ? 'Nota salva com sucesso!' : 'Nota removida com sucesso!',
        'success'
      );
      setEditingNoteItem(null);
      setActiveNoteTooltip(null);
      void loadItems(currentFolderId, searchQuery);
    } catch (err: any) {
      onNotify(err.message || 'Erro ao salvar nota.', 'error');
    } finally {
      setSavingNote(false);
    }
  };
  // Manipulação de Upload
  const handleUploadFiles = async (fileList: FileList | File[]) => {
    if (!fileList || fileList.length === 0) return;
    const items = Array.from(fileList);
    setUploading(true);
    setUploadProgress({ current: 0, total: items.length });
    let successCount = 0;
    const token = getStoredAuthToken();
    for (let i = 0; i < items.length; i++) {
      const file = items[i];
      setUploadProgress({ current: i + 1, total: items.length });
      
      try {
        const headers: Record<string, string> = {
          'x-file-name': encodeURIComponent(file.name),
          'content-type': file.type || 'application/octet-stream',
        };
        if (currentFolderId) {
          headers['x-folder-id'] = currentFolderId;
        }
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
        const res = await fetch('/api/files/upload', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: file,
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData?.erro || `Erro HTTP ${res.status}`);
        }
        successCount++;
      } catch (err: any) {
        onNotify(`Erro ao enviar "${file.name}": ${err.message}`, 'error');
      }
    }
    setUploading(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (successCount > 0) {
      onNotify(
        successCount === 1
          ? 'Arquivo enviado com sucesso!'
          : `${successCount} arquivos enviados com sucesso!`,
        'success'
      );
      void loadItems(currentFolderId, searchQuery);
    }
  };
  // Drag and drop events
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!canUploadHere) return;
    dragCounterRef.current++;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  };
  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!canUploadHere) return;
    dragCounterRef.current--;
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  };
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!canUploadHere) return;
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    dragCounterRef.current = 0;
    if (!canUploadHere) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleUploadFiles(e.dataTransfer.files);
    }
  };
  // Criar Pasta
  const handleConfirmCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;
    const note = newFolderNote.trim();
    const isQuarantine = isAdmin ? (isInsideQuarantineFolder ? true : newFolderIsQuarantine) : false;
    try {
      await apiRequest('/api/files/folders', {
        method: 'POST',
        body: { name, parentId: currentFolderId, note: note || null, isQuarantine },
      });
      onNotify(
        isQuarantine
          ? `Pasta de Quarentena "${name}" criada com sucesso!`
          : `Pasta "${name}" criada com sucesso!`,
        'success'
      );
      setNewFolderName('');
      setNewFolderNote('');
      setNewFolderIsQuarantine(false);
      setIsNewFolderModalOpen(false);
      void loadItems(currentFolderId, searchQuery);
    } catch (err: any) {
      onNotify(err.message || 'Erro ao criar pasta.', 'error');
    }
  };
  // Renomear Item (Pasta ou Arquivo)
  const handleStartRename = (item: { id: string; type: 'folder' | 'file'; name: string }) => {
    setRenamingItem(item);
    setRenameInputValue(item.name);
  };
  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingItem) return;
    const name = renameInputValue.trim();
    if (!name) return;
    try {
      if (renamingItem.type === 'folder') {
        await apiRequest(`/api/files/folders/${renamingItem.id}`, {
          method: 'PUT',
          body: { name },
        });
      } else {
        await apiRequest(`/api/files/${renamingItem.id}`, {
          method: 'PUT',
          body: { name },
        });
      }
      onNotify('Item renomeado com sucesso!', 'success');
      setRenamingItem(null);
      void loadItems(currentFolderId, searchQuery);
    } catch (err: any) {
      onNotify(err.message || 'Erro ao renomear item.', 'error');
    }
  };
  // Iniciar Exclusão de Pasta (obtém estatísticas)
  const handleStartDeleteFolder = async (folder: SharedFolder) => {
    try {
      const res = await apiRequest<{ stats: FolderStats }>(`/api/files/folders/${folder.id}/stats`);
      setDeletingFolder({ folder, stats: res.stats });
    } catch {
      setDeletingFolder({ folder, stats: null });
    }
  };
  const handleConfirmDeleteFolder = async () => {
    if (!deletingFolder) return;
    try {
      await apiRequest(`/api/files/folders/${deletingFolder.folder.id}`, { method: 'DELETE' });
      onNotify(`Pasta "${deletingFolder.folder.name}" excluída com sucesso!`, 'success');
      setDeletingFolder(null);
      void loadItems(currentFolderId, searchQuery);
    } catch (err: any) {
      onNotify(err.message || 'Erro ao excluir pasta.', 'error');
    }
  };
  // Excluir Arquivo
  const handleConfirmDeleteFile = async () => {
    if (!deletingFile) return;
    try {
      await apiRequest(`/api/files/${deletingFile.id}`, { method: 'DELETE' });
      onNotify(`Arquivo "${deletingFile.name}" excluído com sucesso!`, 'success');
      setDeletingFile(null);
      void loadItems(currentFolderId, searchQuery);
    } catch (err: any) {
      onNotify(err.message || 'Erro ao excluir arquivo.', 'error');
    }
  };
  // Download do Arquivo
  const handleDownloadFile = (file: SharedFile) => {
    if (file.isQuarantined) {
      if (!canDownloadFile(file)) {
        onNotify('Apenas o Administrador pode baixar arquivos em quarentena.', 'error');
        return;
      }
      setConfirmDownloadFile(file);
      return;
    }
    const token = getStoredAuthToken();
    const url = `/api/files/${file.id}/download${token ? `?token=${encodeURIComponent(token)}` : ''}`;
    window.open(url, '_blank');
  };
  const handleConfirmQuarantineDownload = async () => {
    if (!confirmDownloadFile || downloadingQuarantine) return;
    const target = confirmDownloadFile;
    setDownloadingQuarantine(true);
    try {
      const token = getStoredAuthToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(
        `/api/files/${encodeURIComponent(target.id)}/download?confirmQuarantine=1`,
        {
          method: 'GET',
          headers,
          credentials: 'same-origin',
          cache: 'no-store',
        }
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.erro || `Erro HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = target.name || target.originalName || 'arquivo';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      setConfirmDownloadFile(null);
      onNotify(`Download de "${target.name}" iniciado.`, 'success');
    } catch (err: any) {
      onNotify(err?.message || 'Erro ao baixar arquivo em quarentena.', 'error');
    } finally {
      setDownloadingQuarantine(false);
    }
  };
  const handleCopySha256 = async (hash: string) => {
    const ok = await copyTextToClipboard(hash);
    if (ok) {
      setCopiedSha256(true);
      onNotify('Hash SHA-256 copiado para a área de transferência!', 'success');
      window.setTimeout(() => setCopiedSha256(false), 2200);
    } else {
      onNotify('Não foi possível copiar o hash SHA-256.', 'error');
    }
  };
  // Obter URL de Preview (somente para arquivos comuns)
  const getPreviewUrl = (file: SharedFile) => {
    const token = getStoredAuthToken();
    return `/api/files/${file.id}/view${token ? `?token=${encodeURIComponent(token)}` : ''}`;
  };
  const hasItems = folders.length > 0 || files.length > 0;
  return (
    <div
      className="files-hub-container"
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* Input oculto para seleção de arquivos */}
      <input
        type="file"
        ref={fileInputRef}
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files) void handleUploadFiles(e.target.files);
        }}
      />
      {/* Header Superior */}
      <header className="files-header">
        <div className="files-title-group">
          <h1>
            <HardDrive size={24} style={{ color: 'var(--blue, #2563eb)' }} />
            Arquivos da Gestão
          </h1>
          <p>
            {currentFolder
              ? `Pasta atual: ${currentFolder.name}`
              : 'Repositório de documentos, procedimentos e planilhas com controle de acesso.'}
          </p>
        </div>
        <div className="files-actions-bar">
          <div className="files-search-box">
            <Search size={16} className="files-search-icon" />
            <input
              type="text"
              placeholder="Buscar arquivos, pastas ou notas..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="files-search-input"
            />
            {searchQuery && (
              <button
                type="button"
                className="btn-icon-subtle"
                style={{ position: 'absolute', right: 6 }}
                onClick={() => setSearchQuery('')}
              >
                <X size={14} />
              </button>
            )}
          </div>
          <div className="files-view-toggle">
            <button
              type="button"
              className={`files-view-btn ${viewMode === 'grid' ? 'active' : ''}`}
              onClick={() => setViewMode('grid')}
              title="Visualização em Grade"
            >
              <LayoutGrid size={16} />
            </button>
            <button
              type="button"
              className={`files-view-btn ${viewMode === 'list' ? 'active' : ''}`}
              onClick={() => setViewMode('list')}
              title="Visualização em Lista"
            >
              <List size={16} />
            </button>
          </div>
          {canCreateFolderHere && (
            <button
              type="button"
              className="btn-file-action btn-file-secondary"
              onClick={() => {
                setNewFolderName('');
                setNewFolderNote('');
                setNewFolderIsQuarantine(isInsideQuarantineFolder);
                setIsNewFolderModalOpen(true);
              }}
            >
              <FolderPlus size={16} />
              Nova Pasta
            </button>
          )}
          {canUploadHere && (
            <button
              type="button"
              className={`btn-file-action ${isInsideQuarantineFolder ? 'btn-file-quarantine' : 'btn-file-primary'}`}
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadCloud size={16} />
              {isInsideQuarantineFolder ? 'Enviar para Quarentena' : 'Enviar Arquivos'}
            </button>
          )}
        </div>
      </header>
      {/* Breadcrumbs de Navegação */}
      <nav className="files-breadcrumbs-bar" aria-label="Navegação em pastas">
        {currentFolderId && (
          <button
            type="button"
            className="crumb-btn"
            onClick={() => {
              const prev = breadcrumbs[breadcrumbs.length - 2];
              setCurrentFolderId(prev?.id ?? null);
            }}
            title="Voltar um nível"
          >
            <ArrowLeft size={14} />
          </button>
        )}
        {breadcrumbs.map((crumb, idx) => {
          const isLast = idx === breadcrumbs.length - 1;
          return (
            <React.Fragment key={crumb.id || 'root'}>
              {idx > 0 && <ChevronRight size={14} className="crumb-separator" />}
              <button
                type="button"
                className={`crumb-btn ${isLast ? 'active' : ''}`}
                onClick={() => {
                  if (!isLast) setCurrentFolderId(crumb.id);
                }}
              >
                {idx === 0 ? <Folder size={15} /> : null}
                {crumb.name}
              </button>
            </React.Fragment>
          );
        })}
        {currentFolder && canShareFolder(currentFolder) && (
          <button
            type="button"
            className="btn-file-action btn-file-secondary"
            style={{ marginLeft: 'auto', padding: '0.35rem 0.7rem', fontSize: '0.78rem' }}
            title="Compartilhar pasta"
            onClick={() => openShareFolderModal(currentFolder)}
          >
            <Share2 size={14} />
            <span>Compartilhar pasta</span>
          </button>
        )}
      </nav>
      {/* Banner de Pasta Exclusiva */}
      {isInsideProtectedFolder && (
        <div className="files-exclusive-folder-banner" role="note">
          <Lock size={16} className="files-exclusive-folder-banner-icon" />
          <span>
            Pasta exclusiva de Crachás: Novos crachás em PNG são gerados e salvos exclusivamente pela aba Crachás (restrita ao Admin). A visualização e o download estão liberados.
          </span>
        </div>
      )}
      {/* Banner de Pasta de Quarentena */}
      {isInsideQuarantineFolder && (
        <div className="files-quarantine-banner" role="note">
          <ShieldAlert size={18} className="files-quarantine-banner-icon" />
          <div className="files-quarantine-banner-content">
            <strong>Pasta de Quarentena (Isolamento Não Executável)</strong>
            <span>
              {isAdmin
                ? 'Arquivos enviados aqui (.bat, .ps1, .exe, .vbs, etc.) são gravados em diretório isolado com envelope binário inerte e verificação SHA-256 — impossíveis de executar no servidor. Scripts podem ser inspecionados em modo texto puro; downloads exigem confirmação de risco.'
                : 'Modo somente leitura: você pode visualizar metadados (SHA-256, extensão) e inspecionar scripts em texto puro seguro. Envio, criação de subpastas, edição, exclusão, download e compartilhamento são restritos ao Administrador.'}
            </span>
          </div>
        </div>
      )}
      {/* Banner de Upload em Andamento */}
      {uploading && (
        <div className="files-upload-banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <Loader2 size={18} className="spin-animate" />
            <span>
              Enviando arquivo {uploadProgress.current} de {uploadProgress.total}...
            </span>
          </div>
        </div>
      )}
      {/* Área Principal com Dropzone */}
      <div className={`files-dropzone ${isDragging && canUploadHere ? 'is-dragging' : ''} ${isInsideQuarantineFolder ? 'is-quarantine' : ''}`}>
        {isDragging && canUploadHere && (
          <div className={`files-drag-overlay ${isInsideQuarantineFolder ? 'is-quarantine' : ''}`}>
            {isInsideQuarantineFolder ? <ShieldAlert size={48} /> : <UploadCloud size={48} />}
            <span>
              {isInsideQuarantineFolder
                ? 'Solte os arquivos aqui para isolar na Pasta de Quarentena'
                : 'Solte os arquivos aqui para enviar para esta pasta'}
            </span>
          </div>
        )}
        {loading ? (
          <div style={{ padding: '3.5rem', textAlign: 'center', color: 'var(--muted, #64748b)' }}>
            <Loader2 size={32} className="spin-animate" style={{ margin: '0 auto 10px auto' }} />
            <p>Carregando arquivos...</p>
          </div>
        ) : !hasItems ? (
          <div className="files-empty-state">
            {isInsideQuarantineFolder ? (
              <ShieldAlert size={48} className="files-empty-icon is-quarantine" />
            ) : (
              <FolderOpen size={48} className="files-empty-icon" />
            )}
            <h3>{searchQuery ? 'Nenhum resultado encontrado' : 'Esta pasta está vazia'}</h3>
            <p>
              {searchQuery
                ? `Nenhum arquivo ou pasta corresponde ao termo "${searchQuery}".`
                : isInsideProtectedFolder
                  ? 'Nenhum crachá salvo ainda. Gere e salve novos crachás em PNG pela aba Crachás.'
                  : isInsideQuarantineFolder && !isAdmin
                    ? 'Nenhum arquivo em quarentena nesta pasta. Apenas o Administrador pode enviar arquivos aqui.'
                    : isInsideQuarantineFolder
                      ? 'Arraste ou envie arquivos potencialmente perigosos (.bat, .ps1, .exe, etc.) para mantê-los isolados e não executáveis.'
                      : 'Crie uma nova pasta ou arraste e solte arquivos aqui para começar.'}
            </p>
            {!searchQuery && canUploadHere && (
              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  className={`btn-file-action ${isInsideQuarantineFolder ? 'btn-file-quarantine' : 'btn-file-primary'}`}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <UploadCloud size={15} />
                  {isInsideQuarantineFolder ? 'Enviar para Quarentena' : 'Enviar Primeiro Arquivo'}
                </button>
              </div>
            )}
          </div>
        ) : viewMode === 'grid' ? (
          /* MODO EM GRADE (CARDS) */
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            {/* Seção de Pastas */}
            {folders.length > 0 && (
              <section className="files-section">
                <span className="files-section-title">
                  <Folder size={14} /> Pastas ({folders.length})
                </span>
                <div className="files-grid">
                  {folders.map((folder) => {
                    const hasNote = Boolean(folder.note?.trim());
                    const protectedFolder = isProtectedFolder(folder);
                    const quarantineFolder = isQuarantineFolder(folder);
                    const canModifyFolder = Boolean(folder.canEdit && !protectedFolder);
                    return (
                      <div
                        key={folder.id}
                        className={`folder-card ${hasNote ? 'has-note' : ''} ${protectedFolder ? 'is-protected' : ''} ${quarantineFolder ? 'is-quarantine' : ''}`}
                        onClick={() => setCurrentFolderId(folder.id)}
                        title={`Abrir pasta ${folder.name}`}
                      >
                        {hasNote && (
                          <button
                            type="button"
                            className={`item-note-badge item-note-badge--corner ${canModifyFolder ? 'is-editable' : ''}`}
                            aria-label={`Ver nota da pasta ${folder.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (canModifyFolder) {
                                handleStartEditNote({
                                  id: folder.id,
                                  type: 'folder',
                                  name: folder.name,
                                  note: folder.note,
                                });
                              }
                            }}
                            onMouseEnter={(e) => handleShowNoteTooltip(e, folder, 'grid')}
                            onMouseLeave={handleHideNoteTooltip}
                            onFocus={(e) => handleShowNoteTooltip(e, folder, 'grid')}
                            onBlur={handleHideNoteTooltip}
                          >
                            <Info size={14} />
                          </button>
                        )}
                        <div className="folder-card-main">
                          {quarantineFolder ? (
                            <ShieldAlert className="folder-card-icon is-quarantine" size={26} />
                          ) : (
                            <Folder className="folder-card-icon" size={26} />
                          )}
                          <div className="folder-card-info">
                            <span className="folder-card-name">{folder.name}</span>
                            <span className="folder-card-sub">
                              {folder.authorName} ({ROLE_LABELS[folder.authorRole] || folder.authorRole})
                            </span>
                            {protectedFolder && (
                              <span className="folder-exclusive-badge">
                                <Lock size={11} />
                                Pasta exclusiva
                              </span>
                            )}
                            {quarantineFolder && (
                              <span className="folder-quarantine-badge">
                                <ShieldAlert size={11} />
                                Quarentena
                              </span>
                            )}
                          </div>
                        </div>
                        <div
                          className="folder-card-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {canShareFolder(folder) && (
                            <button
                              type="button"
                              className="btn-icon-subtle"
                              title="Compartilhar pasta"
                              onClick={() => openShareFolderModal(folder)}
                            >
                              <Share2 size={14} />
                            </button>
                          )}
                          {canModifyFolder && (
                            <>
                              <button
                                type="button"
                                className={`btn-icon-subtle ${hasNote ? 'has-note' : ''}`}
                                title={hasNote ? 'Editar Nota' : 'Adicionar Nota'}
                                onClick={() =>
                                  handleStartEditNote({
                                    id: folder.id,
                                    type: 'folder',
                                    name: folder.name,
                                    note: folder.note,
                                  })
                                }
                              >
                                <StickyNote size={14} />
                              </button>
                              <button
                                type="button"
                                className="btn-icon-subtle"
                                title="Renomear Pasta"
                                onClick={() =>
                                  handleStartRename({
                                    id: folder.id,
                                    type: 'folder',
                                    name: folder.name,
                                  })
                                }
                              >
                                <Edit2 size={14} />
                              </button>
                              <button
                                type="button"
                                className="btn-icon-subtle btn-icon-danger"
                                title="Excluir Pasta"
                                onClick={() => void handleStartDeleteFolder(folder)}
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
            {/* Seção de Arquivos */}
            {files.length > 0 && (
              <section className="files-section">
                <span className="files-section-title">
                  <File size={14} /> Arquivos ({files.length})
                </span>
                <div className="files-grid">
                  {files.map((file) => {
                    const meta = getFileMeta(file.name, file.mimeType);
                    const hasNote = Boolean(file.note?.trim());
                    const isQuarantined = Boolean(file.isQuarantined);
                    const displayExt = getDisplayExtension(file);
                    const isDangerousExt = Boolean(
                      displayExt && DANGEROUS_FILE_EXTENSIONS.has(displayExt)
                    );
                    return (
                      <div
                        key={file.id}
                        className={`file-card ${hasNote ? 'has-note' : ''} ${isQuarantined ? 'is-quarantined' : ''}`}
                      >
                        {hasNote && (
                          <button
                            type="button"
                            className={`item-note-badge item-note-badge--corner ${file.canEdit ? 'is-editable' : ''}`}
                            aria-label={`Ver nota do arquivo ${file.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (file.canEdit) {
                                handleStartEditNote({
                                  id: file.id,
                                  type: 'file',
                                  name: file.name,
                                  note: file.note,
                                });
                              }
                            }}
                            onMouseEnter={(e) => handleShowNoteTooltip(e, file, 'grid')}
                            onMouseLeave={handleHideNoteTooltip}
                            onFocus={(e) => handleShowNoteTooltip(e, file, 'grid')}
                            onBlur={handleHideNoteTooltip}
                          >
                            <Info size={14} />
                          </button>
                        )}
                        <div className="file-card-header">
                          <div
                            className={`file-card-type-badge ${isQuarantined ? 'is-quarantined' : ''}`}
                            style={isQuarantined ? undefined : { background: meta.bg, color: meta.color }}
                          >
                            {isQuarantined ? <ShieldAlert size={22} /> : meta.icon}
                          </div>
                          <div className="file-card-details">
                            <span className="file-card-name" title={file.name}>
                              {file.name}
                            </span>
                            <span className="file-card-meta">
                              {formatBytes(file.sizeBytes)} •{' '}
                              {isQuarantined ? 'Isolado' : meta.typeLabel}
                            </span>
                            {isQuarantined && (
                              <div className="file-quarantine-badges-row">
                                <span className="folder-quarantine-badge">
                                  <ShieldAlert size={10} />
                                  Quarentena
                                </span>
                                {displayExt && (
                                  <span
                                    className={`file-ext-badge ${isDangerousExt ? 'is-dangerous' : ''}`}
                                  >
                                    {displayExt.toUpperCase()}
                                  </span>
                                )}
                              </div>
                            )}
                            {isQuarantined && file.sha256 && (
                              <span className="file-sha256-chip" title={`SHA-256: ${file.sha256}`}>
                                SHA-256: {file.sha256.slice(0, 12)}…
                              </span>
                            )}
                            <span className="file-card-author">
                              Enviado por: {file.authorName}
                            </span>
                          </div>
                        </div>
                        <div className="file-card-footer">
                          <span style={{ fontSize: '0.72rem', color: 'var(--muted, #64748b)' }}>
                            {formatDateTime(file.createdAt)}
                          </span>
                          <div className="file-card-actions">
                            {isQuarantined ? (
                              <button
                                type="button"
                                className="btn-icon-subtle"
                                title={
                                  file.canInspectText
                                    ? 'Inspecionar texto com segurança'
                                    : 'Ver detalhes e SHA-256'
                                }
                                onClick={() => setInspectingQuarantineFile(file)}
                              >
                                <Eye size={15} />
                              </button>
                            ) : (
                              meta.previewable && (
                                <button
                                  type="button"
                                  className="btn-icon-subtle"
                                  title="Pré-visualizar"
                                  onClick={() => setPreviewFile(file)}
                                >
                                  <Eye size={15} />
                                </button>
                              )
                            )}
                            {canDownloadFile(file) && (
                              <button
                                type="button"
                                className="btn-icon-subtle"
                                title={
                                  isQuarantined
                                    ? 'Baixar arquivo em quarentena (requer confirmação)'
                                    : 'Baixar Arquivo'
                                }
                                onClick={() => handleDownloadFile(file)}
                              >
                                <Download size={15} />
                              </button>
                            )}
                            {file.canEdit && (
                              <button
                                type="button"
                                className={`btn-icon-subtle ${file.note?.trim() ? 'has-note' : ''}`}
                                title={file.note?.trim() ? 'Editar Nota' : 'Adicionar Nota'}
                                onClick={() =>
                                  handleStartEditNote({
                                    id: file.id,
                                    type: 'file',
                                    name: file.name,
                                    note: file.note,
                                  })
                                }
                              >
                                <StickyNote size={15} />
                              </button>
                            )}
                            {canShareFile(file) && (
                              <button
                                type="button"
                                className="btn-icon-subtle"
                                title="Compartilhar Arquivo"
                                onClick={() => openShareFileModal(file)}
                              >
                                <Share2 size={15} />
                              </button>
                            )}
                            {file.canEdit && (
                              <>
                                <button
                                  type="button"
                                  className="btn-icon-subtle"
                                  title="Renomear Arquivo"
                                  onClick={() =>
                                    handleStartRename({
                                      id: file.id,
                                      type: 'file',
                                      name: file.name,
                                    })
                                  }
                                >
                                  <Edit2 size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="btn-icon-subtle btn-icon-danger"
                                  title="Excluir Arquivo"
                                  onClick={() => setDeletingFile(file)}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        ) : (
          /* MODO EM LISTA (TABELA) */
          <div className="files-table-wrap">
            <table className="files-table">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Tipo</th>
                  <th>Tamanho</th>
                  <th>Enviado por</th>
                  <th>Data de Envio</th>
                  <th style={{ textAlign: 'right' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {folders.map((folder) => {
                  const hasNote = Boolean(folder.note?.trim());
                  const protectedFolder = isProtectedFolder(folder);
                  const quarantineFolder = isQuarantineFolder(folder);
                  const canModifyFolder = Boolean(folder.canEdit && !protectedFolder);
                  return (
                    <tr
                      key={folder.id}
                      className={`clickable-row ${quarantineFolder ? 'is-quarantine-row' : ''}`}
                      onClick={() => setCurrentFolderId(folder.id)}
                    >
                      <td>
                        <div className="table-item-name">
                          {hasNote && (
                            <button
                              type="button"
                              className={`item-note-badge item-note-badge--list ${canModifyFolder ? 'is-editable' : ''}`}
                              aria-label={`Ver nota da pasta ${folder.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (canModifyFolder) {
                                  handleStartEditNote({
                                    id: folder.id,
                                    type: 'folder',
                                    name: folder.name,
                                    note: folder.note,
                                  });
                                }
                              }}
                              onMouseEnter={(e) => handleShowNoteTooltip(e, folder, 'list')}
                              onMouseLeave={handleHideNoteTooltip}
                              onFocus={(e) => handleShowNoteTooltip(e, folder, 'list')}
                              onBlur={handleHideNoteTooltip}
                            >
                              <Info size={14} />
                            </button>
                          )}
                          {quarantineFolder ? (
                            <ShieldAlert size={18} style={{ color: '#dc2626' }} />
                          ) : (
                            <Folder size={18} style={{ color: '#f59e0b' }} />
                          )}
                          <span>{folder.name}</span>
                          {protectedFolder && (
                            <span className="folder-exclusive-badge">
                              <Lock size={11} />
                              Pasta exclusiva
                            </span>
                          )}
                          {quarantineFolder && (
                            <span className="folder-quarantine-badge">
                              <ShieldAlert size={11} />
                              Quarentena
                            </span>
                          )}
                        </div>
                      </td>
                      <td>{quarantineFolder ? 'Quarentena' : 'Pasta'}</td>
                      <td>—</td>
                      <td>{folder.authorName}</td>
                      <td>{formatDateTime(folder.createdAt)}</td>
                      <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        {(canShareFolder(folder) || canModifyFolder) && (
                          <div style={{ display: 'inline-flex', gap: '0.2rem' }}>
                            {canShareFolder(folder) && (
                              <button
                                type="button"
                                className="btn-icon-subtle"
                                title="Compartilhar pasta"
                                onClick={() => openShareFolderModal(folder)}
                              >
                                <Share2 size={14} />
                              </button>
                            )}
                            {canModifyFolder && (
                              <>
                                <button
                                  type="button"
                                  className={`btn-icon-subtle ${hasNote ? 'has-note' : ''}`}
                                  title={hasNote ? 'Editar Nota' : 'Adicionar Nota'}
                                  onClick={() =>
                                    handleStartEditNote({
                                      id: folder.id,
                                      type: 'folder',
                                      name: folder.name,
                                      note: folder.note,
                                    })
                                  }
                                >
                                  <StickyNote size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="btn-icon-subtle"
                                  title="Renomear"
                                  onClick={() =>
                                    handleStartRename({
                                      id: folder.id,
                                      type: 'folder',
                                      name: folder.name,
                                    })
                                  }
                                >
                                  <Edit2 size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="btn-icon-subtle btn-icon-danger"
                                  title="Excluir"
                                  onClick={() => void handleStartDeleteFolder(folder)}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {files.map((file) => {
                  const meta = getFileMeta(file.name, file.mimeType);
                  const hasNote = Boolean(file.note?.trim());
                  const isQuarantined = Boolean(file.isQuarantined);
                  const displayExt = getDisplayExtension(file);
                  const isDangerousExt = Boolean(
                    displayExt && DANGEROUS_FILE_EXTENSIONS.has(displayExt)
                  );
                  return (
                    <tr key={file.id} className={isQuarantined ? 'is-quarantine-row' : undefined}>
                      <td>
                        <div className="table-item-name">
                          {hasNote && (
                            <button
                              type="button"
                              className={`item-note-badge item-note-badge--list ${file.canEdit ? 'is-editable' : ''}`}
                              aria-label={`Ver nota do arquivo ${file.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (file.canEdit) {
                                  handleStartEditNote({
                                    id: file.id,
                                    type: 'file',
                                    name: file.name,
                                    note: file.note,
                                  });
                                }
                              }}
                              onMouseEnter={(e) => handleShowNoteTooltip(e, file, 'list')}
                              onMouseLeave={handleHideNoteTooltip}
                              onFocus={(e) => handleShowNoteTooltip(e, file, 'list')}
                              onBlur={handleHideNoteTooltip}
                            >
                              <Info size={14} />
                            </button>
                          )}
                          <span style={{ color: isQuarantined ? '#dc2626' : meta.color }}>
                            {isQuarantined ? <ShieldAlert size={18} /> : meta.icon}
                          </span>
                          <span title={file.name}>{file.name}</span>
                          {isQuarantined && (
                            <span className="folder-quarantine-badge">
                              <ShieldAlert size={10} />
                              Quarentena
                            </span>
                          )}
                          {isQuarantined && displayExt && (
                            <span
                              className={`file-ext-badge ${isDangerousExt ? 'is-dangerous' : ''}`}
                            >
                              {displayExt.toUpperCase()}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>{isQuarantined ? 'Isolado' : meta.typeLabel}</td>
                      <td>{formatBytes(file.sizeBytes)}</td>
                      <td>{file.authorName}</td>
                      <td>{formatDateTime(file.createdAt)}</td>
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: '0.2rem' }}>
                          {isQuarantined ? (
                            <button
                              type="button"
                              className="btn-icon-subtle"
                              title={
                                file.canInspectText
                                  ? 'Inspecionar texto com segurança'
                                  : 'Ver detalhes e SHA-256'
                              }
                              onClick={() => setInspectingQuarantineFile(file)}
                            >
                              <Eye size={15} />
                            </button>
                          ) : (
                            meta.previewable && (
                              <button
                                type="button"
                                className="btn-icon-subtle"
                                title="Visualizar"
                                onClick={() => setPreviewFile(file)}
                              >
                                <Eye size={15} />
                              </button>
                            )
                          )}
                          {canDownloadFile(file) && (
                            <button
                              type="button"
                              className="btn-icon-subtle"
                              title={
                                isQuarantined
                                  ? 'Baixar arquivo em quarentena (requer confirmação)'
                                  : 'Baixar'
                              }
                              onClick={() => handleDownloadFile(file)}
                            >
                              <Download size={15} />
                            </button>
                          )}
                          {file.canEdit && (
                            <button
                              type="button"
                              className={`btn-icon-subtle ${hasNote ? 'has-note' : ''}`}
                              title={hasNote ? 'Editar Nota' : 'Adicionar Nota'}
                              onClick={() =>
                                handleStartEditNote({
                                  id: file.id,
                                  type: 'file',
                                  name: file.name,
                                  note: file.note,
                                })
                              }
                            >
                              <StickyNote size={15} />
                            </button>
                          )}
                          {canShareFile(file) && (
                            <button
                              type="button"
                              className="btn-icon-subtle"
                              title="Compartilhar"
                              onClick={() => openShareFileModal(file)}
                            >
                              <Share2 size={15} />
                            </button>
                          )}
                          {file.canEdit && (
                            <>
                              <button
                                type="button"
                                className="btn-icon-subtle"
                                title="Renomear"
                                onClick={() =>
                                  handleStartRename({
                                    id: file.id,
                                    type: 'file',
                                    name: file.name,
                                  })
                                }
                              >
                                <Edit2 size={15} />
                              </button>
                              <button
                                type="button"
                                className="btn-icon-subtle btn-icon-danger"
                                title="Excluir"
                                onClick={() => setDeletingFile(file)}
                              >
                                <Trash2 size={15} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
{/* MODAL: NOVA PASTA */}
      {isNewFolderModalOpen && (
        <div className="preview-modal-backdrop" role="dialog" aria-modal="true" onClick={() => void requestCloseNewFolder()}>
          <div
            className="preview-modal-container"
            tabIndex={-1}
            style={{ maxWidth: 460 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="preview-modal-header">
              <span className="preview-modal-title">
                <FolderPlus size={18} style={{ color: 'var(--blue, #2563eb)' }} />
                Criar Nova Pasta
              </span>
              <button
                type="button"
                className="btn-icon-subtle"
                onClick={() => setIsNewFolderModalOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleConfirmCreateFolder} style={{ padding: '1.25rem' }}>
              <label
                style={{
                  display: 'block',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  marginBottom: '0.5rem',
                  color: 'var(--ink, #0f172a)',
                }}
              >
                Nome da Pasta
              </label>
              <input
                type="text"
                autoFocus
                placeholder="Ex: Treinamentos, Procedimentos..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.65rem 0.85rem',
                  borderRadius: '6px',
                  border: '1px solid var(--line, #cbd5e1)',
                  fontSize: '0.9rem',
                  boxSizing: 'border-box',
                  outline: 'none',
                  marginBottom: '1rem',
                }}
              />
              <label
                style={{
                  display: 'block',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  marginBottom: '0.5rem',
                  color: 'var(--ink, #0f172a)',
                }}
              >
                Nota / Observação (opcional)
              </label>
              <textarea
                className="files-textarea"
                rows={3}
                maxLength={500}
                placeholder="Adicione uma observação ou contexto sobre esta pasta..."
                value={newFolderNote}
                onChange={(e) => setNewFolderNote(e.target.value)}
              />
              <div className="files-char-counter" style={{ marginBottom: '1rem' }}>
                {newFolderNote.length}/500
              </div>
              {isAdmin && (
                <label
                  className={`files-quarantine-toggle-card ${newFolderIsQuarantine || isInsideQuarantineFolder ? 'is-active' : ''} ${isInsideQuarantineFolder ? 'is-locked' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={isInsideQuarantineFolder ? true : newFolderIsQuarantine}
                    disabled={isInsideQuarantineFolder}
                    onChange={(e) => setNewFolderIsQuarantine(e.target.checked)}
                  />
                  <div className="files-quarantine-toggle-info">
                    <span className="files-quarantine-toggle-title">
                      <ShieldAlert size={15} />
                      Pasta de Quarentena (não executável)
                    </span>
                    <span className="files-quarantine-toggle-desc">
                      {isInsideQuarantineFolder
                        ? 'Ativado automaticamente: subpastas dentro de uma pasta de quarentena herdam o isolamento.'
                        : 'Permite guardar arquivos perigosos (.bat, .ps1, .exe, .vbs, etc.) em repositório isolado e inerte no servidor. Gerentes e Supervisores terão acesso somente leitura.'}
                    </span>
                  </div>
                </label>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn-file-action btn-file-secondary"
                  onClick={() => setIsNewFolderModalOpen(false)}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!newFolderName.trim()}
                  className={`btn-file-action ${newFolderIsQuarantine || isInsideQuarantineFolder ? 'btn-file-quarantine' : 'btn-file-primary'}`}
                >
                  {newFolderIsQuarantine || isInsideQuarantineFolder
                    ? 'Criar Pasta de Quarentena'
                    : 'Criar Pasta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
{/* MODAL: RENOMEAR ITEM */}
      {renamingItem && (
        <div className="preview-modal-backdrop" role="dialog" aria-modal="true" onClick={() => void requestCloseRename()}>
          <div
            className="preview-modal-container"
            tabIndex={-1}
            style={{ maxWidth: 460 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="preview-modal-header">
              <span className="preview-modal-title">
                <Edit2 size={18} style={{ color: 'var(--blue, #2563eb)' }} />
                Renomear {renamingItem.type === 'folder' ? 'Pasta' : 'Arquivo'}
              </span>
              <button
                type="button"
                className="btn-icon-subtle"
                onClick={() => setRenamingItem(null)}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleConfirmRename} style={{ padding: '1.25rem' }}>
              <label
                style={{
                  display: 'block',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  marginBottom: '0.5rem',
                  color: 'var(--ink, #0f172a)',
                }}
              >
                Novo Nome
              </label>
              <input
                type="text"
                autoFocus
                value={renameInputValue}
                onChange={(e) => setRenameInputValue(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.65rem 0.85rem',
                  borderRadius: '6px',
                  border: '1px solid var(--line, #cbd5e1)',
                  fontSize: '0.9rem',
                  boxSizing: 'border-box',
                  outline: 'none',
                  marginBottom: '1.25rem',
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn-file-action btn-file-secondary"
                  onClick={() => setRenamingItem(null)}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!renameInputValue.trim()}
                  className="btn-file-action btn-file-primary"
                >
                  Salvar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
{/* MODAL: CONFIRMAÇÃO DE EXCLUSÃO DE PASTA COM CASCATA */}
      {deletingFolder && (
        <div className="preview-modal-backdrop" onClick={() => setDeletingFolder(null)}>
          <div
            className="preview-modal-container"
            style={{ maxWidth: 480 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="preview-modal-header">
              <span className="preview-modal-title" style={{ color: '#ef4444' }}>
                <AlertTriangle size={18} />
                Excluir pasta "{deletingFolder.folder.name}"?
              </span>
              <button
                type="button"
                className="btn-icon-subtle"
                onClick={() => setDeletingFolder(null)}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: '1.25rem' }}>
              <p style={{ fontSize: '0.9rem', color: 'var(--ink, #0f172a)', margin: 0 }}>
                Esta ação excluirá permanentemente a pasta e todo o seu conteúdo.
              </p>
              {deletingFolder.stats &&
                (deletingFolder.stats.folderCount > 0 || deletingFolder.stats.fileCount > 0) && (
                  <div
                    style={{
                      background: '#fee2e2',
                      border: '1px solid #fecaca',
                      borderRadius: '6px',
                      padding: '0.75rem 1rem',
                      marginTop: '1rem',
                      fontSize: '0.85rem',
                      color: '#991b1b',
                    }}
                  >
                    <strong>Atenção:</strong> Serão excluídas{' '}
                    <strong>{deletingFolder.stats.folderCount} subpastas</strong> e{' '}
                    <strong>{deletingFolder.stats.fileCount} arquivos</strong> (total de{' '}
                    {formatBytes(deletingFolder.stats.totalBytes)}).
                  </div>
                )}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '0.5rem',
                  marginTop: '1.5rem',
                }}
              >
                <button
                  type="button"
                  className="btn-file-action btn-file-secondary"
                  onClick={() => setDeletingFolder(null)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn-file-action"
                  style={{ background: '#ef4444', color: '#ffffff' }}
                  onClick={handleConfirmDeleteFolder}
                >
                  Excluir Tudo
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
{/* MODAL: CONFIRMAÇÃO DE EXCLUSÃO DE ARQUIVO */}
      {deletingFile && (
        <div className="preview-modal-backdrop" onClick={() => setDeletingFile(null)}>
          <div
            className="preview-modal-container"
            style={{ maxWidth: 450 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="preview-modal-header">
              <span className="preview-modal-title" style={{ color: '#ef4444' }}>
                <Trash2 size={18} />
                Excluir arquivo?
              </span>
              <button
                type="button"
                className="btn-icon-subtle"
                onClick={() => setDeletingFile(null)}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: '1.25rem' }}>
              <p style={{ fontSize: '0.9rem', color: 'var(--ink, #0f172a)', margin: 0 }}>
                Tem certeza de que deseja excluir o arquivo <strong>"{deletingFile.name}"</strong>?
              </p>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '0.5rem',
                  marginTop: '1.5rem',
                }}
              >
                <button
                  type="button"
                  className="btn-file-action btn-file-secondary"
                  onClick={() => setDeletingFile(null)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn-file-action"
                  style={{ background: '#ef4444', color: '#ffffff' }}
                  onClick={handleConfirmDeleteFile}
                >
                  Excluir Arquivo
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
{/* MODAL: PRÉ-VISUALIZAÇÃO DE ARQUIVO (PDF  IMAGEM) */}
      {previewFile && (
        <div className="preview-modal-backdrop" onClick={() => setPreviewFile(null)}>
          <div className="preview-modal-container" onClick={(e) => e.stopPropagation()}>
            <div className="preview-modal-header">
              <span className="preview-modal-title">
                <Eye size={18} style={{ color: 'var(--blue, #2563eb)' }} />
                {previewFile.name}
              </span>
              <div className="preview-modal-actions">
                {previewFile.canEdit && (
                  <button
                    type="button"
                    className="btn-file-action btn-file-secondary"
                    onClick={() => {
                      const target = previewFile;
                      setPreviewFile(null);
                      openShareFileModal(target);
                    }}
                  >
                    <Share2 size={15} />
                    Compartilhar
                  </button>
                )}
                <button
                  type="button"
                  className="btn-file-action btn-file-primary"
                  onClick={() => handleDownloadFile(previewFile)}
                >
                  <Download size={15} />
                  Baixar
                </button>
                <button
                  type="button"
                  className="btn-icon-subtle"
                  onClick={() => setPreviewFile(null)}
                >
                  <X size={20} />
                </button>
              </div>
            </div>
            <div className="preview-modal-body">
              {previewFile.mimeType.includes('pdf') || previewFile.name.toLowerCase().endsWith('.pdf') ? (
                <iframe
                  src={getPreviewUrl(previewFile)}
                  title={previewFile.name}
                  className="preview-iframe"
                />
              ) : (
                <img
                  src={getPreviewUrl(previewFile)}
                  alt={previewFile.name}
                  className="preview-image"
                />
              )}
            </div>
          </div>
        </div>
      )}
      {/* MODAL: ADICIONAR / EDITAR NOTA */}
      {editingNoteItem && (
        <div
          className="preview-modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => void requestCloseNote()}
        >
          <div
            className="preview-modal-container"
            tabIndex={-1}
            style={{ maxWidth: 480 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="preview-modal-header">
              <span className="preview-modal-title">
                <StickyNote size={18} style={{ color: 'var(--blue, #2563eb)' }} />
                {editingNoteItem.note.trim() ? 'Editar Nota' : 'Adicionar Nota'}
              </span>
              <button
                type="button"
                className="btn-icon-subtle"
                disabled={savingNote}
                onClick={() => void requestCloseNote()}
              >
                <X size={18} />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveNote(noteInputValue);
              }}
              style={{ padding: '1.25rem' }}
            >
              <p
                style={{
                  fontSize: '0.84rem',
                  color: 'var(--muted, #64748b)',
                  margin: '0 0 0.75rem 0',
                }}
              >
                {editingNoteItem.type === 'folder' ? 'Pasta' : 'Arquivo'}:{' '}
                <strong style={{ color: 'var(--ink, #0f172a)' }}>{editingNoteItem.name}</strong>
              </p>
              <label
                style={{
                  display: 'block',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  marginBottom: '0.5rem',
                  color: 'var(--ink, #0f172a)',
                }}
              >
                Nota / Observação
              </label>
              <textarea
                className="files-textarea"
                autoFocus
                rows={4}
                maxLength={500}
                placeholder="Digite uma nota para este item..."
                value={noteInputValue}
                onChange={(e) => setNoteInputValue(e.target.value)}
                disabled={savingNote}
              />
              <div className="files-char-counter" style={{ marginBottom: '1.25rem' }}>
                {noteInputValue.length}/500
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.5rem',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  {Boolean(editingNoteItem.note.trim()) && (
                    <button
                      type="button"
                      className="btn-file-action btn-file-secondary"
                      style={{ color: 'var(--red, #ef4444)', borderColor: 'var(--red, #ef4444)' }}
                      disabled={savingNote}
                      onClick={() => void handleSaveNote('')}
                    >
                      Remover Nota
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn-file-action btn-file-secondary"
                    disabled={savingNote}
                    onClick={() => void requestCloseNote()}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingNote}
                    className="btn-file-action btn-file-primary"
                  >
                    {savingNote ? 'Salvando...' : 'Salvar Nota'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* TOOLTIP FLUTUANTE DE NOTA */}
      {activeNoteTooltip && (
        <div
          role="tooltip"
          className={`files-note-tooltip ${activeNoteTooltip.openAbove ? 'is-above' : ''}`}
          style={{
            top: activeNoteTooltip.top,
            left: activeNoteTooltip.left,
          }}
        >
          <div className="files-note-tooltip-header">
            <Info size={13} />
            <span>Nota: {activeNoteTooltip.name}</span>
          </div>
          <div className="files-note-tooltip-text">{activeNoteTooltip.note}</div>
        </div>
      )}

      {/* MODAL: INSPEÇÃO SEGURA / DETALHES DE ARQUIVO EM QUARENTENA */}
      {inspectingQuarantineFile && (
        <div
          className="preview-modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setInspectingQuarantineFile(null)}
        >
          <div
            className="preview-modal-container quarantine-inspect-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="preview-modal-header quarantine-modal-header">
              <span className="preview-modal-title">
                <ShieldAlert size={19} style={{ color: '#dc2626', flexShrink: 0 }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {inspectingQuarantineFile.name}
                </span>
                <span className="folder-quarantine-badge">Somente Leitura</span>
              </span>
              <div className="preview-modal-actions">
                {canShareFile(inspectingQuarantineFile) && (
                  <button
                    type="button"
                    className="btn-file-action btn-file-secondary"
                    onClick={() => {
                      const target = inspectingQuarantineFile;
                      setInspectingQuarantineFile(null);
                      openShareFileModal(target);
                    }}
                  >
                    <Share2 size={15} />
                    Compartilhar
                  </button>
                )}
                {canDownloadFile(inspectingQuarantineFile) && (
                  <button
                    type="button"
                    className="btn-file-action btn-file-quarantine"
                    onClick={() => handleDownloadFile(inspectingQuarantineFile)}
                  >
                    <Download size={15} />
                    Baixar (risco)
                  </button>
                )}
                <button
                  type="button"
                  className="btn-icon-subtle"
                  onClick={() => setInspectingQuarantineFile(null)}
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="quarantine-meta-bar">
              <div className="quarantine-meta-items">
                <span>
                  Extensão original:{' '}
                  <strong>
                    {(getDisplayExtension(inspectingQuarantineFile) || 'N/A').toUpperCase()}
                  </strong>
                </span>
                <span>
                  Tamanho: <strong>{formatBytes(inspectingQuarantineFile.sizeBytes)}</strong>
                </span>
                <span>
                  Enviado por: <strong>{inspectingQuarantineFile.authorName}</strong> em{' '}
                  {formatDateTime(inspectingQuarantineFile.createdAt)}
                </span>
              </div>
              {inspectingQuarantineFile.sha256 && (
                <div className="quarantine-sha256-bar">
                  <span className="quarantine-sha256-label">SHA-256:</span>
                  <code className="quarantine-sha256-code">
                    {inspectingQuarantineFile.sha256}
                  </code>
                  <button
                    type="button"
                    className="btn-file-action btn-file-secondary"
                    style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }}
                    onClick={() => void handleCopySha256(inspectingQuarantineFile.sha256!)}
                  >
                    {copiedSha256 ? <Check size={13} /> : <Copy size={13} />}
                    {copiedSha256 ? 'Copiado!' : 'Copiar SHA-256'}
                  </button>
                </div>
              )}
            </div>

            <div className="quarantine-inspect-body">
              {inspectingQuarantineFile.canInspectText ? (
                quarantinePreviewLoading ? (
                  <div className="quarantine-inspect-state">
                    <Loader2 size={28} className="spin-animate" />
                    <span>Carregando inspeção segura em texto puro...</span>
                  </div>
                ) : quarantinePreviewError ? (
                  <div className="files-quarantine-banner" role="alert">
                    <AlertTriangle size={18} className="files-quarantine-banner-icon" />
                    <span>{quarantinePreviewError}</span>
                  </div>
                ) : (
                  <pre className="quarantine-code-pre">{quarantinePreviewText ?? ''}</pre>
                )
              ) : (
                <div className="quarantine-binary-notice">
                  <ShieldAlert size={36} style={{ color: '#dc2626' }} />
                  <h3>Visualização inline bloqueada por segurança</h3>
                  <p>
                    Este arquivo em quarentena é binário ou excede o limite de 512 KB para inspeção
                    de texto. Ele permanece isolado com envelope binário inerte no servidor e não
                    pode ser executado dentro do BENHERMES.
                  </p>
                  {!isAdmin && (
                    <p style={{ fontWeight: 600 }}>
                      Apenas o Administrador pode realizar o download controlado deste item.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CONFIRMAÇÃO DE RISCO PARA DOWNLOAD DE ARQUIVO EM QUARENTENA (ADMIN) */}
      {confirmDownloadFile && (
        <div
          className="preview-modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (!downloadingQuarantine) setConfirmDownloadFile(null);
          }}
        >
          <div
            className="preview-modal-container"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="preview-modal-header quarantine-modal-header">
              <span className="preview-modal-title" style={{ color: '#dc2626' }}>
                <ShieldAlert size={19} />
                Confirmar download de arquivo em quarentena
              </span>
              <button
                type="button"
                className="btn-icon-subtle"
                disabled={downloadingQuarantine}
                onClick={() => setConfirmDownloadFile(null)}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <p style={{ fontSize: '0.9rem', color: 'var(--ink, #0f172a)', margin: 0, lineHeight: 1.5 }}>
                O arquivo <strong>"{confirmDownloadFile.name}"</strong> está isolado na{' '}
                <strong>Quarentena</strong> e pode conter código executável ou malicioso. Ao
                confirmar, o arquivo será baixado mantendo sua extensão original (
                <strong>{(getDisplayExtension(confirmDownloadFile) || 'original').toUpperCase()}</strong>
                ) fora do isolamento do BENHERMES.
              </p>

              <div className="files-quarantine-banner">
                <AlertTriangle size={18} className="files-quarantine-banner-icon" />
                <div className="files-quarantine-banner-content">
                  <span>
                    Tamanho: <strong>{formatBytes(confirmDownloadFile.sizeBytes)}</strong>
                  </span>
                  {confirmDownloadFile.sha256 && (
                    <div className="quarantine-sha256-bar" style={{ marginTop: '0.35rem' }}>
                      <span className="quarantine-sha256-label">SHA-256:</span>
                      <code className="quarantine-sha256-code">{confirmDownloadFile.sha256}</code>
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.55rem', marginTop: '0.25rem' }}>
                <button
                  type="button"
                  className="btn-file-action btn-file-secondary"
                  disabled={downloadingQuarantine}
                  onClick={() => setConfirmDownloadFile(null)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn-file-action btn-file-quarantine"
                  disabled={downloadingQuarantine}
                  onClick={() => void handleConfirmQuarantineDownload()}
                >
                  {downloadingQuarantine ? (
                    <>
                      <Loader2 size={15} className="spin-animate" />
                      Baixando...
                    </>
                  ) : (
                    <>
                      <Download size={15} />
                      Entendo os riscos — Baixar arquivo
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: COMPARTILHAMENTO DE ARQUIVO OU PASTA */}
      <ShareLinkModal
        isOpen={Boolean(shareTarget)}
        resourceType={shareTarget?.resourceType || 'file'}
        resourceId={shareTarget?.resourceId || ''}
        resourceTitle={shareTarget?.resourceTitle || ''}
        resourcePreviewable={shareTarget?.resourcePreviewable ?? false}
        isQuarantine={Boolean(shareTarget?.isQuarantine)}
        onClose={() => setShareTarget(null)}
        onNotify={(msg, type) => onNotify(msg, type === 'info' ? '' : (type || ''))}
      />
    </div>
  );
};