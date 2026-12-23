import React from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { NotificationType } from '../../types/task';

interface NotificationToastProps {
  message: string;
  type: NotificationType;
  onClose?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

export const NotificationToast: React.FC<NotificationToastProps> = ({
  message,
  type,
  onClose,
  onMouseEnter,
  onMouseLeave,
}) => {
  if (!message) {
    return <p className="form-message" role="status" aria-live="polite" />;
  }

  const Icon = type === 'success' ? CheckCircle2 : type === 'info' ? Info : AlertCircle;
  const isError = type === 'error';

  return (
    <p
      className={`form-message ${type}`}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onMouseEnter}
      onBlur={onMouseLeave}
    >
      <Icon size={16} />
      <span>{message}</span>
      {onClose && (
        <button type="button" className="form-message-close" onClick={onClose} aria-label="Fechar aviso">
          <X size={14} />
        </button>
      )}
    </p>
  );
};
