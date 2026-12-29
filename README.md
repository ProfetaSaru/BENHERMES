<div align="center">

# ⚡ BenHermes

### Hub de automações e relatórios da operação

Escala de bases, relatório de produtividade da URA, formatador de planilhas e relatórios de atividades,<br>
tudo pelo navegador, sem instalar nada no computador de quem usa.

[![Testes e build](https://github.com/ProfetaSaru/BENHERMES/actions/workflows/ci.yml/badge.svg)](https://github.com/ProfetaSaru/BENHERMES/actions/workflows/ci.yml)
![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)
![Vitest](https://img.shields.io/badge/testes-Vitest-6E9F18?logo=vitest&logoColor=white)
[![Vercel](https://img.shields.io/badge/no_ar-benhermes.vercel.app-000000?logo=vercel&logoColor=white)](https://benhermes.vercel.app)

**[🌐 Abrir o BenHermes](https://benhermes.vercel.app)**

</div>

> [!IMPORTANT]
> **O BenHermes é o sistema principal da operação.** A escala de bases e o relatório da URA, que antes rodavam no
> **BENZAITEN** (Python), agora vivem aqui. O BENZAITEN fica **congelado como reserva**: não recebe mudanças novas.
> Veja [BenHermes × BENZAITEN](#-benhermes--benzaiten).

---

## 📑 Sumário

| | |
|---|---|
| 🧭 [Ferramentas](#-ferramentas) | 🔒 [Onde ficam os dados](#-onde-ficam-os-dados) |
| ☀️ [Rotina diária](#️-rotina-diária) | 🧪 [Testes e checagem automática](#-testes-e-checagem-automática) |
| 🎲 [Escala de Bases](#-escala-de-bases-ativo) | 🚀 [Como executar localmente](#-como-executar-localmente) |
| 📞 [Relatório URA](#-relatório-de-produtividade-ura) | 🏗️ [Arquitetura](#️-arquitetura) |
| 🔌 [API do Argus](#-api-do-argus) | 🐉 [BenHermes × BENZAITEN](#-benhermes--benzaiten) |
| 💬 [Controle de WhatsApps](#-controle-de-whatsapps) | 🛠️ [Tecnologias](#️-tecnologias) |
| ⚙️ [Configurações (feriados)](#️-configurações-do-hub) | 🔌 [Integração com o BenCalls](#-integração-com-o-bencalls) |
| 📋 [Central de Relatórios](#-central-de-relatórios) | 📊 [Formatador de Planilhas](#-formatador-de-planilhas) |
| 🏆 [Ranking de Contratos](#-ranking-de-contratos) | |

---

## 🧭 Ferramentas

| | Ferramenta | Para que serve | Quando usar |
|:-:|---|---|---|
| 🎲 | **Escala de Bases** | Rodízio diário das bases do INSS entre os grupos dos supervisores do Ativo | Todo dia útil, de manhã |
| 📞 | **Relatório URA** | TMA, TMO, leads, custo, vendas e clientes por operador e equipe, com setas e cores | Todo dia útil (relatório do dia anterior) |
| 🏆 | **Ranking de Contratos** | Ranking diário de contratos pagos (vendedores e supervisores), com os comentários do FEEDBACK, a planilha de sempre e a legenda do dia. Só o Admin vê | Todo dia útil, para mandar no grupo |
| 💬 | **Controle de WhatsApps** | Mapa das mesas com a situação do WhatsApp de cada baia, os celulares, o ciclo do banimento, a manutenção com o texto do grupo, as estatísticas e a planilha | Na manutenção (manhã e almoço) e sempre que um número cair ou voltar |
| 📊 | **Formatador de Planilhas** | Converte qualquer planilha no CSV de mailing `CPF;BENEFICIO;NOME;TELEFONE1..5` | Quando chega uma base nova |
| 📋 | **Central de Relatórios** | Relatórios de atividades e formulários a partir de modelos Markdown | No fim do expediente |
| 🗂️ | **Histórico & Arquivos** | Relatórios de atividades salvos, com restauração completa | Quando precisar rever um dia |
| ⚙️ | **Configurações do Hub** | Feriados locais (Carnaval, municipais...) que valem para todas as ferramentas | Uma vez por ano, ou quando surgir feriado |

---

## ☀️ Rotina diária

```mermaid
flowchart LR
    A([☀️ Início do dia]) --> B[🎲 Escala de Bases<br/>marcar ausentes → Gerar escala do dia]
    B --> C[📋 Copiar texto<br/>e mandar no chat]
    A --> D[📞 Relatório URA]
    D --> E[🔌 Baixar do Argus<br/>desempenho, leads e operadores]
    D --> F[📂 Arrastar tarifação<br/>VENDITORE + 4NET e esteira]
    E --> G[▶️ Gerar relatório]
    F --> G
    G --> H[📋 Copiar tabela<br/>ou ⬇️ Baixar planilha]
    A --> I[💬 Controle de WhatsApps<br/>🔧 manutenção 9h e 13h]
    A --> K[🏆 Ranking de Contratos<br/>2 esteiras → Gerar ranking]
    K --> L[⬇️ Baixar planilha<br/>📋 Copiar legenda]
    I --> J[📋 Copiar texto<br/>e mandar com os vídeos]
```

- [ ] **Escala:** abrir **Escala de Bases**, clicar nos nomes de quem faltou e em **Gerar escala do dia**. Depois, **Copiar texto** para o chat.
- [ ] **Relatório:** abrir **Relatório URA** (a data já vem como o dia útil anterior), clicar em **Baixar do Argus**, arrastar a tarifação e a esteira, digitar o **valor real da fatura** de cada tarifação (se já tiver) e clicar em **Gerar relatório**.
- [ ] **Entregar:** **Copiar tabela** (cola com as cores no Excel e no Outlook) ou **Baixar planilha**.
- [ ] **Ranking:** **Ranking de Contratos** → arrastar as duas esteiras (Andamento e Pagamento) → **Gerar ranking** →
  **Baixar planilha** e **📋 Copiar** a legenda para o grupo.
- [ ] **Manutenção dos WhatsApps (manhã e almoço da operação):** **Controle de WhatsApps** → **🔧 Iniciar manutenção** →
  conferir celular por celular → **Concluir** → **📋 Copiar** o texto e mandar no grupo com os vídeos.

> [!TIP]
> Os arquivos são reconhecidos **pelas colunas**: o nome do arquivo não importa, e dá para arrastar todos de uma vez.

---

## 🎲 Escala de Bases (Ativo)

A escala é um **rodízio**: a cada dia, cada pessoa anda **uma base para frente** e volta para a primeira depois da
última. Assim **ninguém repete uma base antes de passar por todas**.

```
              NOTA 0     NOTA 1     NOTA 2     NOTA 3
  21/10       ANA        BRUNO      CARLA      DIEGO
  22/10       DIEGO      ANA        BRUNO      CARLA      ← cada um andou uma base
  23/10       CARLA      DIEGO      ANA        BRUNO
```

**Quinta base e reserva do dia.** Com mais bases que equipes (por exemplo, 5 lotes para 4 equipes), a base que sobra
fica como **Reserva do dia**, e ela muda todo dia. Com 5 bases, em 5 dias úteis seguidos ninguém repete base: a semana
inteira sem trabalhar duas vezes o mesmo lote.

**Trocar base.** A partir das 14:00, o supervisor pode pedir outra base: na escala de hoje, **Trocar base** mostra só as
bases que ninguém trabalhou no dia. A troca fica anotada com a hora (e sai no texto do chat e na planilha), sem mexer no
rodízio dos próximos dias.

<details>
<summary><b>📐 Regras completas do rodízio</b></summary>

| Regra | Como funciona |
|---|---|
| 🔁 Ponto de partida | O último dia **completo** do histórico (todas as bases preenchidas, ninguém repetido). Sem histórico, começa pela ordem do cadastro |
| 📅 Dias | Conta escalas, não dias do calendário: de sexta para segunda é um passo só |
| 🚫 Ausentes | A base de quem faltou vai para quem está com **menos bases** (de preferência quem não teve essa base no dia anterior). Quando a pessoa volta, ela **retoma a posição dela**, como se não tivesse faltado |
| ➖ Menos pessoas que bases | Algumas pessoas ficam com uma base a mais (nunca duas a mais) |
| ➕ Mais pessoas que bases | Quem fica sem base também entra no rodízio: cada dia é a vez de um |
| 🆕 Pessoa nova | Entra no lugar de quem saiu ou da reserva; sem reserva, no fim da roda |
| 👋 Quem sai do cadastro | Deixa a reserva no lugar; os outros seguem andando uma base, sem repetir |
| 🔄 Refazer o dia | Dá o mesmo resultado (o rodízio não é aleatório), a não ser que os ausentes mudem |
| 🎉 Feriados | Aviso de fim de semana, feriado nacional e feriado local cadastrado em [Configurações](#️-configurações-do-hub) |

</details>

<details>
<summary><b>📥 Importar e exportar</b></summary>

- **Importar:** a planilha antiga `Escala_Bases_Ativo2.xlsm` (cadastro + histórico), o `bases.xlsx` ou o `historico_escalas.csv` do BENZAITEN. Dias que já existem não são sobrescritos.
- **Exportar histórico:** CSV `Data;Base;Responsavel`, o mesmo formato do BENZAITEN. **Faça de vez em quando, como backup.**
- **Baixar planilha:** `.xlsx` colorido com a escala do dia e os últimos 10 dias.

</details>

---

## 📞 Relatório de Produtividade URA

| Coluna | De onde vem |
|---|---|
| **TMA / TMO** | Argus › Desempenho (TMA e TME), média ponderada pelos atendimentos de cada sessão |
| **Leads atendidos/URA** | Argus › Desempenho do dia: atendimentos de cada operador, sem os robôs |
| **Custo total** | Tarifação VENDITORE + 4NET: custo do operador + **rateio do custo dos robôs da URA** pelos leads. Com o valor real da fatura, corrigido na mesma proporção |
| **Vendas geral** | Esteira Vanguard: soma do Valor Contrato nas etapas Andamento, Pendente e Pago |
| **Clientes efetivados** | Esteira Vanguard: CPFs únicos nas etapas Andamento e Pago |
| **Custo por CPF / Produção por lead** | Custo ÷ clientes / vendas ÷ leads |

Ordem: quem mais vendeu primeiro (empate: mais leads), depois o total de cada equipe (a equipe é o primeiro nome do
supervisor), o total dos operadores, as ligações sem derivação e o total geral.

<details>
<summary><b>🎨 Setas e cores (o que muda sozinho)</b></summary>

| | Com o histórico/metas | Sem nada configurado |
|---|---|---|
| **▲▼ Setas** | Comparação com o relatório do dia útil anterior salvo no histórico | A comparação é **montada sozinha**: leads do dia anterior pela API do Argus e vendas pela esteira. O custo fica sem comparação, e a coluna some |
| **🟩🟨🟥 Cores** | Metas preenchidas em Configurações do relatório (verde atingiu, vermelho abaixo do limite) | **Automáticas por terços**: o melhor terço do dia fica verde, o do meio amarelo e o pior vermelho |

Setas: **verde é bom** (mais leads e vendas, menos custo); vermelho é ruim. TMA, TMO e custo por CPF zerados ficam sem cor.

</details>

<details>
<summary><b>🧾 Conferência, apelidos e metas</b></summary>

- **Valor real das tarifações:** o Argus costuma só estimar o custo. Em **Gerar relatório**, digite o total da fatura da VENDITORE e da 4NET (a operadora é reconhecida pelo nome do arquivo). Cada linha daquela tarifação (operadores, robôs, sem derivação) é multiplicada por *real ÷ estimado*: o total bate com a fatura e a divisão entre os operadores continua a mesma. Em branco, vale o valor do Argus. A conferência e a planilha mostram o valor estimado e o usado.
- **Conferência:** de onde veio cada número, arquivos ignorados (de outro dia), custos que batem com a tarifação, nomes sem vínculo e ex-colaboradores.
- **Apelidos:** quando um nome aparece diferente em algum sistema (ex.: `KARLA CRUZ` × `CARLA CRUZ`), escolha "É a mesma pessoa que..." na conferência e o relatório é gerado de novo.
- **Metas:** em Configurações do relatório, por indicador, com sentido (maior/menor é melhor) e limites verde e vermelho.
- **Histórico:** guarda só os totais de cada dia. Pode importar o `relatorio_ura.csv`, o `operadores.xlsx` e o `metas.xlsx` do BENZAITEN.
- **Exportações manuais têm prioridade:** se você arrastar uma exportação do Argus do mesmo tipo de um download da API (ex.: leads), ela **substitui** a da API, em vez de somar.

</details>

---

## 🔌 API do Argus

O botão **Baixar do Argus** traz o desempenho (TMA/TME), os leads e o cadastro de operadores do dia. A **tarifação
continua manual**, porque não existe na API.

```mermaid
sequenceDiagram
    participant N as 🌐 Navegador
    participant P as 🌉 Ponte /api/argus<br/>(Vercel ou npm run dev)
    participant A as 📡 API do Argus
    N->>P: POST /api/argus?caminho=... (token no cabeçalho)
    P->>P: só 3 endereços permitidos
    P->>A: Token-Signature (TLS normal → TLS compatível se preciso)
    A-->>P: resposta
    P->>P: descarta CPF, e-mail, login, RE e ramal
    P-->>N: só o que o relatório usa
```

<details>
<summary><b>🛡️ Regras da ponte e diagnóstico</b></summary>

- O navegador não consegue chamar o Argus direto (CORS e TLS antigo). A ponte, [`server/argusProxy.ts`](server/argusProxy.ts), roda no servidor do Vite (`npm run dev`/`preview`) e na função da Vercel [`api/argus.ts`](api/argus.ts).
- Se o servidor do Argus recusar a conexão normal, ela tenta o **modo compatível** (TLS antigo), com o **certificado sempre verificado**.
- Repassa só `report/desempenhoresumido`, `cmd/listargrupos` e `cmd/listarusuarios`, e **não grava nem registra nada**.
- **Leads:** desempenho geral do dia, sem os robôs (`OPER VIRTUAL`). O filtro pelo grupo RECEPTIVO - URA trazia só quem **está** no grupo (346 de 2.985 leads em 20/10/2026).
- **Diagnóstico dos leads** (Configurações do relatório): CSV com os leads de cada operador por filtro, sessões e datas. Serve para comparar com a exportação manual. Sem dados de clientes.

</details>

---

## 🏆 Ranking de Contratos

Ranking diário de **contratos pagos** de vendedores e supervisores, no mesmo formato da aba RELATORIO da planilha
`Ranking_relatorio_com_comentarios_OFICIAL.xlsm`: as mesmas contas da macro, a mesma planilha, os comentários da coluna
**FEEDBACK** e a **legenda do dia** pronta para colar no grupo. **Só o Admin** vê a ferramenta.

1. Exporte as duas esteiras do dia (**Andamento** e **Pagamento**, em `.csv`) e arraste as duas na área de arquivos.
   Cada uma é reconhecida pela coluna *Etapa*; o nome do arquivo não importa.
2. Confira o **dia do ranking** (vem hoje) e clique em **Gerar ranking**.
3. Confira a prévia (azul ≥ 100% da meta, verde ≥ 70%, preto abaixo; ELEGÍVEL em verde/vermelho) e a etiqueta de
   quem escreveu os comentários. **Refazer comentários** pede frases novas.
4. **Baixar planilha** (`ranking_AAAA-MM-DD.xlsx`) e **📋 Copiar** a legenda.

> [!NOTE]
> As esteiras (que têm **CPF de clientes**) são lidas **só no navegador** e não vão para o servidor. O histórico guarda
> apenas o ranking pronto (nomes, valores, frases e legenda) — até 120 dias, e gerar de novo a mesma data pede confirmação.

<details>
<summary><b>⚙️ Configuração (metas, feriados e pessoas)</b></summary>

Em **Configuração do ranking**, no fim da página: **Importar config.json** (o mesmo arquivo do pacote em Python) ou
preencha os campos e **Salvar**. A configuração fica no servidor e vale para quem for Admin.

| Campo | O que é |
|---|---|
| **Metas CLT / Estágio** | Meta e início do bônus de vendedor e supervisor, e a meta de cartão |
| **Meta geral** | Meta da operação no mês |
| **Operadores ativos (Argus)** | Atualizada sozinha pela Argus a cada ranking; só é usada quando a Argus não responde |
| **Incluir sempre** | Entram no ranking mesmo sem estar ativos na Argus (ex.: contas DIGITAL) |
| **Ligações de nomes** | `NOME NA ESTEIRA = NOME NA ARGUS` (lado direito vazio: não ligar). Preenchidas pela conferência |
| **Vendedores / Supervisores CLT** | Quem usa as metas CLT; os outros usam as de estágio |
| **Feriados** | Dias que não contam como dia útil (`AAAA-MM-DD`) |
| **Renomear supervisores** | `COMO VEM NA ESTEIRA = COMO APARECE` (ex.: `CAIO - URA = CAIO RAMOS`) |
| **Emoji do destaque** | Vai ao lado do nome de quem passa de 133% da meta |

**Exportar** baixa o `config.json` com o que está salvo.

</details>

<details>
<summary><b>👥 Quem entra no ranking (operadores ativos da Argus)</b></summary>

A cada **Gerar ranking**, o BenHermes baixa os **usuários operadores ativos** da Argus (com o token salvo em
Relatório URA › Configurações) e só eles entram: quem é desativado na Argus sai do ranking sozinho. A tela avisa quem
entrou e quem saiu desde o ranking anterior. Se a Argus não responder, vale a última lista baixada (com aviso).

O nome na esteira nem sempre é escrito igual ao da Argus (muitas vezes a Argus tem menos sobrenomes, ou muda uma
letra). A ligação segue esta ordem:

1. Ligação feita à mão na conferência (ou "não é a mesma pessoa").
2. Nome igual (sem diferenciar maiúsculas, acentos e espaços).
3. Mesmo primeiro nome e as palavras do nome mais curto aparecem, na ordem, no mais longo.
4. Mesmo primeiro nome e nome quase igual (uma letra de diferença).

Os passos 3 e 4 só valem com um único candidato, e cada operador da Argus vale para uma pessoa só. Depois de gerar,
a **Conferência com a Argus** mostra quem ficou fora (com **Ligar** a uma pessoa da Argus ou **Incluir sempre**) e
quem foi ligado por nome diferente (com **Não é a mesma pessoa**).

</details>

<details>
<summary><b>🤖 Comentários do FEEDBACK (ChatGPT → Claude → frases prontas)</b></summary>

Uma frase por pessoa: motivação para quem está no topo e cobrança cada vez mais dura para quem está atrás, **sem
números, posições nem valores**. A ordem é:

1. **ChatGPT** — a chave que a empresa já usa.
2. **Claude** — entra sozinho quando o ChatGPT está sem limite, fora do ar ou demora mais de 30 segundos (aparece o aviso
   *"ChatGPT sem limite ou fora do ar; comentários feitos pelo Claude"*).
3. **Frases prontas** — quando nenhuma IA responde, ou não há chave. Toda frase da IA que citar número, posição ou
   valor, ou repetir a de outra pessoa, também é trocada por uma pronta.

Para a IA vão só o **primeiro nome**, a posição em texto (*"3º de 12"*), o percentual da meta e frases como *"perto da
meta"* e *"esteira vazia"*. **Nunca** vão CPF, sobrenome ou valores em R$ — o servidor remonta o pedido e descarta
qualquer outro campo.

As chaves ficam **só no servidor**, no `.env` (ou no `docker-compose.yml`), nunca no site:

```bash
OPENAI_API_KEY=...            # ChatGPT
ANTHROPIC_API_KEY=...         # Claude (reserva)
RANKING_MODELO_OPENAI=gpt-4o-mini        # opcional
RANKING_MODELO_CLAUDE=claude-haiku-5-5   # opcional
```

Na configuração, **Usar o ChatGPT** e **Usar o Claude** ligam e desligam cada IA e mostram se a chave está instalada.
**Para tirar o Claude de vez** (por exemplo, se a conta for de alguém que saiu da empresa): desmarque **Usar o Claude**
ou apague a `ANTHROPIC_API_KEY` do servidor e reinicie. Sem nenhuma chave, o ranking continua saindo com as frases
prontas.

</details>

<details>
<summary><b>📣 Legenda do dia</b></summary>

O texto do modelo que a equipe usava no BenHub, sem IA, montado pela data:

| Dia | Tom |
|---|---|
| Segunda | Início da semana, "uma excelente semana" |
| Terça / Quarta / Quinta | Acelerar, meio da semana, sprint antes da sexta |
| Sexta | Fechar a semana, "um excelente final de semana" |
| **Último dia útil do mês** | Fechamento do mês (com o nome do mês) |
| **Primeiro dia útil do mês** | Balanço do mês anterior, no passado ("Novembro passou...") |

Os feriados da configuração contam (ex.: com feriado no dia 30, o fechamento vai para o dia útil anterior). O quadro é
editável; **Outra versão** troca as frases e o **📋 Copiar** leva o que estiver no quadro (essa versão fica no histórico).

</details>

---

## 💬 Controle de WhatsApps

Substitui a planilha **RELATORIO-WHATSAPP-INTUITIVO**. Cada sala (Comercial 1, Comercial 2) tem suas mesas no mesmo
desenho do mapa do **Sistema de Chamados**: supervisor no topo, baias do lado esquerdo (`OP1-E1`…) e do direito
(`OP1-D1`…), com o corredor no meio. **O mapa é a tela principal**; os celulares corporativos ficam logo abaixo.

1. **Primeira vez:** **Importar planilha** → escolha a planilha atual → confira a prévia → **Substituir mapa**. Depois
   cadastre os celulares em **Configurar celulares** (a planilha antiga não traz os celulares).
2. **No dia a dia:** clique numa baia para trocar o **operador** e a **situação**; clique no nome da equipe para trocar o
   **supervisor** e dizer onde ele usa o WhatsApp (PC, celular ou não tem). Tudo salva na hora, no servidor do BenHermes.
3. **Atenção:** o bloco do resumo lista o que precisa de ação, do mais urgente ao menos. Clique para abrir a baia.
4. **Manutenção (manhã e almoço da operação):** **🔧 Iniciar manutenção** → celular por celular, os botões do que
   aconteceu → **Concluir** → **📋 Copiar** o texto do grupo e mandar antes dos vídeos.
5. **Para enviar:** **Baixar planilha** gera o `.xlsx` (Painel, Mapa, Celulares, Lista, Estatísticas, Histórico).
6. **📊 Estatísticas** (aba ao lado do Mapa): quem cai mais, quanto tempo fica OK, por operador, celular e equipe.

| Situação | Na tela | O que fazer |
|---|---|---|
| ✅ OK | bolinha verde | nada |
| ⛔ BANIDO | baia vermelha, "há 3h" | **Pedi a análise** |
| 🔎 EM ANÁLISE | baia laranja, "pedida há 26h" | **Liberado** (volta a OK) ou **Permanente** |
| ✖️ PERDIDO | baia escura | trocar o chip daquela vaga |
| ⏳ RESTRINGIDO | baia amarela, "até 29/10 14:00 · faltam 1d 3h" | esperar; quando vence, conferir |
| ⚪ NÃO TEM | baia cinza | — |

<details>
<summary><b>🔁 Ciclo do banimento e alertas</b></summary>

- **Banido → Pedi a análise → Liberado** (costuma voltar no dia seguinte) **ou Permanente** (número perdido).
- O bloco **Atenção** mostra, nesta ordem: banidos sem análise pedida (o mais antigo primeiro), análises com
  **mais de 24 h**, restrições que já terminaram, números perdidos, restringidos (pelo fim do prazo) e quem não tem.
- **Restringido** pede **por quanto tempo** (horas ou dias). Quando o prazo acaba, a baia **não volta sozinha** para OK.
- **A situação é do número:** esvaziar a baia (trocar o operador) não muda a situação; trocar o celular/vaga da baia
  leva a situação junto (o banido continua banido como backup) e a baia que fica sem número vira NÃO TEM.
- Supervisor **sem WhatsApp** fica fora das contagens e dos alertas.

</details>

<details>
<summary><b>📱 Celulares corporativos</b></summary>

Cada celular é identificado pela **cor da capinha** (e um apelido, se houver dois da mesma cor: "Preto · Joana") e
fica numa **equipe** ou **guardado**. As **vagas** (cada WhatsApp do aparelho) nascem da marca:

| Marca | Vagas |
|---|---|
| Samsung | 8 (Padrão e Pasta segura: Business + 2 Messenger cada; Clonado: 2 Messenger) |
| Motorola | 6 do proprietário + 3 por usuário extra (15 com 4 usuários) |
| Xiaomi | 3 por usuário (12 com 4 usuários) |
| iPhone | 3 |
| Outro | você cria e remove as vagas |

- Ao entrar numa equipe, as vagas se **ligam sozinhas** às baias: **Messenger** no lado esquerdo, **Business** no
  direito, pulando baias já ligadas a outro celular da equipe. As que sobram são **backup** ("Benconsig Comercial").
- Na mesa **Digital** o celular é **compartilhado**: todas as vagas são backup "Digital Benconsig".
- A baia ligada mostra o celular (📱 Azul · Usuário 2 · Messenger 1). Ligar uma baia já usada passa a outra vaga
  para backup e avisa.
- **Configurar celulares**: mudar cor, apelido, marca, usuários (vagas que somem com baia, número ou problema pedem confirmação),
  equipe, ligar cada vaga a uma baia ou ao backup e anotar o **número do chip**.

</details>

<details>
<summary><b>🔧 Manutenção e texto do grupo</b></summary>

- A janela vem pela hora de início: **Manhã** (8:00–11:59), **Almoço** (12:00–14:59) ou **Fora do horário** (dá para
  trocar). Se a página fechar no meio, a manutenção continua aberta no topo do mapa, de onde parou.
- Cada WhatsApp mostra só os botões que fazem sentido: OK → ⛔ Caiu / ⏳ Restringido (discretos); BANIDO →
  📨 Pedi análise; EM ANÁLISE → 🟢 Liberado / ✖️ Perdido; PERDIDO → 🔁 Troquei o chip (número novo opcional);
  restrição vencida → 🟢 Voltou. **✅ Celular conferido** passa para o próximo; as baias sem celular e o supervisor
  ficam no grupo **Sem celular**. O que for mudado pelo painel da baia durante a manutenção também entra no texto.
- **Concluir** (com observação opcional) gera o texto, por exemplo:

```
🔧 *REGISTRO DE MANUTENÇÃO — WHATSAPP*
📅 28/10/2026 · Manhã (09:12–09:48)
✅ 8 celulares conferidos · 96 WhatsApps OK

*O que foi feito*
📨 Pedi análise: OP1-E2 (CARLA CRUZ) · Azul
🟢 Liberado: OP2-D1 (NINA NUNES) · Vermelho

*Como ficou*
⛔ 1 banido · 🔎 2 em análise

📱 Azul (OP1) ✅ · Vermelho (OP2) ✅ · Sem celular ⬜
🎥 Vídeos a seguir
```

- **Cancelar** descarta só o registro; as mudanças de situação feitas continuam. Os textos antigos ficam em
  **📊 Estatísticas → Manutenções anteriores**.

</details>

<details>
<summary><b>📊 Histórico e estatísticas</b></summary>

- **Toda** mudança de situação ou de operador fica gravada sozinha (painel, manutenção, configurações), com o código
  da baia, o operador, o celular e se foi na manutenção. Trocar o celular de baia não conta como queda. O histórico
  guarda **12 meses** e vai junto no `.json` e na planilha.
- **Queda** = um número OK que passou para banido, restringido ou perdido. **Tempo OK** = % do tempo em OK (sem contar
  "não tem"). **Tempo até voltar** = da queda até ficar OK de novo.
- A aba **📊 Estatísticas** (7 / 30 / 90 dias / 12 meses) mostra os números grandes, quedas por dia, os que mais caíram,
  os mais estáveis, por operador (ordenável), por celular e por equipe, o calendário das manutenções (manhã e almoço
  de cada dia útil, com os feriados das Configurações) e o histórico com filtros. Clicar num número abre a baia.
- O histórico começa a contar no dia em que o mapa passou para a versão 3: quedas anteriores não existem.

</details>

<details>
<summary><b>📊 Planilha nova</b></summary>

| Aba | O que tem |
|---|---|
| **Painel** | 8 números (OK, banidos, em análise, perdidos…), o bloco **Atenção** e as equipes com barra de OK. Cabe na tela do celular |
| **Mapa** | as mesas em pares, cada baia com operador e situação, pronta para imprimir |
| **Celulares** | cada celular com as vagas, quem usa e a situação |
| **Lista** | uma linha por WhatsApp, com filtro |
| **Estatísticas** | últimos 30 dias: tempo OK, quedas, até voltar, perdidos, manutenções, rankings, por operador e equipe, calendário |
| **Histórico** | as mudanças dos últimos 30 dias (tabela com filtro) e as manutenções do período |
| `dados` (oculta) | o mapa completo: **importar esta planilha devolve o mapa exatamente igual** |

</details>

<details>
<summary><b>🧩 Salas, mesas e arquivos</b></summary>

- **Configurar salas e mesas** (no fim da página): nova sala, nova mesa (nome, sigla, supervisor, baias de cada lado,
  supervisor ou ninguém no centro, onde começa a baia 1), desativar uma baia clicando na prévia. Diminuir uma mesa com
  operador pede confirmação; remover uma mesa deixa os celulares dela guardados.
- **Importar planilha** lê a planilha nova pela aba `dados` e a antiga pelos títulos ("STATUS DOS WHATSAPP DO
  COMERCIAL 1", "1º EQUIPE - Supervisor" ou qualquer título acima da linha `OPERADOR | WHATSAPP`), `VAZIO` e
  `SUPERVISOR`. Situação desconhecida vira NÃO TEM, com aviso na prévia. "Digital" vira a mesa `DG`.
- **Exportar mapa / Importar mapa** (`.json`): cópia de segurança e o formato que vai levar o mapa para o Sistema de
  Chamados, onde os supervisores poderão atualizar a própria equipe. Mapas da primeira versão são convertidos sozinhos.

</details>

---

## 🔌 Integração com o BenCalls

O Controle de WhatsApps conversa com o **BenCalls** (sistema de chamados) por eventos assinados:

- **Manutenção daqui fecha o chamado de lá.** Ao salvar o mapa, o que mudou vai para o BenCalls: baia
  **Liberada**, chip **trocado** ou restrição que **voltou** deixa o WhatsApp OK lá e **conclui o chamado** de
  WhatsApp daquela baia. Manutenção concluída também é avisada.
- **Chamados de lá aparecem aqui.** Os chamados de WhatsApp abertos no BenCalls aparecem em
  *Controle de WhatsApps › Chamados do BenCalls* (o supervisor vê só os da própria mesa), com **⛔ Marcar como banido**.
- Se o BenCalls estiver fora do ar, os eventos ficam numa fila e são reenviados a cada minuto.

| Variável | O quê |
|---|---|
| `BENCALLS_URL` | Endereço do BenCalls, ex.: `https://chamados.benconsig.com` |
| `BENCALLS_SEGREDO` (ou `BENCALLS_SEGREDO_ARQUIVO`) | O segredo combinado (o mesmo `BENHERMES_SEGREDO` do BenCalls), com 32+ caracteres: `openssl rand -hex 32` |

| Rota | O quê |
|---|---|
| `POST /api/integracoes/bencalls/eventos` | Recebe os chamados do BenCalls (assinatura HMAC, sem login) |
| `GET /api/integracoes/bencalls/chamados` | Chamados abertos para as mesas da pessoa |
| `POST /api/integracoes/bencalls/chamados/<id>/dispensar` | Tira da lista (continua no BenCalls) |
| `GET /api/integracoes/bencalls/status` | Admin: ligada, fila, último envio e último erro |

> [!IMPORTANT]
> A rota de recebimento passa pela lista de IPs (`ALLOWED_IPS`): inclua o IP de saída do servidor do BenCalls.
> A integração precisa do servidor Node (Docker/pm2); o site na Vercel não tem o banco do Controle de WhatsApps.

O contrato completo (eventos, segurança, como testar) está no BenCalls, em `docs/API-INTEGRACAO.md`.
O código fica em `server/integracaoBenCalls.ts`, com testes em `server/integracaoBenCalls.test.ts`.

## ⚙️ Configurações do Hub

**Feriados locais** (Carnaval, Corpus Christi, feriados municipais): cadastre à mão ou importe o `feriados.xlsx` do
BENZAITEN. Eles são pulados no **dia útil anterior** do Relatório URA (data e comparação) e aparecem como aviso na
Escala. Os **feriados nacionais**, inclusive a Sexta-feira Santa, já são calculados sozinhos.

---

## 📋 Central de Relatórios

Relatórios de atividades com registro de tarefas (horário, título e descrição), ordenação cronológica, cópia com um
clique e histórico com restauração completa. Os modelos são arquivos **Markdown com Frontmatter YAML**.

<details>
<summary><b>✨ Funcionalidades</b></summary>

- **⏱️ Registro de tarefas** com horário inicial, final, título e descrição opcional.
- **🔠 Títulos em maiúsculo**, automaticamente.
- **📅 Ordenação cronológica** pelo horário de início.
- **🛡️ Validação de horários** (hora final antes da inicial é bloqueada).
- **✏️ Edição e exclusão**, com **🗑️ limpeza em lote** (modal com `ESC`).
- **📋 Relatório com 1 clique** para a área de transferência.
- **💾 Histórico universal**: qualquer relatório salvo é restaurado com todos os campos e o modelo ativo.
- **⚡ Rascunhos em tempo real**: cada modelo lembra o que foi preenchido, mesmo após recarregar a página.

</details>

<details>
<summary><b>📑 Como criar novos modelos de relatório (expansíveis e não expansíveis)</b></summary>


A aplicação utiliza um motor dinâmico baseado em arquivos **Markdown (.md)** com metadados **YAML Frontmatter** no topo. Existem dois tipos de relatórios:

| Tipo | `expandable` | Comportamento | Casos de Uso Típicos |
| :--- | :---: | :--- | :--- |
| **Expansível** | `true` | Integra o painel de cadastro de tarefas diárias com horários e suporte a variáveis extras de cabeçalho. | Relatório Diário Clássico, Grade de Produtividade em Tabela. |
| **Não Expansível** | `false` | Funciona como formulário dinâmico puro. Transforma variáveis do markdown em inputs e textareas automáticos. | Pós-Mortem / Incidentes, Onboarding de Novo Colaborador, Passagem de Plantão, Comunicados. |

---

#### 1. Anatomia e Sintaxe de um Arquivo de Modelo (.md)

Todo modelo possui um bloco **Frontmatter** no topo (entre `---`) seguido pelo corpo do documento em Markdown:

```markdown
---
title: Nome Exibido no Catálogo
description: Descrição curta do objetivo do relatório
category: atividades # categorias: atividades | incidentes | rh | suporte | comunicados | geral
icon: FileText       # ícone Lucide: FileText, TableProperties, AlertTriangle, UserCheck, Radio, etc.
expandable: true     # true para expansível (com tarefas) ou false para não expansível (formulário)
---

# 📋 TÍTULO DO RELATÓRIO
**Data:** {{data_atual}}
**Responsável:** {{nome_colaborador}}

---

{{conteudo_ou_tarefas}}
```

#### 🏷️ Variáveis Dinâmicas e Tags Especiais

- **Campos de Texto Simples:** `{{nome_campo}}` cria um input de texto comum.
- **Campos Multilinha (Textarea):** Adicione o sufixo `:textarea` (ex: `{{observacoes:textarea}}`) ou utilize nomes como `descricao`, `motivo`, `detalhes`, `pendencias`, `acoes`.
- **Campos de Senha:** Use o sufixo `:password` (ex: `{{senha_temporaria:password}}`) para gerar um campo com botão de mostrar/ocultar senha.
- **Variáveis Automáticas do Sistema:** `{{data_atual}}` e `{{hora_atual}}` são preenchidas automaticamente com a data e hora do momento.
- **Tags de Tarefas e Produtividade (Exclusivo para `expandable: true`):**
  - `{{tarefas}}`: Insere as tarefas cadastradas no formato de lista clássica com horários.
  - `{{tarefas_tabela}}` ou `{{tabela_tarefas}}`: Formata as tarefas cadastradas diretamente em uma tabela Markdown organizada.
  - `{{bloco_produtividade}}`: Gera o bloco operacional completo organizado por seções (Desbloqueados, Formalização, Anuência, Tentativas de contato), separadores padronizados, contagem de itens e TMA calculado.
  - `{{tma}}` / `{{tma_medio}}`: Tempo Médio de Atendimento calculado automaticamente a partir dos horários inicial e final (ex: `22 min`).
  - `{{total_geral_finalizado}}`: Total de atendimentos concluídos com hora inicial e final.
  - `{{total_desbloqueados}}`, `{{total_formalizados}}`, `{{total_anuencia}}`: Contadores específicos por etapa.
  - `{{tentativas_contato}}`: Lista de contatos no formato `CPF HORA`.

- **Categorias e Rótulos Customizados no Frontmatter:**
  - `categories`: Lista de etapas/categorias que geram botões de seleção rápida (pills) no formulário (ex.: `[Desbloqueados, Formalização, Anuência, Tentativas de contato]`). Para tentativas de contato, a hora final torna-se opcional automaticamente.
  - `itemLabel`: Rótulo dinâmico do formulário (ex.: `CPF do Cliente`), alterando o título e os botões da interface.

---

#### 2. Exemplo: Criando um Relatório EXPANSÍVEL

Um relatório expansível permite que o usuário adicione quantas atividades quiser ao longo do dia, podendo também solicitar campos extras (como número da sprint, squad ou colaborador):

Crie o arquivo em `src/templates/reports/atividades-sprint.md`:

```markdown
---
title: Fechamento de Sprint Diária
description: Registro de atividades integrado com metas e identificação da sprint
category: atividades
icon: TableProperties
expandable: true
---

# 🏃‍♂️ RELATÓRIO DIÁRIO DE SPRINT

**Sprint:** {{numero_sprint}}
**Squad / Projeto:** {{nome_squad}}
**Data:** {{data_atual}} às {{hora_atual}}

---

### 🎯 Metas e Entregas do Dia
{{metas_atingidas:textarea}}

---

### 📋 Atividades Realizadas
{{tarefas_tabela}}

---

### 🚧 Bloqueios e Impedimentos
{{impedimentos:textarea}}
```

---

#### 2.1 Exemplo: Relatório de Produtividade com Categorias por CPF e TMA

Para relatórios operacionais divididos em etapas (ex.: Desbloqueados, Formalização, Anuência e Tentativas de contato) com cálculo de Tempo Médio de Atendimento:

Crie o arquivo em `src/templates/reports/produtividade-atendimento.md`:

```markdown
---
title: Relatório de Produtividade & TMA
description: Apontamento operacional por CPF com cálculo automático de totais por etapa e TMA
category: operacional
icon: Activity
expandable: true
categories:
  - Desbloqueados
  - Formalização
  - Anuência
  - Tentativas de contato
itemLabel: CPF do Cliente
---

RELATÓRIO DE PRODUTIVIDADE - {{nome_colaborador}}
========================================
{{bloco_produtividade}}
```

---

#### 3. Exemplo: Criando um Relatório NÃO EXPANSÍVEL

Um relatório não expansível gera uma interface de formulário direto, ideal para checklists, registros pontuais, comunicados ou incidentes:

Crie o arquivo em `src/templates/reports/checklist-deploy.md`:

```markdown
---
title: Checklist de Deploy em Produção
description: Registro e validação de liberação de versão em ambiente produtivo
category: suporte
icon: Radio
expandable: false
---

# 🚀 RELATÓRIO DE DEPLOY EM PRODUÇÃO

**Versão / Tag:** {{versao_sistema}}
**Ambiente:** {{ambiente}}
**Horário de Início:** {{hora_inicio}}
**Horário de Término:** {{hora_termino}}
**Responsável pelo Deploy:** {{responsavel}}

---

## 🔍 Validações Realizadas
- [x] Backup de banco de dados executado
- [x] Migrations aplicadas sem erros
- [x] Testes de fumaça (Smoke Tests) validados

### 📝 Observações e Rollback Plan
{{observacoes_rollback:textarea}}
```

---

#### 4. Como Registrar Novos Modelos no Código-Fonte

Após criar seu arquivo `.md` na pasta `src/templates/reports/`:

1. Abra o arquivo [`src/templates/reports/index.ts`](src/templates/reports/index.ts).
2. Importe o arquivo utilizando a diretiva `?raw` do Vite:
   ```ts
   import checklistDeployRaw from './checklist-deploy.md?raw';
   ```
3. Adicione o modelo ao array `BUILTIN_TEMPLATES`:
   ```ts
   export const BUILTIN_TEMPLATES: MarkdownTemplateMeta[] = [
     // Modelos existentes...
     { ...parseMarkdownTemplate(checklistDeployRaw, 'checklist-deploy').meta, isBuiltin: true },
   ];
   ```

Pronto! Ao salvar, o novo modelo aparecerá automaticamente no catálogo **"Mudar Modelo"**, já com suporte a salvamento no histórico, filtros e restauração completos.

---

#### 5. Como Adicionar pela Própria Interface Web (Sem Alterar Código)

Você também pode adicionar modelos diretamente pelo navegador:

1. No Gerador, clique no botão **"Mudar Modelo"**.
2. Escolha uma das opções disponíveis:
   - **"Novo Modelo"**: Abre um editor integrado com syntax highlighting e validação em tempo real. Digite seu frontmatter e corpo markdown e clique em salvar.
   - **"Importar .md"**: Selecione qualquer arquivo `.md` do seu computador.
   - **"Gerar Prompt para IA"**: Copia um prompt estruturado para que o ChatGPT, Claude ou Gemini gere o modelo Markdown exato pronto para você colar no sistema.

</details>

<details>
<summary><b>📄 Exemplo do relatório gerado</b></summary>


```text
RELATÓRIO DE CONCLUSÃO DE ATIVIDADES
08:00 – 09:00 *ALINHAMENTO DIÁRIO:* - Daily meeting com o time;
09:00 – 12:00 *REFATORAÇÃO DE CÓDIGO:* - Migração para React e TypeScript;
13:30 – 15:00 *CODE REVIEW*;
```

</details>

---

## 📊 Formatador de Planilhas

Converte `.xlsx`, `.xls`, `.csv`, `.tsv` e `.txt` no CSV de mailing `CPF;BENEFICIO;NOME;TELEFONE1..5`:
acha o cabeçalho nas 10 primeiras linhas, identifica as colunas pelo nome (o nome exato tem preferência, sem
repetir coluna), completa o CPF que perdeu o zero à esquerda e gera UTF-8 com BOM, que abre direto no Excel.

---

## 🔒 Onde ficam os dados

> [!NOTE]
> As exportações e esteiras do dia (que têm **CPFs de clientes**) ficam **só na memória da página** e somem ao
> fechá-la: nunca vão para o servidor.

O resto fica **no servidor do BenHermes**, no banco SQLite `data/benhermes.db` (no Docker, a pasta `./data`). Assim,
qualquer computador que entrar com a mesma conta vê os mesmos dados.

| No servidor | O que guarda |
|---|---|
| Contas (`users`) | Usuários, perfis e senhas (com hash) |
| Relatórios (`reports`, `drafts`) | Central de Relatórios: relatórios salvos e rascunhos |
| Anotações (`notes`, `note_comments`, `note_reads`) | Anotações, comentários e o que cada um já leu |
| Arquivos (`shared_folders`, `shared_files`) | Pastas e arquivos compartilhados |
| `escala_bases` | Escala: cadastro de bases e pessoas, histórico e últimas escalas |
| `relatorio_ura` | Relatório URA: operadores (sem CPF/e-mail), apelidos, metas e **totais** de cada dia |
| `argus_config` | Token e endereço da API do Argus |
| `feriados_locais` | Feriados locais |
| `whatsapp_mapa` | Controle de WhatsApps: salas, mesas, operadores, situações, celulares, histórico de 12 meses e manutenções |
| `ranking_config`, `ranking_historico` | Ranking de Contratos: configuração e os últimos 120 rankings (sem as esteiras) |

O navegador guarda só preferências de tela (por exemplo, o modo de exibição das Anotações).

> [!WARNING]
> Faça **cópia do arquivo `data/benhermes.db`** de vez em quando: se ele for apagado, tudo isso se perde. O site da
> Vercel não tem servidor, então as ferramentas que salvam dados só funcionam pelo servidor (Docker ou `npm run start`).

---

## 🧪 Testes e checagem automática

```bash
npm test          # roda todos os testes (Vitest)
npm run build     # confere os tipos (TypeScript) e gera o site
```

A cada **pull request** e a cada push na `main`, o GitHub Actions ([`ci.yml`](.github/workflows/ci.yml)) roda os
testes e o build. **PR vermelho não deve ir para a `main`.**

<details>
<summary><b>🧾 O que os testes cobrem</b></summary>

| Arquivo | O que testa |
|---|---|
| [`calendario.test.ts`](src/utils/calendario.test.ts) | Páscoa, feriados nacionais e locais, dia útil anterior |
| [`escalaBases.test.ts`](src/utils/escalaBases.test.ts) | Rodízio (ciclo completo, ausentes que retomam a posição, pessoa nova, menos pessoas), feriados, importação da `.xlsm`, CSV |
| [`uraLeitura.test.ts`](src/utils/uraLeitura.test.ts) | Valores em R$, tempos, datas, reconhecimento das exportações, CSV |
| [`uraCalculo.test.ts`](src/utils/uraCalculo.test.ts) | Relatório completo com **os mesmos números esperados do BENZAITEN**, comparação, cores automáticas e metas |
| [`argusApi.test.ts`](src/utils/argusApi.test.ts) | API simulada: leads do dia sem robôs, média ponderada, token, diagnóstico |
| [`mapaMesas.test.ts`](src/utils/mapaMesas.test.ts) | Códigos das baias (`OP1-E3`), ordem pelo supervisor ou pela porta, mudar o formato da mesa |
| [`whatsappBaias.test.ts`](src/utils/whatsappBaias.test.ts) | Situações, ciclo do banimento, restrição (prazo, vencida, tempo inválido), siglas, salas e mesas, arquivo `.json` e migração da v1 |
| [`whatsappPlanilha.test.ts`](src/utils/whatsappPlanilha.test.ts) | Leitura da planilha antiga (variações de texto, Digital, linhas em branco, virada do ano) e da nova pela aba `dados` |
| [`celulares.test.ts`](src/utils/celulares.test.ts) | Vagas por marca, ligação automática às baias, compartilhado, mudar equipe/marca/usuários, ligar baia, remover mesa |
| [`whatsappAlertas.test.ts`](src/utils/whatsappAlertas.test.ts) | Contagens por sala, geral e por celular; ordem e tipos dos alertas |
| [`whatsappResumo.test.ts`](src/utils/whatsappResumo.test.ts) | Abas da planilha nova, números do Painel e das Estatísticas, Lista e Histórico com filtro, ida e volta exata (com emoji na divisa da aba `dados`) |
| [`whatsappHistorico.test.ts`](src/utils/whatsappHistorico.test.ts) | O que gera evento (painel, celular, operador, entrou/saiu) e o que não gera (trocar celular de baia), relógio que voltou, poda de 12 meses |
| [`whatsappManutencao.test.ts`](src/utils/whatsappManutencao.test.ts) | Janela pela hora, botões por situação, ações em sequência, texto do grupo exato, celular apagado no meio |
| [`whatsappEstatisticas.test.ts`](src/utils/whatsappEstatisticas.test.ts) | Linha do tempo, quedas, tempo OK, até voltar, troca de operador, período que corta, calendário com feriados |
| [`ranking/calculo.test.ts`](src/utils/ranking/calculo.test.ts) | Dias úteis, margem/cartão fora da portabilidade, proposta repetida, empate, só ativos, renomear supervisor, emoji, faixas do potencial, total geral, BOM e colunas faltando |
| [`ranking/golden.test.ts`](src/utils/ranking/golden.test.ts) | Ranking real conferido com o oficial (posições, nomes e valores). **Pulado** sem a variável `RANKING_GOLDEN_DIR` apontando para uma pasta com `andamento.csv`, `pagamento.csv`, `config.json` e `esperado.json` (dados reais nunca vão para o repositório) |
| [`ranking/planilha.test.ts`](src/utils/ranking/planilha.test.ts) | Modelo sem dados reais, títulos, cabeçalho de projeção, cores, SIM/NÃO e legenda de cartão |
| [`ranking/argusAtivos.test.ts`](src/utils/ranking/argusAtivos.test.ts) | Ligação esteira × Argus: nome igual, nome mais curto, uma letra diferente, ambíguo, cada operador para uma pessoa, ligação manual, incluir sempre, quem entrou e saiu |
| [`ranking/legenda.test.ts`](src/utils/ranking/legenda.test.ts) | Legenda de cada dia, fechamento com feriado no fim do mês, balanço no 1º dia útil, sem números, "Outra versão" |
| [`ranking/frases.test.ts`](server/ranking/frases.test.ts) · [`ia.test.ts`](server/ranking/ia.test.ts) | O que vai para a IA, frases trocadas (com número ou repetidas), ChatGPT → Claude → frases prontas, chaves ausentes |
| [`ranking.test.ts`](server/ranking.test.ts) | Rotas só do Admin (403 para os outros), configuração inválida, histórico de 120 e pedido sem CPF, sobrenome ou R$ |
| [`argusProxy.test.ts`](server/argusProxy.test.ts) | A ponte descarta CPF/e-mail, só aceita os 3 endereços e exige https e token |

</details>

---

## 🚀 Como executar localmente

> **Pré-requisitos:** [Node.js](https://nodejs.org/) 22 ou superior e `npm`.

```bash
git clone https://github.com/ProfetaSaru/BENHERMES.git
cd BENHERMES
npm install
npm run dev        # http://localhost:5173/
```

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento Vite (com proxy para `/api` e ponte do Argus) |
| `npm run start` | Servidor de produção Node.js com SQLite nativo (`node:sqlite`) e autenticação |
| `npm test` | Executa todos os testes unitários (37 suites, 361 testes) |
| `npm run build` | Confere os tipos e compila o frontend em `dist/` |
| `npm run preview` | Abre o site gerado (também com a ponte do Argus) |

### Modo Servidor & Docker (Produção com SQLite & RBAC)
Para hospedar o servidor central com autenticação multi-usuário e persistência em banco SQLite:
```bash
docker compose up -d --build
```
O servidor sobe na porta `3000` (`http://localhost:3000`) com o banco persistido no volume local `./data/benhermes.db`.
- **Credenciais padrão de primeiro acesso (Admin):** Usuário: `admin` | Senha: `admin` (solicita alteração de senha no primeiro login).

A cada merge na `main`, a **Vercel publica sozinha** em [benhermes.vercel.app](https://benhermes.vercel.app).

---

## 🏗️ Arquitetura

<details>
<summary><b>🧱 Conceito Nevernester</b></summary>


O projeto adota o princípio **Nevernester** para manter o código limpo, legível e altamente sustentável:

1. **Componentes Atômicos Reutilizáveis (Zero Marcação Duplicada)**:
   - `Button`: Botão polimórfico com suporte a variantes (`primary`, `secondary`, `danger`, `text`, `edit`, `delete`) e ícones integrados.
   - `FormField`, `Input`, `Textarea`: Encapsulam labels, tags de campos opcionais e estilos de foco consistentes.
   - `Modal`: Diálogo modal de confirmação acessível com backdrop blur, foco e atalho `Escape`.
   - `SectionHeading` & `Panel`: Containers e cabeçalhos reutilizáveis para os blocos da aplicação.
   - `Badge` & `NotificationToast`: Indicadores visuais e alertas temporários com auto-dismiss.

2. **Lógica Desacoplada em Custom Hooks (Guard Clauses & Early Returns)**:
   - [`useTasks`](src/hooks/useTasks.ts): Responsável por operações CRUD, ordenação e persistência local.
   - [`useTaskForm`](src/hooks/useTaskForm.ts): Gestão do estado do formulário e validações com retornos antecipados.
   - [`useNotification`](src/hooks/useNotification.ts): Sistema de toasts com gerenciamento de tempo sem vazamento de memória.

</details>

<details>
<summary><b>📂 Estrutura de pastas</b></summary>

```
BENHERMES/
├── api/argus.ts                  # função da Vercel: ponte com o Argus no site
├── server/argusProxy.ts          # ponte com o Argus (mesmo código no Vite e na Vercel)
├── server/ranking/               # Ranking: comentários por IA, frases prontas e validação da configuração
├── .github/workflows/ci.yml      # testes e build em cada PR
├── src/
│   ├── components/
│   │   ├── escala/               # Escala de Bases
│   │   ├── relatorioUra/         # Relatório URA (tabela, conferência, configurações)
│   │   ├── ranking/              # Ranking de Contratos (prévia, legenda, histórico, configuração)
│   │   ├── configuracoes/        # Configurações do Hub (feriados)
│   │   ├── formatter/            # Formatador de Planilhas
│   │   ├── reports/ templates/   # Central de Relatórios
│   │   ├── history/              # Histórico & Arquivos
│   │   ├── layout/ common/ task/ # menu, componentes comuns e tarefas
│   ├── hooks/                    # estado e localStorage (useEscalaBases, useRelatorioUra, useFeriados...)
│   ├── utils/                    # regras, sem tela (e os *.test.ts ao lado)
│   │   ├── calendario.ts         # datas, feriados, dia útil anterior
│   │   ├── escalaBases.ts        # rodízio, importação e planilha da escala
│   │   ├── uraLeitura.ts         # leitura das exportações (CSV/Excel, R$, tempos)
│   │   ├── uraCalculo.ts         # contas do relatório, comparação, metas e cores
│   │   ├── uraExportacao.ts      # planilha, tabela colorida e CSV do histórico
│   │   ├── argusApi.ts           # download e diagnóstico pela API do Argus
│   │   └── planilhaColorida.ts   # .xlsx com cores (exceljs, sob demanda)
│   ├── templates/reports/        # modelos Markdown da Central de Relatórios
│   ├── styles/                   # CSS modular
│   └── App.tsx · main.tsx
├── legacy_backup/                # versão original em HTML/JS
└── vite.config.ts · package.json · tsconfig.json
```

</details>

---

## 🐉 BenHermes × BENZAITEN

O **[BENZAITEN](https://github.com/nanzinx/Benzaiten)** é a versão em Python (terminal) das mesmas automações. As regras
do BenHermes foram portadas dele e conferidas número a número (285 células do relatório sem nenhuma diferença,
500 cenários de rodízio iguais).

| | BenHermes | BENZAITEN |
|---|---|---|
| Situação | ✅ **Sistema principal** | 🧊 **Reserva, congelado** |
| Onde roda | Navegador ([benhermes.vercel.app](https://benhermes.vercel.app)) | Terminal (Python), no computador |
| Mudanças novas | Entram aqui | Não entram mais |
| Quando usar | Sempre | Só se o BenHermes ficar fora do ar |

Os históricos são **intercambiáveis**: `historico_escalas.csv` e `relatorio_ura.csv` exportados por um são importados
pelo outro.

---

## 🛠️ Tecnologias

[React 18](https://react.dev/) · [TypeScript](https://www.typescriptlang.org/) · [Vite](https://vitejs.dev/) ·
[Vitest](https://vitest.dev/) · [SheetJS](https://sheetjs.com/) (leitura de planilhas) ·
[ExcelJS](https://github.com/exceljs/exceljs) (planilhas coloridas) · [Lucide](https://lucide.dev/) (ícones) ·
CSS modular · [Vercel](https://vercel.com/) (publicação e ponte do Argus)

---

## 📝 Licença

Distribuído sob licença livre para fins de estudo e uso pessoal.
