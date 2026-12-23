import React from 'react';
import { NotificationState } from '../../types/task';
import { NotificationToast } from './NotificationToast';

/** O aviso flutuante vale para todas as telas, inclusive a Central de Relatorios */
export const avisoFlutuanteNaTela = (_tela: string): boolean => true;

interface AvisoFlutuanteProps {
  notification: NotificationState;
  onClose?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

/** Aviso flutuante no rodape da tela, para os onNotify de todas as ferramentas */
export const AvisoFlutuante: React.FC<AvisoFlutuanteProps> = ({
  notification,
  onClose,
  onMouseEnter,
  onMouseLeave,
}) =>
  notification.message ? (
    <div className="aviso-flutuante" onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
      <NotificationToast
        message={notification.message}
        type={notification.type}
        onClose={onClose}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      />
    </div>
  ) : null;
