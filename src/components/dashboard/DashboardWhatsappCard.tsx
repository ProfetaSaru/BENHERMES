import React from 'react';
import { ArrowUpRight, MessageCircle, ShieldAlert, Wrench } from 'lucide-react';
import { DashboardWhatsappSummary } from '../../types/dashboard';
import { UserRole } from '../../types/auth';

interface DashboardWhatsappCardProps {
  whatsapp: DashboardWhatsappSummary;
  role: UserRole;
  onSelectTool: (toolId: string) => void;
}

export const DashboardWhatsappCard: React.FC<DashboardWhatsappCardProps> = ({
  whatsapp,
  role,
  onSelectTool,
}) => {
  const total = Math.max(1, whatsapp.totalMonitored);
  const segments = [
    { key: 'ok', label: 'OK', count: whatsapp.ok, color: 'var(--green)' },
    { key: 'analise', label: 'Análise', count: whatsapp.analise, color: 'var(--blue)' },
    { key: 'restringido', label: 'Restringido', count: whatsapp.restringido, color: 'var(--amber)' },
    { key: 'banido', label: 'Banido', count: whatsapp.banido, color: 'var(--red)' },
    { key: 'permanente', label: 'Perdido', count: whatsapp.permanente, color: '#991b1b' },
    { key: 'naoTem', label: 'Não tem', count: whatsapp.naoTem, color: 'var(--line-strong)' },
  ];

  const scopeLabel =
    role === 'supervisor'
      ? `${whatsapp.mesaCount} mesa(s) vinculada(s) · ${whatsapp.celulares} celular(es)`
      : `${whatsapp.mesaCount} mesa(s) · ${whatsapp.celulares} celular(es)`;

  return (
    <section className="dash-card" aria-label="Saúde dos WhatsApps">
      <div className="dash-card-header">
        <div className="dash-card-title-icon">
          <span className="dash-icon-box is-green">
            <MessageCircle size={18} />
          </span>
          <div>
            <h2 className="dash-card-title">Saúde dos WhatsApps</h2>
            <p className="dash-card-subtitle">{scopeLabel}</p>
          </div>
        </div>
        <button
          type="button"
          className="dash-link-btn"
          onClick={() => onSelectTool('whatsapp')}
        >
          Abrir mapa <ArrowUpRight size={15} />
        </button>
      </div>

      <div className="dash-wpp-badges">
        {whatsapp.manutencaoAtiva && (
          <span className="dash-pill is-warning">
            <Wrench size={13} /> Manutenção ativa
          </span>
        )}
        {whatsapp.bencallsOpenCount > 0 && (
          <span className="dash-pill is-critical">
            <ShieldAlert size={13} /> {whatsapp.bencallsOpenCount} chamado(s) BenCalls
          </span>
        )}
        {whatsapp.analiseAtrasada > 0 && (
          <span className="dash-pill is-critical">
            {whatsapp.analiseAtrasada} análise(s) &gt; 24h
          </span>
        )}
        {whatsapp.vencidas > 0 && (
          <span className="dash-pill is-critical">
            {whatsapp.vencidas} restrição(ões) vencida(s)
          </span>
        )}
      </div>

      <div className="dash-segmented-bar" role="img" aria-label="Distribuição de status dos WhatsApps">
        {segments.map((seg) =>
          seg.count > 0 ? (
            <div
              key={seg.key}
              className="dash-segment"
              style={{
                width: `${(seg.count / total) * 100}%`,
                backgroundColor: seg.color,
              }}
              title={`${seg.label}: ${seg.count}`}
            />
          ) : null
        )}
      </div>

      <div className="dash-wpp-stats">
        {segments.map((seg) => (
          <div key={seg.key} className="dash-wpp-stat">
            <span className="dash-wpp-dot" style={{ backgroundColor: seg.color }} />
            <span className="dash-wpp-stat-label">{seg.label}</span>
            <strong className="dash-wpp-stat-val">{seg.count}</strong>
          </div>
        ))}
      </div>
    </section>
  );
};
