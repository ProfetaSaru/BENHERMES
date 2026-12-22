import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Folder, Link2, Plus, StickyNote, X } from 'lucide-react';
import type { AuthUser } from '../../types/auth';
import {
  buildResourceLinkKey,
  RESOURCE_LINK_TYPE_LABELS,
  type OnOpenResourceOrigin,
  type PendingResourceLinkDraft,
  type ResourceLinkEntityType,
  type ResourceLinkSummary,
  type ResourceLinkType,
} from '../../types/resourceLinks';
import type { NotificationType } from '../../types/task';
import {
  createResourceLink,
  deleteResourceLink,
  ResourceLinkApiError,
} from '../../utils/resourceLinksApi';
import { ResourceLinkPickerModal } from './ResourceLinkPickerModal';
import { ResourceLinkPreviewModal } from './ResourceLinkPreviewModal';

export interface ResourceLinksSectionProps {
  entityType: ResourceLinkEntityType;
  entityId?: string | null;
  links?: ResourceLinkSummary[];
  draftLinks?: PendingResourceLinkDraft[];
  canAdd: boolean;
  currentUser: AuthUser;
  compact?: boolean;
  title?: string;
  emptyLabel?: string;
  onLinksChanged?: (links: ResourceLinkSummary[]) => void;
  onAddDraft?: (draft: PendingResourceLinkDraft) => void;
  onRemoveDraft?: (resourceType: ResourceLinkType, resourceId: string) => void;
  onOpenOrigin?: OnOpenResourceOrigin;
  onNotify?: (message: string, type?: NotificationType) => void;
}

function renderResourceIcon(resourceType: ResourceLinkType): React.ReactNode {
  if (resourceType === 'note') return <StickyNote size={13} />;
  if (resourceType === 'folder') return <Folder size={13} />;
  return <FileText size={13} />;
}

