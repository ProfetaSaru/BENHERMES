import { useState, useEffect, useCallback, useRef } from 'react';
import { EscalaCadastro, EscalaRegistro, ImportacaoEscala, ResultadoSorteio } from '../types/escala';
import { mesclarHistorico, registrarSorteio } from '../utils/escalaBases';
import { apiRequest } from '../utils/apiClient';

/** Quantos resultados completos (com ausentes e avisos) ficam guardados */
const RESULTADOS_GUARDADOS = 30;

interface EscalaArmazenada {
  cadastro: EscalaCadastro;
  historico: EscalaRegistro[];
  resultados: Record<string, ResultadoSorteio>;
}

const VAZIO: EscalaArmazenada = { cadastro: { bases: [], pessoas: [] }, historico: [], resultados: {} };

/** Mantém só os resultados das datas mais recentes */
const podarResultados = (resultados: Record<string, ResultadoSorteio>): Record<string, ResultadoSorteio> => {
  const datas = Object.keys(resultados).sort().reverse().slice(0, RESULTADOS_GUARDADOS);
  return Object.fromEntries(datas.map((d) => [d, resultados[d]]));
};

/**
 * Cadastro (bases e pessoas) e histórico de sorteios da escala do Ativo,
 * sincronizados no servidor (/api/escala).
 */
export function useEscalaBases() {
  const [dados, setDados] = useState<EscalaArmazenada>(VAZIO);
  const [carregando, setCarregando] = useState(true);
  const [erroDeCarga, setErroDeCarga] = useState('');
  const [erroDeSync, setErroDeSync] = useState('');
  const debounceTimerRef = useRef<number | null>(null);
  const hydratedRef = useRef(false);
  const pendingDataRef = useRef<EscalaArmazenada | null>(null);
  const montadoRef = useRef(true);

  const carregar = useCallback(() => {
    setCarregando(true);
    setErroDeCarga('');
    return apiRequest<{ dados: EscalaArmazenada | null }>('/api/escala')
      .then((res) => {
        if (!montadoRef.current) return;
        hydratedRef.current = true;
        setCarregando(false);
        if (!res.dados) return;
        const d = res.dados;
        // Edições feitas antes da carga ficam pendentes e não são sobrescritas
        if (pendingDataRef.current) return;
        setDados({
          cadastro: {
            bases: Array.isArray(d.cadastro?.bases) ? d.cadastro.bases : [],
            pessoas: Array.isArray(d.cadastro?.pessoas) ? d.cadastro.pessoas : [],
            semLote: Array.isArray(d.cadastro?.semLote) ? d.cadastro.semLote : [],
          },
          historico: Array.isArray(d.historico) ? d.historico : [],
          resultados: d.resultados && typeof d.resultados === 'object' ? d.resultados : {},
        });
      })
      .catch((err) => {
        if (!montadoRef.current) return;
        setCarregando(false);
        setErroDeCarga(err instanceof Error && err.message ? err.message : 'Não foi possível carregar a escala.');
      });
  }, []);

  useEffect(() => {
    montadoRef.current = true;
    void carregar();
    return () => {
      montadoRef.current = false;
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
        if (pendingDataRef.current && hydratedRef.current) {
          void apiRequest('/api/escala', {
            method: 'PUT',
            body: { dados: pendingDataRef.current },
            keepalive: true,
          }).catch(() => {});
        }
      }
    };
  }, [carregar]);

  const enviar = useCallback(async (proximo: EscalaArmazenada) => {
    if (!hydratedRef.current) {
      pendingDataRef.current = proximo;
      setErroDeSync('A escala não foi carregada do servidor; alterações não foram salvas.');
      return;
    }
    try {
      await apiRequest('/api/escala', { method: 'PUT', body: { dados: proximo } });
      if (pendingDataRef.current === proximo) pendingDataRef.current = null;
      if (montadoRef.current) setErroDeSync('');
    } catch (err) {
      pendingDataRef.current = proximo;
      if (montadoRef.current) {
        setErroDeSync(err instanceof Error && err.message ? err.message : 'Falha ao salvar a escala.');
      }
    }
  }, []);

  const sincronizar = useCallback(
    (proximo: EscalaArmazenada, imediato = false) => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      pendingDataRef.current = proximo;

      if (imediato) {
        void enviar(proximo);
      } else {
        debounceTimerRef.current = window.setTimeout(() => {
          debounceTimerRef.current = null;
          void enviar(proximo);
        }, 400);
      }
    },
    [enviar]
  );

  const recarregar = useCallback(() => {
    pendingDataRef.current = null;
    setErroDeSync('');
    return carregar();
  }, [carregar]);

  const tentarSincronizar = useCallback(() => {
    if (!pendingDataRef.current) return;
    if (!hydratedRef.current) {
      void carregar();
      return;
    }
    sincronizar(pendingDataRef.current, true);
  }, [carregar, sincronizar]);

  const atualizarCadastro = useCallback(
    (cadastro: Partial<EscalaCadastro>) => {
      setDados((atual) => {
        const proximo = { ...atual, cadastro: { ...atual.cadastro, ...cadastro } };
        sincronizar(proximo);
        return proximo;
      });
    },
    [sincronizar]
  );

  const salvarSorteio = useCallback(
    (resultado: ResultadoSorteio) => {
      setDados((atual) => {
        const proximo = {
          ...atual,
          historico: registrarSorteio(atual.historico, resultado),
          resultados: podarResultados({ ...atual.resultados, [resultado.data]: resultado }),
        };
        sincronizar(proximo);
        return proximo;
      });
    },
    [sincronizar]
  );

  /**
   * Aplica uma importação. O cadastro só é trocado se vier preenchido;
   * do histórico, entram apenas os dias que ainda não existem.
   * Devolve quantos dias novos entraram.
   */
  const importar = useCallback(
    (importacao: ImportacaoEscala): number => {
      const { historico, diasNovos } = mesclarHistorico(dados.historico, importacao.registros);
      const cadastroValido =
        importacao.cadastro && (importacao.cadastro.bases.length > 0 || importacao.cadastro.pessoas.length > 0);

      const proximo = {
        ...dados,
        cadastro: cadastroValido ? importacao.cadastro! : dados.cadastro,
        historico,
      };
      setDados(proximo);
      sincronizar(proximo, true);
      return diasNovos;
    },
    [dados, sincronizar]
  );

  const removerSorteio = useCallback(
    (data: string) => {
      setDados((atual) => {
        const { [data]: _removido, ...resultados } = atual.resultados;
        const proximo = {
          ...atual,
          historico: atual.historico.filter((r) => r.data !== data),
          resultados,
        };
        sincronizar(proximo);
        return proximo;
      });
    },
    [sincronizar]
  );

  const limparHistorico = useCallback(() => {
    setDados((atual) => {
      const proximo = { ...atual, historico: [], resultados: {} };
      sincronizar(proximo);
      return proximo;
    });
  }, [sincronizar]);

  return {
    cadastro: dados.cadastro,
    historico: dados.historico,
    resultados: dados.resultados,
    carregando,
    erroDeCarga,
    erroDeSync,
    recarregar,
    tentarSincronizar,
    atualizarCadastro,
    salvarSorteio,
    importar,
    removerSorteio,
    limparHistorico,
  };
}
