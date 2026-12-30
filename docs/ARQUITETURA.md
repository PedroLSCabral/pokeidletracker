# Arquitetura do PokeIdle Tracker

Este é o mapa técnico do projeto: onde está cada coisa, o que cada módulo faz, como os processos
conversam, o formato do banco e das APIs, e como fazer as mudanças mais comuns. Ele serve para
qualquer pessoa (ou IA) que vá mexer no código, para não ter que redescobrir o projeto do zero.

- **[`docs/PLANO.md`](PLANO.md)** é o diário: o porquê das decisões, as descobertas sobre o jogo, na ordem em que aconteceram.
- **[`CLAUDE.md`](../CLAUDE.md)** é o resumo de bolso, com as regras que não podem ser quebradas.
- **Este arquivo** descreve o **estado atual**. Quem mudar a estrutura, um módulo, uma rota ou uma tabela atualiza este arquivo no mesmo commit.

---

## 1. Visão geral

O pokeidle.io é um jogo idle de Pokémon com mercado de dinheiro real: as **gemas** podem ser sacadas
(a ~US$ 0,009 cada) e os **coins** são a moeda de jogo. O projeto:

1. **coleta** o mercado (o robô): as vendas, a vitrine de itens e a loja de Pokémon. Ele chega ao jogo pela **extensão do Idle Deck** (a aba de uma conta empresta o socket do jogo) ou, no jeito antigo, com uma conta separada;
2. **guarda** tudo num SQLite local (`data/market.db`);
3. **analisa** esses dados: preços, revenda, alertas, preço justo de Pokémon, quando e por quanto vender e PvP;
4. **mostra** num painel web local com o visual do jogo (`http://127.0.0.1:8770`) e avisa por Windows, Discord ou Telegram.

```
                       ┌─────────────────────── PC (Windows) ────────────────────────┐
 pokeidle.io           │  Idle Deck: aba de uma conta + extensao/ ──ws 127.0.0.1:8772─┐│
 ┌──────────────┐  WS  │  bandeja.py  (ícone na bandeja; liga e vigia os dois abaixo) ││
 │ socket do    │◄────►│   ├─ robo.py    pede as leituras pela aba (ou por uma conta) ◄┘│
 │ jogo         │      │   └─ painel.py  servidor HTTP 127.0.0.1:8770 (API + página)   │
 └──────────────┘      │  mini.py     janelinha de status (um clique no ícone)         │
 ┌──────────────┐ HTTP │                                                             │
 │ /tracker/api │◄─────│  analise/pvp.py (pelo painel e pelo robô, sem login)          │
 └──────────────┘      │            data/market.db  ◄── todos leem/gravam aqui        │
                       └─────────────────────────────────────────────────────────────┘
```

Todo o código é Python 3.12+ e só depende de `websockets` (robô) e `pystray` + `pillow` (ícone).
O painel e a página não têm dependências: são HTML, CSS e JS puros, com gráficos em SVG próprio.

---

## 2. Estrutura de pastas

```
pokeidletracker/
├─ iniciar.bat              liga tudo (pythonw src\bandeja.py --abrir), sem janela de console
├─ requirements.txt         websockets, pystray, pillow
├─ README.md                apresentação e como usar
├─ CLAUDE.md                guia rápido para quem vai mexer no código (regras e atalhos)
├─ docs/
│  ├─ ARQUITETURA.md        este arquivo
│  └─ PLANO.md              diário do projeto (decisões e descobertas, em ordem)
├─ src/
│  ├─ bandeja.py            PROGRAMA: ícone na bandeja, supervisor do robô e do painel
│  ├─ robo.py               PROGRAMA: robô coletor (socket do jogo)
│  ├─ painel.py             PROGRAMA: servidor do painel (API JSON + arquivos de web/)
│  ├─ mini.py               PROGRAMA: janelinha de status (tkinter)
│  ├─ menu_bandeja.py       menu do botão direito no visual do jogo (Tk numa thread da bandeja)
│  ├─ tema.py               cores, fontes, moldura e pokébola das janelas Tk e do ícone
│  ├─ caminhos.py           todas as pastas e arquivos do projeto (RAIZ, DADOS, BANCO, CONFIG, WEB…)
│  ├─ notificar.py          avisos: Windows, Discord, Telegram
│  ├─ coleta/               o que GRAVA no banco
│  │  ├─ importer.py        esquema do SQLite, CSV/JSON do export, deduplicação, connect()
│  │  ├─ coletor.py         gravação compartilhada (vendas, vitrine, itens), agenda (tabela coleta), poda
│  │  └─ lojapk.py          tabelas e gravação da loja de Pokémon
│  ├─ analise/              o que LÊ o banco e calcula
│  │  ├─ sinais.py          revenda, barato/caro, liquidez, regras e disparo de alertas
│  │  ├─ venda.py           botão "vender": moeda, preço e momento
│  │  ├─ pokemon.py         preço justo de Pokémon, busca por orçamento, padrões do mercado
│  │  ├─ caca.py            XP por hora de caça de um Pokémon (motor rápido) e os dados do jogo que ele usa
│  │  ├─ evolucao.py        análise de um Pokémon só até a evolução final (nota, XP/h nível a nível, preço)
│  │  ├─ precificar.py      preço de venda de um Pokémon (rápido/normal/paciente) e até que nível vale evoluir/subir
│  │  ├─ arena.py           força no PvP (⚔ do PvP, duelo 1×1 do jogo) e se vale evoluir um Pokémon para o PvP
│  │  ├─ prey.py            Prey: qual dos 9 da cartela rende mais XP/h para o Pokémon que está upando
│  │  ├─ pvp.py             aba PvP (Tracker público do jogo)
│  │  ├─ simulador_pvp.py   simulador da luta 5×5 do ranqueado, medição dos stats pelo log da partida e rank equivalente
│  │  └─ planejar_pvp.py    "Planejar time": melhor compra para um orçamento, sobra, hunt e acompanhamento do time novo
│  └─ web/                  a página do painel
│     ├─ index.html         estrutura das abas e janelas
│     ├─ app.js             toda a lógica da página (uma seção por aba)
│     └─ app.css            visual do jogo (tokens de cor e fontes em :root)
├─ testes/
│  ├─ teste_robo_sessao.py  robô contra um jogo falso (sessão, queda, vitrine, poda)
│  ├─ teste_robo_extensao.py robô contra uma aba falsa da extensão (Origin, 4002, queda, troca automática)
│  ├─ teste_loja_pokemon.py  varredura da loja contra uma loja falsa (fatias, vendidos, filtro ignorado, pedido do painel)
│  ├─ teste_extensao_xp.js  contas da extensao-xp/ e, com --tela, a janelinha numa aba falsa do jogo
│  ├─ teste_prey.py         o Prey no motor de caça e a recomendação (com os dados de data/jogo/)
│  └─ teste_extensao_prey.js a janelinha da extensao-prey/ numa aba falsa do jogo, com um painel de teste
├─ extensao/                extensão do Idle Deck (MV3): liga a aba de uma conta ao robô
│  ├─ manifest.json
│  ├─ pagina.js             roda na página do jogo (world MAIN): pega o socket do jogo, filtra pedidos e respostas
│  ├─ aba.js                mundo isolado: leva as mensagens entre a página e o fundo; o pontinho de status
│  └─ fundo.js              service worker: a conexão ws://127.0.0.1:8772 com o robô
├─ extensao-xp/             extensão "Ritmo de XP" (MV3, Idleterino/Idle Deck): tempo até o nível X, na aba do jogo
│  ├─ manifest.json
│  ├─ calculo.js            curva de XP do jogo, ritmo medido sem os bônus, projeção com bônus que acabam
│  └─ ritmo.js              world MAIN: escuta o socket do jogo (só ouve), guarda as amostras, a janelinha
├─ extensao-prey/           extensão "Prey" (MV3): a melhor escolha da cartela do Prey, pela conta do painel
│  ├─ manifest.json
│  ├─ prey.js               world MAIN: escuta o socket do jogo (só ouve), monta o pedido, a janelinha
│  ├─ ponte.js              mundo isolado: leva o pedido da página ao fundo e a resposta de volta
│  └─ fundo.js              service worker: POST http://127.0.0.1:8770/api/prey
├─ legado/                  primeira tentativa de coleta: userscript no navegador (não roda no Idle Deck)
│  ├─ userscript/pokeidle-coletor.user.js
│  └─ iniciar-coletor.bat   liga o servidor do userscript (src/coleta/coletor.py, porta 8765)
├─ .claude/launch.json      cópia do painel na porta 8771, para testar sem mexer no que está rodando
├─ config.local.json        (fora do git) nick + token da conta coletora, canais de alerta
└─ data/                    (fora do git) market.db, logs, robo_agora.json, inbox/ do importador e jogo/
                            (catalogo.json, welcome-dados.json e ritmo.json, para o XP/h e a evolução)
```

**Como os imports funcionam.** Os quatro programas ficam em `src/` e põem `src/` no `sys.path`. Os
módulos importam por pacote: `from coleta import importer`, `from analise import sinais`,
`import caminhos`. Os módulos de `coleta/` que também rodam como script (`importer.py`, `coletor.py`)
têm uma guarda no topo que põe `src/` no caminho quando são executados direto.

**Por que os programas ficam na raiz de `src/`.** O atalho de inicialização do Windows aponta para
`src\bandeja.py`, e a bandeja liga `src\robo.py` e `src\painel.py` pelo nome. Mover um deles quebra a
inicialização com o Windows. Se for preciso mover, rode `python src/bandeja.py --instalar` de novo.

---

## 3. Processos e ciclo de vida

### `bandeja.py`: o supervisor
- **Como liga:** pelo `iniciar.bat`, pelo atalho em `shell:startup\PokeIdle Tracker.lnk` (que roda `pythonw src\bandeja.py`) ou por `python src/bandeja.py`.
- **Uma bandeja só:** o mutex `Local\PokeIdleTrackerBandeja` garante isso. Uma segunda só abre o navegador, e só se foi chamada com `--abrir`.
- **Liga o robô e o painel antes de importar o `pystray`.** Assim, se a biblioteca do ícone faltar, os dois rodam mesmo assim e aparece um aviso.
- **Os filhos (`class Filho`) rodam como `python.exe` com `CREATE_NO_WINDOW`,** sem janela nem botão na barra de tarefas.
  - O robô escreve o próprio `data/robo.log`; os tracebacks dele vão para `data/robo.erros.log`.
  - O painel escreve em `data/painel.log`.
  - A própria bandeja escreve em `data/bandeja.log`.
  - Um log com mais de 2 MB vira `.old` na próxima vez que o processo liga.
- **Quando um filho cai:**
  - com **código 3** (fatal), não religa e mostra uma notificação. É o caso de sessão recusada, robô duplicado ou porta ocupada;
  - com qualquer outro código, religa depois de 30 s. A espera dobra a cada queda seguida até 10 min e volta a 30 s depois de 10 min de pé.
- **Cliques no ícone, como na Steam** (`classe_icone()`, que estende o `pystray.Icon` e troca o `_on_notify`):
  - **duplo clique** abre o painel no navegador;
  - **um clique** abre o `mini.py`. Ele espera o tempo de duplo clique do Windows (`GetDoubleClickTime`) antes de agir, para um duplo clique não abrir as duas coisas;
  - **botão direito** abre o menu no visual do jogo (`menu_bandeja.py`).
- **Menu do botão direito:**
  - no topo, o estado do robô (com a fase de `robo_agora.json`), do painel e a hora do último registro;
  - Abrir painel e Status agora;
  - Ver log do robô e Abrir pasta de dados;
  - Reiniciar robô e Reiniciar painel;
  - Ligar junto com o Windows (cria ou apaga o atalho);
  - Sair.
- **Menu cinza do Windows:** o mesmo menu também existe como `pystray.Menu`. Ele só aparece se o menu próprio não abrir (sem Tk, ou um erro ao montar). O motivo vai para `data/bandeja.log`.
- **DPI:** a bandeja chama `SetProcessDpiAwareness(1)`, para o menu sair nítido em telas com escala.
- **Linha de comando:** `--instalar` e `--remover` cuidam do atalho de inicialização; `--abrir` abre o painel no navegador.

### `robo.py`: o coletor
- **Um robô por PC:** o mutex `Local\PokeIdleTrackerRobo` impede dois. Dois robôs na mesma conta se derrubam com o código 4001; um robô duplicado sai com código 3.
- **Dois jeitos de chegar ao jogo** (`conexao` no config, resolvido por `ler_config()` em `cfg["_modo"]`):
  - **`extensao`:** o robô escuta `ws://127.0.0.1:8772` (`Extensao`). A extensão do Idle Deck liga, se apresenta (`ext.oi`), recebe `ext.ok` e manda o `welcome` da aba. Daí `sessao_extensao()` usa essa conexão como se fosse o socket do jogo. Não há `hello` nem ping do robô (o jogo já pinga). Uma aba que cai faz o robô esperar a próxima (o export fica travado 2 min).
  - **`conta`:** o jeito antigo, abaixo (`sessao()`, com nick e token).
  - **sem `conexao`:** com token, usa a conta e escuta a extensão ao mesmo tempo. Quando uma aba liga, `_conta_ou_extensao()` larga a conta, grava `"conexao": "extensao"` e não volta mais para a conta (ela pode estar aberta no Idle Deck agora, e entrar com ela derrubaria a aba). Sem token, é `extensao`.