export const ResourceLinksSection: React.FC<ResourceLinksSectionProps> = ({
  entityType,
  entityId,
  links,
  draftLinks = [],
  canAdd,
  currentUser,
  compact = false,
  title = 'Referências vinculadas',
  emptyLabel = 'Nenhuma referência vinculada.',
  onLinksChanged,
  onAddDraft,
  onRemoveDraft,
  onOpenOrigin,
  onNotify,
}) => {
  const isLiveMode = Boolean(entityId);
  const [liveLinks, setLiveLinks] = useState<ResourceLinkSummary[]>(links ?? []);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [previewLink, setPreviewLink] = useState<ResourceLinkSummary | null>(null);
  const [removingLinkId, setRemovingLinkId] = useState<string | null>(null);

  useEffect(() => {
    if (links !== undefined) {
      setLiveLinks(links);
    }
  }, [links]);

  const existingKeys = useMemo(() => {
    const keys = new Set<string>();
    if (isLiveMode) {
      for (const item of liveLinks) {
        keys.add(buildResourceLinkKey(item.resourceType, item.resourceId));
      }
    } else {
      for (const item of draftLinks) {
        keys.add(buildResourceLinkKey(item.resourceType, item.resourceId));
      }
    }
    return keys;
  }, [isLiveMode, liveLinks, draftLinks]);

  const handleSelectResource = async (draft: PendingResourceLinkDraft) => {
    if (!isLiveMode || !entityId) {
      onAddDraft?.(draft);
      setIsPickerOpen(false);
      return;
    }

    try {
      const created = await createResourceLink({
        entityType,
        entityId,
        resourceType: draft.resourceType,
        resourceId: draft.resourceId,
      });

      const nextLinks = liveLinks.some((item) => item.id === created.id)
        ? liveLinks
        : [...liveLinks, created];
      setLiveLinks(nextLinks);
      onLinksChanged?.(nextLinks);
      onNotify?.('Referência vinculada com sucesso!', 'success');
      setIsPickerOpen(false);
    } catch (err) {
      if (
        err instanceof ResourceLinkApiError &&
        (err.status === 409 || err.code === 'already_linked')
      ) {
        if (
          err.existingLink &&
          !liveLinks.some((item) => item.id === err.existingLink?.id)
        ) {
          const nextLinks = [...liveLinks, err.existingLink];
          setLiveLinks(nextLinks);
          onLinksChanged?.(nextLinks);
        }
        onNotify?.('Esta referência já está vinculada.', 'info');
        setIsPickerOpen(false);
        return;
      }

      const msg =
        err instanceof Error ? err.message : 'Erro ao vincular referência.';
      onNotify?.(msg, 'error');
      throw err;
    }
  };

  const handleRemoveLiveLink = async (
    event: React.MouseEvent,
    link: ResourceLinkSummary
  ) => {
    event.stopPropagation();
    if (!link.canRemove || removingLinkId) return;

    setRemovingLinkId(link.id);
    try {
      await deleteResourceLink(link.id);
      const nextLinks = liveLinks.filter((item) => item.id !== link.id);
      setLiveLinks(nextLinks);
      onLinksChanged?.(nextLinks);
      if (previewLink?.id === link.id) {
        setPreviewLink(null);
      }
      onNotify?.('Vínculo removido.', 'info');
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Erro ao remover vínculo.',
        'error'
      );
    } finally {
      setRemovingLinkId(null);
    }
  };

  const handleOpenAdd = (event: React.MouseEvent) => {
    event.stopPropagation();
    setIsPickerOpen(true);
  };

  const handleOpenPreview = (
    event: React.MouseEvent,
    link: ResourceLinkSummary
  ) => {
    event.stopPropagation();
    setPreviewLink(link);
  };

  const handleRemoveDraftClick = (
    event: React.MouseEvent,
    draft: PendingResourceLinkDraft
  ) => {
    event.stopPropagation();
    onRemoveDraft?.(draft.resourceType, draft.resourceId);
  };

  const itemsCount = isLiveMode ? liveLinks.length : draftLinks.length;

  if (compact && itemsCount === 0 && !canAdd) {
    return null;
  }

  const renderChips = () => {
    if (isLiveMode) {
      return liveLinks.map((link) => (
        <span
          key={link.id}
          className={`rl-chip rl-chip-${link.resourceType} ${
            compact ? 'rl-chip-compact' : ''
          }`}
        >
          <button
            type="button"
            className="rl-chip-trigger"
            onClick={(e) => handleOpenPreview(e, link)}
            title={`${RESOURCE_LINK_TYPE_LABELS[link.resourceType]}: ${link.title}`}
          >
            <span className="rl-chip-icon">{renderResourceIcon(link.resourceType)}</span>
            <span className="rl-chip-label">{link.title}</span>
            <span className="rl-chip-type">
              {RESOURCE_LINK_TYPE_LABELS[link.resourceType]}
            </span>
          </button>

          {link.canRemove && (
            <button
              type="button"
              className="rl-chip-remove"
              aria-label={`Desvincular ${link.title}`}
              disabled={removingLinkId === link.id}
              onClick={(e) => void handleRemoveLiveLink(e, link)}
            >
              <X size={12} />
            </button>
          )}
        </span>
      ));
    }

    return draftLinks.map((draft) => {
      const key = buildResourceLinkKey(draft.resourceType, draft.resourceId);
      return (
        <span
          key={key}
          className={`rl-chip rl-chip-${draft.resourceType} ${
            compact ? 'rl-chip-compact' : ''
          }`}
        >
          <button
            type="button"
            className="rl-chip-trigger"
            disabled
            onClick={(e) => e.stopPropagation()}
            title={`${RESOURCE_LINK_TYPE_LABELS[draft.resourceType]}: ${draft.title}`}
          >
            <span className="rl-chip-icon">{renderResourceIcon(draft.resourceType)}</span>
            <span className="rl-chip-label">{draft.title}</span>
            <span className="rl-chip-type">
              {RESOURCE_LINK_TYPE_LABELS[draft.resourceType]}
            </span>
          </button>

          {onRemoveDraft && (
            <button
              type="button"
              className="rl-chip-remove"
              aria-label={`Remover ${draft.title}`}
              onClick={(e) => handleRemoveDraftClick(e, draft)}
            >
              <X size={12} />
            </button>
          )}
        </span>
      );
    });
  };

  return (
    <>
      {compact ? (
        <div className="rl-section-compact" onClick={(e) => e.stopPropagation()}>
          {renderChips()}
          {canAdd && (
            <button
              type="button"
              className="rl-add-btn rl-add-btn-compact"
              onClick={handleOpenAdd}
            >
              <Plus size={12} />
              Vincular
            </button>
          )}
        </div>
      ) : (
        <div className="rl-section" onClick={(e) => e.stopPropagation()}>
          <div className="rl-header">
            <h4 className="rl-title">
              <Link2 size={14} />
              {title}
            </h4>
            {canAdd && (
              <button type="button" className="rl-add-btn" onClick={handleOpenAdd}>
                <Plus size={13} />
                Vincular
              </button>
            )}
          </div>

          {itemsCount === 0 ? (
            <p className="rl-empty">{emptyLabel}</p>
          ) : (
            <div className="rl-chips-list">{renderChips()}</div>
          )}
        </div>
      )}

      <ResourceLinkPickerModal
        isOpen={isPickerOpen}
        currentUser={currentUser}
        existingKeys={existingKeys}
        onSelect={handleSelectResource}
        onClose={() => setIsPickerOpen(false)}
      />

      <ResourceLinkPreviewModal
        isOpen={Boolean(previewLink)}
        link={previewLink}
        onClose={() => setPreviewLink(null)}
        onOpenOrigin={onOpenOrigin}
        onNotify={onNotify}
      />
    </>
  );
};
