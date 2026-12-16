import React from 'react';
import { ArrowUpRight, CheckSquare, Clock, FileText, StickyNote } from 'lucide-react';
import {
  DashboardRecentNote,
  DashboardRecentReport,
  DashboardRecentTask,
} from '../../types/dashboard';
import { TASK_STATUS_LABELS, formatTaskDuration } from '../../types/assignedTask';

interface DashboardRecentListsProps {
  recentTasks: DashboardRecentTask[];
  recentNotes: DashboardRecentNote[];
  recentReports: DashboardRecentReport[];
  onSelectTool: (toolId: string) => void;
}

export const DashboardRecentLists: React.FC<DashboardRecentListsProps> = ({
  recentTasks,
  recentNotes,
  recentReports,
  onSelectTool,
}) => {
  return (
    <section className="dash-recent-grid" aria-label="Listas recentes e acionáveis">
      {/* Próximas Tarefas */}
      <div className="dash-card">
        <div className="dash-card-header">
          <div className="dash-card-title-icon">
            <CheckSquare size={17} />
            <h2 className="dash-card-title">Próximas Tarefas</h2>
          </div>
          <button type="button" className="dash-link-btn" onClick={() => onSelectTool('tarefas')}>
            Ver todas <ArrowUpRight size={14} />
          </button>
        </div>

        {recentTasks.length === 0 ? (
          <p className="dash-empty-text">Nenhuma tarefa pendente no momento.</p>
        ) : (
          <ul className="dash-compact-list">
            {recentTasks.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className="dash-compact-item"
                  onClick={() => onSelectTool('tarefas')}
                >
                  <div className="dash-compact-main">
                    <strong className="dash-compact-title">{t.title}</strong>
                    <span className="dash-compact-meta">
                      {t.assigneeName} · <Clock size={12} /> {formatTaskDuration(t.durationMinutes)}
                    </span>
                  </div>
                  <span
                    className={`dash-tag ${
                      t.isOverdue
                        ? 'is-red'
                        : t.status === 'em_execucao'
                        ? 'is-blue'
                        : 'is-amber'
                    }`}
                  >
                    {t.isOverdue ? 'Atrasada' : TASK_STATUS_LABELS[t.status]}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Anotações Recentes */}
      <div className="dash-card">
        <div className="dash-card-header">
          <div className="dash-card-title-icon">
            <StickyNote size={17} />
            <h2 className="dash-card-title">Mural de Anotações</h2>
          </div>
          <button type="button" className="dash-link-btn" onClick={() => onSelectTool('anotacoes')}>
            Abrir mural <ArrowUpRight size={14} />
          </button>
        </div>

        {recentNotes.length === 0 ? (
          <p className="dash-empty-text">Nenhuma anotação recente encontrada.</p>
        ) : (
          <ul className="dash-compact-list">
            {recentNotes.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  className="dash-compact-item"
                  onClick={() => onSelectTool('anotacoes')}
                >
                  <div className="dash-compact-main">
                    <strong className="dash-compact-title">{n.title || 'Sem título'}</strong>
                    <span className="dash-compact-meta">
                      {n.authorName} · {n.category}
                    </span>
                  </div>
                  {n.unreadCommentsCount > 0 ? (
                    <span className="dash-tag is-amber">
                      {n.unreadCommentsCount} novo(s)
                    </span>
                  ) : (
                    <span className="dash-tag is-muted">{n.commentsCount} coment.</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Relatórios Recentes */}
      <div className="dash-card">
        <div className="dash-card-header">
          <div className="dash-card-title-icon">
            <FileText size={17} />
            <h2 className="dash-card-title">Relatórios Recentes</h2>
          </div>
          <button type="button" className="dash-link-btn" onClick={() => onSelectTool('historico')}>
            Histórico <ArrowUpRight size={14} />
          </button>
        </div>

        {recentReports.length === 0 ? (
          <p className="dash-empty-text">Nenhum relatório salvo ainda.</p>
        ) : (
          <ul className="dash-compact-list">
            {recentReports.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="dash-compact-item"
                  onClick={() => onSelectTool('historico')}
                >
                  <div className="dash-compact-main">
                    <strong className="dash-compact-title">{r.title}</strong>
                    <span className="dash-compact-meta">
                      {r.authorName} · {r.displayDate} {r.displayTime}
                    </span>
                  </div>
                  <span className="dash-tag is-blue">{r.taskCount} itens</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};