- **Sessão contínua** (`sessao()`, modo conta): conecta em `wss://pokeidle.io`, manda `hello`, espera o `welcome` e **fica conectado**. Os dois modos terminam em `trabalhar()`. A cada volta do laço:
  1. `tarefas_locais()`: os nomes dos itens (1 vez por dia), a poda da vitrine (1 vez por hora), a pré-carga do PvP (a cada 6 h, numa thread), a coleta das suas partidas do PvP para o acompanhamento do "Planejar time" (a cada 20 min, numa thread, `_partidas_pvp` → `planejar_pvp.coletar_do_robo`, só depois de um "Marquei o time novo"; na mesma thread, `renovar_amostra_do_robo` refaz a amostra do ranking quando passa de 20 h e alguém já usou o planejador) e o catálogo de espécies do jogo com o ritmo das hunts (1 vez por dia, numa thread, `caca.baixar_ritmo` e `caca.baixar_catalogo`).
  2. Vê o que está na hora (`proximas_tarefas()`): o export (quando o jogo libera), a vitrine (a cada minuto) e a loja de Pokémon (a cada 3 h).
  3. Faz cada uma: `pedir_export()`, `ler_vitrine()`, `varrer_loja_pokemon()`. Depois, `checar_alertas()`.
  4. Dorme até a próxima tarefa (no mínimo 1 s, no máximo 10 min), acordando na hora se a conexão cair (`Sessao.dormir`). No modo conta, um ping a cada 25 s mantém a conexão viva.
- **Welcome:** ao entrar, `caca.guardar_welcome()` tira dele as hunts, as constantes de caça (e quantos fragmentos fazem uma Shiny Stone) e a tabela de tipos e grava em `data/jogo/welcome-dados.json` (o estado da conta não é guardado). Grava também `welcome-esqueleto.json`, só com as chaves, para conferir o formato quando o jogo mudar.
- **`Sessao`:**
  - um leitor em segundo plano filtra as mensagens que interessam e as põe numa fila;
  - `pedir()` descarta o que chegou sem ser pedido, envia e espera a resposta que satisfaz a condição;
  - o prazo estica enquanto o gateway manda `vivo` (fila de login);
  - um `sessao.renovada` com token novo é salvo no `config.local.json` (só no modo conta);
  - no modo extensão (`extensao=True`), um `erro` do jogo só vai para o log: a conta é a do dono, e um erro dela não para o robô.
- **Reconexão** (`rodar()`):
  - conexão fechada pelo jogo: espera 1 min, dobrando até 10 min, e zera depois de 10 min conectado;
  - **4001** (a conta foi aberta em outro lugar): espera 30 min, sem disputar a sessão;
  - nas esperas do modo automático, uma aba da extensão que liga corta a espera e troca o modo;
  - no modo automático, uma recusa fatal da conta (token vencido porque ela foi aberta no Idle Deck, por exemplo) não para o robô: ele passa a esperar só a extensão, sem gravar no config;
  - qualquer outro erro: 5 min;
  - recusas fatais (`RECUSAS_FATAIS`: ban, token inválido…) param o robô com código 3.
- **Estado ao vivo:** `agora(**campos)` grava `data/robo_agora.json` de forma atômica. Os campos são fase, detalhe, progresso da loja, erro e `acordar_ms`. É isso que o `mini.py` lê.
- **Linha de comando:**
  - `--configurar` cola o JSON com nick e token;
  - `--uma-vez` faz uma volta só, para teste.

### `painel.py`: o servidor do painel
- **Servidor:** `ThreadingHTTPServer` em `127.0.0.1:8770`. `--porta N` troca a porta (a cópia de teste usa 8771).
- **GET:**
  - `/api/*` devolve JSON (ver a seção 7);
  - o resto serve os arquivos de `src/web/`.
- **POST:** só com `Content-Type: application/json`. Sem a permissão CORS, um site de fora não consegue mandar esse tipo de pedido para 127.0.0.1, então nenhuma página externa mexe nas regras.
- **Uma conexão SQLite por pedido** (`importer.connect()`).
- **Erros:**
  - `pvp.ErroPvP` vira 400 com a mensagem;
  - qualquer outra exceção vira 500 com `repr`.
- **Porta já em uso:** sai com código 3 (`allow_reuse_address = False`). No Windows, sem isso, dois servidores dividiriam a porta.

### `mini.py`: a janelinha de status
- **Janela:** tkinter, `-toolwindow` (sem botão na barra) e `-topmost`, no canto inferior direito da área de trabalho.
- **Uma janela só:** o mutex `Local\PokeIdleTrackerMini`. Uma segunda chamada traz a janela que já existe para a frente (`FindWindowW` pelo título).
- **O que mostra:**
  - um LED do robô (pelo mutex dele) e um do painel (por uma conexão na porta 8770);
  - a fase atual, lida de `robo_agora.json`, com barra de progresso na leitura da loja;
  - os próximos horários, lidos da tabela `coleta` só para leitura, com as mesmas contas do robô;
  - a última linha do `robo.log`.

### `menu_bandeja.py`: o menu do botão direito
- **`MenuBandeja`** sobe um `tk.Tk()` escondido numa thread própria da bandeja. `mostrar(x, y, estado, itens)` pode ser chamado de qualquer thread: o pedido entra numa fila que o Tk lê a cada 60 ms.
- **Itens:** `Item(texto, acao, ativo, marcado, destaque)`; `SEPARADOR` é `None`. Cada ação roda numa thread nova, para o menu não travar enquanto um processo reinicia.
- **Janela:** `Toplevel` sem moldura do Windows (`overrideredirect`) e por cima de tudo, com o canto de baixo à direita no mouse, sem sair da área útil do monitor (`MonitorFromPoint`).
- **Fecha** com Esc, ao perder o foco ou com um clique fora. O clique fora é vigiado com `GetAsyncKeyState`, porque o `FocusOut` nem sempre chega numa janela sem moldura.
- **Visual:** quadro de madeira, título com contorno e dois vãos (estado e ações). A linha sob o mouse fica roxa.

### `tema.py`: o visual das janelas Tk
- As cores do jogo (as mesmas do `app.css`), as fontes (`TEXTO` = Segoe UI, `TITULO` = Tahoma) e `FASES` (texto e cor de cada fase do robô).
- **Peças:** `moldura()` (quadro de madeira), `vao()` (área escura com filete), `titulo_contornado()` (Tahoma negrito branco com contorno, desenhado num `Canvas`) e `desenhar_pokebola()` (o ícone da bandeja, em pixel art 16×16).

---

## 4. Fluxo dos dados

| Origem (no jogo) | Quem pede | Quem grava | Tabela | Frequência |
|---|---|---|---|---|
| `csv.pedir` (export de vendas) | `robo.pedir_export` | `coletor.receber_vendas` → `importer.import_rows` | `trades`, `imports` | quando o jogo libera (1/h) |
| `market.itens` (vitrine) | `robo.ler_vitrine` | `coletor.receber_vitrine` | `vitrine` | a cada minuto |
| `market.listar` (loja de Pokémon) | `robo.varrer_loja_pokemon` | `lojapk.gravar` / `lojapk.finalizar` | `pk_anuncios`, `pk_varreduras` | a cada 3 h |
| `items.json` (público, HTTP) | `robo.baixar_itens` | `coletor.receber_itens` | `itens` | 1/dia |
| Tracker `/tracker/api/*` (HTTP) | `pvp.tracker` | `pvp.tracker` (cache) | `pvp_cache` | sob demanda, com cache; pré-carga a cada 6 h |

Os alertas (`sinais.avaliar`) rodam depois de cada coleta e gravam em `alertas_log`. O painel
consulta `/api/alertas/novos` a cada 30 s para tocar o som.

---

## 5. Banco de dados (`data/market.db`)

Cada módulo cria as suas tabelas com `CREATE TABLE IF NOT EXISTS`. Não há migração separada: as
colunas novas entram com `ALTER TABLE` dentro de `importer.connect()`.

| Tabela | Criada em | Para quê |
|---|---|---|
| `trades` | importer | Cada venda: `ts` ('YYYY-MM-DD HH:MM', horário de Brasília), `ts_ms` (exato, quando vem do robô), `kind` ('item' ou 'pokemon'), `name`, `base_name` (agrupável: "Common House", "Numel"), `serial`, `qty`, `currency` ('gems' ou 'coins'), `total`, `unit_price`, `seller`, `buyer`. Para Pokémon também `level`, `shiny`, `nota`, `iv_total`, `potencia`, `qualidade`. |
| `imports` | importer | Um registro por importação, com `gap_before = 1` quando pode ter faltado venda entre um export e outro. |
| `vitrine` | importer | Retrato da vitrine de itens, chave (`snap_ms`, `item_id`): `anuncios`, `unidades`, `min_gems`, `min_coins`, `media7_*` e `un7_*` (a média de 7 dias calculada pelo jogo). Fica de minuto em minuto por 3 dias e depois 1 a cada 15 min (`coletor.podar_vitrine`). |
| `itens` | importer | id → nome (e `icone`), vindos do `items.json` mais os `ITENS_ESPECIAIS` (fragmentos, casas, bicicletas, tickets). |
| `coleta` | importer | Chave/valor da agenda (ver abaixo). |
| `pk_anuncios` | lojapk | Cada anúncio da loja de Pokémon com a ficha completa: `species_id`, nível, shiny, nota, poder, IVs, stats, qualidade, potência, `tipos` (JSON), preço, moeda, vendedor, `ativo`, `primeiro_ms`, `visto_ms` e `sumiu_ms`. Um anúncio que some de uma varredura (ver `lojapk.finalizar`) fica com `ativo = 0`. |
| `pk_varreduras` | lojapk | Uma linha por varredura: `snap_ms`, total de anúncios e se foi completa. |
| `alertas_regras` | sinais | Regras de alerta: `tipo` (oportunidade, abaixo, acima, variacao), `item` (NULL para qualquer item), `moeda`, `valor`, `ativo`. |
| `alertas_log` | sinais | Alertas disparados: `regra_id`, `item`, `moeda`, `valor`, `msg`, `ms`, `canais`. |
| `pvp_cache` | pvp | Respostas do Tracker: `chave` (rota + parâmetros), `ms` e `json`. |
| `pvp_meus` | planejar_pvp | Seus Pokémon editados à mão: `nick`, `chave` (espécie + shiny, ou `anuncio:<id>`), `anuncio_id`, `fora` (vendeu), `no_time` (escolhido para o time) e `ms`. |
| `pvp_marcos` | planejar_pvp | Ponto de partida de um time novo ("Marquei o time novo"): `nick`, `ms`, posição, pontos, vitórias, derrotas, `desde_em` (a partida mais nova antes do marco), `time_novo` e `time_antigo` (JSON dos lutadores) e `antigo_em`. |
| `pvp_placar` | planejar_pvp | Retratos do seu placar no ranking depois do marco (posição, pontos, vitórias, derrotas), para a evolução. |
| `pvp_planos` | planejar_pvp | Cada plano calculado: `nick`, `ms`, `orcamento` e `json` (o resultado inteiro, para marcar o que saiu da loja depois). |
| `pvp_amostra` | planejar_pvp | A referência do rank equivalente: `ms` e `json` (times medidos com a posição de hoje de quem usa, a posição de cada nick no ranking, `ladder_ms`, os jogadores medidos); vale 24 h e fica 7 dias. |

**Chaves da tabela `coleta`** (todas em ms, gravadas por `coletor.put` e lidas por `coletor.get`):

| Chave | Quem grava | Significado |
|---|---|---|
| `export_liberado_em` | receber_vendas / receber_recusa | Quando o próximo export pode ser pedido (`esperaMs`/`restaMs` do jogo + 30 s) |
| `export_trava_ate` | rodar (em erro) / decidir_vez | Não pede export antes disso (um pedido sem resposta não trava para sempre) |
| `ultimo_export_em` | receber_vendas | Último export aceito |
| `vitrine_em` | receber_vitrine | Último retrato da vitrine |
| `vitrine_trava_ate` | decidir_vez (legado) | Trava do userscript |
| `vitrine_poda_em` | robo.tarefas_locais | Última poda da vitrine |
| `itens_em` | receber_itens | Último `items.json` baixado |
| `pokemon_em` / `pokemon_tentativa_em` | varrer_loja_pokemon | Última varredura completa e última tentativa (uma tentativa que falha espera 30 min) |
| `pokemon_parcial` | varrer_loja_pokemon (lojapk.salvar_parcial) | Andamento (JSON) de uma leitura da loja que ainda não terminou, para continuar de onde parou |
| `pokemon_pedido_em` | lojapk.pedir_leitura (botão "Atualizar loja") | Pedido de varredura fora da agenda; vale enquanto for mais novo que `pokemon_tentativa_em` |
| `pvp_meta_em` | robo.tarefas_locais | Última pré-carga do PvP |
| `pvp_partidas_em` | robo.tarefas_locais | Última coleta das suas partidas do PvP para o acompanhamento do "Planejar time" |
| `catalogo_jogo_em` | robo.tarefas_locais | Último catálogo de espécies do jogo baixado (para o XP/h) |

---

## 6. Comunicação externa

### 6.1 Socket do jogo (`wss://pokeidle.io`, JSON)
O robô usa só isto; o cliente do jogo tem muito mais.

| Envia | Recebe | Uso |
|---|---|---|
| `{"t":"hello","nick","token","delta":1,"dispositivo"}` | `welcome` (e `vivo` enquanto está na fila) | Login. O `dispositivo` é um UUID guardado no config |
| `{"t":"ping"}` a cada 25 s | — | Manter a sessão |
| `{"t":"csv.pedir","tipo":"mercado","filtros":{}}` | `csv` com `ok` + `mercado.linhas` + `esperaMs`, ou `recusa` {`chave`,`restaMs`} | Export de vendas, no máximo 1 por hora |
| `{"t":"market.itens"}` | `market` com `aba:"itens"`, `resumo` {item_id: {anuncios, unidades, minGold, minOrb}} e `medias` | Vitrine |
| `{"t":"market.listar", ...lojapk.FILTRO_TUDO, "moeda", "ordem", "pagina", "especieId":0}` | `market` com `aba:"vitrine"`, `linhas`, `total`, `pagina` e `porPagina` | Loja de Pokémon: 24 por página, teto na página 200, por isso as passadas do mais barato e do mais caro |
| — | `erro` {`chave`} | `RECUSAS_FATAIS` param o robô; `RECUSAS_ESPERAR` (rede cheia) tenta depois |
| — | `sessao.renovada` {`token`} | O token novo é salvo no config |
| — | fechamento com código **4001** | A conta foi aberta em outro lugar |

As moedas do jogo se chamam `orb` (gemas) e `gold` (coins).

