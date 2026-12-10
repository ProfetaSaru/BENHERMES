import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, Copy, KeyRound, ListChecks, RefreshCw } from 'lucide-react';
import { EquipeSenha, FichaSenha, ProgressoEquipe } from '../../types/senhas';
import { NotificationType } from '../../types/task';
import { apiRequest } from '../../utils/apiClient';
import { agruparPorEquipe, textoDaEquipe, textoDeTudo } from '../../utils/senhas/texto';
import { Button } from '../common/Button';
import { FichaSenhas, copiarSenhas } from './FichaSenhas';

interface Props {
  onNotify: (message: string, type?: NotificationType) => void;
}

/** Relatório "Senhas alteradas": fichas por equipe, filtros, progresso e o texto para mandar no BenHub */
export const SenhasRelatorio: React.FC<Props> = ({ onNotify }) => {
  const [equipes, setEquipes] = useState<EquipeSenha[]>([]);
  const [fichas, setFichas] = useState<FichaSenha[]>([]);
  const [progresso, setProgresso] = useState<ProgressoEquipe[]>([]);
  const [filtro, setFiltro] = useState({ equipe: '', status: '', de: '', ate: '' });
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [confirmarEncerrar, setConfirmarEncerrar] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro('');
    try {
      const q = new URLSearchParams(Object.entries(filtro).filter(([, v]) => v));
      const [e, r] = await Promise.all([
        apiRequest<{ equipes: EquipeSenha[] }>('/api/senhas/equipes'),
        apiRequest<{ fichas: FichaSenha[]; progresso: ProgressoEquipe[] }>(`/api/senhas/funcionarios?${q}`),
      ]);
      setEquipes(e.equipes);
      setFichas(r.fichas);
      setProgresso(r.progresso);
    } catch (err: any) {
      setErro(err?.message || 'Não foi possível carregar o relatório.');
    } finally {
      setCarregando(false);
    }
  }, [filtro]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const grupos = useMemo(() => agruparPorEquipe(fichas, equipes), [fichas, equipes]);
  const prontos = progresso.reduce((s, p) => s + p.concluidos, 0);

  const encerrar = async () => {
    setConfirmarEncerrar(false);
    try {
      const r = await apiRequest<{ encerrados: number }>('/api/senhas/encerrar-lote', { method: 'POST' });
      onNotify(r.encerrados ? `Lote encerrado: senhas de ${r.encerrados} pessoa(s) apagadas.` : 'Ninguém com as três senhas alteradas para encerrar.', 'success');
      await carregar();
    } catch (err: any) {
      onNotify(err?.message || 'Não foi possível encerrar o lote.', 'error');
    }
  };

  const atualizarFicha = (n: FichaSenha) => {
    setFichas((l) => l.map((x) => (x.id === n.id ? n : x)));
    apiRequest<{ progresso: ProgressoEquipe[] }>('/api/senhas/progresso')
      .then((r) => setProgresso(r.progresso))
      .catch(() => undefined);
  };

  return (
    <div className="formatter-root">
      {erro && (
        <div className="escala-aviso" role="alert">
          {erro}
        </div>
      )}

      <div className="formatter-card">
        <div className="formatter-card-header">
          <h2 className="formatter-card-title">
            <ListChecks size={20} />
            Progresso por equipe
          </h2>
          <span className="senhas-etiqueta">{prontos} com as três alteradas</span>
        </div>
        {progresso.length === 0 ? (
          <p className="ura-ajuda">Nenhum cadastro em aberto. Cadastre em Usuários → Senhas dos sistemas.</p>
        ) : (
          <div className="senhas-progresso">
            {progresso.map((p) => (
              <div key={p.codigo} className="senhas-progresso-item">
                <div className="senhas-progresso-rotulo">
                  <span>
                    {p.nome} ({p.codigo})
                  </span>
                  <strong>
                    {p.concluidos} de {p.total}
                  </strong>
                </div>
                <div className="senhas-barra" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.concluidos}>
                  <div style={{ width: `${(p.concluidos / p.total) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="formatter-card">
        <div className="formatter-card-header">
          <h2 className="formatter-card-title">
            <KeyRound size={20} />
            Senhas alteradas
          </h2>
          <div className="senhas-botoes">
            <Button variant="secondary" onClick={() => void carregar()} disabled={carregando}>
              <RefreshCw size={14} />
              Atualizar
            </Button>
            <Button variant="secondary" disabled={!fichas.length} onClick={() => copiarSenhas(textoDeTudo(fichas, equipes), { tipo: 'tudo' }, onNotify)}>
              <Copy size={14} />
              Copiar tudo
            </Button>
            <Button variant="danger" onClick={() => setConfirmarEncerrar(true)}>
              <Archive size={14} />
              Encerrar lote
            </Button>
          </div>
        </div>

        {confirmarEncerrar && (
          <div className="escala-aviso senhas-confirmar" role="alertdialog">
            <span>
              Apagar as senhas de quem está com as três alteradas? Fica só o registro de quem trocou e quando. Quem tem alguma pendente
              continua aqui. Não dá para desfazer.
            </span>
            <div className="senhas-botoes">
              <Button variant="secondary" onClick={() => setConfirmarEncerrar(false)}>
                Cancelar
              </Button>
              <Button variant="danger" onClick={() => void encerrar()}>
                Encerrar lote
              </Button>
            </div>
          </div>
        )}

        <div className="senhas-filtros">
          <div className="senhas-campo">
            <label htmlFor="senhas-f-equipe" className="formatter-field-label">Equipe</label>
            <select id="senhas-f-equipe" className="formatter-select" value={filtro.equipe} onChange={(e) => setFiltro((f) => ({ ...f, equipe: e.target.value }))}>
              <option value="">Todas</option>
              {equipes.map((e) => (
                <option key={e.codigo} value={e.codigo}>
                  {e.nome} ({e.codigo})
                </option>
              ))}
            </select>
          </div>
          <div className="senhas-campo">
            <label htmlFor="senhas-f-status" className="formatter-field-label">Status</label>
            <select id="senhas-f-status" className="formatter-select" value={filtro.status} onChange={(e) => setFiltro((f) => ({ ...f, status: e.target.value }))}>
              <option value="">Todos</option>
              <option value="pendente">Com alguma pendente</option>
              <option value="alterada">As três alteradas</option>
            </select>
          </div>
          <div className="senhas-campo">
            <label htmlFor="senhas-f-de" className="formatter-field-label">Cadastrado de</label>
            <input id="senhas-f-de" type="date" className="formatter-select" value={filtro.de} onChange={(e) => setFiltro((f) => ({ ...f, de: e.target.value }))} />
          </div>
          <div className="senhas-campo">
            <label htmlFor="senhas-f-ate" className="formatter-field-label">até</label>
            <input id="senhas-f-ate" type="date" className="formatter-select" value={filtro.ate} onChange={(e) => setFiltro((f) => ({ ...f, ate: e.target.value }))} />
          </div>
        </div>

        {!carregando && grupos.length === 0 && <p className="ura-ajuda">Nenhuma ficha com esses filtros.</p>}

        {grupos.map((g) => (
          <section key={g.codigo} className="senhas-grupo">
            <header className="senhas-grupo-topo">
              <h3>
                {g.nome} ({g.codigo}) <span className="senhas-etiqueta">{g.fichas.length}</span>
              </h3>
              <Button variant="secondary" onClick={() => copiarSenhas(textoDaEquipe(g.codigo, fichas, equipes), { tipo: 'equipe', equipe: g.codigo }, onNotify)}>
                <Copy size={14} />
                Copiar equipe
              </Button>
            </header>
            <div className="senhas-lista">
              {g.fichas.map((f) => (
                <FichaSenhas key={f.id} ficha={f} nomeEquipe={g.nome} onAtualizada={atualizarFicha} onNotify={onNotify} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
};
