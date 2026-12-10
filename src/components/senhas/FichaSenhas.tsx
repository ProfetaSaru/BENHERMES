import React, { useState } from 'react';
import { CheckCircle2, Copy, RefreshCw, RotateCcw } from 'lucide-react';
import { FichaSenha, SISTEMAS_SENHA, SistemaSenha } from '../../types/senhas';
import { apiRequest } from '../../utils/apiClient';
import { textoDaFicha } from '../../utils/senhas/texto';

type Avisar = (mensagem: string, tipo?: 'success' | 'error') => void;

/** Copia para a área de transferência e registra na auditoria quem copiou (sem a senha) */
export const copiarSenhas = async (
  texto: string,
  registro: { tipo: 'senha' | 'ficha' | 'equipe' | 'tudo'; funcionarioId?: string; sistema?: SistemaSenha; equipe?: string },
  avisar: Avisar
): Promise<void> => {
  try {
    await navigator.clipboard.writeText(texto);
  } catch {
    avisar('O navegador não deixou copiar. Tente de novo.', 'error');
    return;
  }
  avisar('Copiado!', 'success');
  apiRequest('/api/senhas/copias', { method: 'POST', body: registro }).catch(() => undefined);
};

const quando = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

interface Props {
  ficha: FichaSenha;
  nomeEquipe: string;
  onAtualizada: (f: FichaSenha) => void;
  onNotify: Avisar;
}

/** Ficha de uma pessoa: as três senhas, com Copiar, Gerar outra e Alterada no sistema */
export const FichaSenhas: React.FC<Props> = ({ ficha, nomeEquipe, onAtualizada, onNotify }) => {
  const [ocupado, setOcupado] = useState<string | null>(null);

  const agir = async (sistema: SistemaSenha, caminho: 'gerar' | 'status', body?: unknown) => {
    setOcupado(sistema);
    try {
      const r = await apiRequest<{ ficha: FichaSenha }>(`/api/senhas/funcionarios/${ficha.id}/${sistema}/${caminho}`, { method: 'POST', body });
      onAtualizada(r.ficha);
    } catch (e: any) {
      onNotify(e?.message || 'Não foi possível concluir.', 'error');
    } finally {
      setOcupado(null);
    }
  };

  const concluidos = SISTEMAS_SENHA.filter((s) => ficha.sistemas[s.id].status === 'alterada').length;

  return (
    <article className="senhas-ficha">
      <header className="senhas-ficha-topo">
        <div>
          <div className="senhas-ficha-nome">{ficha.nome}</div>
          <div className="senhas-ficha-login">
            {ficha.login} · {nomeEquipe}
          </div>
        </div>
        <div className="senhas-ficha-acoes">
          <span className={`senhas-etiqueta ${concluidos === 3 ? 'ok' : ''}`}>{concluidos}/3 alteradas</span>
          <button
            type="button"
            className="btn btn-secondary senhas-botao"
            onClick={() => copiarSenhas(textoDaFicha(ficha), { tipo: 'ficha', funcionarioId: ficha.id }, onNotify)}
          >
            <Copy size={14} />
            Copiar ficha
          </button>
        </div>
      </header>
      <div className="senhas-linhas">
        {SISTEMAS_SENHA.map(({ id, nome }) => {
          const s = ficha.sistemas[id];
          const alterada = s.status === 'alterada';
          return (
            <div key={id} className={`senhas-linha ${alterada ? 'alterada' : ''}`}>
              <span className="senhas-sistema">{nome}</span>
              <code className="senhas-valor">{s.senha ?? '—'}</code>
              <span className="senhas-status">
                {alterada ? `Alterada em ${quando(s.alteradaEm)}${s.alteradaPor ? ` por ${s.alteradaPor}` : ''}` : 'Pendente'}
              </span>
              <div className="senhas-botoes">
                <button
                  type="button"
                  className="btn btn-secondary senhas-botao"
                  disabled={!s.senha}
                  onClick={() => s.senha && copiarSenhas(s.senha, { tipo: 'senha', funcionarioId: ficha.id, sistema: id }, onNotify)}
                  title={`Copiar a senha do ${nome}`}
                >
                  <Copy size={14} />
                  Copiar
                </button>
                <button
                  type="button"
                  className="btn btn-secondary senhas-botao"
                  disabled={ocupado !== null}
                  onClick={() => agir(id, 'gerar')}
                  title={`Sortear outra senha só para o ${nome}`}
                >
                  <RefreshCw size={14} />
                  Gerar outra
                </button>
                {alterada ? (
                  <button
                    type="button"
                    className="btn btn-secondary senhas-botao"
                    disabled={ocupado !== null}
                    onClick={() => agir(id, 'status', { status: 'pendente' })}
                    title="Desfazer: voltar para pendente"
                  >
                    <RotateCcw size={14} />
                    Desfazer
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary senhas-botao"
                    disabled={ocupado !== null}
                    onClick={() => agir(id, 'status', { status: 'alterada' })}
                  >
                    <CheckCircle2 size={14} />
                    Alterada no sistema
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </article>
  );
};