### 6.1.1 Extensão do Idle Deck (`extensao/` ↔ `ws://127.0.0.1:8772`)
O Idle Deck (Electron 44, um app por conta, cada conta numa partição `persist:slot-…`) carrega extensões MV3 locais no **modo desenvolvedor**: janela de Extensões da conta → *Carregar pasta…*. Ele guarda uma **cópia** da pasta; mudou o código, *Recarregar da pasta*. A extensão vale só na conta em que foi carregada.

```
página do jogo (pagina.js, world MAIN) ⇄ window.postMessage ⇄ aba.js (isolado) ⇄ runtime.connect ⇄ fundo.js (service worker) ⇄ ws ⇄ robo.Extensao
```
- **`pagina.js`** troca o `WebSocket` da página por uma subclasse antes do código do jogo (`document_start`) e põe o primeiro ouvinte no socket do jogo. Se só pegar o socket no primeiro envio, segue sem poder engolir respostas e sem o welcome (`{"t":"welcome","parcial":true}`, que o robô não grava).
  - **Do robô para o jogo:** só `csv.pedir`, `market.itens` e `market.listar`. O resto (inclusive `ping` e `hello`) é descartado.
  - **Do jogo para o robô:** só as respostas a esses pedidos (casadas por tipo: `csv`, `market` + `aba`, com prazo de 60 s), os `erro` enquanto há pedido pendente e o `welcome` **sem o `estado`**. O token nunca é lido; o nick sai de `localStorage.sessao.nick`.
  - **A resposta a um pedido do robô não chega ao jogo** (`stopImmediatePropagation`), a não ser que o próprio jogo tenha pedido a mesma coisa nesse meio-tempo. Sem isso, o jogo baixaria um .csv a cada hora e a tela do mercado mudaria sozinha.
- **`aba.js`** liga a porta com o fundo quando o jogo está aberto e desliga quando o socket do jogo fecha. Manda um `vivo` a cada 20 s, para o service worker não dormir, e reconecta em 2 s se ele for encerrado. Desenha um pontinho no canto de baixo à esquerda: verde = ligado ao robô, laranja = esperando (o `title` diz o motivo).
- **`fundo.js`** abre `ws://127.0.0.1:8772`, manda `{"t":"ext.oi","nick","versao"}` e, com o `{"t":"ext.ok"}`, avisa a aba. Robô fora do ar: tenta de novo a cada 10 s; `4002` (outra aba já ligada): a cada 60 s.
- **No robô (`Extensao`):** só aceita `Origin: chrome-extension://…` (403 para o resto; um site não forja esse Origin). Uma aba por vez (`4002` para as outras); `4003` sem `ext.oi`; `4004` para uma extensão mais velha que `VERSAO_EXTENSAO_MIN`. A porta muda com `POKEIDLE_PORTA_EXTENSAO` (os testes usam isso), mas a extensão usa 8772 fixo.

### 6.1.2 Extensão "Ritmo de XP" (`extensao-xp/`, sem robô e sem painel)
Uma extensão à parte, independente do robô: roda na aba de cada conta (o Idleterino carrega a extensão em todas as contas; no Idle Deck, por conta) e mostra um botão **⏱ XP** no canto de baixo à direita. A janelinha estima quanto tempo falta até um nível escolhido, do treinador, do Pokémon ativo ou de um Pokémon que esteja ganhando XP (XP Share, casa).
- **Só ouve.** `ritmo.js` troca o `WebSocket` por uma subclasse que põe um ouvinte de `message` no socket do jogo; não manda nada (o teste confere), não abre conexão, não lê o token e não fala com o robô. Usa o `welcome` e os `estado` parciais, mesclados como o cliente (`shared/estado-delta.mjs`: `cheio`, `pokemons`, `pkMud`, `pkFora`).
- **Ritmo:** a cada mudança de XP (o `xp` do jogo é o acumulado desde o Nv 1), guarda `{t, xp, mult}` com o bônus que valia (`estado.bonusXp`, sem as partes vencidas, como o `bonusXpAgora` do jogo). O ritmo da janela (10 min a 6 h) é o XP ganho ÷ o tempo desde a 1ª amostra da janela; o "sem bônus" divide cada ganho pelo bônus do momento. As amostras das últimas 6 h ficam no `localStorage` por nick (`pokeidle-ritmo-xp:<nick>:amostras`), então recarregar a página não zera. Dá para digitar o XP/h (com os bônus de agora, como a Sessão do jogo mostra).
- **Bônus:** os do jogo (`FONTES`, a mesma lista e os mesmos nomes da tela "Bônus de XP"): VIP ×1,5, XP Boost ×1,5 (só treinador), XP Boost Pokémon ×1,5 (só Pokémon), Boost da Guild ×1,1, Twitch e Kick (+`pct`, 15%), Atrasados ×10 (até o treinador chegar no alvo, nos dois XPs), Sacrifício ×1,2, e os que só aparecem quando valem (guild no ranking, evento, raid, outros). O padrão de cada um é estar ligado se vale na conta; o jogador liga e desliga (`opcoes.liga`, por nick) e **padrão da conta** volta. Com **Bônus da conta acabam no prazo**, um bônus que vale agora deixa de contar no `ate` dele. Os bônus multiplicam.
- **Projeção** (`calculo.projecao`): o XP/h cru × os bônus ligados, em pedaços de tempo entre os fins dos bônus; o dos Atrasados acaba por XP (treinador) ou no instante em que o treinador chega no alvo (Pokémon). A curva é a do jogo (`xpTotalDoNivel`, a mesma para treinador e Pokémon). Mostra o tempo, a data, o nível em 24 h e a tabela nível a nível (até 40 linhas). Supõe o mesmo ritmo cru até o fim (mesma hunt); avisa quando o alvo do Pokémon passa do Nv do treinador + 5.
- **Instalar:** no Idleterino, instalar a pasta `extensao-xp/` (ele copia a pasta: mudou o código, instale de novo).

### 6.1.3 Extensão "Prey" (`extensao-prey/` → painel, `POST /api/prey`)
O Prey do jogo (novidades v48/v49, regra em `shared/prey.mjs`) tem até 2 cartelas por dia; a roletada grátis revela 9 espécies, o bônus (Dano, Defensivo, Capture Boost ou Spawn) e as estrelas, e só depois o jogador escolhe uma. O bônus vale **contra aquela espécie selvagem**, nas hunts do Mapa, até a virada das 18:00 de Brasília. A extensão mostra um botão **🎯 Prey** (com um ponto quando há cartela esperando a escolha) e uma janelinha com as 9 ordenadas pelo XP/h do Pokémon que está upando.
- **Só ouve o jogo.** `prey.js` escuta o socket como a `extensao-xp/` (mesma mescla do `estado`) e lê `automation.prey` (`dia`, `cartelas[i]` com `lista`, `pk`, `bonus`, `est`, `n`), `activeId`, `level`, `huntSlug` e os `pokemons` (stats, IVs, tipos). Cartela de outro `dia` (a chave do dia é a data de Brasília de agora + 6 h, `shared/dia-sazonal.mjs`) vale como vazia. Não manda nada ao jogo.
- **A conta é do painel.** O pedido (o Pokémon escolhido no seletor, padrão o ativo; o nível do treinador; a hunt; as cartelas) vai pela `ponte.js` ao `fundo.js`, que faz o `POST` em `127.0.0.1:8770` (pelo fundo pelo mesmo motivo da `extensao/`). Pede de novo quando a cartela ou o Pokémon muda; quando só os níveis sobem, no máximo a cada 1 min. Uma resposta de outro pedido não aparece na tela.
- **Instalar:** no Idleterino, instalar a pasta `extensao-prey/`. Precisa do painel ligado no PC (a bandeja mantém).

### 6.2 Tracker público (`https://pokeidle.io/tracker/api/<rota>`, GET, JSON, sem login)
É o site do botão "Tracker" do PvP. O jogo avisa quando alguém pede rápido demais, então
`pvp.tracker()` espera 1,5 s entre pedidos e guarda cada resposta em `pvp_cache`.

| Rota | Parâmetros | O que traz | Cache |
|---|---|---|---|
| `jogador` | `nick` | `jogador`, `rank` (pontos, tierId, posição, V/D), `totais`, `pokemons` (por espécie), `counters` (para quem perde), `vitimas`, `golpes` e `partidas` (as 20 últimas, com `eu`/`ele` e `pks` dos dois times) | 5 min (o seu) / 6 h (os do topo) |
| `partidas` | `nick`, `temporada` | Mais partidas | — |
| `meta` | `ordem` (uso…), `limite`, `faixa` | Por espécie: `partidas`, `vitorias`, `winrate`, dano por entrada, sobrevivência, `tipos` | 6 h |
| `pokemon` | `id`, `faixa` | A espécie, os `counters` (de quem ela mais perde; o `winrate` da linha é o DELA), as `vitimas` e quem mais usa | 12 h |
| `ladder` | `pagina`, `limite`, `temporada` | Ranking com nick, pontos, V/D e tier | 6 h |
| `inicio`, `golpes`, `guilds`, `busca` | — | Não usadas hoje | — |

Valores de `faixa`: `todas` (sem parâmetro), `baixo`, `alto`, `bronze`, `prata`, `ouro`, `platina`, `diamante`, `mestre`.
Os ids de espécie do Tracker são os mesmos de `pk_anuncios.species_id` (Mega Sceptile = 3254 nos dois).

### 6.3 Outros
- **`https://pokeidle.io/assets/items.json`:** os nomes e ícones dos itens.
- **Ícones na página:** carregados direto de `pokeidle.io` pelo navegador. Nenhuma imagem do jogo fica no repositório.

---

## 7. API do painel (`painel.py`)

Todas as rotas GET aceitam `moeda=gems|coins` (o padrão é gems).

| Rota | Função | O que devolve |
|---|---|---|
| `GET /api/resumo` | `api_resumo` | Lista do mercado: mediana atual, variação de 24 h e 7 d, vendas de 24 h, menor anúncio e mini gráfico de 7 dias |
| `GET /api/item?nome=&janela=24h\|7d\|30d\|tudo` | `api_item` | Detalhe: estatísticas, série do gráfico (baldes, com `por_faixa` e `precos`), `faixas` de preço, menor anúncio no tempo, `estoque` da loja por balde (com as entradas estimadas), `vendas_ate`, vitrine e últimas vendas |
| `GET /api/item/serie?nome=&janela=&de=&ate=` | `api_item_serie` | Zoom do gráfico: a série de `[de, ate]` (ms) com baldes mais finos (até 5 min), o menor anúncio e o estoque no trecho e o resumo (mediana, vendas, unidades). As suspeitas e as `faixas` de preço seguem a janela inteira |
| `GET /api/montagem` | `api_montagem` | Fragmentos × casa/bicicleta pronta (valor esperado por raridade) |
| `GET /api/venda?nome=&qtd=` | `api_venda` → `venda.analisar` | Botão vender: moeda, preços, momento e montagem |
| `GET /api/catalogo` | `api_catalogo` | Todos os itens conhecidos (tabela `itens` e os que já venderam), com ícone, categoria e número de vendas, para a aba Quero vender |
| `GET /api/sinais` | `api_sinais` → `sinais.calcular` | Revenda, barato/caro, regras, log de alertas e canais |
| `GET /api/alertas/novos?desde=ms` | `api_alertas_novos` | Alertas gravados depois de `desde` (para o som) |
| `GET /api/pokemon?busca=&shiny=&limite=` | `api_pokemon` | Vendas recentes de Pokémon |
| `GET /api/pk/buscar?orcamento=&objetivo=&especie=&tipo=&pmin=&nivel=&nota=&shiny=&treinador=&pvp_nick=&pvp_faixa=&transferir=` | `pokemon.buscar` (+ `pvp.pesos_especies` se `objetivo` é `pvp` ou `ponte`; + `venda.cambio` se `ponte`) | Anúncios da loja ordenados pelo objetivo, com o XP/h de cada um (`xp_h`, `xp_hunt`) para o nível de treinador `treinador`. Com `objetivo=ponte`, traz `ponte` (piso, teto e, com `transferir` em gemas, a comissão, quanto recebe e o custo total) e `aviso_pvp` se o Tracker falhou |
| `GET /api/pk/loja` | `lojapk.situacao` (+ `data/robo_agora.json`) | Estado da loja: `varredura_ms`, `anuncios`, `completa`, `lendo` (progresso da leitura em andamento), `pedido_em` (quando a leitura pedida começa), `retomar_em` (a leitura caiu no meio e continua nessa hora) e `robo_ligado` |
| `GET /api/pk/padroes?dias=` | `pokemon.padroes` | Padrões do mercado de Pokémon |
| `GET /api/pk/evolucao?anuncio=` ou `?especie=&nivel=&qualidade=&potencia=&shiny=&hp=&atk=&def=&spAtk=&spDef=&speed=` (+ `&treinador=&alvo=&valor_hora=`; da ficha colada também `especie_id`, `st_<stat>`, `nota`, `poder`, `refino`) | `api_evolucao` → `evolucao.analisar` (trilha esticada até `precificar.horizonte`) + `precificar.precificar` | Um Pokémon (anúncio da loja ou ficha digitada) agora e em cada evolução final: nota projetada, stats, ⚔, XP/h, trilha nível a nível com o tempo e o preço justo. Em `precificacao`: os preços de venda de agora e, por evolução final (ou `subir`, se já é a última forma), o valor em cada nível e o melhor ponto para vender |
| `GET /api/pk/evolucao/pvp?` (a mesma ficha de `/api/pk/evolucao`, + `&treinador=&nick=&faixa=&forcar=`) | `api_evolucao_pvp` → `evolucao.analisar` (alvo Nv 150 se o Pokémon está abaixo) + `arena.avaliar` | Vale evoluir para o PvP: a forma de agora e cada evolução final com o ⚔ do PvP, a nota de PvP para o seu time (`pvp._pontuar`), a taxa no meta, os duelos contra as suas ameaças, o tempo até poder levar ao ranqueado, os anúncios dela já pronta e o `veredito` (`vale`, `melhora_fora`, `igual`, `nao`); `melhor` é o índice do melhor caminho. Sem `nick`, só o meta da faixa (padrão `alto`) |
| `GET /api/pk/especies` | `evolucao.especies` | Espécies do catálogo (com arte, sem mega) para o formulário, com `evolui` |
| `GET /api/pvp?nick=&faixa=&orcamento=&moeda=&forcar=` | `pvp.analisar` | Aba PvP inteira. `forcar=1` relê o seu perfil e o meta sem esperar o cache |
| `GET /api/pvp/planejar?nick=` (+ `&iniciar=1&orcamento=&trocas=`) | `api_planejar` → `planejar_pvp.planejar` (numa thread) | Sem `iniciar`: o andamento do cálculo (`trabalho`: etapa, feito, total, erro), o último plano guardado (`ultimo`, com `sairam_agora`: anúncios do plano que saíram da loja desde então) e `amostra_ms` (quando a referência foi montada). Com `iniciar=1`: começa o cálculo para o orçamento em gemas e até `trocas` (1–5) trocas; `renovar=1` baixa os times de hoje antes (no máximo 1 vez por hora). Cada opção traz `empata`, `margem` (80%) e `perto` (times da amostra de cada lado); o plano traz `real` (onde o time de hoje empata pelas lutas reais) e `amostra` (data, faixa, rivais seus, reforço) |
| `GET /api/pvp/acompanhar?nick=` (+ `&iniciar=1`) | `api_acompanhar` → `planejar_pvp.acompanhar` (numa thread) | Acompanhamento do time novo desde o marco: evolução da posição e dos pontos, vitórias e derrotas do time novo e quantas o time antigo venceria contra os mesmos rivais (calibrado), com o aviso de rivais mais fortes |
| `POST /api/pvp/planejar/meus` | `planejar_pvp.ajustar_meus` | {nick, acao: `add` (com `anuncio`), `fora`/`volta` (com `chave`), `time` (com `chaves`, 5), `auto`}: edita à mão os seus Pokémon |
| `POST /api/pvp/planejar/marcar` | `post_marcar` → `planejar_pvp.marcar` e depois `acompanhar` (numa thread) | {nick}: grava o marco do time novo (posição, PR, W/L, hora, time antigo e novo) |
| `GET /api/status` | `api_status` → `coletor.status` | Estado da coleta e as últimas linhas do log |
| `POST /api/regras` | `post_regra` | Cria uma regra {tipo, item, moeda, valor} |
| `POST /api/regras/apagar`, `/api/regras/alternar` | `post_regra_acao` | {id} |
| `POST /api/alertas/testar` | `post_testar` | Manda uma notificação de teste |
| `POST /api/cesta` | `post_cesta` → `venda.cesta` | {nomes: [...]} (até `MAX_CESTA` = 60). Por item: `indicada`, `motivo`, `icone` e, por moeda (`gems`, `coins`), `preco` e `gemas_un` (líquido de 1 unidade em gemas) de cada opção, `sem_rapido`, `fino`, `unidades_dia` e `quando`; mais o `cambio` |
| `POST /api/prey` | `post_prey` → `prey.recomendar` (sem banco) | {pokemon: {speciesId, level, stats, ivs, tipos, nome}, treinador, huntSlug, cartelas: [{lista, pk, bonus, est} ou null]}. Devolve `melhor` (a melhor hunt sem Prey), `atual` (a hunt de agora, com o Prey já escolhido) e, por cartela, as 9 opções com a melhor hunt de cada uma, o XP/h com o bônus, `ganho` (sobre a melhor hunt sem esta cartela), `ganho_bonus`, `recomendado`, `vale` e `nota` |
| `POST /api/pk/loja/atualizar` | `lojapk.pedir_leitura` | Botão "Atualizar loja": pede ao robô uma varredura agora (no máximo uma a cada 15 min do começo da última). Devolve o mesmo que `GET /api/pk/loja` |

