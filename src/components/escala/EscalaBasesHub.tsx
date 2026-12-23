import React, { useState, useRef, useEffect } from 'react';
import {
  Shuffle,
  CalendarDays,
  Users,
  Layers,
  Download,
  Copy,
  Check,
  AlertTriangle,
  Upload,
  FileDown,
  Trash2,
  History,
  ClipboardList,
  ArrowLeftRight,
  Undo2,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { NotificationType } from '../../types/task';
import { ImportacaoEscala, ResultadoSorteio } from '../../types/escala';
import { useEscalaBases } from '../../hooks/useEscalaBases';
import { useConfirm } from '../common/ConfirmDialogProvider';
import { copyTextToClipboard } from '../../utils/clipboard';
import {
  textoParaLista,
  realizarSorteio,
  ultimosSorteios,
  textoDaEscala,
  historicoParaCsv,
  gerarPlanilhaEscala,
  importarPlanilhaEscala,
  csvParaHistorico,
  RESERVA,
  SEM_LOTE,
} from '../../utils/escalaBases';
import {
  HORA_DA_TROCA,
  aplicarLoteComTrocas,
  basesLivresParaTroca,
  desfazerUltimaTroca,
  liberarForaDoCadastro,
  manterTrocasValidas,
  quemEstaNaBase,
  trocarBase,
  ultimaVezNaBase,
} from '../../utils/escalaTroca';
import { hojeIso, isoParaBr, diaDaSemana, ehFimDeSemana, feriado as feriadoDoDia, normalizarNome } from '../../utils/calendario';
import { useFeriados } from '../../hooks/useFeriados';
import { baixarTexto } from '../../utils/csvTexto';
import { baixarPlanilha } from '../../utils/planilhaColorida';

/** Hora local, HH:MM */
const horaAgora = () => new Date().toTimeString().slice(0, 5);

interface EscalaBasesHubProps {
  onNotify: (message: string, type?: NotificationType) => void;
}

export const EscalaBasesHub: React.FC<EscalaBasesHubProps> = ({ onNotify }) => {
  const {
    cadastro,
    historico,
    resultados,
    atualizarCadastro,
    salvarSorteio,
    importar,
    removerSorteio,
    limparHistorico,
    erroDeCarga,
    erroDeSync,
    recarregar,
    tentarSincronizar,
  } = useEscalaBases();
  const confirm = useConfirm();
  const pedirConfirmacao = (message: string) =>
    confirm({ title: 'Confirmar ação', message, confirmLabel: 'Confirmar', cancelLabel: 'Cancelar', variant: 'danger' });

  const [data, setData] = useState<string>(hojeIso);
  const [ausentes, setAusentes] = useState<string[]>([]);
  /** Base cuja troca está sendo escolhida */
  const [trocando, setTrocando] = useState<string | null>(null);
  const [isCopied, setIsCopied] = useState(false);

  // Os campos de texto do cadastro são editados livremente e só viram lista ao sair do campo
  const [textoBases, setTextoBases] = useState(cadastro.bases.join('\n'));
  const [textoPessoas, setTextoPessoas] = useState(cadastro.pessoas.join('\n'));

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Mantém os campos de texto em dia quando o cadastro muda por importação
  useEffect(() => {
    setTextoBases(cadastro.bases.join('\n'));
    setTextoPessoas(cadastro.pessoas.join('\n'));
  }, [cadastro]);

  // Ausentes que saíram do cadastro deixam de contar
  useEffect(() => {
    const cadastradas = new Set(cadastro.pessoas.map(normalizarNome));
    setAusentes((atual) => atual.filter((a) => cadastradas.has(normalizarNome(a))));
  }, [cadastro.pessoas]);

  const jaSorteado = historico.some((r) => r.data === data);
  const { feriados } = useFeriados();
  const feriado = data ? feriadoDoDia(data, feriados) : null;
  const disponiveis = cadastro.pessoas.length - ausentes.length;
  const podeSortear = Boolean(data) && cadastro.bases.length > 0 && disponiveis > 0;

  // Resultado da data escolhida: o completo (guardado ao sortear) ou o reconstruído do histórico
  const resultado: ResultadoSorteio | null =
    resultados[data] ??
    (jaSorteado
      ? {
          data,
          atribuicoes: historico.filter((r) => r.data === data).map(({ base, responsavel }) => ({ base, responsavel })),
          ausentes: [],
          semBase: [],
          avisos: [],
        }
      : null);

  // Tirou alguém do cadastro: a base dele na escala de hoje vira reserva (as outras não mudam)
  useEffect(() => {
    if (!resultado || data !== hojeIso()) return;
    const novo = liberarForaDoCadastro(resultado, cadastro.pessoas);
    if (novo === resultado) return;
    const liberadas = novo.atribuicoes.filter((a, i) => a.responsavel !== resultado.atribuicoes[i].responsavel).map((a) => a.base);
    salvarSorteio(novo);
    onNotify(`Escala de hoje atualizada pelo cadastro. Virou reserva: ${liberadas.join(', ')}.`, 'info');
  }, [cadastro.pessoas, resultados, historico, data]);

  const basesDaTabela = cadastro.bases.length > 0 ? cadastro.bases : [...new Set(historico.map((r) => r.base))];
  const ultimos = ultimosSorteios(historico, basesDaTabela);

  const handleToggleAusente = (pessoa: string) => {
    setAusentes((atual) =>
      atual.includes(pessoa) ? atual.filter((p) => p !== pessoa) : [...atual, pessoa]
    );
  };

  const handleSortear = async () => {
    if (!podeSortear) return;

    if (jaSorteado) {
      const confirmado = await pedirConfirmacao(
        `Já existe escala para ${isoParaBr(data)}. Deseja refazer (por exemplo, depois de marcar um ausente) e substituir?`
      );
      if (!confirmado) return;
    }

    try {
      const trocas = resultado?.trocas ?? [];
      const novo = manterTrocasValidas(realizarSorteio(cadastro, historico, data, ausentes, feriados), trocas);
      salvarSorteio(novo);
      setTrocando(null);
      const perdidas = trocas.length - (novo.trocas ?? []).length;
      if (perdidas > 0) onNotify(`Escala refeita. ${perdidas} troca(s) de base não valem mais e saíram: confira.`, 'info');
      else onNotify(`Bases sorteadas para ${isoParaBr(data)}!`, 'success');
    } catch (err: any) {
      onNotify(err.message || 'Não foi possível fazer o sorteio.', 'error');
    }
  };

  // Lote acabou / lote novo: marca a base e, se a escala do dia já existe, refaz na hora
  const semLote = cadastro.semLote ?? [];
  const handleLote = (base: string, acabou: boolean) => {
    const chave = normalizarNome(base);
    const lista = acabou ? [...semLote.filter((b) => normalizarNome(b) !== chave), base] : semLote.filter((b) => normalizarNome(b) !== chave);
    atualizarCadastro({ semLote: lista });
    setTrocando(null);
    if (resultado?.trocas?.length) {
      const novo = aplicarLoteComTrocas(resultado, base, acabou, horaAgora(), lista);
      salvarSorteio(novo);
      const quem = acabou ? quemEstaNaBase(resultado, base) : null;
      const destino = novo.trocas!.length > resultado.trocas.length ? novo.trocas![novo.trocas!.length - 1].para : null;
      if (quem && !destino) onNotify(`${base}: lote acabou e não há base livre para ${quem}.`, 'info');
      else if (quem) onNotify(`${base}: lote acabou. ${quem} foi para ${destino}.`, 'success');
      else onNotify(acabou ? `${base}: lote acabou.` : `${base}: lote novo.`, 'success');
      return;
    }
    if (resultado && jaSorteado) {
      try {
        salvarSorteio(realizarSorteio({ ...cadastro, semLote: lista }, historico, data, resultado.ausentes, feriados));
      } catch (err: any) {
        onNotify(err.message || 'Não foi possível refazer a escala.', 'error');
        return;
      }
    }
    onNotify(acabou ? `${base}: lote acabou. A equipe foi para a reserva do dia.` : `${base}: lote novo, volta para o rodízio.`, 'success');
  };

  // Troca da base do dia, a pedido do supervisor
  const ehHoje = data === hojeIso();
  const livres = resultado ? basesLivresParaTroca(resultado, semLote) : [];
  const handleTrocar = (de: string, para: string) => {
    if (!resultado) return;
    const hora = horaAgora();
    if (
      hora < HORA_DA_TROCA &&
      !window.confirm(`A troca de base vale a partir das ${HORA_DA_TROCA} e agora são ${hora}. Trocar mesmo assim?`)
    ) {
      return;
    }
    try {
      const novo = trocarBase(resultado, de, para, hora, semLote);
      salvarSorteio(novo);
      setTrocando(null);
      onNotify(`${quemEstaNaBase(resultado, de)} trocou ${de} por ${para}.`, 'success');
    } catch (err: any) {
      onNotify(err.message || 'Não foi possível trocar a base.', 'error');
    }
  };

  const handleDesfazerTroca = () => {
    if (!resultado) return;
    salvarSorteio(desfazerUltimaTroca(resultado));
    setTrocando(null);
    onNotify('Última troca desfeita.', 'success');
  };

  const handleCopiar = async () => {
    if (!resultado) return;
    try {
      if (!(await copyTextToClipboard(textoDaEscala(resultado)))) throw new Error('clipboard');
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2500);
      onNotify('Escala copiada! É só colar no chat ou no e-mail.', 'success');
    } catch {
      onNotify('Não foi possível copiar para a área de transferência.', 'error');
    }
  };

  const handleBaixarPlanilha = async () => {
    if (!resultado) return;
    try {
      const livro = await gerarPlanilhaEscala(resultado, historico, basesDaTabela);
      await baixarPlanilha(livro, `escala_${resultado.data}.xlsx`);
      onNotify('Download da planilha iniciado!', 'success');
    } catch (err: any) {
      onNotify(`Erro ao gerar a planilha: ${err.message}`, 'error');
    }
  };

  const handleExportarHistorico = () => {
    if (historico.length === 0) return;
    baixarTexto(historicoParaCsv(historico), 'historico_escalas.csv');
    onNotify('Histórico exportado (compatível com o BENZAITEN).', 'success');
  };

  const handleRemoverSorteio = async () => {
    if (!jaSorteado) return;
    const confirmado = await pedirConfirmacao(`Apagar o sorteio de ${isoParaBr(data)} do histórico?`);
    if (!confirmado) return;
    removerSorteio(data);
    onNotify(`Sorteio de ${isoParaBr(data)} apagado.`, 'success');
  };

  const handleLimparHistorico = async () => {
    if (historico.length === 0) return;
    const confirmado = await pedirConfirmacao(
      'Apagar TODO o histórico? Sem ele, o rodízio recomeça pela ordem do cadastro.\n\nDica: exporte o histórico antes.'
    );
    if (!confirmado) return;
    limparHistorico();
    onNotify('Histórico apagado.', 'success');
  };

  // Importa a planilha antiga (.xlsm), o bases.xlsx ou o historico_escalas.csv do BENZAITEN
  const handleImportarArquivo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const arquivo = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!arquivo) return;

    try {
      let importacao: ImportacaoEscala;
      if (arquivo.name.toLowerCase().endsWith('.csv')) {
        importacao = { cadastro: null, registros: csvParaHistorico(await arquivo.text()) };
      } else {
        const livro = XLSX.read(await arquivo.arrayBuffer(), { type: 'array' });
        importacao = importarPlanilhaEscala(livro);
      }

      if (cadastro.bases.length + cadastro.pessoas.length > 0 && importacao.cadastro) {
        const confirmado = await pedirConfirmacao(
          `O arquivo traz um cadastro com ${importacao.cadastro.bases.length} bases e ${importacao.cadastro.pessoas.length} pessoas. Substituir o cadastro atual?`
        );
        if (!confirmado) importacao = { ...importacao, cadastro: null };
      }

      const diasNovos = importar(importacao);
      const partes = [
        importacao.cadastro ? `cadastro com ${importacao.cadastro.bases.length} bases e ${importacao.cadastro.pessoas.length} pessoas` : '',
        importacao.registros.length > 0 ? `${diasNovos} dia(s) novo(s) no histórico` : '',
      ].filter(Boolean);
      onNotify(`Importado: ${partes.join(' e ') || 'nada novo'}.`, 'success');
    } catch (err: any) {
      onNotify(`Erro ao importar: ${err.message || 'arquivo ilegível'}`, 'error');
    }
  };

  return (
    <div className="formatter-root">
      {(erroDeCarga || erroDeSync) && (
        <div className="sync-error-banner" role="alert">
          <span className="sync-error-banner__message">{erroDeCarga || erroDeSync}</span>
          <button type="button" onClick={() => (erroDeCarga ? void recarregar() : tentarSincronizar())}>
            Tentar novamente
          </button>
        </div>
      )}
      {/* Cabeçalho */}
      <header className="formatter-header">
        <div className="formatter-header-info">
          <p className="eyebrow">AUTOMAÇÕES & DADOS</p>
          <h1>
            <Shuffle size={32} />
            Escala de Bases — Ativo
          </h1>
          <p>
            Rodízio diário das bases entre os grupos dos supervisores: a cada dia, cada pessoa anda uma base para
            frente, então ninguém repete uma base antes de passar por todas. Mesmas regras do BENZAITEN e da
            planilha de escala, com tudo salvo no servidor do BenHermes.
          </p>
        </div>

        <div className="task-count">
          <span className="task-count-number">{new Set(historico.map((r) => r.data)).size}</span>
          <span className="task-count-label">sorteios no histórico</span>
        </div>
      </header>

      <input
        type="file"
        ref={fileInputRef}
        onChange={handleImportarArquivo}
        accept=".xlsm,.xlsx,.xls,.csv"
        style={{ display: 'none' }}
      />

      {/* Cadastro vazio: orientação inicial */}
      {cadastro.bases.length === 0 && cadastro.pessoas.length === 0 && (
        <div className="formatter-dropzone" onClick={() => fileInputRef.current?.click()} role="button" tabIndex={0}>
          <div className="formatter-dropzone-icon-box">
            <Upload size={36} />
          </div>
          <div className="formatter-dropzone-title">Primeira vez? Importe a planilha antiga da escala</div>
          <div className="formatter-dropzone-subtitle">
            Escala_Bases_Ativo2.xlsm (cadastro + histórico), bases.xlsx ou historico_escalas.csv do BENZAITEN.
            Ou preencha o cadastro mais abaixo.
          </div>
          <div className="formatter-dropzone-tags">
            <span className="formatter-format-tag">.XLSM</span>
            <span className="formatter-format-tag">.XLSX</span>
            <span className="formatter-format-tag">.CSV</span>
          </div>
        </div>
      )}

      {/* Sorteio do dia */}
      <div className="formatter-card">
        <div className="formatter-card-header">
          <h2 className="formatter-card-title">
            <CalendarDays size={20} />
            Sorteio do dia
          </h2>
          <div className="badge-wrapper">
            <span className="badge badge-muted">
              {cadastro.bases.length} bases • {disponiveis} de {cadastro.pessoas.length} pessoas disponíveis
            </span>
          </div>
        </div>

        <div className="escala-sorteio-grid">
          <div className="formatter-mapping-field mapped">
            <label htmlFor="escala-data" className="formatter-field-label">
              Data do sorteio
            </label>
            <input
              id="escala-data"
              type="date"
              className="formatter-select"
              value={data}
              onChange={(e) => {
                setData(e.target.value);
                setTrocando(null);
              }}
            />
            {data && (
              <div className="formatter-field-sample">
                <span>{diaDaSemana(data)}</span>
                {jaSorteado && ' • já sorteado'}
              </div>
            )}
          </div>

          <div className="formatter-mapping-field mapped">
            <div className="formatter-field-label">Ausentes hoje (clique para marcar)</div>
            {cadastro.pessoas.length === 0 ? (
              <div className="formatter-field-sample">Cadastre as pessoas mais abaixo.</div>
            ) : (
              <div className="formatter-sheets-list">
                {cadastro.pessoas.map((pessoa) => (
                  <button
                    key={pessoa}
                    type="button"
                    className={`formatter-sheet-pill escala-pessoa-pill ${ausentes.includes(pessoa) ? 'ausente' : ''}`}
                    onClick={() => handleToggleAusente(pessoa)}
                    title={ausentes.includes(pessoa) ? 'Ausente: fica fora do sorteio' : 'Presente'}
                  >
                    {pessoa}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {data && (ehFimDeSemana(data) || feriado) && (
          <div className="escala-aviso">
            <AlertTriangle size={16} />
            {feriado ? `${isoParaBr(data)} é feriado (${feriado}).` : `${isoParaBr(data)} cai no fim de semana.`}
          </div>
        )}

        <div className="formatter-actions-buttons">
          <button type="button" className="btn btn-primary" onClick={handleSortear} disabled={!podeSortear}>
            <Shuffle size={16} />
            {jaSorteado ? 'Refazer a escala' : 'Gerar escala do dia'}
          </button>
        </div>
      </div>

      {/* Resultado */}
      {resultado && (
        <div className="formatter-card">
          <div className="formatter-card-header">
            <h2 className="formatter-card-title">
              <ClipboardList size={20} />
              Escala de {isoParaBr(resultado.data)} ({diaDaSemana(resultado.data)})
            </h2>
            <div className="formatter-actions-buttons escala-acoes">
              <button type="button" className="btn btn-secondary" onClick={handleCopiar}>
                {isCopied ? <Check size={16} /> : <Copy size={16} />}
                {isCopied ? 'Copiado!' : 'Copiar texto'}
              </button>
              <button type="button" className="btn btn-primary" onClick={handleBaixarPlanilha}>
                <Download size={16} />
                Baixar planilha
              </button>
            </div>
          </div>

          <div className="formatter-table-scroll">
            <table className="formatter-table">
              <thead>
                <tr>
                  <th>Base</th>
                  <th>Responsável</th>
                  <th>Lote</th>
                  <th>Troca</th>
                </tr>
              </thead>
              <tbody>
                {resultado.atribuicoes.map((a) => {
                  const acabou = semLote.some((b) => normalizarNome(b) === normalizarNome(a.base));
                  const atual = quemEstaNaBase(resultado, a.base);
                  const saiu = resultado.trocas?.find((t) => t.de === a.base);
                  const chegou = resultado.trocas?.find((t) => t.para === a.base);
                  const reserva = a.responsavel === RESERVA && !chegou;
                  return (
                    <tr key={a.base} className={reserva ? 'escala-linha-reserva' : acabou ? 'escala-linha-sem-lote' : ''}>
                      <td>{a.base}</td>
                      <td>
                        {saiu ? (
                          <span className="escala-troca-saiu">
                            {saiu.responsavel} até {saiu.hora}
                          </span>
                        ) : chegou ? (
                          <>
                            <strong>{chegou.responsavel}</strong> <span className="escala-troca-nota">desde {chegou.hora}</span>
                          </>
                        ) : a.responsavel === RESERVA ? (
                          <span className="escala-etiqueta reserva">Reserva do dia</span>
                        ) : a.responsavel === SEM_LOTE ? (
                          <span className="escala-etiqueta sem-lote">Sem lote</span>
                        ) : (
                          <strong>{a.responsavel}</strong>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className={`btn btn-secondary escala-botao-lote ${acabou ? '' : 'acabou'}`}
                          onClick={() => handleLote(a.base, !acabou)}
                        >
                          {acabou ? 'Lote novo' : 'Lote acabou'}
                        </button>
                      </td>
                      <td>
                        {!atual || !ehHoje ? (
                          <span className="formatter-cell-empty">-</span>
                        ) : trocando === a.base ? (
                          <div className="escala-troca-opcoes">
                            {livres.map((livre) => {
                              const ultima = ultimaVezNaBase(historico, resultados, atual, livre, data);
                              return (
                                <button
                                  key={livre}
                                  type="button"
                                  className="btn btn-primary escala-botao-lote"
                                  onClick={() => handleTrocar(a.base, livre)}
                                >
                                  {livre}
                                  <small>{ultima ? `última vez ${isoParaBr(ultima)}` : 'nunca trabalhou'}</small>
                                </button>
                              );
                            })}
                            <button type="button" className="btn btn-secondary escala-botao-lote" onClick={() => setTrocando(null)}>
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary escala-botao-lote"
                            onClick={() =>
                              livres.length > 0
                                ? setTrocando(a.base)
                                : onNotify('Não há base livre para troca: todas já têm responsável hoje ou estão sem lote.', 'info')
                            }
                          >
                            <ArrowLeftRight size={14} />
                            Trocar base
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {(resultado.trocas ?? []).length > 0 && (
            <div className="formatter-field-sample escala-trocas-do-dia">
              <span>Trocas do dia: {resultado.trocas!.map((t) => `${t.responsavel}: ${t.de} → ${t.para} (${t.hora})`).join(' • ')}</span>
              <button type="button" className="btn btn-secondary escala-botao-lote" onClick={handleDesfazerTroca}>
                <Undo2 size={14} />
                Desfazer última
              </button>
            </div>
          )}

          {resultado.ausentes.length > 0 && (
            <div className="formatter-field-sample">
              Ausentes: <span>{resultado.ausentes.join(', ')}</span>
            </div>
          )}

          {resultado.avisos.map((aviso) => (
            <div key={aviso} className="escala-aviso">
              <AlertTriangle size={16} />
              {aviso}
            </div>
          ))}
        </div>
      )}

      {/* Últimos sorteios */}
      <div className="formatter-table-wrapper">
        <div className="formatter-table-header-bar">
          <div className="formatter-table-header-title">
            <History size={18} />
            <span>Últimos sorteios</span>
          </div>
          <div className="formatter-actions-buttons escala-acoes">
            <button type="button" className="btn btn-secondary" onClick={() => fileInputRef.current?.click()}>
              <Upload size={16} />
              Importar
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleExportarHistorico}
              disabled={historico.length === 0}
            >
              <FileDown size={16} />
              Exportar histórico
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleRemoverSorteio} disabled={!jaSorteado}>
              <Trash2 size={16} />
              Apagar dia {data ? isoParaBr(data) : ''}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={handleLimparHistorico}
              disabled={historico.length === 0}
            >
              <Trash2 size={16} />
              Limpar tudo
            </button>
          </div>
        </div>

        {ultimos.length === 0 ? (
          <div className="formatter-table-footer-note">
            <span>Nenhum sorteio registrado ainda.</span>
          </div>
        ) : (
          <div className="formatter-table-scroll">
            <table className="formatter-table">
              <thead>
                <tr>
                  <th>Data</th>
                  {basesDaTabela.map((base) => (
                    <th key={base}>{base}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ultimos.map((linha) => (
                  <tr key={linha.data} className={linha.data === data ? 'escala-linha-destaque' : ''}>
                    <td style={{ fontWeight: 600 }}>{isoParaBr(linha.data)}</td>
                    {linha.responsaveis.map((pessoa, i) => (
                      <td key={basesDaTabela[i]}>{pessoa || <span className="formatter-cell-empty">-</span>}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Cadastro */}
      <div className="formatter-card">
        <div className="formatter-card-header">
          <h2 className="formatter-card-title">
            <Users size={20} />
            Cadastro
          </h2>
          <div className="badge-wrapper">
            <span className="badge badge-muted">Um item por linha • salvo ao sair do campo</span>
          </div>
        </div>

        <div className="escala-cadastro-grid">
          <div className="formatter-mapping-field mapped">
            <label htmlFor="escala-bases" className="formatter-field-label">
              <Layers size={14} style={{ display: 'inline', marginRight: 6 }} />
              Bases ({cadastro.bases.length})
            </label>
            <textarea
              id="escala-bases"
              className="formatter-select escala-textarea"
              value={textoBases}
              onChange={(e) => setTextoBases(e.target.value)}
              onBlur={() => atualizarCadastro({ bases: textoParaLista(textoBases) })}
              placeholder={'BASE 1\nBASE 2'}
            />
          </div>

          <div className="formatter-mapping-field mapped">
            <label htmlFor="escala-pessoas" className="formatter-field-label">
              <Users size={14} style={{ display: 'inline', marginRight: 6 }} />
              Pessoas / grupos ({cadastro.pessoas.length})
            </label>
            <textarea
              id="escala-pessoas"
              className="formatter-select escala-textarea"
              value={textoPessoas}
              onChange={(e) => setTextoPessoas(e.target.value)}
              onBlur={() => atualizarCadastro({ pessoas: textoParaLista(textoPessoas) })}
              placeholder={'FULANO\nJOANA SOUSA'}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
