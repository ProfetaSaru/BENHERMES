import React from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Info,
} from 'lucide-react';
import { DashboardActionItem, DashboardAlertSource } from '../../types/dashboard';

interface DashboardActionQueueProps {
  items: DashboardActionItem[];
  onSelectTool: (toolId: string) => void;
}

const SOURCE_LABELS: Record<DashboardAlertSource, string> = {
  whatsapp: 'WhatsApp',
  gestao: 'Gestão',
  tarefas: 'Tarefas',
  escala: 'Escala',
  bencalls: 'BenCalls',
};

export const DashboardActionQueue: React.FC<DashboardActionQueueProps> = ({
  items,
  onSelectTool,
}) => {
  const criticalCount = items.filter((i) => i.severity === 'critical').length;

  const renderIcon = (severity: DashboardActionItem['severity']) => {
    if (severity === 'critical') return <AlertOctagon size={16} />;
    if (severity === 'warning') return <AlertTriangle size={16} />;
    return <Info size={16} />;
  };

  return (
    <section className="dash-card dash-action-queue" aria-label="Atenção imediata">
      <div className="dash-card-header">
        <div>
          <h2 className="dash-card-title">Atenção Imediata</h2>
          <p className="dash-card-subtitle">
            Fila priorizada de alertas críticos, prazos e chamados abertos
          </p>
        </div>
        <span className={`dash-pill ${criticalCount > 0 ? 'is-critical' : items.length > 0 ? 'is-warning' : 'is-ok'}`}>
          {items.length > 0 ? `${items.length} pendência${items.length > 1 ? 's' : ''}` : 'Em dia'}
        </span>
      </div>

      {items.length === 0 ? (
        <div className="dash-empty-ok">
          <CheckCircle2 size={22} />
          <div>
            <strong>Tudo sob controle</strong>
            <p>Nenhuma pendência crítica ou atraso detectado no momento.</p>
          </div>
        </div>
      ) : (
        <ul className="dash-queue-list">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={`dash-queue-item sev-${item.severity}`}
                onClick={() => onSelectTool(item.targetToolId)}
              >
                <span className={`dash-queue-icon sev-${item.severity}`}>
                  {renderIcon(item.severity)}
                </span>
                <div className="dash-queue-body">
                  <div className="dash-queue-title-row">
                    <span className="dash-queue-source">{SOURCE_LABELS[item.source]}</span>
                    {item.badge && <span className="dash-queue-badge">{item.badge}</span>}
                    <strong className="dash-queue-title">{item.title}</strong>
                  </div>
                  <p className="dash-queue-desc">{item.description}</p>
                </div>
                <span className="dash-queue-arrow" aria-hidden="true">
                  <ArrowUpRight size={16} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