---

## 8. Módulos, um por um

### `caminhos.py`
Constantes de caminho: `SRC`, `RAIZ`, `CONFIG`, `DADOS`, `BANCO`, `LOG_ROBO`, `AGORA_ROBO`, `WEB`,
`LEGADO` e `USERSCRIPT`. **Toda pasta ou arquivo novo do projeto entra aqui.**

### `notificar.py`
- `config()` lê o bloco `"alertas"` do `config.local.json`.
- `canais_ativos()` lista os canais configurados: `windows` (o padrão no Windows), `discord` e `telegram`.
- `enviar(titulo, texto)` devolve `(canais_ok, erros)`.
  - **Windows:** notificação por PowerShell (`_windows`).
  - **Discord:** webhook.
  - **Telegram:** Bot API.

### `coleta/importer.py`
- **Fuso:** `BRT` fixo em UTC−3, a hora do CSV do jogo.
- **Esquema:** a string `SCHEMA`, com trades, imports, vitrine, itens e coleta.
- **`connect(db_path)`** é o único jeito de abrir o banco. Ele cria as tabelas, migra as colunas novas e grava os `ITENS_ESPECIAIS`.
- **`parse_row`** lê uma linha do CSV.
- **`parse_json_row`** lê uma linha do export JSON, que é o que o robô recebe. A posição 8 traz os atributos do Pokémon.
- **`import_rows(con, rows, fonte)`** faz a deduplicação. O CSV não tem id e vai só até o minuto, então:
  - os minutos completos do arquivo substituem os do banco;
  - no minuto mais antigo, que pode estar cortado, fica a maior contagem de cada linha idêntica.
- **Linha de comando:** `python src/coleta/importer.py [arquivo.csv]` importa os CSVs de `data/inbox/` para `data/processed/`.

### `coleta/coletor.py`
- **Agenda:** `get`/`put` na tabela `coleta`; `agora_ms()`.
- **`receber_vendas` / `receber_recusa` / `receber_falha`** tratam o resultado do export e marcam o próximo horário (`ESPERA_PADRAO_MS` = 1 h, `MARGEM_MS` = 30 s).
- **`receber_vitrine`** grava um retrato. O log ganha uma linha só a cada 15 min (`VITRINE_RESUMO_MS`).
- **`podar_vitrine`** cuida do histórico: depois de `VITRINE_DETALHE_MS` (3 dias), sobra o primeiro retrato de cada faixa de 15 min.
- **`receber_itens`** grava os nomes dos itens.
- **`status`** monta o que a rota `/api/status` mostra.
- **Constantes:** `VITRINE_A_CADA_MS` (1 min) e `ITENS_A_CADA_MS` (1 dia).
- **Legado:** `decidir_vez`, `Handler` e `main()` formam o servidor HTTP do userscript, na porta 8765.

### `coleta/lojapk.py`
- **Constantes:**
  - `INTERVALO_MS`: 3 h entre varreduras;
  - `PAUSA_ENTRE_PAGINAS_S`: 1 s;
  - `ULTIMA_PAGINA`: 200;
  - `CABE_SEM_FATIAR` (9.000) e `POTENCIAS` (1 a 5): uma moeda maior que isso é lida em fatias de potência (`potenciaMin`/`potenciaMax`), cada uma do mais barato e, se faltar, do mais caro;
  - `FILTRO_TUDO`: o filtro neutro de `market.listar`;
  - `MOEDA`: orb vira gems e gold vira coins;
  - `VALIDADE_MS`: 24 h sem ser visto e o anúncio sai da lista;
  - `PEDIDO_MIN_MS`: 15 min, o intervalo mínimo entre o começo de uma varredura e uma pedida pelo painel.
- **`preparar(con)`** cria as tabelas.
- **`gravar(con, linhas, t0)`** faz upsert dos anúncios.
- **`limpar(con, t0, regioes)`** marca como inativo o que não foi visto na varredura `t0` dentro das regiões lidas inteiras. O robô chama logo que cada parte termina. Cada região é uma moeda e, na leitura em fatias, uma `potencia`. Com `ate` = infinito vale a região inteira; senão, o que está abaixo do `ate` da passada do mais barato e acima do `desde` da do mais caro (o preço da borda fica).
- **`finalizar(con, t0, n, completa)`** registra a varredura e devolve quantos anúncios saíram. Completa: marca como inativo o que não foi visto. Sempre: vencido (`expira_ms`) ou sem ser visto há mais de `VALIDADE_MS` (24 h, rede de segurança para o que nenhuma passada relê) vira inativo.
- **Leitura que caiu no meio:** o andamento fica em `coleta.pokemon_parcial` (JSON com `t0`, as partes feitas, `"orb"`, `"gold"` ou `"orb:3"` para a fatia P3, os totais, os vistos e quantos saíram). `parcial(con)` devolve o andamento se tem menos de `RETOMAR_ATE_MS` (1 h); `salvar_parcial(con, par)` grava (com `None`, apaga); `retomar_em(con)` diz quando continuar (`RETOMAR_APOS_MS`, 2 min depois da última parte ou da tentativa). O `robo.proximos_horarios` e o `mini.proximos` usam isso, e a próxima tentativa continua com o mesmo `t0`, pulando as partes feitas.
- **Leitura pedida pelo painel** (botão "Atualizar loja"): `pedir_leitura(con, robo)` grava `pokemon_pedido_em` (se não há leitura andando nem pedido em aberto); `pedido_pendente(con)` diz quando ela pode começar (0 se já começou uma varredura depois do pedido), e o `robo.proximos_horarios` e o `mini.proximos` usam isso para adiantar a loja; `situacao(con, robo)` monta o estado para o painel.

### `analise/sinais.py` (Fase 3)
- **`calcular(con, moeda)`** devolve, por item:
  - as medianas de 24 h e 7 d, sem outliers (fora de mediana ×/÷ 4);
  - vendas por dia e liquidez (alta ≥ 20, média ≥ 5);
  - a referência de revenda: a menor entre as medianas de 24 h e 7 d, e só com 10 ou mais vendas em 7 dias;
  - o líquido depois da taxa de 15% (em gemas a taxa é arredondada para cima), o lucro e a margem;
  - o desvio de 24 h contra 7 d e a variação de 7 dias.

  Um anúncio abaixo de referência ÷ 4 fica com `anuncio_fora = True` e não conta como revenda.
- **`TIPOS_REGRA`** tem quatro tipos: oportunidade (margem ≥ X%), abaixo (menor anúncio ≤ X), acima (mediana de 24 h ≥ X) e variacao (variação de 7 d ≥ X%).
- **`avaliar(con)`** confere as regras ativas.
  - O mesmo alerta não se repete por 6 h (`ESPERA_REPETIR_MS`), a menos que melhore 5%.
  - **`registrar`** grava em `alertas_log`.
  - O robô manda no máximo 5 alertas separados; o resto vai junto numa mensagem só.

### `analise/venda.py` (botão vender)
- **`analisar(con, nome, qtd, montagens, raridades)`** é a entrada.
  - **Moeda:** `cambio()` é a mediana ponderada da razão coins/gemas dos itens vendidos nas duas moedas em 48 h. O valor em coins vira gemas descontando mais 15%, a taxa da troca. Coins só ganha se render pelo menos `PREFERENCIA_GEMAS` (5%) a mais. Se o item quase não vende em gemas e vende bem em coins, a indicação é coins.
  - **Preço** (`analisar_moeda`):
    - *rápido:* o menor anúncio menos um passo, mas não abaixo do p10 das vendas;
    - *normal:* a mediana de 12 h;
    - *paciente:* o p75 de 48 h.

    Num mercado fino (menos de 5 vendas em 48 h), o normal vem da média de 7 dias do jogo. O preço rápido some quando ficar em 1º da fila seria dar o item (`anuncio_muito_baixo`).
  - **Momento** (`tendencia` + `_quando`):
    - a tendência é uma reta de Theil-Sen no log das medianas por hora, e a oscilação normal (sigma) sai dos resíduos dessa reta;
    - a tendência é comparada com a inclinação da média de 7 dias do jogo (`_tendencia_jogo`);
    - as saídas são `agora`, `esperar`, `segurar`, `misto`, `tanto_faz` e `sem_dados`;
    - `segurar` tem horizonte de no máximo `SEGURAR_MAX_DIAS` (3).
  - **Confiança e horário:** `_confianca` fica baixa com menos de 3 dias de coleta. `_melhor_hora` só aparece com 3 dias ou mais.
  - **Montagem:** `_montagem` compara vender 10 fragmentos com o valor esperado de montar.
  - **`_escolher`** é a escolha da moeda, usada por `analisar` e por `cesta`.
- **`cesta(con, nomes)`** (aba Quero vender): para cada item, as duas moedas com quantidade 1 e a moeda indicada, com o câmbio calculado uma vez só. `_valor_moeda` dá quanto 1 unidade rende em gemas por opção: em coins, o líquido ÷ câmbio × 0,85 (a troca paga outra taxa), como em `_escolher`. Sem preço rápido, a opção rápida usa o normal (`sem_rapido`). Quando `_escolher` indica coins só porque as gemas quase não vendem, mas as gemas rendem mais por unidade, a lista indica gemas: numa soma em gemas, o coins esconderia o valor do item.

### `analise/pokemon.py` (Fase 4)
- **`Comparaveis`** dá o preço justo de um Pokémon.
  - `parecidas()` junta as vendas de comparação da própria espécie (mesmo shiny e moeda), cada uma corrigida para o nível, a nota e a potência pedidos pelos multiplicadores do modelo. Primeiro a célula exata (mesma faixa de nível e de nota: "vendas parecidas"), corrigida só pela potência de cada venda; com menos de 5, a vizinhança, do mais perto para o mais longe: mesma nota no nível ao lado, mesma nota em qualquer nível, nota ao lado no nível ao lado, nota ao lado em qualquer nível. Com 5 ou mais, o preço justo é a mediana delas. `por_nota[(moeda, espécie, shiny, faixa de nota)]` guarda `(faixa de nível, potência, preço)` de cada venda.
  - A vizinhança vem antes do modelo porque os multiplicadores de nota e potência do modelo valem para todas as espécies e são puxados pelas baratas, que dominam a amostra. Em 11/2026 um Tyranitar P5 de nota 4,7 no nível 100 saía por 210 gemas pelo modelo, contra vendas de 400 a 1.000 da espécie com essa nota nos níveis 100-200. E as vendas parecidas eram multiplicadas pelo bônus de P5 mesmo já sendo todas P5 (o Larvitar P5 saía por 404 em vez de 310).
  - As faixas: nível `FX_NIVEL` (<100, 100, 101-200, 201-500, 501-1000, 1000+) e nota `FX_NOTA` (3,5 / 3,7 / 3,9 / 4,1 / 4,3 / 4,5 / 5 / 6). As de nota acima de 4,3 entraram em 11/2026: antes uma nota 4,35 e uma nota 6 caíam na mesma faixa.
  - Sem vendas suficientes nem na vizinhança, usa o modelo de multiplicadores em log: base da espécie × nível × nota × potência, ajustado por backfitting.
  - Uma espécie cujas vendas saem todas como fora da curva no 2º ajuste fica sem preço base: `preco_justo` confere `(especie, shiny) in base` antes de usar o modelo.
