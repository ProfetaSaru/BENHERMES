import React, { useEffect } from 'react';
import { X, FilePlus2, Copy, Trash2 } from 'lucide-react';
import { Button } from './Button';

interface NewReportChoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onKeepData: () => void;
  onClearData: () => void;
}

export const NewReportChoiceModal: React.FC<NewReportChoiceModalProps> = ({
  isOpen,
  onClose,
  onKeepData,
  onClearData,
}) => {
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-report-choice-title"
      onClick={handleBackdropClick}
    >
      <div className="modal-card" style={{ maxWidth: '540px', width: '92%' }}>
        <div
          className="modal-header"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '0.85rem',
          }}
        >
          <div>
            <p className="section-kicker" style={{ margin: 0 }}>
              Gerenciamento de Relatório
            </p>
            <h3
              id="new-report-choice-title"
              style={{
                margin: 0,
                fontSize: '1.25rem',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <FilePlus2 size={20} style={{ color: 'var(--blue)' }} />
              Iniciar Novo Relatório
            </h3>
          </div>
          <button
            type="button"
            className="field-icon-btn"
            style={{ position: 'static' }}
            onClick={onClose}
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <p style={{ margin: 0, color: 'var(--muted)', fontSize: '0.92rem', lineHeight: 1.5 }}>
            Existem tarefas ou campos preenchidos na tela. Como você deseja iniciar o novo relatório?
          </p>

          <div className="choice-modal-list">
            <button
              type="button"
              className="choice-modal-option"
              onClick={() => {
                onKeepData();
                onClose();
              }}
            >
              <div className="choice-modal-icon">
                <Copy size={18} />
              </div>
              <div style={{ flex: 1 }}>
                <div className="choice-modal-title">
                  Manter dados atuais como base
                  <span className="choice-modal-badge">Recomendado</span>
                </div>
                <div className="choice-modal-desc">
                  Preserva as tarefas e campos atuais na tela. Na próxima vez que você clicar em Salvar,
                  ele será gravado como um <strong>novo relatório com um novo ID</strong> no Histórico,
                  sem alterar o relatório anterior.
                </div>
              </div>
            </button>

            <button
              type="button"
              className="choice-modal-option is-danger"
              onClick={() => {
                onClearData();
                onClose();
              }}
            >
              <div className="choice-modal-icon">
                <Trash2 size={18} />
              </div>
              <div style={{ flex: 1 }}>
                <div className="choice-modal-title">Começar do zero (Limpar tela)</div>
                <div className="choice-modal-desc">
                  Limpa todas as tarefas e campos do formulário para iniciar um relatório totalmente em
                  branco. O próximo salvamento criará um novo relatório com um novo ID.
                </div>
              </div>
            </button>
          </div>
        </div>

        <div
          className="modal-footer"
          style={{
            marginTop: '1.25rem',
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '8px',
          }}
        >
          <Button variant="secondary" onClick={onClose} style={{ width: 'auto' }}>
            Cancelar
          </Button>
        </div>
      </div>
    </div>
  );
};