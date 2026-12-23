import { useState, useEffect, useCallback, useRef } from 'react';
import { Apelido, Metas, OperadorCadastro, RegistroHistoricoUra, ResultadoUra } from '../types/relatorioUra';
import { normalizarNome } from '../utils/calendario';
import { registrarNoHistorico } from '../utils/uraCalculo';
import { ConfigArgus, URL_PADRAO_ARGUS } from '../utils/argusApi';
import { apiRequest } from '../utils/apiClient';

interface RelatorioUraArmazenado {
  cadastro: OperadorCadastro[];
  apelidos: Apelido[];
  metas: Metas;
  historico: RegistroHistoricoUra[];
}

const VAZIO: RelatorioUraArmazenado = { cadastro: [], apelidos: [], metas: {}, historico: [] };

export function useRelatorioUra() {
  const [dados, setDados] = useState<RelatorioUraArmazenado>(VAZIO);
  const [argus, setArgusState] = useState<ConfigArgus>({ token: '', url: URL_PADRAO_ARGUS });
  const [carregando, setCarregando] = useState(true);
  const [erroDeCarga, setErroDeCarga] = useState('');
  const [erroDeSync, setErroDeSync] = useState('');
  const debounceTimerRef = useRef<number | null>(null);
  const hydratedRef = useRef(false);
  const pendingDadosRef = useRef<RelatorioUraArmazenado | null>(null);
  const pendingArgusRef = useRef<ConfigArgus | null>(null);
  const montadoRef = useRef(true);

  const carregar = useCallback(() => {
    setCarregando(true);
    setErroDeCarga('');
    return apiRequest<{ dados: RelatorioUraArmazenado | null; argus: ConfigArgus | null }>('/api/relatorio-ura')
      .then((res) => {
        if (!montadoRef.current) return;
        hydratedRef.current = true;
        setCarregando(false);
        if (res.dados && !pendingDadosRef.current) {
          setDados({
            cadastro: Array.isArray(res.dados.cadastro) ? res.dados.cadastro : [],
            apelidos: Array.isArray(res.dados.apelidos) ? res.dados.apelidos : [],
            metas: res.dados.metas && typeof res.dados.metas === 'object' ? res.dados.metas : {},
            historico: Array.isArray(res.dados.historico) ? res.dados.historico : [],
          });
        }
        if (res.argus && !pendingArgusRef.current) {
          setArgusState({
            token: String(res.argus.token ?? ''),
            url: String(res.argus.url ?? '') || URL_PADRAO_ARGUS,
          });
        }
      })
      .catch((err) => {
        if (!montadoRef.current) return;
        setCarregando(false);
        setErroDeCarga(err instanceof Error && err.message ? err.message : 'Não foi possível carregar o Relatório URA.');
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
        if (pendingDadosRef.current && hydratedRef.current) {
          void apiRequest('/api/relatorio-ura', {
            method: 'PUT',
            body: { dados: pendingDadosRef.current },
            keepalive: true,
          }).catch(() => {});
        }
      }
    };
  }, [carregar]);

  const mensagemErro = (err: unknown) =>
    err instanceof Error && err.message ? err.message : 'Falha ao salvar o Relatório URA.';

  const enviarDados = useCallback(async (proximo: RelatorioUraArmazenado) => {
    if (!hydratedRef.current) {
      pendingDadosRef.current = proximo;
      setErroDeSync('Os dados não foram carregados do servidor; alterações não foram salvas.');
      return;
    }
    try {
      await apiRequest('/api/relatorio-ura', { method: 'PUT', body: { dados: proximo } });
      if (pendingDadosRef.current === proximo) pendingDadosRef.current = null;
      if (montadoRef.current && !pendingArgusRef.current) setErroDeSync('');
    } catch (err) {
      pendingDadosRef.current = proximo;
      if (montadoRef.current) setErroDeSync(mensagemErro(err));
    }
  }, []);

  const enviarArgus = useCallback(async (novo: ConfigArgus) => {
    if (!hydratedRef.current) {
      pendingArgusRef.current = novo;
      setErroDeSync('Os dados não foram carregados do servidor; alterações não foram salvas.');
      return;
    }
    try {
      await apiRequest('/api/relatorio-ura', { method: 'PUT', body: { argus: novo } });
      if (pendingArgusRef.current === novo) pendingArgusRef.current = null;
      if (montadoRef.current && !pendingDadosRef.current) setErroDeSync('');
    } catch (err) {
      pendingArgusRef.current = novo;
      if (montadoRef.current) setErroDeSync(mensagemErro(err));
    }
  }, []);

  const sincronizarDados = useCallback(
    (proximo: RelatorioUraArmazenado, imediato = false) => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      pendingDadosRef.current = proximo;

      if (imediato) {
        void enviarDados(proximo);
      } else {
        debounceTimerRef.current = window.setTimeout(() => {
          debounceTimerRef.current = null;
          void enviarDados(proximo);
        }, 400);
      }
    },
    [enviarDados]
  );

  const atualizarArgus = useCallback(
    (novoArgus: ConfigArgus) => {
      setArgusState(novoArgus);
      pendingArgusRef.current = novoArgus;
      void enviarArgus(novoArgus);
    },
    [enviarArgus]
  );

  const recarregar = useCallback(() => {
    pendingDadosRef.current = null;
    pendingArgusRef.current = null;
    setErroDeSync('');
    return carregar();
  }, [carregar]);

  const tentarSincronizar = useCallback(() => {
    if (!hydratedRef.current) {
      void carregar();
      return;
    }
    if (pendingDadosRef.current) sincronizarDados(pendingDadosRef.current, true);
    if (pendingArgusRef.current) void enviarArgus(pendingArgusRef.current);
  }, [carregar, sincronizarDados, enviarArgus]);

  const atualizarCadastro = useCallback(
    (cadastro: OperadorCadastro[]) => {
      setDados((atual) => {
        const proximo = { ...atual, cadastro };
        sincronizarDados(proximo);
        return proximo;
      });
    },
    [sincronizarDados]
  );

  const atualizarApelidos = useCallback(
    (apelidos: Apelido[]) => {
      setDados((atual) => {
        const proximo = { ...atual, apelidos };
        sincronizarDados(proximo);
        return proximo;
      });
    },
    [sincronizarDados]
  );

  /** Liga um nome que aparece em algum sistema ao nome oficial do cadastro */
  const adicionarApelido = useCallback(
    (apelido: Apelido) => {
      setDados((atual) => {
        const proximo = {
          ...atual,
          apelidos: [
            ...atual.apelidos.filter((a) => normalizarNome(a.noSistema) !== normalizarNome(apelido.noSistema)),
            apelido,
          ],
        };
        sincronizarDados(proximo);
        return proximo;
      });
    },
    [sincronizarDados]
  );

  const atualizarMetas = useCallback(
    (metas: Metas) => {
      setDados((atual) => {
        const proximo = { ...atual, metas };
        sincronizarDados(proximo);
        return proximo;
      });
    },
    [sincronizarDados]
  );

  const salvarRelatorio = useCallback(
    (resultado: ResultadoUra) => {
      setDados((atual) => {
        const proximo = { ...atual, historico: registrarNoHistorico(atual.historico, resultado) };
        sincronizarDados(proximo);
        return proximo;
      });
    },
    [sincronizarDados]
  );

  /** Junta um histórico importado: os dias que já existem aqui são mantidos */
  const importarHistorico = useCallback(
    (importado: RegistroHistoricoUra[]): number => {
      const existentes = new Set(dados.historico.map((r) => r.data));
      const novos = importado.filter((r) => !existentes.has(r.data));
      const historico = [...dados.historico, ...novos].sort((a, b) => a.data.localeCompare(b.data));
      const proximo = { ...dados, historico };
      setDados(proximo);
      sincronizarDados(proximo, true);
      return new Set(novos.map((r) => r.data)).size;
    },
    [dados, sincronizarDados]
  );

  const removerDia = useCallback(
    (data: string) => {
      setDados((atual) => {
        const proximo = { ...atual, historico: atual.historico.filter((r) => r.data !== data) };
        sincronizarDados(proximo);
        return proximo;
      });
    },
    [sincronizarDados]
  );

  const limparHistorico = useCallback(() => {
    setDados((atual) => {
      const proximo = { ...atual, historico: [] };
      sincronizarDados(proximo);
      return proximo;
    });
  }, [sincronizarDados]);

  return {
    ...dados,
    argus,
    carregando,
    erroDeCarga,
    erroDeSync,
    recarregar,
    tentarSincronizar,
    atualizarArgus,
    atualizarCadastro,
    atualizarApelidos,
    adicionarApelido,
    atualizarMetas,
    salvarRelatorio,
    importarHistorico,
    removerDia,
    limparHistorico,
  };
}