- **`taxa_venda`** calcula a comissão progressiva do jogo para Pokémon.
- **`lado_fisico(species_id, nivel, stats)`** diz quanto da força da espécie é física (0 a 1): os golpes do catálogo liberados no nível, cada um pesando poder ÷ recarga. Sem catálogo, o maior entre ATK e SP.ATK do Pokémon. Guarda em cache por (motor, espécie, nível).
- **`indice_caca(nivel, stats, ivs, fisico)`** é o dano na caça, pela fórmula de dano do jogo: `(2·nível/5 + 2) × (ATK·fisico + SP.ATK·(1−fisico)) × cadência / 100`. A cadência vem do IV de SPD (1 no IV 16, ~0,9 no 1, ~1,14 no 32). Ficam de fora o poder do golpe, a DEF do alvo e o STAB, que valem igual para todos. Os stats do anúncio já vêm no nível dele.
- **`nota_ivs(ivs, fisico)`** é a nota de 0 a 10 dos IVs individuais (`PESO_IV`): 40% o IV do ataque da espécie, 30% o de SPD, 10% cada HP, DEF e SP.DEF. Um IV de ataque ou SPD abaixo de `IV_RUIM` (11) tira até `CASTIGO_IV` (40%). Devolve nota, lado, os dois IVs-chave e os horríveis (`ruins`); a busca manda isso em `ivs_nota`.
- **`comparaveis(con)`** guarda o modelo de preço justo em memória e só o refaz quando entra venda nova (`MAX(rowid)` de `trades`) ou a hora vira. Ajustar do zero leva ~3 s; o painel o prepara ao ligar (`painel.aquecer`).
- **`buscar(...)`** procura na loja (`pk_anuncios`) os anúncios ativos dentro do orçamento e ordena pelo objetivo (`OBJETIVOS`):
  - `xp` ordena pelo XP/h (`caca.xp_do_anuncio`) na melhor hunt liberada para `nivel_treinador`. Funil: só os `FUNIL_XP` (200) melhores pelo índice de caça passam pela conta. Medido na loja inteira, o top 20 em XP/h sempre esteve entre os 100 que mais batem;
  - nos outros objetivos o XP/h é calculado só para os itens que aparecem na lista;
  - `caca` ordena pelo índice de caça; `custo`, pelo índice de caça por gema ou coin;
  - `equilibrado` pesa 60% o percentil do índice de caça e 40% o do desconto (só com confiança alta ou média);
  - `forte` ordena pelo ⚔ (`poder`) do jogo; `barganha`, pelo desconto; `nota`, pela nota;
  - `pvp` usa `pesos_pvp` por `species_id` (`PESO_PVP_ESPECIE`, 60%), o percentil do ⚔ (`PESO_PVP_PODER`, 15%) e o da nota dos IVs (`PESO_PVP_IVS`, 25%).
  - `ponte` (levar gemas de uma conta para a outra): só entram os anúncios até `FOLGA_PONTE` (15%) acima do piso, que é a mediana dos `PISO_K` (10) anúncios ativos mais baratos com os mesmos filtros (um anúncio isolado muito barato não vira o piso; os abaixo do piso também entram); se houver poucos, o teto sobe até o `MIN_PONTE`-ésimo (30) mais barato, sem passar de `TETO_PONTE` (1,5) × o piso. O orçamento, se vier, é teto. Ordena como o `pvp`, com o índice de caça e o preço de desempate. `_conta_ponte` faz a conta da transferência: comissão (`taxa_venda` em gemas), quanto a conta que anunciou recebe e o custo total em gemas com o 1º da lista (comissão + Pokémon pelo câmbio + `DIARIA_ANUNCIO_COINS`). No painel, se o Tracker falhar, a ponte segue só pelo ⚔ e devolve `aviso_pvp`.
- **Por que não o ⚔ para caçar:** no jogo (`shared/nota-pokemon.mjs`), `poder = nível × 10 × score`, e o score é a soma dos seis stats de nascimento numa escala de log entre o pior e o melhor nascimento possíveis. HP, DEF e SP.DEF pesam tanto quanto o ataque, e o log achata as diferenças: o dobro de ATK dá ~30% a mais de ⚔. Dividir o ⚔ pelo preço favorecia os baratos fracos.
- **`padroes(...)`** mostra volume, prêmios por atributo, espécies, horários e compradores.

### `analise/caca.py` (XP por hora de caça)
- **O que responde:** quanto XP/h um Pokémon faz hoje, na melhor hunt liberada para um nível de treinador, sem AoE, TM, bike, casa ou bônus. A referência é a calculadora "Onde caçar?" do pokeidleguide.io (aba `#hunt`): a conta de cada hunt é a mesma dela. A explicação completa está no topo do arquivo.
- **Dados** (em `data/jogo/`, fora do git):
  - `catalogo.json`, montado por `baixar_catalogo()` como o cliente do jogo monta. Junta os quatro `assets/creatures*.json` (a Outland de ids antigos, 10501+, vira 2001+) e as correções (`creatures-audit-overrides.json`). Acerta os tipos trocados (`ajustes-especie-espelho.mjs`, `ler_ajustes_tipos`). Troca os golpes pelos das planilhas de balanceamento (`shared/golpes-planilhas.mjs`, lido por expressão regular em `ler_planilhas`). A Outland pega a planilha própria ou, sem ela, os stats-base e os golpes da espécie nacional do nome (`outland-sprite-dex.mjs`, `ler_dex_outland`). Injeta os golpes de assinatura de poder 600 (`injetar_golpes_600`, com o 2º golpe das tabelas B e reserva pelo nome), copia para Orre (13xxx) os golpes da nacional e monta as megas (3000+dex e 9000+dex) com os tipos e os stats-base da tabela delas (`megas.mjs`, `ler_megas`) e os golpes da planilha das megas ou os da base mais o golpe de mega. Também monta a árvore de evolução (`e`, `a` e `pedras`, ver `analise/evolucao.py`);
  - `welcome-dados.json`, gravado pelo robô a cada login (`guardar_welcome`): as 1.043 hunts (nível e espécies com peso) e as constantes de caça;
  - `ritmo.json`, baixado por `baixar_ritmo()` (1 vez por dia, `URL_RITMO`): os segundos por abate de quem mata de um golpe, hunt a hunt (o mapa dela, do simulador do jogo, 3,05 a 3,76 s), como a calculadora publica. Sem o arquivo, a mediana (3,41 s).
- **`Motor`** carrega os três uma vez (`motor()` recarrega quando os arquivos mudam e limpa o cache). `Motor.xp_h(species_id, nivel, stats, ivs, tipos, nivel_treinador)` devolve a melhor hunt com XP/h, abates/h, segundos de luta por abate e se morre às vezes.
- **A conta de uma hunt (`_hunt`)**, igual à da calculadora: 32 abates por espécie (IV de HP 1 a 32), golpe a golpe; o tempo morto do mapa encurta com a luta (`tempo_morto`) e a luta é simulada com o tempo morto do mapa e com o piso dele, com o ponto fixo entre as duas por bisseção; poção automática (só morre quem leva o HP inteiro de um golpe; os outros, uma morte a cada 999 abates).
- **Como fica rápido (~5 ms por Pokémon, contra ~2 s da calculadora):**
  1. uma estimativa fechada (`_estimar`, com a caminhada acertada pela luta) em todas as hunts liberadas, da mais alta para a mais baixa, com corte pelo teto de XP/h de cada hunt;
  2. a luta simulada só nas melhores estimativas, da melhor para a pior: no mínimo `CANDIDATAS` (8) e depois enquanto a estimativa da próxima ainda alcança a melhor simulada (até `CANDIDATAS_MAX`, 40). A estimativa erra para mais quando sobra dano, por isso as 8 fixas não bastavam.
- **Medido (15/11/2026):** Abomasnow Nv 1176 e Furious Scizor Nv 1240 dão o mesmo número da calculadora (75.127.258 e 95.965.537 XP/h). Em 200 anúncios da loja, sem o atalho, a mesma hunt em 200 (p90 da diferença 0,1%); o atalho de agora acerta a mesma hunt que a busca completa em 300 de 300 Pokémon de teste.
- **Uma hunt só e o Prey:** `Motor.preparar(...)` faz uma vez a parte do Pokémon (golpes, recargas, stats) e `Motor.xp_na_hunt(args, h, prey)` simula uma hunt (`por_slug`, `hunts_da_especie`: cada hunt tem uma espécie só). `prey` = espécie selvagem → `{dano, defesa, extras}`: o Dano multiplica o nosso dano final nela, o Defensivo o dano dela na gente (só pesa se ela mata de um golpe) e o Spawn põe `extras` criaturas a mais na onda de `onda` (os `pontos` da hunt, 15 ou 16, até `MAX_ONDA`), dentro dos bandos que já existem: cada uma custa a luta e o intervalo do golpe, sem caminhada. Para quem mata de um golpe, Spawn +5 dá ~+30% de XP/h; para quem luta muito, pouco.
- **`xp_do_anuncio(m, id, ...)`** é o atalho da busca: lê os JSON de `pk_anuncios` e guarda o resultado por (anúncio, nível do treinador).

### `analise/prey.py` (Prey: a melhor escolha da cartela)
- **O que responde:** dos 9 da cartela, com o bônus e as estrelas que saíram, qual espécie leva o Pokémon ao maior XP/h, caçando na melhor hunt liberada onde ela nasce (`Motor.hunts_da_especie`, nível da hunt ≤ nível do treinador). A explicação está no topo do arquivo.
- **Referência do ganho:** a melhor hunt do Pokémon sem o Prey (`Motor.xp_h`) ou, se a outra cartela já tem Pokémon escolhido, a melhor entre essa e as hunts dele com aquele bônus (só se caça uma hunt por vez; as duas cartelas nunca têm a mesma espécie).
- **Valores** (`PREY_VALOR`, de `shared/prey.mjs`): Dano e Defensivo 10% a 50%, Capture Boost 2% a 10%, Spawn +1 a +5 por estrela. Capture Boost não muda o XP (a nota diz para escolher pela captura); sem roletada, a nota pede a grátis.
- **Limites:** a conta do motor (sem AoE, TM, bike, casa e bônus de XP; a onda e o pool da lista são do servidor). O número de bandos por onda não aparece no cliente: o Spawn supõe que o extra não pede caminhada.

### `analise/evolucao.py` (análise de um Pokémon até a evolução final)
- **Para que serve:** a busca avalia o Pokémon como está; aqui um Pokémon só (capturado, ou um anúncio pelo botão **Evoluir** da busca) é simulado até cada evolução final. A explicação completa está no topo do arquivo.
- **O que a evolução muda:** só as bases da espécie (e os golpes: a última forma ganha os de poder 600). Nível, IVs, qualidade, potência, shiny e refino ficam. Precisa do nível do destino e da pedra do tipo (shiny usa Shiny Stone).
- **Nota projetada:** `nota_pokemon` é o `notaPokemon` do jogo (`shared/nota-pokemon.mjs`) em Python, com o piso dos ancestrais (`Arvore.ancestrais`, o `anotarLinhagemDaNota` de `shared/linhagem-nota.mjs`): a nota nunca cai, sobe pelo menos 0,1 por estágio. É o mesmo número do "Potencial na evolução final" da calculadora do jogo (o servidor não o manda pronto). `poder` e `xp_total` (curva de XP do Pokémon, `⌊50/3·(L³−6L²+17L−12)⌉`) também são do cliente.
- **A árvore:** o `creatures.json` só tem `evolvesToId`/`evolveLevel`. `baixar_catalogo` baixa também `shared/evolucoes-cruzadas.mjs`, `shared/evolucoes-ramificadas.mjs`, `shared/pedras-evolucao.mjs` e `assets/creatures-sprites-lab.json`, lê as tabelas por expressão regular (`ler_tabelas`) e monta a árvore na ordem do cliente (`arvore_antes_dos_golpes`: cadeias truncadas e 600 → 100; `arvore_depois_dos_golpes`: Outland não evolui, elos entre gerações, nível padrão das ramificações, níveis corrigidos). Cada espécie do catálogo ganha `e` = `[[destino, nível, tipo da pedra], ...]` e `a: 0` se não tem arte jogável (`tem_arte`, o `temSpriteJogo`; destino sem arte não conta como evolução final). O catálogo ganha `pedras` (tipo → nome). Se os módulos falharem, o catálogo sai sem `e` e a análise avisa.
- **`analisar(ficha, nivel_treinador, nivel_alvo, comps, m)`:**
  - os stats de cada forma em cada nível saem de `(base + 2·IV) × nível/100 × fator`; num anúncio ou numa ficha colada do jogo o fator vem dos stats reais (já com lendário e refino), numa ficha digitada da fórmula (qualidade^exp × potência × shiny);
  - a trilha tem `PONTOS_TRILHA` (28) pontos em escala de log do nível de agora até o alvo, mais os níveis das evoluções. Em cada ponto, `Motor.xp_h` com a forma daquele nível; o tempo entre dois pontos é o XP que falta ÷ a média harmônica do XP/h nas duas pontas (com a forma do ponto de partida). Supõe evoluir assim que chega ao nível e que o Pokémon leva o XP inteiro do abate;
  - devolve `atual` e `finais` (um por evolução final, a melhor nota primeiro), com `caminho`, `nota`, `mercado_ok`, `na_evolucao`, `no_alvo`, `horas_ate_evoluir`, `horas_ate_alvo`, `trilha` e o preço justo (`Comparaveis.preco_justo` da forma final, no nível e na nota projetada);
  - avisa quando o Pokémon tem refino (a nota projetada usa as bases sem ele) e quando a trilha passa do nível do treinador + 5 (o limite do jogo para lutar).
