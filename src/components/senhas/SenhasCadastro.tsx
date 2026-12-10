import React, { useEffect, useState } from 'react';
import { KeyRound, Plus, Save, Settings2, Trash2, UserPlus } from 'lucide-react';
import { EquipeSenha, FichaSenha } from '../../types/senhas';
import { NotificationType } from '../../types/task';
import { apiRequest } from '../../utils/apiClient';
import { loginSugerido } from '../../utils/senhas/texto';
import { Button } from '../common/Button';
import { FichaSenhas } from './FichaSenhas';

interface Props {
  onNotify: (message: string, type?: NotificationType) => void;
}

/**
 * Cadastro de novos usuários dos sistemas (Vanguard, BenCot e BenHub): gera as três senhas.
 * A troca nos sistemas é manual; aqui só se gera, registra e marca o status.
 */
export const SenhasCadastro: React.FC<Props> = ({ onNotify }) => {
  const [ligado, setLigado] = useState<boolean | null>(null);
  const [equipes, setEquipes] = useState<EquipeSenha[]>([]);
  const [nome, setNome] = useState('');
  const [equipe, setEquipe] = useState('');
  const [login, setLogin] = useState('');
  const [loginEditado, setLoginEditado] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [gerados, setGerados] = useState<FichaSenha[]>([]);
  const [editandoEquipes, setEditandoEquipes] = useState<EquipeSenha[] | null>(null);

  useEffect(() => {
    apiRequest<{ ligado: boolean }>('/api/senhas/estado')
      .then((r) => setLigado(r.ligado))
      .catch(() => setLigado(false));
    apiRequest<{ equipes: EquipeSenha[] }>('/api/senhas/equipes')
      .then((r) => setEquipes(r.equipes))
      .catch((e) => onNotify(e?.message || 'Não foi possível carregar as equipes.', 'error'));
  }, [onNotify]);

  useEffect(() => {
    if (!loginEditado) setLogin(loginSugerido(nome, equipe));
  }, [nome, equipe, loginEditado]);

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    setSalvando(true);
    try {
      const r = await apiRequest<{ ficha: FichaSenha }>('/api/senhas/funcionarios', { method: 'POST', body: { nome, login } });
      setGerados((l) => [r.ficha, ...l]);
      setNome('');
      setLoginEditado(false);
      onNotify('Senhas geradas. Troque nos sistemas e marque cada uma como alterada.', 'success');
    } catch (err: any) {
      onNotify(err?.message || 'Não foi possível salvar.', 'error');
    } finally {
      setSalvando(false);
    }
  };

  const salvarEquipes = async () => {
    if (!editandoEquipes) return;
    try {
      const r = await apiRequest<{ equipes: EquipeSenha[] }>('/api/senhas/equipes', { method: 'PUT', body: { equipes: editandoEquipes } });
      setEquipes(r.equipes);
      setEditandoEquipes(null);
      onNotify('Equipes salvas.', 'success');
    } catch (err: any) {
      onNotify(err?.message || 'Não foi possível salvar as equipes.', 'error');
    }
  };

  const nomeEquipe = (codigo: string) => equipes.find((e) => e.codigo === codigo)?.nome ?? codigo;

  return (
    <>
      {ligado === false && (
        <div className="escala-aviso" role="alert">
          O gerador de senhas está desligado: defina <strong>SENHAS_CHAVE</strong> no .env do servidor e reinicie.
        </div>
      )}

      <div className="formatter-card">
        <div className="formatter-card-header">
          <h2 className="formatter-card-title">
            <UserPlus size={20} />
            Novo usuário dos sistemas
          </h2>
        </div>
        <form className="senhas-form" onSubmit={salvar}>
          <div className="senhas-campo senhas-campo-largo">
            <label htmlFor="senhas-nome" className="formatter-field-label">Nome completo</label>
            <input id="senhas-nome" className="formatter-select" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: João da Silva Pereira" required />
          </div>
          <div className="senhas-campo">
            <label htmlFor="senhas-equipe" className="formatter-field-label">Equipe</label>
            <select id="senhas-equipe" className="formatter-select" value={equipe} onChange={(e) => setEquipe(e.target.value)} required>
              <option value="">Escolha a equipe</option>
              {equipes.map((e) => (
                <option key={e.codigo} value={e.codigo}>
                  {e.nome} ({e.codigo})
                </option>
              ))}
            </select>
          </div>
          <div className="senhas-campo">
            <label htmlFor="senhas-login" className="formatter-field-label">Login do Vanguard</label>
            <input
              id="senhas-login"
              className="formatter-select senhas-login"
              value={login}
              onChange={(e) => {
                setLogin(e.target.value.toUpperCase());
                setLoginEditado(true);
              }}
              placeholder="NOME.SOBRENOME@CODIGO"
              required
            />
            {loginEditado && (
              <button type="button" className="senhas-link" onClick={() => setLoginEditado(false)}>
                Voltar à sugestão
              </button>
            )}
          </div>
          <div className="senhas-campo senhas-campo-botao">
            <Button type="submit" disabled={salvando || !ligado}>
              <KeyRound size={16} />
              {salvando ? 'Gerando...' : 'Salvar e gerar senhas'}
            </Button>
          </div>
        </form>
        <p className="ura-ajuda">A equipe da ficha é o código depois do @ no login. O BenHermes não entra nos sistemas: a troca é manual.</p>
      </div>

      {gerados.length > 0 && (
        <div className="formatter-card">
          <div className="formatter-card-header">
            <h2 className="formatter-card-title">
              <KeyRound size={20} />
              Senhas geradas agora
            </h2>
          </div>
          <div className="senhas-lista">
            {gerados.map((f) => (
              <FichaSenhas
                key={f.id}
                ficha={f}
                nomeEquipe={nomeEquipe(f.equipeCodigo)}
                onAtualizada={(n) => setGerados((l) => l.map((x) => (x.id === n.id ? n : x)))}
                onNotify={onNotify}
              />
            ))}
          </div>
          <p className="ura-ajuda">Todas também ficam em Relatórios → Senhas alteradas.</p>
        </div>
      )}

      <div className="formatter-card">
        <div className="formatter-card-header">
          <h2 className="formatter-card-title">
            <Settings2 size={20} />
            Equipes do Vanguard
          </h2>
          {!editandoEquipes && (
            <Button variant="secondary" onClick={() => setEditandoEquipes(equipes.map((e) => ({ ...e })))}>
              Editar
            </Button>
          )}
        </div>
        {editandoEquipes ? (
          <div className="senhas-equipes">
            {editandoEquipes.map((e, i) => (
              <div key={i} className="senhas-equipe-linha">
                <input
                  className="formatter-select senhas-equipe-codigo"
                  value={e.codigo}
                  aria-label="Código"
                  onChange={(ev) => setEditandoEquipes((l) => l!.map((x, j) => (j === i ? { ...x, codigo: ev.target.value.replace(/\D/g, '') } : x)))}
                />
                <input
                  className="formatter-select"
                  value={e.nome}
                  aria-label="Nome da equipe"
                  onChange={(ev) => setEditandoEquipes((l) => l!.map((x, j) => (j === i ? { ...x, nome: ev.target.value } : x)))}
                />
                <button type="button" className="btn btn-action-delete" title="Remover" onClick={() => setEditandoEquipes((l) => l!.filter((_, j) => j !== i))}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            <div className="senhas-botoes">
              <Button variant="secondary" onClick={() => setEditandoEquipes((l) => [...l!, { codigo: '', nome: '' }])}>
                <Plus size={14} />
                Adicionar equipe
              </Button>
              <Button variant="secondary" onClick={() => setEditandoEquipes(null)}>
                Cancelar
              </Button>
              <Button onClick={salvarEquipes}>
                <Save size={14} />
                Salvar equipes
              </Button>
            </div>
          </div>
        ) : (
          <div className="senhas-equipes-resumo">
            {equipes.map((e) => (
              <span key={e.codigo} className="senhas-etiqueta">
                {e.codigo} · {e.nome}
              </span>
            ))}
          </div>
        )}
      </div>
    </>
  );
};
