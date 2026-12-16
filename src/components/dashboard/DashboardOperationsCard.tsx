import React from 'react';
import {
  Activity,
  ArrowUpRight,
  Database,
  PhoneCall,
  Radio,
  Shuffle,
  Trophy,
  Users,
} from 'lucide-react';
import { DashboardOperationsSummary } from '../../types/dashboard';

interface DashboardOperationsCardProps {
  operations: DashboardOperationsSummary;
  onSelectTool: (toolId: string) => void;
}

function formatBrDate(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export const DashboardOperationsCard: React.FC<DashboardOperationsCardProps> = ({
  operations,
  onSelectTool,
}) => {
  const { escala, ura, ranking, consolidatedBasesCount, activeUsersCount, totalUsersCount, bencalls } =
    operations;

  return (
    <section className="dash-card" aria-label="Pulso Operacional">
      <div className="dash-card-header">
        <div className="dash-card-title-icon">
          <span className="dash-icon-box is-blue">
            <Activity size={18} />
          </span>
          <div>
            <h2 className="dash-card-title">Pulso Operacional</h2>
            <p className="dash-card-subtitle">Visão executiva exclusiva do Administrador</p>
          </div>
        </div>
      </div>

      <div className="dash-ops-grid">
        {/* Escala */}
        <button
          type="button"
          className="dash-ops-tile"
          onClick={() => onSelectTool('escala')}
        >
          <div className="dash-ops-tile-top">
            <span className="dash-ops-label">
              <Shuffle size={14} /> Escala de Bases
            </span>
            <ArrowUpRight size={14} />
          </div>
          <strong className="dash-ops-value">
            {escala.hasTodayDraw ? 'Sorteada hoje' : 'Pendente hoje'}
          </strong>
          <span className="dash-ops-meta">
            {escala.hasTodayDraw
              ? `${escala.todayAssignmentsCount} atribuição(ões)`
              : `Última: ${formatBrDate(escala.lastDrawDate)}`}
            {escala.semLoteCount > 0 ? ` · ${escala.semLoteCount} sem lote` : ''}
          </span>
        </button>

        {/* URA */}
        <button
          type="button"
          className="dash-ops-tile"
          onClick={() => onSelectTool('relatorio-ura')}
        >
          <div className="dash-ops-tile-top">
            <span className="dash-ops-label">
              <PhoneCall size={14} /> Última URA
            </span>
            <ArrowUpRight size={14} />
          </div>
          <strong className="dash-ops-value">
            {ura ? `${ura.vendas} vendas · ${ura.leads} leads` : 'Sem registros'}
          </strong>
          <span className="dash-ops-meta">
            {ura
              ? `Ref. ${formatBrDate(ura.latestDate)} · ${ura.clientes} clientes`
              : 'Importe as exportações do Argus/Vanguard'}
          </span>
        </button>

        {/* Ranking */}
        <button
          type="button"
          className="dash-ops-tile"
          onClick={() => onSelectTool('ranking')}
        >
          <div className="dash-ops-tile-top">
            <span className="dash-ops-label">
              <Trophy size={14} /> Ranking Contratos
            </span>
            <ArrowUpRight size={14} />
          </div>
          <strong className="dash-ops-value">
            {ranking
              ? `${ranking.projecao} proj.${ranking.metaGeral ? ` / ${ranking.metaGeral}` : ''}`
              : 'Sem registros'}
          </strong>
          <span className="dash-ops-meta">
            {ranking
              ? `Dia ${formatBrDate(ranking.dia)} · ${ranking.portabilidade} portab.${
                  ranking.progressPct !== null ? ` (${ranking.progressPct}%)` : ''
                }`
              : 'Gere o ranking diário de pagos'}
          </span>
          {ranking?.progressPct !== null && ranking?.progressPct !== undefined && (
            <div className="dash-mini-progress">
              <div
                className="dash-mini-progress-fill"
                style={{ width: `${Math.min(100, Math.max(0, ranking.progressPct))}%` }}
              />
            </div>
          )}
        </button>

        {/* Bases, Usuários & BenCalls */}
        <div className="dash-ops-tile is-static">
          <div className="dash-ops-mini-links">
            <button type="button" className="dash-ops-inline-btn" onClick={() => onSelectTool('bases')}>
              <Database size={14} />
              <span>
                <strong>{consolidatedBasesCount}</strong> base(s) consolidadas
              </span>
            </button>
            <button type="button" className="dash-ops-inline-btn" onClick={() => onSelectTool('usuarios')}>
              <Users size={14} />
              <span>
                <strong>
                  {activeUsersCount}/{totalUsersCount}
                </strong>{' '}
                usuários ativos
              </span>
            </button>
            <button type="button" className="dash-ops-inline-btn" onClick={() => onSelectTool('whatsapp')}>
              <Radio size={14} />
              <span>
                BenCalls:{' '}
                <strong>
                  {bencalls.entradaAtiva || bencalls.saidaAtiva
                    ? bencalls.ultimoErro
                      ? 'Com alerta'
                      : 'Ativa'
                    : 'Desligada'}
                </strong>
                {bencalls.pendentes > 0 ? ` (${bencalls.pendentes} na fila)` : ''}
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