- **Medido (11/2026):** a nota calculada bate com a do jogo (|dif| < 0,002) em 26.414 de 26.671 anúncios sem refino, todos os que não são mega; o ⚔ também. As megas divergem porque o catálogo guarda nelas as bases da forma base (as próprias estão em `shared/megas.mjs`, que não é baixado), então para uma mega a análise usa a nota do anúncio. Larvitar → Tyranitar com 28 pontos leva ~0,2 s; Eevee (8 finais) até o Nv 500, ~1 s.

### `analise/precificar.py` (preço de venda de um Pokémon e até que nível vale subir)
- **Para que serve:** o "botão vender" dos Pokémon. Junta o preço justo (`Comparaveis`), a loja (`pk_anuncios`), a comissão (`taxa_venda`), o câmbio (`venda.cambio`) e a trilha da evolução. A explicação completa está no topo do arquivo.
- **`precos_agora` / `precos_moeda`:** três preços por moeda (shiny só gemas), cada um com a comissão e o líquido (em gemas, já com 1 diária de anúncio):
  - *rápido:* 1 passo abaixo do anúncio parecido mais barato (mesma espécie, shiny, moeda e faixas de nível e nota), sem passar do justo nem descer do piso (p10 das vendas de `parecidas()`, exatas ou da vizinhança; sem elas, 60% do justo);
  - *normal:* o preço justo; *paciente:* o p75 das vendas parecidas, no mínimo justo × 1,15;
  - os anúncios **melhores** (nível, nota − 0,05 e potência pelo menos iguais) mais baratos formam uma fila: o rápido fica abaixo do 1º, o normal do 2º e o paciente do 3º; o anúncio que está sendo analisado não conta como concorrente;
  - a moeda segue a regra dos itens: coins só se render `PREFERENCIA_GEMAS` (5%) a mais depois da troca.
- **`preco_item_gemas`:** custo de uma pedra em gemas, pela rota mais barata (gemas, ou coins pelo câmbio + 15%). A Shiny Stone de um tipo não se negocia (é fabricada no Centro): `preco_pedra` cobra N × o preço do `Shiny Stone Fragment`, com N do `shinyStone.custo` do welcome (`Motor.shiny_stone_custo`, guardado em `consts` por `guardar_welcome`) ou 10, o padrão do cliente.
- **`precificar(con, comps, r, ficha, valor_hora)`:** com o resultado de `evolucao.analisar` (trilha até `horizonte`: treinador + 5, ou o Nv 1001 sem treinador, com pontos em `ENTRADAS_FAIXA`, a entrada de cada faixa de nível do modelo), avalia em cada ponto da trilha já na forma final o ganho = valor líquido pelo justo (o maior visto até ali: subir não barateia) − vender agora pelo preço normal − pedras, e as gemas por hora desde agora. O melhor ponto é o de mais gemas/h, e só "vale" com pelo menos `MIN_GEMAS_H` (1) por hora; com `valor_hora`, o de maior ganho − valor_hora × horas. `pode_vender` aplica a regra do mercado (nível ≥ 50 e nota ≥ 3,5, salvo shiny e P5).
- **Limites:** o preço anda em degraus (faixas de nível e de nota do modelo), então o melhor ponto costuma cair na entrada de uma faixa; não avalia vender numa forma intermediária; o tempo supõe caçar sem parar.

### `analise/arena.py` (força no PvP e se vale evoluir para o PvP)
- **Fórmulas do jogo** (`shared/ginasios.mjs`; o "Poder no PvP" da ficha é o `poderNoGinasio`): `nivel_arena` achata o nível acima do 150 (`150 × (nível/150)^0,45`: Nv 300 → 205, Nv 1000 → 351); `poder_pvp` é `dps × HP de combate × defesa média / 10⁷` com o golpe que mais bate no nível de arena; `duelo` é o `compararDuelo1v1` com tipos (dps do melhor golpe contra o outro × HP de combate, variação de dano de 85% a 100%, 400 amostras). O ranqueado pede Nv 150 (`NIVEL_MIN_PVP`, o `PVP_NIVEL_MIN` de `shared/pvp-rank.mjs`).
- **`lutador(esp, nivel, ivs, fatores)`** monta o Pokémon com os stats do nível de arena (os `fatores` de `evolucao._fatores`) e os golpes liberados do catálogo; **`rival(esp, nivel, shiny)`** é o "típico" do outro lado (IV 16, qualidade 1, P1).
- **`avaliar(con, r, nick, faixa, forcar, m)`**, com o resultado de `evolucao.analisar`: para a forma de agora e cada evolução final (no Nv 150 se ainda não chegou), o ⚔ do PvP, a nota da espécie para o seu time (`pvp._pontuar` sobre o `pvp._contexto` do nick; espécies fora dos 100 mais usados leem a página delas no Tracker, até `MAX_PAGINAS_EXTRA`) e os duelos contra as suas 5 ameaças no nível mediano em que elas aparecem nas suas partidas. O veredito compara a força com a forma de agora (≥ `GANHO_MIN` de ⚔ ou ≥ `LIMIAR_DUELOS` na chance média dos duelos) e a espécie final com o seu time: entra se já está nele, ou se tem nota ≥ `NOTA_MIN_TIME` e não fica abaixo do mais fraco do time (só conta com 5 no time; a própria linha evolutiva não conta). A forma de agora não entra na comparação de nota porque quase nunca está no meta. Também traz os anúncios da forma final já pronta (`_prontos`: mesma condição de shiny, pelo menos o nível com que o seu entraria no PvP, nota até 0,05 abaixo da projetada).
- **Limites:** o duelo é a aproximação 1×1 do próprio jogo, sem o tabuleiro (posição, alcance, 5 contra 5); o rival não tem o indivíduo dele (IV, qualidade, potência) e não conta lendário nem TM.

### `analise/pvp.py` (aba PvP)
- **Tipos:** `TABELA` é a tabela de tipos da série, a mesma de `shared/tipo-efetividade.mjs` do jogo. `mult(atq, defesa)` dá o multiplicador e `melhor_ataque(atacante, defensor)` o melhor golpe de mesmo tipo.
- **`tracker(con, rota, ttl_s, forcar, **params)`:** GET com cache, 1,5 s entre pedidos e a cópia velha guardada se o site falhar. Os erros viram `ErroPvP` com mensagem em português. Com `forcar`, o cache só vale por `TTL_FORCADO_S` (1 min), para cliques seguidos não martelarem o site. A resposta traz `_ms` (quando foi lida do Tracker).
- **`atualizar_meta(con)`:** a pré-carga do robô (meta das faixas todas, alto e mestre, mais o ladder e os 10 primeiros perfis).
- **`analisar(con, nick, faixa, orcamento, moeda, forcar)`:** com `forcar` (botão "Atualizar agora"), o perfil e o meta do rank são lidos de novo; devolve `lido_em` e `meta_lido_em`. A leitura e as ameaças ficam em `_contexto` e a nota de uma espécie em `_pontuar`, que `arena.avaliar` também usa.
  - `_time_atual`: as espécies das últimas 5 partidas;
  - `_ameacas`: os counters da temporada mais os pokémons nos times das derrotas recentes, com peso nas recentes e no dano;
  - `_buracos` e os tipos que castigam;
  - candidatos por três sinais:
    - 45%: quem ganha das ameaças, pelas páginas `pokemon` delas, com pelo menos `MIN_CONFRONTOS` (20) e confiança n/(n+60);
    - 35%: a taxa no meta do rank, encolhida para 50% (`_nota_meta`);
    - 20%: o encaixe de tipos.
  - com orçamento, `_anuncios` acha na loja o melhor (40% percentil do ⚔ e 60% o da `pokemon.nota_ivs`, dentro da espécie) e o mais barato de cada sugestão;
  - `_resumo_meta` traz os mais usados, a melhor taxa e os times do topo.
- **`pesos_especies(con, faixa, nick)`:** uma nota de 0 a 1 por espécie, para o objetivo `pvp` da busca.

### `analise/simulador_pvp.py` (luta 5×5 do ranqueado)
Cópia em Python puro do simulador da análise de PvP (o mesmo resultado, dentro do ruído, da versão em Rust: 0,762 contra 0,766 de média em 29 confrontos × 400 lutas; 5 a 8 ms por luta).
- **Regras:** `baixar_regras()` baixa de `pokeidle.io/shared/` os alcances, as passivas, as megas e os golpes especiais e grava `data/jogo/pvp-regras.json` (vale 24 h). `regras()` devolve a `Regras` em cache; sem o arquivo nem rede, `SemRegras` (vira 400 no painel).
- **Lutador:** `lutador(R, sid, nivel_arena, stats, iv_spd, z, hp18, ...)` monta o dicionário da luta (nível de arena `150·(n/150)^0,45` acima de 150, cooldown pelo IV de velocidade, alcance, passiva, até 16 golpes e o Z-Move de 1800 de poder a cada 60 s). `lutador_do_anuncio(R, row)` faz o mesmo de uma linha de `pk_anuncios`.
- **Medição:** `medir_partida(R, log, fixos)` tira os stats dos dois times do log golpe a golpe do Tracker (regressão em log, com a base da espécie como prior e o HP exato do log; `fixos` prende os stats já conhecidos).
- **Luta:** `autoposicionar`, `luta(A, B, pa, pb, semente)` (30 casas por lado, ticks de 250 ms, alvo e movimento como no jogo, passivas como a chuva: +20% de dano e −10% de cooldown para BST ≤ 500 sem mega; fim no wipe ou em 300 s) e `taxa(A, B, nsim)`.
- **Muitas lutas:** `Avaliador(rivais, processos)` reparte em processos (`ProcessPoolExecutor`; os rivais passam uma vez no `initializer`) a partir de 3000 lutas; abaixo disso, ou se o pool falhar, roda na hora.
- **Rank:** `posicao_empate(taxas, posicoes)` ajusta uma logística da vitória contra log(posição) e devolve a posição em que o time empata (50%). `vies(previsto, real)` e `calibrar(p, c)` corrigem o simulado pelo real (viés em logit).

### `analise/planejar_pvp.py` ("Planejar time", aba PvP)
- **Seus Pokémon:** `coletar_partidas` lê `partidas` e cada `partida?em=` pelo cache de `pvp.tracker` (1,5 s entre pedidos; partidas valem 30 dias). `meus_pokemon` mede cada espécie em até 4 logs e casa com o anúncio de `pk_anuncios` da mesma espécie e shiny, HP por nível a 0,15% e stats mais perto dos medidos (o anúncio dá a ficha exata). Cinco marcados à mão em `pvp_meus` viram o time; `ajustar_meus` edita.
- **Amostra (a referência do rank):** `amostra` lê o ranking de hoje (`_ladder`: 40 páginas de 100, a posição de cada nick, cache de 1 h), sorteia jogadores por faixa (`FAIXAS_AMOSTRA`) e mais 12 perto da sua posição, mede 2 partidas das últimas 36 h de cada (o time dele e o do rival, cada um com a posição de hoje de quem usa) e junta os rivais das suas últimas partidas (`_rivais_do_dono`). Guarda em `pvp_amostra` por 24 h (~4 min para montar; uma do formato antigo, sem a posição de cada nick, vence na hora); `forcar` renova, no máximo 1 vez por hora; o robô renova sozinho quando passa de 20 h (`renovar_amostra_do_robo`). Se a previsão do seu time cai num buraco (`densidade`: menos de 12 times de cada lado entre ÷1,3 e ×1,3), `reforcar` mede mais 8 jogadores ali. Motivo: em 30/12 uma referência de 2 dias e meio errou ~700 posições, porque os times de cada posição ficam mais fortes ao longo da semana.
- **Margem e real:** `margem` dá a faixa de 80% da posição de empate reamostrando a amostra (bootstrap; cobre o acaso da amostra, não a mudança do ranking). `pelo_real` ajusta a mesma logística nas lutas reais do time de hoje (vitória ou derrota contra a posição de hoje de cada rival; a partir de 15 lutas).
- **Busca:** `candidatos` pega os anúncios ativos em gemas, Nv ≥ 150 com stats, até o orçamento, na fronteira de Pareto por espécie e Z-Move; `buscar` testa cada um em cada vaga (triagem com os 36 rivais mais perto da sua posição, pesados por uma gaussiana em log da posição), confere os 60 melhores e monta combinações de até 5 trocas em feixe. `_avaliar_final` dá o rank equivalente de cada opção contra a amostra inteira.
- **Resultado (`planejar`, `renovar=` força a amostra nova):** hoje (com a margem e o empate pelo resultado real), a melhor opção, as melhores trocas únicas e combinações (time, gasto, sobra, rank equivalente, preço contra o justo de `precificar`, vencimento e o aviso do selo ▼), a próxima troca com a sobra (marcada `caro` acima de 1,3× o justo), a alternativa de hunt (`_hunt`: o anúncio com mais XP/h que o seu melhor de caça, pelo `caca`, respeitando nível do treinador + 5) e `sairam` (anúncios do plano anterior que sumiram). Grava em `pvp_planos`.
- **Acompanhamento:** `marcar` grava o marco (`pvp_marcos`) com o time antigo (das partidas antes da troca) e o novo; `acompanhar` junta a evolução do placar (`pvp_placar`), o W/L do time novo e simula o time antigo contra os mesmos rivais, com o viés calibrado nas partidas reais dele, avisando quando os rivais ficaram mais fortes (vida > 5% maior).
- **Trabalhos:** `iniciar(tipo, nick, fn, ..., antes=)` roda numa thread com conexão própria, um por tipo e nick; as simulações esperam a vez umas das outras (`_cpu`, elas já usam todos os núcleos), mas o `antes` (o marco) grava na hora. `estado(tipo, nick)` dá etapa, progresso, erro e resultado.

