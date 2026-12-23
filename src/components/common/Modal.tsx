import React, { useEffect, useRef } from 'react';
import { Button } from './Button';

interface ModalProps {
  isOpen: boolean;
  title: string;
  kicker?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  isLoading?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  title,
  kicker = 'Atenção',
  message,
  confirmLabel = 'Excluir tudo',
  cancelLabel = 'Cancelar',
  variant = 'danger',
  isLoading = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(isLoading);
  const onCancelRef = useRef(onCancel);
  loadingRef.current = isLoading;
  onCancelRef.current = onCancel;

  // Foco inicial e restauracao ao fechar
  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const cancelButton = cancelRef.current?.querySelector<HTMLElement>('button');
    (cancelButton ?? cardRef.current)?.focus();
    return () => {
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus();
      }
    };
  }, [isOpen]);

  // Escape + trap de Tab
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!loadingRef.current) onCancelRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const card = cardRef.current;
      if (!card) return;
      const items = Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        card.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === card || !card.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !card.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && !isLoading) {
      onCancel();
    }
  };

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      aria-describedby="modal-message"
      aria-busy={isLoading || undefined}
      onClick={handleBackdropClick}
    >
      <div ref={cardRef} className="modal-card modal-confirm-card" tabIndex={-1}>
        {kicker && <p className="section-kicker modal-confirm-kicker">{kicker}</p>}
        <h2 id="modal-title" className="modal-confirm-title">{title}</h2>
        <p id="modal-message" className="modal-confirm-message">{message}</p>
        <div className="modal-actions modal-confirm-actions">
          <div ref={cancelRef} style={{ display: 'contents' }}>
            <Button variant="secondary" onClick={onCancel} disabled={isLoading}>
              {cancelLabel}
            </Button>
          </div>
          <Button
            variant={variant === 'primary' ? 'primary' : 'danger'}
            onClick={onConfirm}
            disabled={isLoading || confirmDisabled}
          >
            {isLoading ? 'Aguarde...' : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};