---

## 9. A página (`src/web/`)

- **`index.html`:** o cabeçalho tem as abas (Mercado, Sinais, Montagem, Pokémon, Quero vender), o seletor de moeda, o botão de som e o status.
  - Cada aba é uma `<section id="aba-…" class="aba-corpo">`.
  - Na aba Pokémon, as sub-abas são `data-pksub` (buscar, evolucao, pvp, padroes, vendas) e os painéis são `id="pk-…"`.
  - A janela do botão vender é `#venda-fundo`. O botão `#venda-cesta` dela põe o item na lista da aba Quero vender.
- **`app.js`:** um arquivo só, dividido em seções por comentários `// ------ nome`.
  - **ícones:** `IMG`, `CATEGORIAS`, `img()`;
  - **formatação:** `fmtNum`, `htmlPreco`, `htmlVar`, `usd`, `classeRaridade` e `api()`, o fetch que lança erro com a mensagem do servidor;
  - **estado na URL:** `lerHash` e `gravarHash`. Aba, moeda, janela, categoria e item ficam no `#`;
  - **lista e detalhe:** `carregarResumo`, `desenharLista` (cada linha tem um botão `[data-vender]`), `selecionar`, `desenharDetalhe`, `ligarCalculadora`;
  - **gráfico:** `desenharGraficos`, em SVG próprio. O estado fica em `graf` (pilha de zooms, ponto fixado, séries escondidas) e zera ao trocar item, moeda ou janela:
    - arrastar faz zoom (`darZoom`): desenha na hora com os baldes que já tem e troca pelos de `/api/item/serie`; `− zoom`, duplo clique, `-` ou Esc voltam (`voltarZoom`);
    - a mira (`mostrarPonto`) gruda no balde mais perto, com linha vertical e horizontal, anéis na mediana e no menor anúncio e etiquetas nos eixos; o tooltip mostra só o gráfico sob o mouse (`graf.sobre`; com o ponto fixado, o do clique): no de preço, a mediana com a variação contra o balde anterior, a faixa e o menor anúncio com a distância para a mediana; no de volume, vendas, unidades e `precos`; no de estoque, a loja; no de saldo, o saldo e as entradas e saídas;
    - clique fixa o ponto, ← → andam de balde em balde (o `.grafico-box` tem foco), Esc solta;
    - a legenda é clicável e esconde séries (lembradas em `graf_ocultas` no `localStorage`); a escala de preço só olha o que está visível;
    - o eixo do tempo marca horas redondas de Brasília (`marcasTempo`), com a meia-noite mais forte; o servidor alinha os baldes do mesmo jeito (`_baldes`);
    - a linha da mediana só quebra depois de 3 h sem venda (ou de um balde vazio, se o balde for maior);
    - com mais de 240 fotos da vitrine, o servidor (`_anuncios`) manda uma por meio balde, a de valor mediano;
    - **volume por faixa de preço:** as barras de unidades vendidas são empilhadas por faixa (`_faixas_preco`: até 7 preços distintos, um por faixa; em gemas, um preço por faixa nos preços seguidos que mais pesaram em alguma hora da janela (`_pico_por_preco`, para uma alta recente ganhar faixa própria) e as pontas raras juntas; em coins, cortes redondos de largura igual entre o 5% e o 95% dos preços (o menor passo redondo que cabe em 7 faixas), cada hora pesando o mesmo, para a alta recente não cair numa faixa só). As cores são uma rampa ordenada azul → laranja (`RAMPA_FAIXAS`, da mais barata à mais cara) e não mudam no zoom. O tooltip não usa essas faixas: cada balde traz `precos` (`_precos_balde`), o que vendeu no balde com o rótulo dos preços que de fato saíram: em gemas, cada preço do balde ("a 6", "a 5"...); em coins, as faixas da janela ("25,05–27,48 mi"); a cor é a da faixa da janela. O padrão é "% do período" (`graf.pct`; "unidades" fica lembrado em `graf_vol_pct`), que leva cada barra a 100% para a troca de preço aparecer mesmo depois de um pico de volume;
    - **estoque da loja:** `_estoque` dá, por balde, as unidades anunciadas na última foto da vitrine e as **entradas estimadas** = estoque agora − estoque do balde anterior + vendidas no meio (as duas moedas). Depois da última venda importada (`vendas_ate`) e nos buracos do export (`gap_before`, ver `_cobertura`), a conta fica `None`. O `saldo` (estoque agora − anterior) só precisa das fotos e sai mesmo assim; sem a foto do balde anterior, o gráfico mostra só um traço. Entrada negativa = saiu sem venda (cancelado ou vencido). O gráfico de baixo mostra o **saldo** (a variação do estoque = entradas − vendidas) com o zero no meio e a mesma escala para os dois lados (até 2× o 90º percentil; pico maior é cortado na borda, com ponta escura): verde = entrou mais do que saiu, vermelho = saiu mais;
  - **montagem:** `carregarMontagem`;
  - **vender:** `abrirVenda`, `desenharVenda`, `ligarVenda` e o estado em `venda`;
  - **quero vender** (aba `cesta`): `ligarCesta`, `mostrarCesta`, `carregarCesta`, `desenharCesta`, `desenharTotalCesta` e o estado em `cesta`. As linhas (item, quantidade, conta opcional e a moeda, se ele trocou a indicada) ficam no `localStorage` (`pokeidle.cesta`). O preço de 1 unidade vem de `POST /api/cesta` e fica em `cesta.precos`; a soma (rápido, normal, paciente e, com contas, o normal por conta) é feita no navegador a cada número digitado. Os nomes do campo vêm de `GET /api/catalogo`, e um nome fora dele é recusado;
  - **sinais:** `carregarSinais`, `desenharSinais`, `ligarSinais`; `postar()` para os POST;
  - **aviso sonoro:** `checarAlertasNovos` (polling), `tocar` (WebAudio), `mostrarAviso`;
  - **PvP:** `analisarPvp(e, forcar)` (o botão `#pvp-forcar` manda `forcar=1`), `desenharPvp`, `ligarPvp`, `haQuanto`. O nick fica no `localStorage` (`pvp_nick`);
  - **Planejar time** (janela `#plj` na aba PvP): `carregarPlanejar(iniciar)` (consulta `/api/pvp/planejar` a cada 1,5 s enquanto calcula), `pljProgresso`, `desenharPlanejar`, `pljOpcao`, `pljPokemon`, `pljMargem`/`pljPerto` (faixa de 80% e densidade da amostra), `pljAvisoAmostra` (data da referência; destaca e marca `#plj-renovar`, "baixar os times de hoje", quando tem mais de 1 dia), `ligarPlanejar` (orçamento, trocas, Recalcular e os botões dos seus Pokémon: Vendi, Ainda tenho, Usar os 5 marcados, Usar o da última partida, Acrescentar anúncio #); acompanhamento em `#plj-acomp`: `carregarAcomp(iniciar)` (a cada 2 s enquanto calcula), `desenharAcomp`, botões `#plj-marcar` ("Marquei o time novo") e `#plj-atualizar`;
  - **pokémon:** `mostrarSubPk`, `buscarPk`, `carregarPadroesPk`, `carregarPokemon`, `ligarPokemon`; o botão `#pkb-atualizar` ("Atualizar loja") chama `acompanharLojaPk(true)`, que pede a leitura, mostra o progresso em `#pkb-loja` (consulta `/api/pk/loja` a cada 5 s lendo, 15 s esperando) e refaz a busca quando a varredura nova é gravada;
  - **análise com evolução:** `lerFichaJogo` (lê a ficha que o jogo copia, "# Nome — ficha do PokeIdle": espécie com o número, shiny, nível, potência, qualidade, nota, poder e a tabela de stats; um "+N" na coluna da base marca refino) e `colarFicha` (preenche o formulário e analisa, mandando os stats da ficha em `st_*`; mexer no formulário descarta a ficha colada, `fichaColada`), `fichaSimulada` (o botão **Copiar ficha simulada** de cada evolução final, `[data-copiar-ficha]`: a ficha da forma final no nível do campo ao lado, `[data-nivel-ficha]`, montada na página por `formaNoNivel` com os `fatores` e o `score` que a análise devolve, no mesmo modelo que o jogo copia, com `percentilQualidade` do jogo; `lerFichaJogo` lê de volta), `carregarEspeciesPk` (o `datalist` das espécies, carregado ao abrir a sub-aba), `analisarEvolucao(e, anuncio)`, `desenharEvolucao`, `ligarEvolucao`. A precificação (`precificacao` da mesma resposta) entra por `htmlPrecosVenda` (rápido/normal/paciente por moeda, com a concorrência) e `htmlVale` (o veredito e a tabela do valor em cada nível, com a linha do melhor ponto em `.pkv-melhor`); o campo **Sua hora vale** (`#pke-hora`, lembrado em `pk_valor_hora`) manda `valor_hora`. O botão `[data-evoluir]` de cada linha da busca abre a sub-aba com a ficha do anúncio e a copia para o formulário. Depois de desenhar, `carregarPvpEvolucao` pede `/api/pk/evolucao/pvp` com o `pvp_nick` salvo e preenche a caixa `#pke-pvp` ("Vale evoluir para o PvP?", `htmlPvpEvolucao`, com o botão Atualizar que manda `forcar=1`); `pedidoPvpEvol` descarta respostas de uma análise antiga;
  - **status e navegação:** `carregarStatus`, `mostrarAba`, `ligar()` (liga todos os eventos) e `iniciar()` (carga inicial e os timers de 1 e 5 min).
- **Regras da página:**
  - todo texto que vem do servidor passa por `esc()` antes de entrar no HTML;
  - os eventos usam delegação no contêiner (por exemplo, `#lista`, `#venda-corpo`), porque o conteúdo é redesenhado;
  - o `localStorage` só guarda conveniências e fica sempre dentro de `try/catch`.
- **`app.css`:** copia o visual do jogo (as cores saíram do CSS público do pokeidle.io).
  - **Fontes, só do sistema:** texto corrido em `--f-texto` (Segoe UI); títulos, botões, abas, rótulos e números em `--f-titulo` (Tahoma negrito). Os títulos levam contorno de 4 pontos (`--contorno-*`), como no jogo. Nenhuma fonte é baixada.
  - **Tokens em `:root`:** `--xadrez-*` (fundo azul), `--mad-*` (madeira), `--rx-*` (roxo), `--vao*` (áreas escuras), `--tinta*`, `--gema`, `--ouro`, `--sobe`, `--desce` e as raridades (`--r-*`). O `app.js` usa `--linha` (fundo dos quadrinhos e do gráfico), `--grade`, `--serie-1`/`--serie-2` e `--tinta*`. As séries foram validadas contra o `--linha`; se mudar um, valide o outro.
  - **Três peças:** o quadro de madeira (`.janela`, `.topo`), o vão (`.janela-corpo`, `.campo`) e o botão. O botão é de madeira quando apagado e roxo quando ligado (`.ativa`) ou de ação (`.btn-primario`). As abas do topo são o botão grande (moldura de 8 px).
  - **Molduras com `box-shadow: inset` empilhados:** a primeira sombra fica por cima. O padding de um botão nunca pode ser menor que a moldura (5 px nos pequenos, 8 px nas abas).
  - **Outros componentes:** `.caixa`, `.tile`/`.tiles`, `.grafico-box`, `.tabela`, `.tag`, `.tipo-tag`, `.var.sobe`/`.var.desce` e o interruptor que substitui todo `input[type=checkbox]`.
  - **Raridade:** as classes `.r-*` só definem `--rar`. A `.linha-item` desenha a faixa da esquerda com ela, e a `.rar-tag` é a versão em linha (na tabela de montagem).
  - As seções novas vão no fim do arquivo, com um comentário `/* ---------- nome ---------- */`.

---

## 10. Configuração (`config.local.json`, fora do git)

```json
{
  "conexao": "extensao",
  "nick": "conta coletora",
  "token": "token da sessão (copiado do console do navegador; ver PLANO.md, Fase 2)",
  "dispositivo": "uuid gerado na primeira vez",
  "alertas": {
    "windows": true,
    "discord_webhook": "https://discord.com/api/webhooks/...",
    "telegram_token": "123:ABC...", "telegram_chat_id": "123456"
  }
}
```

**`conexao`:** `"extensao"` (só a extensão do Idle Deck; nick e token não são usados), `"conta"` (só a conta coletora) ou ausente (conta + escuta a extensão; troca para `"extensao"` sozinho quando uma aba liga). Para voltar à conta, ponha `"conta"`.

**O token é uma credencial.** Ele nunca pode ser impresso em log, enviado para fora ou commitado. O
robô atualiza o token sozinho quando o jogo manda `sessao.renovada`.

---

## 11. Tempos e limites

| O quê | Valor | Onde |
|---|---|---|
| Export de vendas | o que o jogo mandar (`esperaMs`), ~1 h + 30 s | coletor |
| Vitrine | a cada 1 min | `coletor.VITRINE_A_CADA_MS` |
| Poda da vitrine | a cada 1 h; detalhe por 3 dias, depois 1 a cada 15 min | robo / coletor |
| Loja de Pokémon | a cada 3 h, 1 s entre páginas, tentativa que falha espera 30 min; o "Atualizar loja" adianta, no máximo uma a cada 15 min | lojapk / robo |
| Nomes de itens | 1 vez por dia | `coletor.ITENS_A_CADA_MS` |
| Pré-carga do PvP | a cada 6 h | `robo.PVP_META_A_CADA_MS` |
| Suas partidas do PvP (acompanhamento do "Planejar time") | a cada 20 min, pelo cache do Tracker | `planejar_pvp.COLETA_A_CADA_MS` |
| Amostra de times do ladder (referência do rank) | 24 h; o robô renova passando de 20 h; à mão, no máximo 1 vez por hora | `planejar_pvp.AMOSTRA_TTL_S` / `AMOSTRA_FORCAR_MIN_S` |
| Regras da luta (`data/jogo/pvp-regras.json`) | 24 h | `simulador_pvp` |
| Catálogo de espécies do jogo (XP/h) | 1 vez por dia, 1 s entre arquivos; falhou, tenta em 1 h | `robo.CATALOGO_A_CADA_MS` |
| Hunts e constantes de caça | a cada login (vêm no `welcome`) | `caca.guardar_welcome` |
| Ritmo das hunts (segundos por abate de cada mapa, da calculadora) | 1 vez por dia, junto do catálogo; falhou, fica o anterior | `caca.baixar_ritmo` |
| Ping da sessão | 25 s (só no modo conta) | `Sessao._pingar` |
| Extensão: nova tentativa de ligar ao robô | 10 s; 60 s se outra aba já está ligada | `extensao/fundo.js` |
| Extensão: prazo de um pedido sem resposta | 60 s | `extensao/pagina.js` |
| Reconexão | 1 min dobrando até 10 min; 4001 espera 30 min; erro 5 min | robo |
| Cache do Tracker | 5 min (você) / 6 h (meta e topo) / 12 h (espécie) | `pvp.TTL_S` |
| Repetição de alerta | 6 h, ou se melhorar 5% | sinais |
| Status no painel | a cada 1 min; dados a cada 5 min; alertas novos a cada 30 s | app.js `iniciar()` / `ligarSom()` |

---

## 12. Regras que não podem ser quebradas

1. **Termos de Uso do jogo:** nada de contornar limites nem sobrecarregar o servidor. Um export por hora, pausas entre páginas, cache no Tracker.
2. **Nada de VPS ou VM:** a equipe do jogo proibiu. Tudo roda no PC do dono.
3. **Uma conexão por conta:** abrir a conta coletora ou as do dono em outro lugar derruba a sessão que já existe (4001). Nunca entre nas contas do dono para testar. A extensão não abre conexão: usa o socket que o jogo já tem e só manda os três pedidos de leitura (ver 6.1.1).
4. **No máximo 4 contas por pessoa,** somando todas as redes. A coletora fica online o tempo todo e conta nesse limite.
5. **O token e o `config.local.json` nunca saem do PC.** O `data/` também não vai para o git.
6. **O repositório é público:** nada de nick de terceiros, dados pessoais ou infraestrutura pessoal nos arquivos versionados.

---

## 13. Como fazer as mudanças mais comuns

**Uma rota nova na API**
1. Escreva a função em `analise/<modulo>.py`. Ela recebe `con` e devolve um dict serializável.
2. Em `painel.py`, `Handler.do_GET`, adicione `if url.path == "/api/x": return self._json(...)`. Limite o tamanho dos parâmetros vindos de `q`.
3. Documente na seção 7 deste arquivo.

**Uma aba ou sub-aba nova na página**
1. Em `index.html`, adicione a sub-aba (`data-pksub="x"` + `<div class="pk-painel hidden" id="pk-x">`) ou uma aba (`data-aba` + `<section id="aba-x" class="aba-corpo hidden">`. Uma aba nova também precisa entrar em `mostrarAba()`).
2. Em `app.js`, crie uma seção `// ------ x` com `carregarX`/`desenharX`/`ligarX` e chame `ligarX()` a partir de `ligar()` ou `ligarPokemon()`.
3. Os estilos vão no fim do `app.css`, usando os tokens.

**Uma tarefa nova no robô**
1. Se ela usa o socket: escreva `async def fazer_x(s: Sessao)` com `s.pedir(...)`. Adicione o horário em `proximos_horarios()` e chame a tarefa em `sessao()`.
2. Se não usa o jogo: escreva dentro de `tarefas_locais()`, com uma chave nova em `coleta`. Se demorar, rode numa thread, como `_precarregar_pvp`.
3. Publique o progresso com `agora(fase=..., detalhe=...)` e, se for uma fase nova, adicione em `mini.FASES`.

**Uma tabela nova:** crie no `SCHEMA` do módulo dono com `CREATE TABLE IF NOT EXISTS` e documente na seção 5.

**Um alerta novo:** adicione o tipo em `sinais.TIPOS_REGRA` e trate em `_checar()`. O formulário da aba Sinais monta o seletor sozinho.

**Religar depois de mudar o código**
- **Pelo menu da bandeja:** Reiniciar robô ou Reiniciar painel.
- **Pelo terminal:** mate o processo `python … src\robo.py` (ou `painel.py`); a bandeja religa em ~30 s.
- **Arquivos de `src/web/`:** não precisam de religação; basta recarregar a página.

---

## 14. Testes e verificação

- **`python testes/teste_robo_sessao.py`:** o robô contra um jogo falso local, numa pasta temporária. Não toca no jogo nem no banco real.
- **`python testes/teste_loja_pokemon.py`:** a varredura da loja de Pokémon contra uma loja falsa (teto de páginas menor): leitura em fatias de potência, vendidos que viram inativos, o jogo ignorando o filtro (só as faixas lidas inteiras são conferidas) e o pedido do botão "Atualizar loja" e a retomada depois de uma queda no meio.
- **`python testes/teste_robo_extensao.py`:** o robô no modo extensão contra uma aba falsa (porta 8796): Origin recusado, `4002` para a segunda aba, queda e volta, e a troca automática da conta para a extensão.
- **`node testes/teste_extensao_xp.js [--tela]`:** as contas da `extensao-xp/` (curva, ritmo, projeção com bônus que acabam e Atrasados); com `--tela`, a janelinha num Chromium com o socket do jogo falso (ritmo medido, ligar e desligar bônus, alvo, tabela, Pokémon ativo, e que nada é enviado).
- **`python testes/teste_prey.py`:** o Prey no motor (cada bônus, quem mata de um golpe, espécie de fora) e a recomendação (ordem, referência com a outra cartela, captura, bloqueada pelo nível). Usa `data/jogo/`; sem os dados, pula.
- **`node testes/teste_extensao_prey.js`:** sobe um painel de teste numa porta qualquer e abre a `extensao-prey/` numa aba falsa do jogo (Playwright), com uma ponte falsa no lugar da `ponte.js`/`fundo.js`: recomendação, escolha já feita, troca de Pokémon, cartela de ontem e que nada é enviado ao jogo.
- **A extensão de verdade** foi testada num Chromium com a pasta carregada, a página do jogo e o socket simulados (Playwright `routeWebSocket`) e o robô real numa pasta temporária. No PC, não há como testá-la sem uma conta no Idle Deck: quem carrega é o dono.
- **Painel de teste:** `.claude/launch.json` sobe uma cópia na porta 8771 (`python src/painel.py --porta 8771`), com o mesmo banco. Dá para testar rotas e página sem derrubar o painel em uso.
- **Experimentos que gravam:** copie `data/market.db` para uma pasta temporária e aponte `importer.connect` para a cópia.
- **Verificação rápida:**
  - `python -m py_compile src/*.py src/coleta/*.py src/analise/*.py`;
  - `node --check src/web/app.js`;
  - `curl` em cada rota de `/api/`.
- **Inicialização com o Windows:** teste abrindo o atalho pelo Explorer (`explorer.exe "<Startup>\PokeIdle Tracker.lnk"`), não por um terminal. Um processo iniciado pelo Explorer pode não enxergar pacotes instalados por um terminal com ambiente diferente.

---

## 14.1 Fórmulas do jogo (Pokémon)

Os módulos `shared/` do jogo são públicos (por exemplo, `https://pokeidle.io/shared/nota-pokemon.mjs`). Os que importam aqui:
- **Stat:** `arred((base + refino + 2×IV) × nível/100 × qualidade^exp × potência × shiny × lendário)`.
  - O expoente da qualidade é 0,95 para HP e SPD e 0,8 para os outros.
  - A potência multiplica por 1; 1,05; 1,1; 1,25; 2 (P1 a P5). Shiny multiplica por 3; lendário e mítico, por 4.
  - IV vai de 1 a 32 por stat (6 a 192 somados). A qualidade vai de 0,8 a 1,8, e metade dos nascimentos fica abaixo de ~1,08.
- **Nota (N=):** de 0 a 10 **dentro da espécie**, no nível 100. O 0 é o pior nascimento possível (IV 6, Q 0,8, P1) e o 10 o melhor (IV 192, Q 1,8, P5, shiny), em escala de log da soma dos stats. Uma evolução sobe a nota em pelo menos 0,1. O ×4 do lendário fica fora da nota.
- **⚔ (poder):** `nível × 10 × score`, com o score em log (ver `analise/pokemon.py`).
- **Mercado:** só aceita Pokémon de nível ≥ 50 e nota ≥ 3,5. Shiny, P5, lendário e mítico passam livres. **Shiny só se anuncia em gemas** (desde 10/10/2026).
- **Dano na caça:** `((2·nível/5 + 2) × poder do golpe × ATK/DEF) / 50 + 2`, × STAB × efetividade. Na caça, a efetividade é ampliada em 1,5: 2× vira 2,5× e 0,5× vira 0,33×. O golpe usa ATK ou SP.ATK conforme a categoria.
- **Golpes:**
  - os das planilhas de balanceamento valem desde o nível 1, com recarga pela curva do poder (10 s no poder 15, 30 s no 100, 60 s no 600);
  - toda última evolução ganha um golpe de 600 de cada tipo seu (dois se tiver um tipo só), no lado de ataque mais forte, com 60 s de recarga;
  - a Outland usa a planilha própria ou os golpes da espécie nacional do nome; Orre (13xxx) usa os da nacional; as megas têm tipos e stats-base próprios (`shared/megas.mjs`) e um golpe de mega (600, 30 s);
  - a Investida (poder 30, 2 s) sai quando nenhum golpe está pronto. O intervalo entre golpes é 0,9 s, e a Investida e o intervalo caem 10 ms por ponto de IV de SPD.
- **Selvagem:** stats `(base + 2×16) × nível/100`; vida de combate `máx(24, HP × 12) × 5`; dano dele × 1,8, um golpe a cada 1,4 s.
- **XP do abate:** uma curva só, pelo nível do selvagem: `⌊0,6·n²⌋ + 8` até 150; acima, `13.500 × (n/150)^1,25`.
- **Ritmo da caça:** quem mata de um golpe leva o tempo do mapa da hunt por abate (3,05 a 3,76 s no simulador do jogo); quem luta mais anda menos: o tempo morto é `s − máx(0; 0,83·s − 1,41) × (1 − e^(−luta/2,8))`. O Hunt Analyser do jogo (`hunt-analyser.mjs`) é outra coisa: XP do abate × abates/h fixos da hunt (3,5 s por bicho + 2,6 s por onda), sem olhar o Pokémon.
- **Hunt liberada:** nível do treinador ≥ nível da hunt.
- **PvP e ginásio** (`shared/ginasios.mjs`, `shared/pvp-rank.mjs`): nível de arena = o nível até 150 e `150 × (nível/150)^0,45` acima; o ranqueado pede Nv 150 e times de até 5; ⚔ do PvP = `dps × máx(24, HP × 12) × (DEF + SP.DEF)/2 / 10⁷`. Ver `analise/arena.py`.

## 15. Armadilhas conhecidas

- **Trava do banco:** o painel abre uma conexão por pedido e o robô grava o export em lote. `importer.connect()` só escreve se faltar esquema ou item especial, espera até 15 s por uma trava e fecha a conexão se der erro (uma conexão largada com a transação aberta, em 14/11/2026, segurou a trava e derrubou painel e robô). O painel responde 503 "banco ocupado" em vez de cair, e o cache do PvP segue sem gravar se o banco estiver travado.
- **Fim de linha:** `.py` usa LF e `.bat` usa CRLF (`.gitattributes`). No Windows, `Path.write_text` grava CRLF; para `.py`, use `write_bytes` ou `open(..., newline="\n")`.
- **`pythonw` não tem stdout:** os filhos da bandeja têm a saída redirecionada para arquivos. Não use `print` esperando um console.
- **Dois mercados no mesmo item:** pedras são vendidas em lote a 2 gemas por unidade e avulsas a dezenas ou centenas de gemas. Sempre filtre outliers (mediana ×/÷ 4) antes de comparar preços.
- **Coleta curta:** tendências e "melhor horário" ficam pouco confiáveis nos primeiros dias, e a interface mostra a confiança. A média de 7 dias do jogo (`vitrine.media7_*`) ajuda nesse começo.
- **O teto da loja de Pokémon é a página 200:** por isso a varredura faz as passadas do mais barato e do mais caro, e uma moeda com mais de ~9.600 anúncios (desde 27/11/2026) é lida em fatias de potência. Antes das fatias, nenhuma varredura fechava completa e os vendidos se acumulavam como ativos. Se o jogo deixar de respeitar o filtro de potência (a 1ª página da fatia P1 vem com o total da moeda), a leitura volta às duas passadas e o log avisa.
- **O export vem atrasado:** uma venda pode chegar ao banco até ~1 h depois de acontecer. Contagens das últimas horas sobem com o tempo.
- **Idle Deck:** as contas de caça do dono rodam lá (é um app fechado, Electron). O projeto não joga por essas contas: a extensão só lê o mercado por uma delas, e o PvP lê só o Tracker público. O Idle Deck carrega uma cópia da extensão: sem *Recarregar da pasta*, a versão nova não vale. Se o service worker dele for encerrado, a aba religa em 2 s e o robô começa uma sessão nova (uma varredura da loja que caiu no meio continua de onde parou 2 min depois).
- **Dados do XP/h:** a busca mostra "sem os dados do jogo ainda" até o robô entrar uma vez (hunts) e baixar o catálogo. Se o jogo mudar o formato do `welcome` ou da planilha de golpes, compare com `data/jogo/welcome-esqueleto.json` e com a contagem de `ler_planilhas` (26 tabelas, ~1.100 espécies e ~90 megas em 11/2026). O `ritmo.json` vem da calculadora (outro site): se ela mudar o formato, `baixar_ritmo` falha, o robô avisa no log e fica o arquivo anterior.
