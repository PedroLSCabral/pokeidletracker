'use strict';
/* PokeIdle Tracker — painel. Sem dependências: gráficos em SVG desenhados aqui. */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const estado = { aba: 'mercado', moeda: 'gems', janela: '7d', item: null, ordem: 'vendas', busca: '', resumo: null, fonte: 'auto', ultimoItem: null, categoria: 'todas' };

// ------------------------------------------------------------------ ícones (os do próprio jogo, carregados de pokeidle.io)
const SITE = 'https://pokeidle.io';
const IMG = {
  gema: `${SITE}/img/moeda-gema.png`,
  moeda: `${SITE}/assets/site/assets/ui/moeda-ouro.png`,
  bolsa: `${SITE}/assets/site/assets/ui/menu-bolsa.png`,
  pokedex: `${SITE}/midia/menu-pokedex.png`,
};
const CATEGORIAS = [
  { id: 'todas', nome: 'Todas', ico: IMG.bolsa },
  { id: 'casas', nome: 'Casas', ico: `${SITE}/img/itens/cat-casa.png` },
  { id: 'bicicletas', nome: 'Bicicletas', ico: `${SITE}/img/itens/cat-bicicleta.png` },
  { id: 'fragmentos', nome: 'Fragmentos', ico: `${SITE}/img/itens/cat-fragmento.png` },
  { id: 'pedras', nome: 'Pedras', ico: `${SITE}/assets/site/assets/items/fire_stone.gif` },
  { id: 'boss-tokens', nome: 'Boss Tokens', ico: `${SITE}/assets/site/assets/items/bronze_boss_token.png` },
  { id: 'tickets', nome: 'Tickets', ico: `${SITE}/img/itens/mystic-ticket.png` },
  { id: 'tms', nome: 'TMs', ico: `${SITE}/img/itens/zmove/aoe-disco.png` },
  { id: 'outros', nome: 'Outros', ico: IMG.bolsa },
];
/** <img> de um ícone do jogo; se o arquivo sumir do site, cai na bolsa (como o jogo faz). */
const img = (url) => `<img src="${esc(url || IMG.bolsa)}" alt="" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${IMG.bolsa}'">`;
const pintarIcones = (raiz = document) => $$('[data-ico]', raiz).forEach((el) => { el.innerHTML = img(IMG[el.dataset.ico]); });

// ------------------------------------------------------------------ formatação
const FUSO = 'America/Sao_Paulo';
const fHora = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });
const fDia = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit' });
const fDiaHora = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const nf = (d) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: d });

function fmtNum(v, moeda = estado.moeda) {
  if (v == null || Number.isNaN(v)) return '—';
  if (moeda === 'coins') {
    const a = Math.abs(v);
    if (a >= 1e9) return nf(2).format(v / 1e9) + ' bi';
    if (a >= 1e6) return nf(1).format(v / 1e6) + ' mi';
    if (a >= 1e4) return nf(0).format(v / 1e3) + ' mil';
    return nf(0).format(v);
  }
  return nf(Math.abs(v) < 100 ? 1 : 0).format(v);
}
const htmlPreco = (v, moeda = estado.moeda) =>
  v == null ? '<span class="preco">—</span>'
    : `<span class="preco ${moeda}"><span class="ico">${img(moeda === 'gems' ? IMG.gema : IMG.moeda)}</span>${fmtNum(v, moeda)}</span>`;
function htmlVar(v, rot = '') {
  if (v == null) return `<span class="var zero">${rot} —</span>`;
  const c = v > 0.05 ? 'sobe' : v < -0.05 ? 'desce' : 'zero';
  const seta = c === 'sobe' ? '▲' : c === 'desce' ? '▼' : '■';
  return `<span class="var ${c}">${rot} ${seta} ${nf(1).format(Math.abs(v))}%</span>`;
}
const usd = (gemas) => '$' + nf(2).format(gemas * 0.009);

function classeRaridade(nome) {
  const m = /^(Common|Uncommon|Rare|Mythic|Legendary) (House|Bicycle)/.exec(nome);
  if (m) return { Common: 'r-comum', Uncommon: 'r-incomum', Rare: 'r-rara', Mythic: 'r-mitica', Legendary: 'r-lendaria' }[m[1]];
  return /Fragment/.test(nome) ? 'r-frag' : '';
}

async function api(caminho, params = {}) {
  const u = new URL(caminho, location.origin);
  Object.entries(params).forEach(([k, v]) => v != null && v !== '' && u.searchParams.set(k, v));
  let r;
  try {
    r = await fetch(u);
  } catch {
    throw Object.assign(new Error('o servidor do painel não responde'), { desligado: true });
  }
  const j = await r.json();
  if (!r.ok) throw new Error(j.erro || r.statusText);
  return j;
}

// ------------------------------------------------------------------ estado na URL (#)
function lerHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('aba')) estado.aba = h.get('aba');
  if (h.get('moeda')) estado.moeda = h.get('moeda');
  if (h.get('janela')) estado.janela = h.get('janela');
  if (h.get('item')) estado.item = h.get('item');
  if (h.get('cat')) estado.categoria = h.get('cat');
}
function gravarHash() {
  const h = new URLSearchParams({ aba: estado.aba, moeda: estado.moeda, janela: estado.janela, cat: estado.categoria });
  if (estado.item) h.set('item', estado.item);
  history.replaceState(null, '', '#' + h.toString());
}

// ------------------------------------------------------------------ lista
async function carregarResumo() {
  estado.resumo = await api('/api/resumo', { moeda: estado.moeda });
  desenharLista();
  if (!estado.item && estado.resumo.itens.length) await selecionar(estado.resumo.itens[0].nome);
}

function spark(valores) {
  const pts = valores.map((v, i) => [i, v]).filter(([, v]) => v != null);
  if (pts.length < 2) return '';
  const vs = pts.map(([, v]) => v);
  const lo = Math.min(...vs), hi = Math.max(...vs) || 1;
  const n = valores.length - 1;
  let d = '', antes = -2;
  for (const [i, v] of pts) {
    const x = (i / n) * 100, y = 16 - ((v - lo) / ((hi - lo) || 1)) * 14;
    d += (i - antes > 1 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
    antes = i;
  }
  return `<svg class="spark" viewBox="0 0 100 18" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="none" stroke="var(--serie-1)" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
}

function desenharCategorias() {
  const r = estado.resumo;
  if (!r) return;
  const conta = { todas: r.itens.length };
  r.itens.forEach((i) => { conta[i.categoria] = (conta[i.categoria] || 0) + 1; });
  if (!conta[estado.categoria]) estado.categoria = 'todas'; // categoria sem itens nesta moeda
  $('#categorias').innerHTML = CATEGORIAS.filter((c) => conta[c.id]).map((c) => `
    <button class="menu-item ${c.id === estado.categoria ? 'ativa' : ''}" data-cat="${c.id}">
      <span class="ico">${img(c.ico)}</span>${c.nome}<span class="qtd">${conta[c.id]}</span>
    </button>`).join('');
}

function desenharLista() {
  const r = estado.resumo;
  if (!r) return;
  desenharCategorias();
  const b = estado.busca.toLowerCase();
  let itens = r.itens.filter((i) => (estado.categoria === 'todas' || i.categoria === estado.categoria)
    && (!b || i.nome.toLowerCase().includes(b)));
  const ord = {
    vendas: (a, z) => z.vendas24h - a.vendas24h || a.nome.localeCompare(z.nome),
    var: (a, z) => Math.abs(z.var24h ?? 0) - Math.abs(a.var24h ?? 0),
    preco: (a, z) => (z.atual ?? z.anuncio_min ?? 0) - (a.atual ?? a.anuncio_min ?? 0),
    nome: (a, z) => a.nome.localeCompare(z.nome),
  }[estado.ordem];
  itens = [...itens].sort(ord);
  const cat = CATEGORIAS.find((c) => c.id === estado.categoria);
  $('#lista-sub').textContent = `${cat && cat.id !== 'todas' ? cat.nome.toLowerCase() + ' · ' : ''}${itens.length} itens · ${estado.moeda === 'gems' ? 'gemas' : 'coins'}`;
  $('#lista').innerHTML = itens.map((i) => `
    <div class="linha-wrap">
    <button class="linha-item ${classeRaridade(i.nome)} ${i.nome === estado.item ? 'sel' : ''}" data-nome="${esc(i.nome)}">
      <span class="ico">${img(i.icone)}</span>
      <span style="min-width:0">
        <div class="nome">${esc(i.nome)}</div>
        <div class="meta">${i.vendas24h ? `${nf(0).format(i.vendas24h)} vendas 24h` : 'sem vendas 24h'}${i.anuncios ? ` · ${nf(0).format(i.anuncios)} anúncios` : ''}</div>
        ${spark(i.spark)}
      </span>
      <span class="direita">
        <div>${htmlPreco(i.atual ?? i.anuncio_min)}</div>
        <div>${i.atual == null && i.anuncio_min != null ? '<span class="var zero">anúncio</span>' : htmlVar(i.var24h, '24h')}</div>
      </span>
    </button>
    <button class="btn-vender" data-vender="${esc(i.nome)}" title="Vender: quanto pedir, em qual moeda e quando">vender</button>
    </div>`).join('') || '<div class="vazio">Nada encontrado.</div>';
}

// ------------------------------------------------------------------ detalhe
async function selecionar(nome) {
  estado.item = nome;
  gravarHash();
  $$('.linha-item').forEach((el) => el.classList.toggle('sel', el.dataset.nome === nome));
  const d = await api('/api/item', { nome, moeda: estado.moeda, janela: estado.janela });
  if (d.nome !== estado.item) return; // outro clique já trocou
  estado.ultimoItem = d;
  desenharDetalhe(d);
}

function desenharDetalhe(d) {
  const s = d.stats, v = d.vitrine, moeda = d.moeda;
  $('#det-ico').innerHTML = img(d.icone);
  $('#det-nome').textContent = d.nome;
  $('#det-vender').classList.remove('hidden');
  const desde = s.primeira ? fDiaHora.format(s.primeira) : '—';
  $('#detalhe').innerHTML = `
    <div class="tiles">
      <div class="tile"><div class="rot">Mediana</div><div class="val">${htmlPreco(s.mediana, moeda)}</div><div class="det">p10 ${fmtNum(s.p10, moeda)} · p90 ${fmtNum(s.p90, moeda)}</div></div>
      <div class="tile"><div class="rot">Média (por unidade)</div><div class="val">${htmlPreco(s.media, moeda)}</div><div class="det">${moeda === 'gems' && s.media ? usd(s.media) + ' bruto' : '&nbsp;'}</div></div>
      <div class="tile"><div class="rot">Mín · Máx</div><div class="val" style="font-size:16px">${fmtNum(s.min, moeda)} · ${fmtNum(s.max, moeda)}</div><div class="det">${s.suspeitas ? `${s.suspeitas} venda(s) suspeita(s) fora da conta` : 'nenhuma venda suspeita'}</div></div>
      <div class="tile"><div class="rot">Vendas · unidades</div><div class="val">${nf(0).format(s.vendas)} · ${nf(0).format(s.unidades)}</div><div class="det">desde ${desde}</div></div>
      <div class="tile"><div class="rot">Menor anúncio agora</div><div class="val">${htmlPreco(v.min, moeda)}</div><div class="det">${v.anuncios != null ? `${nf(0).format(v.anuncios)} anúncios · ${nf(0).format(v.unidades)} un.` : 'sem dado da vitrine'}</div></div>
      <div class="tile"><div class="rot">Média 7d (jogo)</div><div class="val">${htmlPreco(v.media7, moeda)}</div><div class="det">calculada pelo próprio jogo</div></div>
    </div>
    <div class="grafico-box" tabindex="0" aria-label="Gráfico de preço: setas andam de ponto em ponto, Esc solta ou volta o zoom">
      <div class="barra-grafico">
        <div class="legenda" id="g-legenda"></div>
        <div class="zoom" id="g-zoom"></div>
      </div>
      <div class="grafico" id="g-preco"></div>
      <div class="titulo-linha">
        <div class="titulo-mini">Unidades vendidas por preço</div>
        <div class="legenda" id="g-leg-faixas"></div>
        <div class="modo-vol" id="g-modo-vol"></div>
      </div>
      <div class="grafico" id="g-vol"></div>
      <div class="titulo-mini">Na loja: unidades anunciadas</div>
      <div class="grafico" id="g-est"></div>
      <div class="titulo-mini">Saldo da loja (entrou − saiu, vendidas incluídas; verde = estoque subiu, vermelho = desceu)</div>
      <div class="grafico" id="g-ent"></div>
      <div class="aviso" id="g-aviso"></div>
    </div>
    <div class="duas-col">
      <div class="caixa">
        <h3>Calculadora de taxa</h3>
        <div class="calc-linha"><span>Vender por</span><input class="campo" id="c-venda" type="number" min="0" step="any" value="${s.mediana ?? v.min ?? ''}"></div>
        <div class="calc-linha"><span>Taxa do mercado (${Math.round(d.taxa * 100)}%)</span><b id="c-taxa">—</b></div>
        <div class="calc-linha"><span>Você recebe</span><b id="c-liq">—</b></div>
        ${moeda === 'gems' ? '<div class="calc-linha"><span>Em dólar (saque a $0,009)</span><b id="c-usd">—</b></div>' : ''}
        <div class="calc-linha" style="margin-top:8px"><span>Paguei (para revender)</span><input class="campo" id="c-pago" type="number" min="0" step="any" placeholder="opcional"></div>
        <div class="calc-linha"><span>Empata vendendo a</span><b id="c-empate">—</b></div>
        <div class="calc-linha"><span>Lucro vendendo pela mediana</span><b id="c-lucro">—</b></div>
      </div>
      <div class="caixa">
        <h3>Últimas vendas</h3>
        <div class="tabela-wrap" style="max-height:230px">
          <table class="tabela">
            <tr><th>Quando</th><th class="num">Qtd</th><th class="num">Unit.</th><th>Vendedor → comprador</th></tr>
            ${d.recentes.map((r) => `<tr class="${r.suspeita ? 'suspeita' : ''}" title="${r.suspeita ? 'fora da faixa normal: não entra nas estatísticas' : ''}">
              <td>${r.exato ? fDiaHora.format(r.t) : fDiaHora.format(r.t) + '*'}</td><td class="num">${nf(0).format(r.qtd)}</td>
              <td class="num">${fmtNum(r.unit, moeda)}</td><td>${esc(r.vendedor)} → ${esc(r.comprador)}</td></tr>`).join('')}
          </table>
        </div>
        <div class="aviso">* horário do CSV (só até o minuto). Riscadas = vendas suspeitas.</div>
      </div>
    </div>`;
  ligarCalculadora(d);
  desenharGraficos(d);
}

function ligarCalculadora(d) {
  const moeda = d.moeda;
  const calc = () => {
    const venda = parseFloat($('#c-venda').value);
    const pago = parseFloat($('#c-pago').value);
    const taxa = Number.isFinite(venda) ? (moeda === 'gems' ? Math.ceil(venda * d.taxa) : venda * d.taxa) : null;
    const liq = taxa != null ? venda - taxa : null;
    $('#c-taxa').innerHTML = taxa != null ? '− ' + fmtNum(taxa, moeda) : '—';
    $('#c-liq').innerHTML = liq != null ? htmlPreco(liq, moeda) : '—';
    if ($('#c-usd')) $('#c-usd').textContent = liq != null ? usd(liq) : '—';
    $('#c-empate').innerHTML = Number.isFinite(pago) ? htmlPreco(pago / (1 - d.taxa), moeda) : '—';
    const med = d.stats.mediana;
    $('#c-lucro').innerHTML = Number.isFinite(pago) && med != null
      ? `${htmlPreco(med * (1 - d.taxa) - pago, moeda)}${moeda === 'gems' ? ' (' + usd(med * (1 - d.taxa) - pago) + ')' : ''}` : '—';
  };
  $('#c-venda').addEventListener('input', calc);
  $('#c-pago').addEventListener('input', calc);
  calc();
}

// ------------------------------------------------------------------ gráfico
// Leitura do gráfico de preço (e do de volume, que divide o eixo do tempo com ele):
//  - arrastar faz zoom no trecho; o servidor manda baldes mais finos (até 5 min) e o resumo do trecho;
//  - clicar fixa o ponto (o tooltip fica parado nele); ← → andam de ponto em ponto; Esc solta;
//  - a legenda liga e desliga cada série, e a escala de preço se ajusta só ao que está visível.
const graf = {
  chave: '',      // item|moeda|janela: trocar qualquer um zera o zoom
  pilha: [],      // zooms empilhados: {de, ate, passo, serie, anuncios, resumo, carregando}
  fixo: null,     // t (início do balde) do ponto fixado
  ocultas: new Set(), // séries escondidas pela legenda (lembradas no localStorage)
  pct: true,      // volume em % do balde (mostra a troca de 3 para 4 sem o tamanho do balde atrapalhar)
  v: null,        // a vista desenhada agora (escalas e pontos), usada pelos eventos
  sobre: 'g-preco', // o gráfico sob o mouse: o tooltip mostra só o que é dele
};

function passoBonito(bruto) {
  const p = 10 ** Math.floor(Math.log10(bruto));
  const f = bruto / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

// Marcas do eixo do tempo em horas redondas de Brasília (00:00, 06:00…), nunca em horários quebrados.
const DESLOC_BRT = -3 * 3600_000;
function marcasTempo(x0, x1, maxMarcas) {
  const H = 3600_000, D = 24 * H;
  const passos = [15 * 60_000, 30 * 60_000, H, 2 * H, 3 * H, 6 * H, 12 * H, D, 2 * D, 7 * D, 14 * D, 30 * D];
  const passo = passos.find((p) => (x1 - x0) / p <= maxMarcas) || passos[passos.length - 1];
  const out = [];
  for (let t = Math.ceil((x0 + DESLOC_BRT) / passo) * passo - DESLOC_BRT; t <= x1; t += passo) {
    const meiaNoite = (t + DESLOC_BRT) % D === 0;
    out.push({ t, forte: meiaNoite, txt: passo >= D || meiaNoite ? fDia.format(t) : fHora.format(t) });
  }
  return out;
}

function vistaGrafico(d) {
  const z = graf.pilha[graf.pilha.length - 1];
  if (z) return { x0: z.de, x1: z.ate, serie: z.serie, anun: z.anuncios.filter((a) => a.min != null), passo: z.passo, zoom: z, estoque: z.estoque || [] };
  return { x0: d.inicio, x1: d.agora, serie: d.serie, anun: d.anuncios.filter((a) => a.min != null), passo: d.passo, zoom: null, estoque: d.estoque || [] };
}

// Faixas de preço do volume: rampa ordenada azul → verde-água → verde → amarelo → laranja (até 7 faixas),
// com tons bem separados para o 3 e o 4 não se confundirem. O servidor manda as mesmas faixas no zoom,
// então a cor de "4" não muda ao dar zoom.
const RAMPA_FAIXAS = ['#4f6fe8', '#2b8fd8', '#22b0a8', '#4cc46c', '#a6d63a', '#ffe45c', '#ffa94d'];
// Com menos faixas que tons, pula tons (2 faixas: azul e laranja) para separar mais.
const corFaixa = (i, n) => RAMPA_FAIXAS[n <= 1 ? 2 : Math.round((i * (RAMPA_FAIXAS.length - 1)) / (n - 1))];

function desenharGraficos(d) {
  const chave = `${d.nome}|${d.moeda}|${d.janela}`;
  if (graf.chave !== chave) { graf.chave = chave; graf.pilha = []; graf.fixo = null; }
  const gp = $('#g-preco'), gv = $('#g-vol'), ge = $('#g-est'), gn = $('#g-ent');
  if (!gp) return;
  const W = Math.max(320, gp.clientWidth);
  const H = 270, HV = 110, HE = 80, HN = 84;
  const m = { l: 62, r: 84, t: 10, b: 24 };
  const { x0, x1, serie, anun, passo, zoom, estoque } = vistaGrafico(d);
  const faixas = d.faixas || [];
  const moeda = d.moeda;
  const ver = (k) => !graf.ocultas.has(k);
  desenharBarraGrafico(d, zoom, passo);
  if (!serie.length && !anun.length) {
    gp.innerHTML = `<div class="vazio">${zoom ? 'Sem vendas neste trecho. Volte o zoom.' : 'Sem vendas nesta janela. Tente uma janela maior.'}</div>`;
    gv.innerHTML = ''; ge.innerHTML = ''; gn.innerHTML = ''; $('#g-aviso').textContent = '';
    $('#g-leg-faixas').innerHTML = ''; $('#g-modo-vol').innerHTML = '';
    graf.v = null;
    return;
  }
  const pw = W - m.l - m.r;
  const X = (t) => m.l + ((Math.min(Math.max(t, x0), x1) - x0) / (x1 - x0)) * pw;
  const centro = (s) => X((Math.max(s.t, x0) + Math.min(s.fim, x1)) / 2);

  // A escala só olha o que está ligado: esconder a faixa mín–máx "abre" a mediana.
  let vals = [];
  if (ver('faixa')) vals = vals.concat(serie.flatMap((s) => [s.min, s.max]));
  if (ver('mediana') || !ver('faixa')) vals = vals.concat(serie.map((s) => s.mediana));
  if (ver('anuncio')) vals = vals.concat(anun.map((a) => a.min));
  if (!vals.length) vals = serie.map((s) => s.mediana).concat(anun.map((a) => a.min));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo *= 0.9; hi = hi * 1.1 || 1; }
  const passoY = passoBonito((hi - lo) / 5);
  lo = Math.max(0, Math.floor(lo / passoY) * passoY);
  hi = Math.ceil(hi / passoY) * passoY;
  const Y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);

  // Grade: horizontais em valores redondos, verticais nas marcas do tempo (meia-noite mais forte).
  let svg = '';
  for (let v = lo; v <= hi + passoY / 2; v += passoY) {
    svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grade)" stroke-width="1"/>`;
    svg += `<text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${fmtNum(v, moeda)}</text>`;
  }
  const marcas = marcasTempo(x0, x1, Math.max(3, Math.floor(pw / 80)));
  let gradeV = '';
  for (const mk of marcas) {
    const x = X(mk.t);
    gradeV += `<line x1="${x}" x2="${x}" y1="${m.t}" y2="${H - m.b}" stroke="var(--grade)" stroke-width="1" ${mk.forte ? '' : 'stroke-dasharray="2 4"'}/>`;
    const anc = x - m.l < 20 ? 'start' : W - m.r - x < 20 ? 'end' : 'middle';
    svg += `<text x="${x}" y="${H - 6}" text-anchor="${anc}" ${mk.forte ? 'class="forte"' : ''}>${mk.txt}</text>`;
  }
  svg = gradeV + svg;

  // Trechos contínuos: mais de 3 h sem venda (ou um balde vazio, nos baldes grandes) quebra a linha
  // em vez de inventar o meio. Abaixo disso a linha liga os pontos e as barras de volume mostram o vazio.
  const trechos = [];
  const buraco = Math.max(passo * 1.5, 3 * 3600_000);
  serie.forEach((s, i) => {
    if (!i || s.t - serie[i - 1].t > buraco) trechos.push([]);
    trechos[trechos.length - 1].push(s);
  });
  for (const tr of trechos) {
    if (tr.length === 1) {
      const s = tr[0];
      if (ver('faixa')) svg += `<rect x="${centro(s) - 4}" y="${Y(s.max)}" width="8" height="${Math.max(2, Y(s.min) - Y(s.max))}" fill="var(--serie-1)" opacity=".3"/>`;
    } else {
      const topo = tr.map((s) => `${centro(s)},${Y(s.max)}`).join(' ');
      const base = [...tr].reverse().map((s) => `${centro(s)},${Y(s.min)}`).join(' ');
      if (ver('faixa')) svg += `<polygon points="${topo} ${base}" fill="var(--serie-1)" opacity=".18"/>`;
      if (ver('mediana')) svg += `<path d="M${tr.map((s) => `${centro(s)} ${Y(s.mediana)}`).join(' L')}" fill="none" stroke="var(--serie-1)" stroke-width="2" stroke-linejoin="round" shape-rendering="geometricPrecision"/>`;
    }
  }
  // Bolinhas só quando cabem (pelo menos ~10 px entre pontos) ou quando o ponto está sozinho.
  const cabem = serie.length <= pw / 10;
  if (ver('mediana')) {
    serie.forEach((s, i) => {
      const sozinho = trechos.some((tr) => tr.length === 1 && tr[0] === s);
      if (cabem || sozinho) svg += `<circle cx="${centro(s)}" cy="${Y(s.mediana)}" r="${cabem ? 3.5 : 3}" fill="var(--serie-1)" stroke="var(--linha)" stroke-width="2" shape-rendering="geometricPrecision"/>`;
    });
  }

  // Menor anúncio (fotos da vitrine; buraco > 2 h quebra a linha).
  if (ver('anuncio')) {
    const trA = [];
    anun.forEach((a, i) => {
      if (!i || a.t - anun[i - 1].t > 2 * 3600_000) trA.push([]);
      trA[trA.length - 1].push(a);
    });
    for (const tr of trA) {
      if (tr.length > 1) svg += `<path d="M${tr.map((a) => `${X(a.t)} ${Y(a.min)}`).join(' L')}" fill="none" stroke="var(--serie-2)" stroke-width="2" stroke-linejoin="round" shape-rendering="geometricPrecision"/>`;
      else svg += `<circle cx="${X(tr[0].t)}" cy="${Y(tr[0].min)}" r="3" fill="var(--serie-2)" stroke="var(--linha)" stroke-width="2" shape-rendering="geometricPrecision"/>`;
    }
    if (anun.length <= pw / 10) anun.forEach((a) => { svg += `<circle cx="${X(a.t)}" cy="${Y(a.min)}" r="3.5" fill="var(--serie-2)" stroke="var(--linha)" stroke-width="2" shape-rendering="geometricPrecision"/>`; });
  }

  // Rótulos diretos só no fim de cada série (o resto fica no tooltip).
  const rots = [];
  if (serie.length && ver('mediana')) rots.push({ y: Y(serie[serie.length - 1].mediana), cor: 'var(--serie-1)', txt: fmtNum(serie[serie.length - 1].mediana, moeda) });
  if (anun.length && ver('anuncio')) rots.push({ y: Y(anun[anun.length - 1].min), cor: 'var(--serie-2)', txt: fmtNum(anun[anun.length - 1].min, moeda) });
  if (rots.length === 2 && Math.abs(rots[0].y - rots[1].y) < 18) {
    const meio = (rots[0].y + rots[1].y) / 2, cima = rots[0].y <= rots[1].y ? 0 : 1;
    rots[cima].y = meio - 9; rots[1 - cima].y = meio + 9;
  }
  rots.forEach((r) => {
    svg += `<rect x="${W - m.r + 8}" y="${r.y - 4}" width="8" height="8" fill="${r.cor}"/>`;
    svg += `<text class="rotulo-dir" x="${W - m.r + 20}" y="${r.y + 5}">${r.txt}</text>`;
  });

  // Mira: linha vertical e horizontal, anéis nos dois pontos e as etiquetas nos eixos.
  svg += `<g id="mira-g" visibility="hidden">
    <line id="mira" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" stroke="var(--tinta-3)" stroke-width="1"/>
    <line id="mira-h" x1="${m.l}" x2="${W - m.r}" y1="0" y2="0" stroke="var(--tinta-3)" stroke-width="1" stroke-dasharray="3 3"/>
    <circle id="mira-p" r="6" fill="none" stroke="var(--tinta)" stroke-width="2" shape-rendering="geometricPrecision"/>
    <circle id="mira-a" r="6" fill="none" stroke="var(--serie-2)" stroke-width="2" shape-rendering="geometricPrecision"/>
    <g id="mira-ey"><rect x="2" y="-9" width="${m.l - 6}" height="18" rx="3" fill="var(--tinta)"/><text class="etq" x="${m.l - 8}" y="4" text-anchor="end"></text></g>
    <g id="mira-ex"><rect x="-44" y="${H - m.b + 2}" width="88" height="18" rx="3" fill="var(--tinta)"/><text class="etq" x="0" y="${H - 7}" text-anchor="middle"></text></g>
  </g>`;
  svg += `<rect id="g-sel" y="${m.t}" height="${H - m.t - m.b}" fill="var(--tinta)" opacity=".12" visibility="hidden"/>`;
  svg += `<rect class="alvo" x="${m.l}" y="0" width="${pw}" height="${H}" fill="transparent"/>`;
  gp.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Preço de ${esc(d.nome)} ao longo do tempo">${svg}</svg>`;

  // Volume: gráfico separado (nunca dois eixos no mesmo gráfico), empilhado por faixa de preço,
  // a mais barata embaixo. Em "%" cada barra vai a 100%: dá para ver o 4 tomando o lugar do 3.
  const nf_ = faixas.length;
  const pct = graf.pct && nf_ > 1;
  const maxU = pct ? 100 : Math.max(1, ...serie.map((s) => s.unidades));
  let sv = `<line x1="${m.l}" x2="${W - m.r}" y1="${HV - 2}" y2="${HV - 2}" stroke="var(--grade)"/>`;
  sv += `<text x="${m.l - 8}" y="14" text-anchor="end">${pct ? '100%' : nf(0).format(maxU)}</text><text x="${m.l - 8}" y="${HV - 2}" text-anchor="end">0</text>`;
  if (pct) sv += `<line x1="${m.l}" x2="${W - m.r}" y1="${HV - 2 - (HV - 8) / 2}" y2="${HV - 2 - (HV - 8) / 2}" stroke="var(--grade)" stroke-dasharray="2 4"/><text x="${m.l - 8}" y="${HV - (HV - 8) / 2 + 2}" text-anchor="end">50%</text>`;
  const gradeT = (h0, h1) => marcas.map((mk) => `<line x1="${X(mk.t)}" x2="${X(mk.t)}" y1="${h0}" y2="${h1}" stroke="var(--grade)" ${mk.forte ? '' : 'stroke-dasharray="2 4"'}/>`).join('');
  sv += gradeT(4, HV - 2);
  serie.forEach((s, i) => {
    const xa = X(s.t) + 1, xb = X(Math.min(s.fim, x1)) - 1, w = Math.max(2, xb - xa);
    const partes = s.por_faixa && nf_ > 1 ? s.por_faixa : [s.unidades];
    const tot = partes.reduce((a, b) => a + b, 0) || 1;
    let y = HV - 2;
    sv += `<g class="col" data-i="${i}">`;
    partes.forEach((u, k) => {
      if (!u) return;
      const h = ((pct ? (u / tot) * 100 : u) / maxU) * (HV - 8);
      // 1 px de vão entre as faixas, quando a barra tem altura para isso.
      const gap = h > 3 && y < HV - 2 ? 1 : 0;
      sv += `<rect x="${xa}" y="${y - h + gap}" width="${w}" height="${Math.max(1, h - gap)}" fill="${nf_ > 1 ? corFaixa(k, nf_) : 'var(--serie-1)'}"/>`;
      y -= h;
    });
    sv += '</g>';
  });
  const miraV = (h) => `<line class="mira-v" x1="0" x2="0" y1="0" y2="${h}" stroke="var(--tinta-3)" visibility="hidden"/>`
    + `<rect class="g-sel-v" y="0" height="${h}" fill="var(--tinta)" opacity=".12" visibility="hidden"/>`;
  sv += miraV(HV);
  sv += `<rect class="alvo" x="${m.l}" y="0" width="${pw}" height="${HV}" fill="transparent"/>`;
  gv.innerHTML = `<svg viewBox="0 0 ${W} ${HV}" height="${HV}" role="img" aria-label="Unidades vendidas por período e faixa de preço">${sv}</svg>`;
  $('#g-leg-faixas').innerHTML = nf_ > 1 ? faixas.map((f, k) => `<span class="leg-f"><span class="sw" style="background:${corFaixa(k, nf_)}"></span>${esc(f.rot)}</span>`).join('') : '';
  $('#g-modo-vol').innerHTML = nf_ > 1 ? `<button class="chip ${pct ? '' : 'ativa'}" data-modo-vol="un" aria-pressed="${!pct}">unidades</button><button class="chip ${pct ? 'ativa' : ''}" data-modo-vol="pct" aria-pressed="${pct}">% do período</button>` : '';

  // Estoque da loja: unidades anunciadas na última foto de cada balde (escala própria, sem começar no zero,
  // porque o que importa é a variação). Abaixo, as unidades que entraram (estimativa).
  const est = estoque.filter((e) => e.t < x1 && e.fim > x0);
  let se = gradeT(4, HE - 18);
  let sn = '';
  if (est.length) {
    let eLo = Math.min(...est.map((e) => e.estoque)), eHi = Math.max(...est.map((e) => e.estoque));
    if (eLo === eHi) { eLo = eLo * 0.95; eHi = eHi * 1.05 || 1; }
    const pE = passoBonito((eHi - eLo) / 3);
    eLo = Math.max(0, Math.floor(eLo / pE) * pE); eHi = Math.ceil(eHi / pE) * pE;
    const YE = (v) => 6 + (1 - (v - eLo) / (eHi - eLo)) * (HE - 26);
    for (const v of [eLo, eHi]) se += `<line x1="${m.l}" x2="${W - m.r}" y1="${YE(v)}" y2="${YE(v)}" stroke="var(--grade)"/><text x="${m.l - 8}" y="${YE(v) + 4}" text-anchor="end">${nf(0).format(v)}</text>`;
    const trE = [];
    est.forEach((e, i) => { if (!i || e.t - est[i - 1].fim > Math.max(passo, 30 * 60_000)) trE.push([]); trE[trE.length - 1].push(e); });
    for (const tr of trE) {
      if (tr.length > 1) se += `<path d="M${tr.map((e) => `${centro(e)} ${YE(e.estoque)}`).join(' L')}" fill="none" stroke="var(--tinta-2)" stroke-width="2" stroke-linejoin="round" shape-rendering="geometricPrecision"/>`;
      else se += `<circle cx="${centro(tr[0])}" cy="${YE(tr[0].estoque)}" r="3" fill="var(--tinta-2)"/>`;
    }
    const ult = est[est.length - 1];
    se += `<text class="rotulo-dir" x="${W - m.r + 8}" y="${YE(ult.estoque) + 4}">${nf(0).format(ult.estoque)}</text>`;
    se += `<circle id="mira-e" r="5" fill="none" stroke="var(--tinta)" stroke-width="2" visibility="hidden"/>`;
    graf.YE = YE;

    // Saldo da loja por período: entraram − saíram (vendidas + canceladas/vencidas) = quanto o estoque mudou.
    // O zero fica no meio, com a mesma escala para cima e para baixo: barra verde = entrou mais do que saiu,
    // vermelha = saiu mais do que entrou.
    // O saldo só precisa das fotos da vitrine: aparece mesmo depois da última venda importada.
    const ents = est.filter((e) => e.saldo != null);
    // Escala pelo 90º percentil × 2: um pico solto (uma leva grande de anúncios) não achata as outras barras.
    // Quem passa é cortado na borda, com uma ponta mais escura; o tooltip mostra o valor real.
    const abs = ents.map((e) => Math.abs(e.saldo)).sort((a, b) => a - b);
    const topo = abs.length ? abs[abs.length - 1] : 1;
    const nMax = Math.max(1, Math.min(topo, 2 * (abs[Math.floor(0.9 * (abs.length - 1))] || 0)) || topo);
    const YN = (v) => HN / 2 - (Math.max(-nMax, Math.min(nMax, v)) / nMax) * (HN / 2 - 4);
    sn += gradeT(4, HN - 4);
    sn += `<line x1="${m.l}" x2="${W - m.r}" y1="${YN(0)}" y2="${YN(0)}" stroke="var(--tinta-3)"/>`;
    sn += `<text x="${m.l - 8}" y="12" text-anchor="end">+${nf(0).format(nMax)}</text>`;
    sn += `<text x="${m.l - 8}" y="${YN(0) + 4}" text-anchor="end">0</text>`;
    sn += `<text x="${m.l - 8}" y="${HN - 2}" text-anchor="end">−${nf(0).format(nMax)}</text>`;
    est.forEach((e) => {
      const xa = X(e.t) + 1, xb = X(Math.min(e.fim, x1)) - 1, w = Math.max(2, xb - xa);
      if (e.saldo == null) {
        // Sem a foto do balde anterior: só um traço apagado.
        sn += `<rect x="${xa}" y="${YN(0) - 1}" width="${w}" height="2" fill="var(--grade)"/>`;
        return;
      }
      const v = e.saldo;
      const ya = YN(Math.max(0, v)), yb = YN(Math.min(0, v));
      sn += `<rect data-t="${e.t}" x="${xa}" y="${ya}" width="${w}" height="${Math.max(1, yb - ya)}" fill="${v >= 0 ? 'var(--sobe)' : 'var(--desce)'}"/>`;
      if (Math.abs(v) > nMax) sn += `<rect x="${xa}" y="${v > 0 ? ya : yb - 3}" width="${w}" height="3" fill="var(--tinta)" opacity=".6"/>`;
    });
  } else {
    se += `<text x="${m.l + pw / 2}" y="${HE / 2}" text-anchor="middle">sem fotos da vitrine neste trecho</text>`;
  }
  se += miraV(HE) + `<rect class="alvo" x="${m.l}" y="0" width="${pw}" height="${HE}" fill="transparent"/>`;
  sn += miraV(HN) + `<rect class="alvo" x="${m.l}" y="0" width="${pw}" height="${HN}" fill="transparent"/>`;
  ge.innerHTML = `<svg viewBox="0 0 ${W} ${HE - 14}" height="${HE - 14}" role="img" aria-label="Unidades anunciadas na loja ao longo do tempo">${se}</svg>`;
  gn.innerHTML = est.length ? `<svg viewBox="0 0 ${W} ${HN}" height="${HN}" role="img" aria-label="Saldo de unidades da loja por período: entrou menos saiu (estimativa)">${sn}</svg>` : '';

  const buracos = trechos.length - 1;
  $('#g-aviso').textContent = `Cada ponto = ${rotPasso(passo)}.` + (buracos > 0 ? ` A linha se interrompe onde ficou muito tempo sem venda (${buracos} intervalo(s)).` : '')
    + (d.vendas_ate ? ` Vendas importadas até ${fDiaHora.format(d.vendas_ate)} (o export é de hora em hora); depois disso o saldo segue pelas fotos da loja, mas entradas e saídas ficam sem conta.` : '')
    + (zoom?.carregando ? ' Carregando o trecho em detalhe…' : '');

  graf.v = { d, W, H, m, pw, x0, x1, serie, anun, passo, X, Y, centro, moeda, faixas, est };
  ligarGrafico();
  if (graf.fixo != null) {
    const i = serie.findIndex((s) => s.t === graf.fixo);
    if (i >= 0) mostrarPonto(i, null); else graf.fixo = null;
  }
}

// Barra acima do gráfico: a legenda (que liga e desliga séries) e os botões de zoom.
function desenharBarraGrafico(d, zoom, passo) {
  const sw = [
    ['mediana', '<span class="sw" style="background:var(--serie-1)"></span>Mediana das vendas'],
    ['faixa', '<span class="sw band" style="background:var(--serie-1)"></span>Faixa mín–máx'],
    ['anuncio', '<span class="sw" style="background:var(--serie-2)"></span>Menor anúncio'],
  ];
  $('#g-legenda').innerHTML = sw.map(([k, h]) =>
    `<button class="leg ${graf.ocultas.has(k) ? 'off' : ''}" data-serie="${k}" aria-pressed="${!graf.ocultas.has(k)}" title="mostrar ou esconder">${h}</button>`).join('');
  const z = $('#g-zoom');
  if (!zoom) {
    z.innerHTML = '<span class="dica">arraste para dar zoom · clique fixa o ponto · ← → andam</span>';
    return;
  }
  const r = zoom.resumo;
  const quando = `${fDiaHora.format(zoom.de)} → ${fDiaHora.format(zoom.ate)}`;
  const res = r ? ` · mediana <b>${fmtNum(r.mediana, d.moeda)}</b> · ${nf(0).format(r.vendas)} vendas · ${nf(0).format(r.unidades)} un.` : '';
  z.innerHTML = `<span class="zoom-info">${quando}${res}</span>
    <button class="chip" data-zoom="voltar" title="voltar ao zoom anterior">− zoom</button>
    <button class="chip" data-zoom="tudo" title="ver a janela inteira">janela toda</button>`;
}

// Liga os eventos dos dois gráficos (o SVG é refeito a cada desenho, então religa sempre).
function ligarGrafico() {
  const v = graf.v;
  const tParaX = (ev) => {
    const r = ev.currentTarget.ownerSVGElement.getBoundingClientRect();
    return ((ev.clientX - r.left) / r.width) * v.W;
  };
  const xParaT = (x) => v.x0 + ((Math.min(Math.max(x, v.m.l), v.m.l + v.pw) - v.m.l) / v.pw) * (v.x1 - v.x0);
  let arrasto = null;
  const sel = (a, b) => {
    for (const el of $$('#g-sel, .g-sel-v')) {
      if (a == null) { el.setAttribute('visibility', 'hidden'); continue; }
      const xa = Math.max(v.m.l, Math.min(a, b)), xb = Math.min(v.m.l + v.pw, Math.max(a, b));
      el.setAttribute('x', xa); el.setAttribute('width', Math.max(0, xb - xa)); el.setAttribute('visibility', 'visible');
    }
  };
  $$('.grafico .alvo').forEach((el) => {
    el.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      el.setPointerCapture(ev.pointerId);
      arrasto = { x: tParaX(ev), andou: false };
    });
    el.addEventListener('pointermove', (ev) => {
      const x = tParaX(ev);
      if (graf.fixo == null) graf.sobre = el.closest('.grafico')?.id || 'g-preco';
      if (arrasto) {
        if (Math.abs(x - arrasto.x) > 5) arrasto.andou = true;
        if (arrasto.andou) { sel(arrasto.x, x); esconderMira(); return; }
      }
      if (graf.fixo == null) mostrarPonto(pontoMaisPerto(xParaT(x)), ev, xParaT(x));
    });
    el.addEventListener('pointerup', (ev) => {
      if (!arrasto) return;
      const x = tParaX(ev), a = arrasto;
      arrasto = null;
      sel(null);
      if (a.andou && Math.abs(x - a.x) > 8) { darZoom(xParaT(Math.min(a.x, x)), xParaT(Math.max(a.x, x))); return; }
      // Clique: fixa o ponto (ou solta, se for o mesmo).
      const i = pontoMaisPerto(xParaT(x));
      if (i == null) return;
      graf.sobre = el.closest('.grafico')?.id || 'g-preco';
      if (graf.fixo === v.serie[i].t) { graf.fixo = null; mostrarPonto(i, ev); } else { graf.fixo = v.serie[i].t; mostrarPonto(i, null); }
    });
    el.addEventListener('pointercancel', () => { arrasto = null; sel(null); });
    el.addEventListener('mouseleave', () => { if (graf.fixo == null && !arrasto) esconderMira(); });
  });
}

function pontoMaisPerto(t) {
  const v = graf.v;
  let i = null, dist = Infinity;
  v.serie.forEach((b, k) => { const dd = Math.abs((Math.max(b.t, v.x0) + Math.min(b.fim, v.x1)) / 2 - t); if (dd < dist) { dist = dd; i = k; } });
  return i != null && dist <= v.passo * 1.5 ? i : null;
}

function esconderMira() {
  $('#tooltip').classList.add('hidden');
  $('#mira-g')?.setAttribute('visibility', 'hidden');
  $$('.mira-v').forEach((el) => el.setAttribute('visibility', 'hidden'));
  $('#mira-e')?.setAttribute('visibility', 'hidden');
  $$('.grafico .ativo').forEach((r) => r.classList.remove('ativo'));
}

// Mostra o balde i (ou só o anúncio mais perto de t, se não há venda ali).
// ev = evento do mouse (o tooltip segue o cursor); null = ponto fixado (o tooltip fica no ponto).
function mostrarPonto(i, ev, t) {
  const v = graf.v, moeda = v.moeda;
  const s = i != null ? v.serie[i] : null;
  const tRef = s ? (s.t + s.fim) / 2 : t;
  if (tRef == null) return esconderMira();
  let a = null, da = Infinity;
  for (const x of v.anun) { const dd = Math.abs(x.t - tRef); if (dd < da) { da = dd; a = x; } }
  if (a && da > Math.max(90 * 60_000, v.passo)) a = null;
  if (!s && !a) {
    if (ev) { esconderMira(); }
    return;
  }
  const xm = s ? v.centro(s) : v.X(a.t);
  const ym = s ? v.Y(s.mediana) : v.Y(a.min);
  $('#mira-g').setAttribute('visibility', 'visible');
  for (const el of $$('#mira, .mira-v')) { el.setAttribute('x1', xm); el.setAttribute('x2', xm); el.setAttribute('visibility', 'visible'); }
  const mh = $('#mira-h'); mh.setAttribute('y1', ym); mh.setAttribute('y2', ym);
  const p = $('#mira-p'), pa = $('#mira-a');
  p.setAttribute('visibility', s ? 'inherit' : 'hidden');
  if (s) { p.setAttribute('cx', xm); p.setAttribute('cy', ym); }
  pa.setAttribute('visibility', a && !graf.ocultas.has('anuncio') ? 'inherit' : 'hidden');
  if (a) { pa.setAttribute('cx', v.X(a.t)); pa.setAttribute('cy', v.Y(a.min)); }
  const ey = $('#mira-ey'); ey.setAttribute('transform', `translate(0 ${ym})`);
  ey.querySelector('text').textContent = fmtNum(s ? s.mediana : a.min, moeda);
  const ex = $('#mira-ex');
  const xe = Math.min(Math.max(xm, v.m.l + 44), v.W - v.m.r + 40);
  ex.setAttribute('transform', `translate(${xe} 0)`);
  ex.querySelector('text').textContent = fDiaHora.format(s ? s.t : a.t);
  $$('.grafico .ativo').forEach((r) => r.classList.remove('ativo'));
  if (s) $(`#g-vol g.col[data-i="${i}"]`)?.classList.add('ativo');
  // Estoque do mesmo balde (ou da foto mais perto, se os baldes não baterem).
  let e = null, de_ = Infinity;
  for (const x of v.est) { const dd = Math.abs((x.t + x.fim) / 2 - tRef); if (dd < de_) { de_ = dd; e = x; } }
  if (e && de_ > v.passo) e = null;
  const me = $('#mira-e');
  if (me) {
    me.setAttribute('visibility', e && graf.YE ? 'visible' : 'hidden');
    if (e && graf.YE) { me.setAttribute('cx', v.centro(e)); me.setAttribute('cy', graf.YE(e.estoque)); }
  }
  if (e) $(`#g-ent rect[data-t="${e.t}"]`)?.classList.add('ativo');

  // O tooltip mostra só o gráfico sob o mouse (ou onde o ponto foi fixado): preço, volume, estoque ou saldo.
  const qual = graf.sobre;
  const ref = s || (qual === 'g-est' || qual === 'g-ent' ? e : null) || a;
  let h = '';
  if (s) h += `<div class="t">${fDiaHora.format(s.t)} – ${fHora.format(Math.min(s.fim, v.x1))}${graf.fixo === s.t ? ' <span class="fixo">fixado</span>' : ''}</div>`;
  else if (ref && ref.fim) h += `<div class="t">${fDiaHora.format(ref.t)} – ${fHora.format(Math.min(ref.fim, v.x1))}</div>`;
  else h += `<div class="t">${fDiaHora.format(ref.t)}</div>`;
  if (qual === 'g-vol') {
    if (s) {
      h += `<div>${nf(0).format(s.vendas)} vendas · <b>${nf(0).format(s.unidades)}</b> un.</div>`;
      if (s.precos && s.precos.length > 1) {
        // Uma linha por preço (ou faixa) que vendeu NESTE período, do mais caro ao mais barato. As faixas
        // saem das vendas do próprio período, não da janela: com o token entre 2 e 6, aparece "a 6", "a 5"...
        // e não um "≥ 4" só. A cor é a da faixa da barra empilhada onde esse preço cai.
        const tot = s.unidades || 1, nfx = v.faixas.length;
        h += '<div class="faixas-tip">' + s.precos.map((p) => `<div><span class="sw" style="background:${nfx > 1 ? corFaixa(p.f, nfx) : 'var(--serie-1)'}"></span>a ${esc(p.rot)}: <b>${nf(0).format(p.un)}</b> un. <span class="sub">(${nf(0).format((p.un / tot) * 100)}%)</span></div>`).join('') + '</div>';
      }
    } else h += '<div>sem vendas aqui</div>';
  } else if (qual === 'g-est') {
    if (e) h += `<div>na loja <b>${nf(0).format(e.estoque)}</b> un. · ${nf(0).format(e.anuncios)} anúncios</div>`;
    else h += '<div>sem foto da loja aqui</div>';
  } else if (qual === 'g-ent') {
    if (e && e.saldo != null) {
      h += `<div>saldo <b style="color:var(${e.saldo >= 0 ? '--sobe' : '--desce'})">${e.saldo >= 0 ? '+' : '−'}${nf(0).format(Math.abs(e.saldo))}</b> un. na loja</div>`;
      if (e.entradas != null) h += `<div class="sub">entraram ≈ ${nf(0).format(Math.max(0, e.entradas))} · saíram ${nf(0).format(e.vendidas + Math.max(0, -e.entradas))} (venderam ${nf(0).format(e.vendidas)}${e.entradas < 0 ? `, ${nf(0).format(-e.entradas)} sem venda` : ''}; todas as moedas)</div>`;
      else h += '<div class="sub">entradas e saídas: vendas ainda não importadas</div>';
    } else h += '<div>saldo: sem a foto anterior da loja</div>';
  } else {
    if (s) {
      const ant = i > 0 ? v.serie[i - 1] : null;
      const varr = ant && ant.mediana ? (s.mediana / ant.mediana - 1) * 100 : null;
      h += `<div><span class="sw" style="background:var(--serie-1)"></span>mediana <b>${fmtNum(s.mediana, moeda)}</b>`
        + (varr != null && Math.abs(varr) >= 0.05 ? ` <span class="var ${varr > 0 ? 'sobe' : 'desce'}">${varr > 0 ? '▲' : '▼'} ${nf(1).format(Math.abs(varr))}%</span>` : '') + '</div>';
      h += `<div>faixa <b>${fmtNum(s.min, moeda)} – ${fmtNum(s.max, moeda)}</b></div>`;
    } else h += '<div>sem vendas aqui</div>';
    if (a) {
      const dif = s && s.mediana ? (a.min / s.mediana - 1) * 100 : null;
      h += `<div><span class="sw" style="background:var(--serie-2)"></span>menor anúncio <b>${fmtNum(a.min, moeda)}</b>`
        + (dif != null ? ` (${dif >= 0 ? '+' : '−'}${nf(0).format(Math.abs(dif))}% da mediana)` : '') + '</div>';
      h += `<div class="sub">foto das ${fHora.format(a.t)}, ${nf(0).format(a.anuncios)} anúncios</div>`;
    }
  }
  if (graf.fixo == null && s) h += '<div class="sub">clique para fixar</div>';
  const tip = $('#tooltip');
  tip.innerHTML = h;
  tip.classList.remove('hidden');
  let cx, cy;
  if (ev) { cx = ev.clientX; cy = ev.clientY; } else {
    const r = $('#g-preco svg').getBoundingClientRect();
    cx = r.left + (xm / v.W) * r.width; cy = r.top + (ym / v.H) * r.height;
  }
  // O tooltip vai para o lado com mais espaço, para não cobrir o ponto.
  // Ponto fixado: acima do ponto, quando cabe, para não cobrir o eixo do tempo.
  let tx = cx + 16;
  if (tx + tip.offsetWidth > innerWidth - 8) tx = cx - 16 - tip.offsetWidth;
  let ty = !ev && cy - tip.offsetHeight - 16 > 8 ? cy - tip.offsetHeight - 16 : cy + 16;
  ty = Math.min(Math.max(8, ty), innerHeight - tip.offsetHeight - 8);
  tip.style.left = Math.max(8, tx) + 'px'; tip.style.top = ty + 'px';
}

async function darZoom(de, ate) {
  const d = estado.ultimoItem;
  if (!d) return;
  const MIN = 3600_000;
  if (ate - de < MIN) { const c = (de + ate) / 2; de = c - MIN / 2; ate = c + MIN / 2; }
  ate = Math.min(ate, d.agora); de = Math.max(de, d.inicio);
  if (ate - de < MIN) de = ate - MIN;
  de = Math.round(de); ate = Math.round(ate);
  // Desenha já com os pontos que temos; o servidor manda os baldes finos logo em seguida.
  const atual = vistaGrafico(d);
  const z = {
    de, ate, passo: atual.passo, carregando: true, resumo: null,
    serie: atual.serie.filter((s) => s.fim > de && s.t < ate),
    anuncios: atual.anun.filter((a) => a.t >= de && a.t <= ate),
    estoque: atual.estoque.filter((e) => e.fim > de && e.t < ate),
  };
  graf.pilha.push(z);
  graf.fixo = null;
  esconderMira();
  desenharGraficos(d);
  try {
    const r = await api('/api/item/serie', { nome: d.nome, moeda: d.moeda, janela: d.janela, de, ate });
    Object.assign(z, { passo: r.passo, serie: r.serie, anuncios: r.anuncios, estoque: r.estoque, resumo: r.resumo, carregando: false });
  } catch (e) {
    z.carregando = false;
  }
  if (estado.ultimoItem === d && graf.pilha[graf.pilha.length - 1] === z) desenharGraficos(d);
}

function voltarZoom(tudo) {
  if (!graf.pilha.length || !estado.ultimoItem) return;
  if (tudo) graf.pilha = []; else graf.pilha.pop();
  graf.fixo = null;
  esconderMira();
  desenharGraficos(estado.ultimoItem);
}

// Eventos que não dependem do SVG (ligados uma vez, por delegação no #detalhe).
function ligarControlesGrafico() {
  lerLocal('graf_ocultas').split(',').filter((k) => ['mediana', 'faixa', 'anuncio'].includes(k)).forEach((k) => graf.ocultas.add(k));
  if (graf.ocultas.size === 3) graf.ocultas.clear();
  graf.pct = lerLocal('graf_vol_pct') !== 'un'; // "% do período" é o padrão: a troca de preço aparece mesmo num pico
  $('#detalhe').addEventListener('click', (e) => {
    const leg = e.target.closest('[data-serie]');
    if (leg) {
      const k = leg.dataset.serie;
      if (graf.ocultas.has(k)) graf.ocultas.delete(k); else graf.ocultas.add(k);
      if (graf.ocultas.size === 3) graf.ocultas.delete(k); // pelo menos uma série fica
      gravarLocal('graf_ocultas', [...graf.ocultas].join(','));
      if (estado.ultimoItem) desenharGraficos(estado.ultimoItem);
      return;
    }
    const mv = e.target.closest('[data-modo-vol]');
    if (mv) {
      graf.pct = mv.dataset.modoVol === 'pct';
      gravarLocal('graf_vol_pct', graf.pct ? 'pct' : 'un');
      if (estado.ultimoItem) desenharGraficos(estado.ultimoItem);
      return;
    }
    const z = e.target.closest('[data-zoom]');
    if (z) voltarZoom(z.dataset.zoom === 'tudo');
  });
  $('#detalhe').addEventListener('dblclick', (e) => { if (e.target.closest('.grafico')) voltarZoom(false); });
  $('#detalhe').addEventListener('keydown', (e) => {
    if (!e.target.closest('.grafico-box') || !graf.v) return;
    const v = graf.v, n = v.serie.length;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (!n) return;
      e.preventDefault();
      let i = v.serie.findIndex((s) => s.t === graf.fixo);
      if (i < 0) i = e.key === 'ArrowLeft' ? n : -1;
      i = Math.min(n - 1, Math.max(0, i + (e.key === 'ArrowLeft' ? -1 : 1)));
      graf.fixo = v.serie[i].t;
      mostrarPonto(i, null);
    } else if (e.key === 'Escape') {
      if (graf.fixo != null) { graf.fixo = null; esconderMira(); } else voltarZoom(false);
    } else if (e.key === '-' || e.key === 'Backspace') {
      e.preventDefault(); voltarZoom(false);
    }
  });
}

const rotPasso = (ms) => {
  const min = ms / 60000;
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${min / 60} h`;
  return `${min / 1440} dia(s)`;
};

// ------------------------------------------------------------------ montagem
async function carregarMontagem() {
  const d = await api('/api/montagem');
  const fonte = estado.fonte;
  const escolher = (l) => {
    if (fonte === 'jogo') return l.media7_jogo != null ? [l.media7_jogo, 'jogo'] : [null, ''];
    if (fonte === 'anuncio') return l.anuncio != null ? [l.anuncio, 'anúncio'] : [null, ''];
    if (l.mediana != null && l.vendas >= 3) return [l.mediana, 'vendas'];
    if (l.media7_jogo != null) return [l.media7_jogo, 'jogo'];
    if (l.anuncio != null) return [l.anuncio, 'anúncio'];
    return [null, ''];
  };
  const html = Object.entries(d.montagens).map(([chave, mt]) => {
    const [fp, ff] = escolher({ mediana: mt.frag_mediana, vendas: mt.frag_vendas, media7_jogo: mt.frag_media7_jogo, anuncio: mt.frag_anuncio });
    const precos = mt.linhas.map(escolher);
    let ev = 0, semPreco = [], evMitica = 0;
    mt.linhas.forEach((l, i) => {
      const p = precos[i][0];
      if (p == null) { semPreco.push(l.raridade); return; }
      ev += l.chance * p;
      if (l.raridade === 'Mítica' || l.raridade === 'Lendária') evMitica += l.chance * p;
    });
    const custo = fp != null ? fp * 10 : null;
    const vant = custo ? (ev / custo - 1) * 100 : null;
    const vantSem = custo ? ((ev - evMitica) / custo - 1) * 100 : null;
    const titulo = chave === 'casa' ? 'Casa (10 Key Fragment)' : 'Bicicleta (10 Bicycle Fragment)';
    const ico = chave === 'casa' ? 'casa' : 'bike';
    const ups = [0, 1].map((i) => {
      const a = precos[i][0], b = precos[i + 1][0];
      if (a == null || b == null) return '';
      const compensa = 5 * a < b;
      return `<p>• Upgrade 5× ${mt.linhas[i].raridade} → 1 ${mt.linhas[i + 1].raridade}: custa ${fmtNum(5 * a, 'gems')}, vale ${fmtNum(b, 'gems')} — <b>${compensa ? 'compensa' : 'não compensa'}</b>.</p>`;
    }).join('');
    const leitura = vant == null ? '<p>Falta preço do fragmento.</p>' : `
      <p>• Montar ${vant >= 0 ? 'rende' : 'perde'} <b>${nf(1).format(Math.abs(vant))}%</b> em média contra vender os 10 fragmentos.</p>
      <p>• Sem contar Mítica e Lendária: <b>${vantSem >= 0 ? '+' : '−'}${nf(1).format(Math.abs(vantSem))}%</b>. ${vant > 0 && vantSem < 0 ? 'A vantagem depende só das raridades altas (1 em 200).' : ''}</p>
      ${semPreco.length ? `<p>• Sem preço (contam como zero): ${semPreco.join(', ')}.</p>` : ''}
      ${ups}`;
    return `
      <div class="janela">
        <div class="janela-titulo"><span class="ico ico-grande">${img(mt.icone)}</span>${titulo}</div>
        <div class="janela-corpo">
          <div class="tabela-wrap"><table class="tabela">
            <tr><th>Raridade</th><th class="num">Chance</th><th class="num">Vendas 7d</th><th class="num">Média 7d jogo</th><th class="num">Menor anúncio</th><th class="num">Usado</th></tr>
            ${mt.linhas.map((l, i) => `<tr>
              <td><span class="rar-tag ${classeRaridade(l.nome)}"><span class="ico">${img(l.icone)}</span>${l.raridade}</span></td>
              <td class="num">${nf(3).format(l.chance * 100)}%</td>
              <td class="num">${l.mediana != null ? `${fmtNum(l.mediana, 'gems')} <span class="tag">${l.vendas}</span>` : '—'}</td>
              <td class="num">${fmtNum(l.media7_jogo, 'gems')}</td>
              <td class="num">${fmtNum(l.anuncio, 'gems')}${l.anuncios ? ` <span class="tag">${l.anuncios}</span>` : ''}</td>
              <td class="num">${precos[i][0] != null ? `${htmlPreco(precos[i][0], 'gems')} <span class="tag">${precos[i][1]}</span>` : '—'}</td></tr>`).join('')}
          </table></div>
          <div class="ev-tiles">
            <div class="tile"><div class="rot">10 fragmentos</div><div class="val">${htmlPreco(custo, 'gems')}</div><div class="det">${ff ? 'preço: ' + ff : ''}</div></div>
            <div class="tile"><div class="rot">Valor esperado</div><div class="val">${htmlPreco(ev || null, 'gems')}</div><div class="det">Σ chance × preço</div></div>
            <div class="tile"><div class="rot">Vantagem de montar</div><div class="val">${htmlVar(vant)}</div><div class="det">vs vender fragmentos</div></div>
            <div class="tile"><div class="rot">Sem a Mítica</div><div class="val">${htmlVar(vantSem)}</div><div class="det">sem Mítica e Lendária</div></div>
          </div>
          <div class="leitura">${leitura}</div>
        </div>
      </div>`;
  }).join('');
  $('#montagens').innerHTML = html;
}

// ------------------------------------------------------------------ vender (o que dropou)
const venda = { nome: null, qtd: 1, moeda: null, d: null };
const COR_ACAO = { agora: 'sobe', esperar: 'ouro', segurar: 'ouro', misto: 'neutro', tanto_faz: 'neutro', sem_dados: 'apagado' };
const LINHA_INDICADA = { agora: 'rapido', esperar: 'normal', segurar: 'paciente', misto: 'normal', tanto_faz: 'normal', sem_dados: 'normal' };
const NOME_OPCAO = { rapido: 'Rápido', normal: 'Normal', paciente: 'Paciente' };

function tempoEspera(min) {
  if (min == null) return '';
  if (min < 1) return 'menos de 1 min';
  if (min < 90) return `~${nf(0).format(min)} min`;
  if (min < 48 * 60) return `~${nf(0).format(min / 60)} h`;
  return `~${nf(0).format(min / 1440)} dias`;
}

async function abrirVenda(nome) {
  venda.nome = nome;
  venda.moeda = null;
  venda.d = null;
  const r = (estado.resumo?.itens || []).find((i) => i.nome === nome);
  $('#venda-ico').innerHTML = img(r?.icone);
  $('#venda-nome').textContent = nome;
  $('#venda-qtd').value = venda.qtd = 1;
  $('#venda-corpo').innerHTML = '<div class="vazio">Analisando as vendas…</div>';
  $('#venda-fundo').classList.remove('hidden');
  $('#venda-qtd').focus();
  $('#venda-qtd').select();
  try {
    const d = await api('/api/venda', { nome });
    if (venda.nome !== nome) return; // outro item já foi aberto
    venda.d = d;
    venda.moeda = d.escolha.moeda || 'gems';
    $('#venda-ico').innerHTML = img(d.icone);
    desenharVenda();
  } catch (e) {
    if (venda.nome === nome) $('#venda-corpo').innerHTML = `<div class="vazio">Não deu para analisar: ${esc(e.message)}</div>`;
  }
}

function fecharVenda() {
  $('#venda-fundo').classList.add('hidden');
  venda.nome = null;
}

function desenharVenda() {
  const d = venda.d;
  if (!d) return;
  const m = venda.moeda, a = d[m], q = venda.qtd, e = d.escolha;
  const nomeMoeda = (mo) => (mo === 'gems' ? 'gemas' : 'coins');
  const abas = ['gems', 'coins'].map((mo) => `<button class="chip ${mo === m ? 'ativa' : ''}" data-vmoeda="${mo}" ${d[mo].tem_mercado ? '' : 'disabled'}>
      <span class="ico">${img(mo === 'gems' ? IMG.gema : IMG.moeda)}</span>${nomeMoeda(mo)}${mo === e.moeda ? ' (indicada)' : ''}</button>`).join('');

  const veredito = `
    <div class="caixa venda-moeda">
      <h3>Em qual moeda</h3>
      <div class="venda-grande">${e.moeda ? `Venda em ${nomeMoeda(e.moeda)}` : 'Sem mercado'}</div>
      <p>${esc(e.motivo)}</p>
      ${e.coins_em_gemas != null && d.cambio.coins_por_gema ? `<p class="aviso">1 unidade vendida em coins vale ~${nf(2).format(e.coins_em_gemas)} gemas depois da troca. Câmbio: ${fmtNum(d.cambio.coins_por_gema, 'coins')} coins por gema, medido em ${d.cambio.itens} itens vendidos nas duas moedas.</p>` : ''}
      <div class="venda-abas">${abas}</div>
    </div>`;

  if (!a || !a.tem_mercado) {
    $('#venda-corpo').innerHTML = `<div class="venda-topo">${veredito}</div><div class="vazio">Sem vendas nem anúncios deste item em ${nomeMoeda(m)}.</div>`;
    return;
  }

  const qd = a.quando;
  const quando = `
    <div class="caixa venda-quando ${COR_ACAO[qd.acao] || 'neutro'}">
      <h3>Quando vender <span class="tag" title="Baixa: menos de 3 dias de coleta ou poucas vendas. Média: menos de 7 dias.">confiança ${esc(a.confianca)}</span></h3>
      <div class="venda-grande">${esc(qd.titulo)}</div>
      <ul>${qd.motivos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      ${qd.alvo ? `<button class="chip" id="venda-alerta" data-alvo="${Math.round(qd.alvo)}">me avise quando a mediana 24h chegar a ${fmtNum(qd.alvo, m)}</button> <span class="aviso" id="venda-alerta-res"></span>` : ''}
    </div>`;

  // Linhas de preço; preços iguais viram uma linha só ("Rápido / Normal").
  const linhas = [];
  for (const k of ['rapido', 'normal', 'paciente']) {
    const o = a.opcoes[k];
    if (!o) continue;
    const ult = linhas[linhas.length - 1];
    if (ult && ult.o.preco === o.preco) { ult.chaves.push(k); continue; }
    linhas.push({ chaves: [k], o });
  }
  const indicada = LINHA_INDICADA[qd.acao] || 'normal';
  const espera = a.unidades_dia > 0 ? tempoEspera(q / a.unidades_dia * 1440) : '';
  const descr = (ks) => {
    if (ks.includes('rapido')) return `1 abaixo do menor anúncio: você fica em 1º da fila${espera ? ` e sai em ${espera} pelo ritmo de compras` : ''}`;
    if (ks.includes('normal')) return a.fino ? 'pela média de 7 dias do jogo: quase não há vendas para comparar' : 'o preço das vendas das últimas horas';
    return 'acima da maioria das vendas: espera um comprador que pague mais';
  };
  const tabela = `
    <div class="caixa">
      <h3>Por quanto anunciar ${q > 1 ? `(${nf(0).format(q)} unidades)` : ''}</h3>
      <div class="tabela-wrap" style="max-height:none"><table class="tabela venda-precos">
        <tr><th></th><th class="num">Anunciar a</th><th class="num">Você recebe</th>${m === 'gems' ? '<th class="num">Em dólar</th>' : ''}<th class="num" title="Das vendas das últimas 48 h, quantas saíram a esse preço ou mais">Vendas 48h ≥</th></tr>
        ${linhas.map(({ chaves, o }) => `
          <tr class="${chaves.includes(indicada) ? 'indicada' : ''}">
            <td><b>${chaves.map((k) => NOME_OPCAO[k]).join(' / ')}</b>${chaves.includes(indicada) ? ' <span class="tag">indicado</span>' : ''}<div class="aviso" style="padding:0">${descr(chaves)}</div></td>
            <td class="num">${htmlPreco(o.preco, m)}</td>
            <td class="num">${htmlPreco(o.liquido_un * q, m)}</td>
            ${m === 'gems' ? `<td class="num">${usd(o.liquido_un * q)}</td>` : ''}
            <td class="num">${o.vendas_acima != null ? o.vendas_acima + '%' : '—'}</td>
          </tr>`).join('')}
      </table></div>
      <p class="aviso">Já com a taxa de ${Math.round(d.taxa * 100)}% do mercado${m === 'gems' ? ' (em gemas o jogo arredonda a taxa para cima)' : ''}.</p>
      ${a.anuncio_muito_baixo ? `<p class="aviso">O menor anúncio (${fmtNum(a.anuncio_min, m)}) está muito abaixo do preço de referência. Parece outro mercado, como lotes vendidos baratos por unidade. Ficar em 1º da fila seria dar o item, então o preço rápido ficou de fora. O normal só sai se aparecer um comprador disposto a pagar esse preço.</p>` : ''}
    </div>`;

  const mh = a.melhor_hora;
  const contexto = `
    <div class="tiles venda-tiles">
      <div class="tile"><div class="rot">Menor anúncio agora</div><div class="val">${htmlPreco(a.anuncio_min, m)}</div><div class="det">${d.anuncios != null ? nf(0).format(d.anuncios) + ' anúncios' : '&nbsp;'}</div></div>
      <div class="tile"><div class="rot">Média 7d do jogo</div><div class="val">${htmlPreco(a.media7_jogo, m)}</div><div class="det">${a.vs_media7_jogo != null ? `últimas vendas ${htmlVar(a.vs_media7_jogo)}` : '&nbsp;'}</div></div>
      <div class="tile"><div class="rot">Vendas por dia</div><div class="val">${nf(a.vendas_dia < 10 ? 1 : 0).format(a.vendas_dia)}</div><div class="det">${nf(0).format(a.unidades_dia)} unidades/dia</div></div>
      <div class="tile"><div class="rot">Estoque à venda</div><div class="val">${d.estoque_dias != null ? nf(1).format(d.estoque_dias) + ' d' : '—'}</div><div class="det">${d.estoque_unidades != null ? nf(0).format(d.estoque_unidades) + ' un. ÷ ritmo de compra' : '&nbsp;'}</div></div>
      <div class="tile"><div class="rot">Mais compras</div><div class="val">${mh ? `${mh.inicio}h–${mh.fim}h` : '—'}</div><div class="det">${mh ? `${mh.parte}% das unidades` : 'com 3+ dias de coleta'}</div></div>
    </div>`;

  const mt = d.montagem;
  const montagem = mt && m === 'gems' && mt.vantagem != null ? `
    <div class="caixa">
      <h3>Ou juntar 10 e montar</h3>
      <p>Montar ${mt.sufixo === 'House' ? 'uma casa' : 'uma bicicleta'} com 10 fragmentos ${mt.vantagem >= 0 ? 'rende' : 'perde'} <b>${nf(1).format(Math.abs(mt.vantagem))}%</b> em média, contra vender os 10 pelo preço normal (${htmlPreco(mt.dez_fragmentos, 'gems')} líquido).
        Sem contar Mítica e Lendária: ${htmlVar(mt.vantagem_sem_raras)}.${mt.vantagem > 0 && mt.vantagem_sem_raras < 0 ? ' A vantagem depende só das raridades altas.' : ''}</p>
      ${mt.sem_preco.length ? `<p class="aviso">Sem preço, contam como zero: ${esc(mt.sem_preco.join(', '))}.</p>` : ''}
      <button class="chip" id="venda-montagem">ver a aba Montagem</button>
    </div>` : '';

  $('#venda-corpo').innerHTML = `<div class="venda-topo">${veredito}${quando}</div>${tabela}${contexto}${montagem}`;
}

function ligarVenda() {
  $('#det-vender').addEventListener('click', () => estado.item && abrirVenda(estado.item));
  $('#venda-fechar').addEventListener('click', fecharVenda);
  $('#venda-cesta').addEventListener('click', (e) => {
    if (!venda.nome) return;
    adicionarCesta(venda.nome, venda.qtd);
    delete cesta.precos[venda.nome];       // o preço novo vem na próxima vez que a aba abrir
    e.target.textContent = `✓ ${nf(0).format(venda.qtd)} na lista`;
    setTimeout(() => { e.target.textContent = '+ quero vender'; }, 2000);
  });
  $('#venda-fundo').addEventListener('click', (e) => { if (e.target.id === 'venda-fundo') fecharVenda(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && venda.nome) fecharVenda(); });
  $('#venda-qtd').addEventListener('input', (e) => {
    const v = Math.floor(Number(e.target.value));
    venda.qtd = Number.isFinite(v) && v >= 1 ? v : 1;
    desenharVenda();
  });
  $('#venda-corpo').addEventListener('click', async (e) => {
    const mo = e.target.closest('[data-vmoeda]');
    if (mo) { venda.moeda = mo.dataset.vmoeda; desenharVenda(); return; }
    if (e.target.closest('#venda-montagem')) { fecharVenda(); mostrarAba('montagem'); return; }
    const al = e.target.closest('#venda-alerta');
    if (al) {
      al.disabled = true;
      try {
        await postar('/api/regras', { tipo: 'acima', item: venda.nome, moeda: venda.moeda, valor: Number(al.dataset.alvo) });
        $('#venda-alerta-res').textContent = 'alerta criado (aba Sinais)';
      } catch (err) {
        al.disabled = false;
        $('#venda-alerta-res').textContent = 'não deu: ' + err.message;
      }
    }
  });
}

// ------------------------------------------------------------------ quero vender (lista para somar em gemas)
// As linhas (item, quantidade, conta, moeda escolhida) ficam no localStorage; os preços vêm de
// POST /api/cesta, um valor por unidade, e a soma é feita aqui a cada número digitado.
const CESTA_CHAVE = 'pokeidle.cesta';
const cesta = { linhas: [], precos: {}, catalogo: null, carregando: false, erro: '' };
const NOME_MOEDA = { gems: 'gemas', coins: 'coins' };

function lerCesta() {
  try {
    const v = JSON.parse(localStorage.getItem(CESTA_CHAVE) || '[]');
    cesta.linhas = Array.isArray(v) ? v.filter((l) => l && typeof l.nome === 'string' && l.qtd >= 1) : [];
  } catch { cesta.linhas = []; }
}
const gravarCesta = () => localStorage.setItem(CESTA_CHAVE, JSON.stringify(cesta.linhas));

/** Soma na linha do mesmo item e conta, ou cria uma nova. */
function adicionarCesta(nome, qtd, conta = '') {
  nome = nome.trim();
  conta = conta.trim();
  qtd = Math.floor(Number(qtd));
  if (!nome || !(qtd >= 1)) return;
  const l = cesta.linhas.find((x) => x.nome === nome && (x.conta || '') === conta);
  if (l) l.qtd += qtd;
  else cesta.linhas.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), nome, qtd, conta, moeda: null });
  gravarCesta();
}

async function carregarCatalogo() {
  if (cesta.catalogo) return;
  try {
    cesta.catalogo = (await api('/api/catalogo')).itens;
    $('#cesta-catalogo').innerHTML = cesta.catalogo.map((i) => `<option value="${esc(i.nome)}"></option>`).join('');
  } catch { /* sem catálogo, o campo aceita o nome digitado */ }
}

async function carregarCesta(forcar = false) {
  const faltam = [...new Set(cesta.linhas.map((l) => l.nome))].filter((n) => forcar || !(n in cesta.precos));
  desenharCesta();
  if (!faltam.length) return;
  cesta.carregando = true;
  desenharCesta();
  try {
    const d = await postar('/api/cesta', { nomes: faltam });
    Object.assign(cesta.precos, d.itens);
    cesta.cambio = d.cambio;
    cesta.agora = d.agora;
    cesta.erro = '';
  } catch (e) {
    cesta.erro = `Não deu para buscar os preços: ${e.message}`;
  } finally {
    cesta.carregando = false;
    desenharCesta();
  }
}

/** Moeda usada na linha: a que ele escolheu, senão a indicada, senão a que tiver preço. */
function moedaLinha(l, p) {
  for (const m of [l.moeda, p?.indicada, 'gems', 'coins']) if (m && p?.[m]) return m;
  return null;
}

function valorLinha(l) {
  const p = cesta.precos[l.nome];
  const m = moedaLinha(l, p);
  if (!m) return { p, m: null };
  const v = p[m];
  const tot = Object.fromEntries(['rapido', 'normal', 'paciente'].map((k) => [k, v.gemas_un[k] * l.qtd]));
  return { p, m, v, tot };
}

function desenharCesta() {
  const tab = $('#cesta-tabela');
  if (!tab) return;
  $('#cesta-erro').textContent = cesta.erro;
  $('#cesta-erro').classList.toggle('hidden', !cesta.erro);
  const contas = [...new Set(cesta.linhas.map((l) => l.conta).filter(Boolean))];
  $('#cesta-contas').innerHTML = contas.map((c) => `<option value="${esc(c)}"></option>`).join('');
  $('#cesta-sub').textContent = cesta.linhas.length ? `${cesta.linhas.length} linha(s)` : '';
  if (!cesta.linhas.length) {
    tab.innerHTML = '<tr><td class="vazio">A lista está vazia. Escolha um item, a quantidade e clique em Adicionar.</td></tr>';
    $('#cesta-total').innerHTML = '<div class="vazio">Adicione itens para ver o total.</div>';
    return;
  }
  const comConta = contas.length > 0;
  const icone = (n) => cesta.precos[n]?.icone || (cesta.catalogo || []).find((i) => i.nome === n)?.icone;
  const linhas = cesta.linhas.map((l) => {
    const { p, m, v, tot } = valorLinha(l);
    let preco = '<td class="num">—</td><td class="num">—</td><td></td>';
    if (!p) preco = `<td class="num aviso" colspan="3">${cesta.carregando ? 'buscando…' : 'sem preço'}</td>`;
    else if (!m) preco = `<td class="num aviso" colspan="3" title="Sem vendas nem anúncios recentes deste item. ${esc(p.motivo)}">sem preço</td>`;
    else {
      const opcoes = ['gems', 'coins'].map((mo) => `<option value="${mo}" ${mo === m ? 'selected' : ''} ${p[mo] ? '' : 'disabled'}>${NOME_MOEDA[mo]}${mo === p.indicada ? ' ★' : ''}</option>`).join('');
      const q = v.quando;
      preco = `
        <td><select class="campo cesta-moeda" data-cmoeda="${l.id}" title="★ = moeda indicada. ${esc(p.motivo)}">${opcoes}</select></td>
        <td class="num">${htmlPreco(v.preco.normal, m)}${v.fino ? ' <span class="tag" title="Quase não vende nesta moeda: o preço vem da média de 7 dias do jogo">fino</span>' : ''}</td>
        <td class="num"><b>${htmlPreco(tot.normal, 'gems')}</b>${q && q.acao !== 'tanto_faz' && q.acao !== 'sem_dados' ? `<div class="aviso" style="padding:0">${esc(q.titulo.split(':')[0])}</div>` : ''}</td>`;
    }
    return `<tr>
      <td><span class="ico">${img(icone(l.nome))}</span>${esc(l.nome)}</td>
      ${comConta ? `<td>${esc(l.conta || '—')}</td>` : ''}
      <td class="num"><input class="campo cesta-qtd" type="number" min="1" step="1" value="${l.qtd}" data-cqtd="${l.id}"></td>
      ${preco}
      <td><button class="chip" data-ctirar="${l.id}" title="Tirar da lista">×</button></td>
    </tr>`;
  }).join('');
  tab.innerHTML = `<tr><th>Item</th>${comConta ? '<th>Conta</th>' : ''}<th class="num">Quantas</th><th>Vender em</th>
      <th class="num" title="Preço normal de anúncio por unidade, na moeda da linha">Anunciar a (un.)</th>
      <th class="num" title="O que recebe pelo preço normal, já sem a taxa; coins convertidos em gemas">Recebe em gemas</th><th></th></tr>${linhas}`;
  desenharTotalCesta(contas);
}

function desenharTotalCesta(contas) {
  const soma = { rapido: 0, normal: 0, paciente: 0 };
  const porConta = {};
  const semPreco = [];
  let emCoins = 0, semRapido = 0;
  for (const l of cesta.linhas) {
    const { p, m, v, tot } = valorLinha(l);
    if (!m) { if (p || !cesta.carregando) semPreco.push(l.nome); continue; }
    for (const k in soma) soma[k] += tot[k];
    const c = l.conta || 'sem conta';
    porConta[c] = (porConta[c] || 0) + tot.normal;
    if (m === 'coins') emCoins++;
    if (v.sem_rapido) semRapido++;
  }
  const tile = (rot, val, det) => `<div class="tile"><div class="rot">${rot}</div><div class="val">${htmlPreco(val, 'gems')}</div><div class="det">${det}</div></div>`;
  let h = `<div class="cesta-total-grande">${htmlPreco(soma.normal, 'gems')}<span class="aviso">≈ ${usd(soma.normal)} · pelo preço normal</span></div>
    <div class="tiles">
      ${tile('Rápido', soma.rapido, `1º da fila · ${usd(soma.rapido)}`)}
      ${tile('Normal', soma.normal, `vendas recentes · ${usd(soma.normal)}`)}
      ${tile('Paciente', soma.paciente, `esperando comprador · ${usd(soma.paciente)}`)}
    </div>`;
  if (contas.length) {
    h += `<div class="caixa"><h3>Por conta (normal)</h3><table class="tabela">${Object.entries(porConta).sort((a, b) => b[1] - a[1])
      .map(([c, g]) => `<tr><td>${esc(c)}</td><td class="num">${htmlPreco(g, 'gems')}</td><td class="num">${usd(g)}</td></tr>`).join('')}</table></div>`;
  }
  const notas = [`Já sem a taxa de 15% do mercado (em gemas o jogo arredonda a taxa para cima, unidade por unidade).`];
  if (emCoins) notas.push(`${emCoins} item(ns) entram vendidos em coins e convertidos em gemas${cesta.cambio?.coins_por_gema ? ` a ${fmtNum(cesta.cambio.coins_por_gema, 'coins')} coins por gema` : ''}, com mais 15% da troca.`);
  if (semRapido) notas.push(`${semRapido} item(ns) sem preço rápido (o menor anúncio está baixo demais): no Rápido entram pelo normal.`);
  if (semPreco.length) notas.push(`Fora da conta, sem preço: ${esc([...new Set(semPreco)].join(', '))}.`);
  if (cesta.carregando) notas.push('Buscando preços…');
  else if (cesta.agora) notas.push(`Preços de ${fDiaHora.format(cesta.agora)}.`);
  h += notas.map((n) => `<p class="aviso">${n}</p>`).join('');
  $('#cesta-total').innerHTML = h;
}

function ligarCesta() {
  lerCesta();
  $('#cesta-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const nome = $('#cesta-item').value.trim();
    // O nome precisa bater com um item conhecido (sem diferença de maiúsculas), para o preço achar o item.
    const certo = (cesta.catalogo || []).find((i) => i.nome.toLowerCase() === nome.toLowerCase());
    if (cesta.catalogo && !certo) {
      cesta.erro = `Não conheço o item "${nome}". Escolha um nome da lista que aparece ao digitar.`;
      desenharCesta();
      return;
    }
    cesta.erro = '';
    adicionarCesta(certo ? certo.nome : nome, $('#cesta-qtd').value, $('#cesta-conta').value);
    $('#cesta-item').value = '';
    $('#cesta-qtd').value = '';
    $('#cesta-item').focus();
    carregarCesta();
  });
  $('#cesta-tabela').addEventListener('input', (e) => {
    const q = e.target.closest('[data-cqtd]');
    if (!q) return;
    const l = cesta.linhas.find((x) => x.id === q.dataset.cqtd);
    const v = Math.floor(Number(q.value));
    if (!l || !(v >= 1)) return;
    l.qtd = v;
    gravarCesta();
    desenharTotalCesta([...new Set(cesta.linhas.map((x) => x.conta).filter(Boolean))]);
    // Só o total muda: redesenhar a tabela tiraria o cursor do campo. A célula "recebe" segue no próximo desenho.
    const td = q.closest('tr').querySelector('td.num b');
    const { tot } = valorLinha(l);
    if (td && tot) td.innerHTML = htmlPreco(tot.normal, 'gems');
  });
  $('#cesta-tabela').addEventListener('change', (e) => {
    const s = e.target.closest('[data-cmoeda]');
    if (s) {
      const l = cesta.linhas.find((x) => x.id === s.dataset.cmoeda);
      if (l) { l.moeda = s.value; gravarCesta(); desenharCesta(); }
      return;
    }
    if (e.target.closest('[data-cqtd]')) desenharCesta();   // ao sair do campo, a quantidade inválida volta
  });
  $('#cesta-tabela').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ctirar]');
    if (!b) return;
    cesta.linhas = cesta.linhas.filter((x) => x.id !== b.dataset.ctirar);
    gravarCesta();
    desenharCesta();
  });
  $('#cesta-atualizar').addEventListener('click', () => carregarCesta(true));
  $('#cesta-limpar').addEventListener('click', () => {
    if (!cesta.linhas.length || !confirm('Tirar todos os itens da lista?')) return;
    cesta.linhas = [];
    gravarCesta();
    desenharCesta();
  });
}

function mostrarCesta() {
  carregarCatalogo();
  // Preços com mais de 30 min são buscados de novo ao voltar para a aba.
  carregarCesta(!!cesta.agora && Date.now() - cesta.agora > 30 * 60_000);
}

// ------------------------------------------------------------------ sinais (Fase 3)
async function postar(caminho, corpo) {
  const r = await fetch(caminho, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.erro || r.statusText);
  return j;
}

const htmlLiq = (s) => `<span class="liq ${s.liquidez}" title="${nf(1).format(s.vendas_dia)} vendas/dia">${s.liquidez}</span>`;
const DESCR_REGRA = (r, moeda) => {
  const v = r.tipo === 'oportunidade' || r.tipo === 'variacao' ? nf(1).format(r.valor) + '%' : fmtNum(r.valor, r.moeda);
  return { oportunidade: `margem de revenda ≥ ${v}`, abaixo: `menor anúncio ≤ ${v}`, acima: `mediana 24h ≥ ${v}`, variacao: `variação 7d ≥ ${v}` }[r.tipo];
};

async function carregarSinais() {
  const d = await api('/api/sinais', { moeda: estado.moeda });
  estado.sinais = d;
  desenharSinais();
}

function irParaItem(nome) {
  estado.item = nome;
  estado.categoria = 'todas';
  mostrarAba('mercado');
  desenharLista();
  selecionar(nome);
}

function desenharSinais() {
  const d = estado.sinais;
  if (!d) return;
  const m = d.moeda;
  // Oportunidades
  const todas = $('#op-todas').checked, semBaixa = $('#op-liquidez').checked;
  let ops = d.itens.filter((s) => s.margem != null && (todas || s.margem > 0) && (!semBaixa || s.liquidez !== 'baixa'));
  ops.sort((a, z) => z.margem - a.margem);
  const positivas = d.itens.filter((s) => s.margem > 0 && s.liquidez !== 'baixa').length;
  $('#op-sub').textContent = d.itens[0]?.snap_ms ? `vitrine de ${fHora.format(d.itens[0].snap_ms)} · ${positivas} com margem positiva` : '';
  $('#op-tabela').innerHTML = `
    <tr><th>Item</th><th class="num">Menor anúncio</th><th class="num">Referência</th><th class="num">Revende (líquido)</th><th class="num">Lucro/un.</th><th class="num">Margem</th><th>Liquidez</th></tr>
    ${ops.map((s) => `<tr class="clicavel" data-item="${esc(s.nome)}" title="${s.anuncios ?? '?'} anúncios · ${s.vendas7d} vendas em 7d">
      <td><span class="ico">${img(s.icone)}</span>${esc(s.nome)}</td>
      <td class="num">${htmlPreco(s.anuncio_min, m)}</td><td class="num">${fmtNum(s.referencia, m)}</td>
      <td class="num">${fmtNum(s.liquido_revenda, m)}</td>
      <td class="num ${s.lucro > 0 ? 'margem-pos' : 'margem-neg'}">${s.lucro > 0 ? '+' : ''}${fmtNum(s.lucro, m)}${m === 'gems' && s.lucro > 0 ? ` <span class="aviso">${usd(s.lucro)}</span>` : ''}</td>
      <td class="num">${htmlVar(s.margem)}</td><td>${htmlLiq(s)}</td></tr>`).join('')
      || `<tr><td colspan="7" class="vazio" style="padding:20px">Nenhuma revenda com lucro agora: depois dos 15% de taxa, comprar no menor anúncio e revender pela mediana dá prejuízo em todos os itens. Marque "mostrar também as margens negativas" para ver o quanto falta.</td></tr>`}
    ${(() => {
      const fora = d.itens.filter((s) => s.anuncio_fora);
      return fora.length ? `<tr><td colspan="7" class="vazio" style="padding:6px 8px;text-align:left">Fora da conta, com o menor anúncio abaixo de ¼ da referência: ${fora.map((s) => `${esc(s.nome)} (${fmtNum(s.anuncio_min, m)} contra ${fmtNum(s.referencia, m)})`).join(', ')}. Parece outro mercado (lotes vendidos baratos por unidade), não uma pechincha.</td></tr>` : '';
    })()}`;
  // Barato / caro
  const bc = d.itens.filter((s) => s.desvio != null).sort((a, z) => a.desvio - z.desvio);
  $('#bc-tabela').innerHTML = `
    <tr><th>Item</th><th class="num">Mediana 24h</th><th class="num">Mediana 7d</th><th class="num">24h vs 7d</th><th class="num">Var. 7d</th><th>Liquidez</th></tr>
    ${bc.map((s) => `<tr class="clicavel" data-item="${esc(s.nome)}">
      <td><span class="ico">${img(s.icone)}</span>${esc(s.nome)}</td>
      <td class="num">${htmlPreco(s.mediana24h, m)}</td><td class="num">${fmtNum(s.mediana7d, m)}</td>
      <td class="num">${htmlVar(s.desvio)}</td><td class="num">${htmlVar(s.var7d)}</td><td>${htmlLiq(s)}</td></tr>`).join('')
      || '<tr><td colspan="6" class="vazio" style="padding:20px">Ainda sem histórico suficiente: a comparação entre 24h e 7 dias aparece depois de 36h de coleta.</td></tr>'}`;
  // Regras
  const nomesCanal = { windows: 'notificação do Windows', discord: 'Discord', telegram: 'Telegram' };
  $('#canais').innerHTML = 'Avisos por: ' + (d.canais.length
    ? d.canais.map((c) => `<span class="tag" style="color:var(--sobe)">${nomesCanal[c]}</span>`).join(' ')
    : '<span class="tag">só no painel</span>') + ' <span class="aviso">(Discord/Telegram: veja o PLANO.md)</span>';
  $('#regras-tabela').innerHTML = `
    <tr><th>Ativa</th><th>Item</th><th>Condição</th><th>Moeda</th><th></th></tr>
    ${d.regras.map((r) => `<tr class="${r.ativo ? '' : 'regra-off'}">
      <td><input type="checkbox" data-alternar="${r.id}" ${r.ativo ? 'checked' : ''} aria-label="ativar regra"></td>
      <td>${r.item ? esc(r.item) : '<i>qualquer item</i>'}</td><td>${esc(DESCR_REGRA(r))}</td>
      <td>${r.moeda === 'gems' ? 'gemas' : 'coins'}</td>
      <td><button class="chip" data-apagar="${r.id}">apagar</button></td></tr>`).join('')
      || '<tr><td colspan="5">Nenhuma regra.</td></tr>'}`;
  if (!$('#r-tipo').options.length) {
    $('#r-tipo').innerHTML = Object.entries(d.tipos).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  }
  const selItem = $('#r-item').value;
  $('#r-item').innerHTML = '<option value="">qualquer item</option>' + d.nomes.map((n) => `<option ${n === selItem ? 'selected' : ''}>${esc(n)}</option>`).join('');
  // Log
  $('#log-tabela').innerHTML = `
    <tr><th>Quando</th><th>Alerta</th><th>Enviado por</th></tr>
    ${d.log.map((a) => `<tr><td>${fDiaHora.format(a.ms)}</td><td style="white-space:normal">${esc(a.msg)}</td><td>${esc(a.canais || 'só log')}</td></tr>`).join('')
      || '<tr><td colspan="3">Nenhum alerta ainda.</td></tr>'}`;
}

function ligarSinais() {
  $('#op-todas').addEventListener('change', desenharSinais);
  $('#op-liquidez').addEventListener('change', desenharSinais);
  $('#aba-sinais').addEventListener('click', async (e) => {
    const linha = e.target.closest('tr.clicavel');
    const apagar = e.target.closest('[data-apagar]');
    const alternar = e.target.closest('[data-alternar]');
    if (apagar) { await postar('/api/regras/apagar', { id: +apagar.dataset.apagar }); return carregarSinais(); }
    if (alternar) { await postar('/api/regras/alternar', { id: +alternar.dataset.alternar }); return carregarSinais(); }
    if (linha) irParaItem(linha.dataset.item);
  });
  $('#form-regra').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await postar('/api/regras', { tipo: $('#r-tipo').value, item: $('#r-item').value, moeda: $('#r-moeda').value, valor: $('#r-valor').value });
      $('#r-valor').value = '';
      carregarSinais();
    } catch (err) { alert(err.message); }
  });
  $('#btn-testar').addEventListener('click', async () => {
    $('#teste-res').textContent = 'enviando…';
    await destravarAudio();
    tocar('oportunidade');
    mostrarAviso({ msg: 'Teste de alerta: se você ouviu o som e está vendo este aviso, a página está avisando.', ms: Date.now() });
    const r = await postar('/api/alertas/testar', {});
    $('#teste-res').textContent = r.canais.length ? `enviado por: ${r.canais.join(', ')}${r.erros.length ? ' · falhas: ' + r.erros.join('; ') : ''}`
      : (r.erros.length ? 'falhou: ' + r.erros.join('; ') : 'nenhum canal configurado');
  });
}

// ------------------------------------------------------------------ aviso sonoro na página
// Som 8-bit gerado na hora (onda quadrada), sem arquivo. O navegador só libera áudio depois de um
// clique na página, por isso o botão "♪" pisca até o primeiro clique.
const som = { ligado: true, ctx: null };
try { som.ligado = localStorage.getItem('som') !== '0'; } catch { /* sem storage: fica ligado */ }
let ultimoAlerta = -1, naoVistos = 0;
const TITULO = document.title;

const audioPronto = () => !!som.ctx && som.ctx.state === 'running';
async function destravarAudio() {
  try {
    som.ctx = som.ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (som.ctx.state !== 'running') await som.ctx.resume();
  } catch { /* sem áudio neste navegador */ }
  pintarSom();
}
function pintarSom() {
  const b = $('#som');
  b.classList.toggle('ligado', som.ligado && audioPronto());
  b.classList.toggle('bloqueado', som.ligado && !audioPronto());
  $('#som-txt').textContent = !som.ligado ? 'som desligado' : audioPronto() ? 'som ligado' : 'clique para ativar o som';
}
function tocar(tipo = 'alerta') {
  if (!som.ligado || !audioPronto()) return;
  // Oportunidade: arpejo subindo (moeda); outros alertas: dois toques.
  const notas = tipo === 'oportunidade' ? [659, 784, 1047, 1319] : [880, 659, 880, 659];
  const t0 = som.ctx.currentTime + 0.02;
  notas.forEach((f, i) => {
    const o = som.ctx.createOscillator(), g = som.ctx.createGain();
    o.type = 'square';
    o.frequency.value = f;
    const ti = t0 + i * 0.11;
    g.gain.setValueAtTime(0.0001, ti);
    g.gain.exponentialRampToValueAtTime(0.07, ti + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, ti + 0.1);
    o.connect(g).connect(som.ctx.destination);
    o.start(ti);
    o.stop(ti + 0.12);
  });
}
function mostrarAviso(a) {
  const el = document.createElement('div');
  el.className = 'janela aviso-alerta';
  el.innerHTML = `<div class="janela-titulo">Alerta</div><div class="janela-corpo">${esc(a.msg)}
    <div class="quando">${fDiaHora.format(a.ms)}${a.item ? ' · clique para abrir o item' : ' · clique para fechar'}</div></div>`;
  el.addEventListener('click', () => { el.remove(); if (a.item) irParaItem(a.item); });
  $('#avisos').prepend(el);
  setTimeout(() => el.remove(), 90_000);
  while ($('#avisos').children.length > 4) $('#avisos').lastChild.remove();
}
const atualizarTitulo = () => { document.title = naoVistos ? `(${naoVistos}) ${TITULO}` : TITULO; };

async function checarAlertasNovos() {
  try {
    const d = await api('/api/alertas/novos', { desde: ultimoAlerta });  // `ultimoAlerta` = horário (ms) do último visto
    if (ultimoAlerta >= 0 && d.novos.length) {
      d.novos.forEach(mostrarAviso);
      tocar(d.novos.some((a) => a.msg.startsWith('💰')) ? 'oportunidade' : 'alerta');
      if (document.hidden) { naoVistos += d.novos.length; atualizarTitulo(); }
      if (estado.aba === 'sinais') carregarSinais();
    }
    ultimoAlerta = d.ultimo;  // na primeira vez só marca onde está: alertas antigos não tocam
  } catch { /* painel sem banco: tenta de novo na próxima */ }
}

function ligarSom() {
  pintarSom();
  $('#som').addEventListener('click', async () => {
    if (som.ligado && audioPronto()) {
      som.ligado = false;
    } else {
      som.ligado = true;
      await destravarAudio();
      tocar('oportunidade');
    }
    try { localStorage.setItem('som', som.ligado ? '1' : '0'); } catch { /* ok */ }
    pintarSom();
  });
  // Qualquer primeiro clique na página já libera o áudio.
  // (O clique no próprio botão fica com ele, senão destravaria e desligaria no mesmo clique.)
  document.addEventListener('pointerdown', (e) => {
    if (!audioPronto() && !e.target.closest('#som')) destravarAudio();
  }, { capture: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { naoVistos = 0; atualizarTitulo(); } });
  checarAlertasNovos();
  setInterval(checarAlertasNovos, 30_000);
}

// ------------------------------------------------------------------ PvP (Tracker do jogo)
const NOME_FAIXA = { todas: 'todos os ranks', baixo: 'low elo', alto: 'high elo', bronze: 'Bronze', prata: 'Prata', ouro: 'Ouro',
  platina: 'Platina', diamante: 'Diamante', mestre: 'Mestre+' };
const NOME_TIER = { bronze: 'Bronze', prata: 'Prata', ouro: 'Ouro', platina: 'Platina', diamante: 'Diamante', mestre: 'Mestre',
  graomestre: 'Grão Mestre', challenger: 'Challenger' };
const pct = (v) => (v == null ? '—' : nf(1).format(v * 100) + '%');
const lerLocal = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const gravarLocal = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sem armazenamento: só não lembra */ } };

async function analisarPvp(e, forcar = false) {
  e?.preventDefault();
  const nick = $('#pvp-nick').value.trim();
  if (!nick) { $('#pvp-nick').reportValidity(); return; }
  gravarLocal('pvp_nick', nick);
  const botoes = document.querySelectorAll('#pvp-form button');
  botoes.forEach((b) => { b.disabled = true; });
  $('#pvp-corpo').innerHTML = `<div class="vazio">${forcar ? 'Lendo de novo o seu perfil e o meta no Tracker…' : 'Lendo o Tracker do jogo… (a primeira vez leva uns 30 s)'}</div>`;
  let d;
  try {
    d = await api('/api/pvp', { nick, faixa: $('#pvp-faixa').value, orcamento: $('#pvp-orc').value, moeda: $('#pvp-moeda').value,
      forcar: forcar ? 1 : '' });
  } catch (err) {
    $('#pvp-corpo').innerHTML = `<div class="vazio">Não deu: ${esc(err.message)}</div>`;
    return;
  } finally {
    botoes.forEach((b) => { b.disabled = false; });
  }
  estado.pvp = d;
  desenharPvp();
}

// "agora", "há 3 min", "há 2 h" a partir de um instante em ms.
function haQuanto(ms) {
  const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
  return min < 1 ? 'agora' : min < 60 ? `há ${min} min` : `há ${Math.round(min / 60)} h`;
}

function desenharPvp() {
  const d = estado.pvp;
  if (!d) return;
  const r = d.rank || {}, t = d.totais || {}, m = d.moeda;
  $('#pvp-sub').textContent = `${d.nick} · temporada ${d.temporada || '—'} · meta de ${NOME_FAIXA[d.faixa] || d.faixa}${d.lido_em ? ` · perfil lido ${haQuanto(d.lido_em)}` : ''}${d.meta_lido_em ? `, meta ${haQuanto(d.meta_lido_em)}` : ''}${d.velho ? ' · dados guardados (o Tracker não respondeu)' : ''}`;
  const tiles = `
    <div class="tiles">
      <div class="tile"><div class="rot">Rank</div><div class="val">${esc(NOME_TIER[r.tierId] || r.tierId || '—')}</div><div class="det">${r.pontos != null ? nf(0).format(r.pontos) + ' PR' : 'sem partidas ranqueadas'}${r.posicao ? ` · #${nf(0).format(r.posicao)}` : ''}</div></div>
      <div class="tile"><div class="rot">Temporada</div><div class="val">${nf(0).format(r.vitorias || 0)}V · ${nf(0).format(r.derrotas || 0)}D</div><div class="det">${pct(r.winrate)} de vitórias</div></div>
      <div class="tile"><div class="rot">Últimas partidas</div><div class="val">${d.vitorias_recentes} de ${d.partidas_recentes}</div><div class="det">vitórias</div></div>
      <div class="tile"><div class="rot">Desde sempre</div><div class="val">${pct(t.partidas ? t.vitorias / t.partidas : null)}</div><div class="det">${nf(0).format(t.partidas || 0)} partidas</div></div>
    </div>`;

  const timeHtml = `
    <div class="caixa"><h3>Seu time agora <span class="aviso">(das últimas 5 partidas)</span></h3>
      <div class="tabela-wrap" style="max-height:none"><table class="tabela">
        <tr><th>Pokémon</th><th class="num">Nível</th><th class="num">Sua taxa</th><th class="num">Partidas</th><th class="num" title="Taxa de vitória da espécie no meta, puxada para 50% quando há poucas partidas">Meta</th></tr>
        ${d.time.map((p) => `<tr><td style="white-space:normal">${esc(p.nome)} ${p.shiny ? '<span class="tag shiny">shiny</span>' : ''}<br>${tagsTipo(p.tipos)}</td>
          <td class="num">${p.nivel != null ? nf(0).format(p.nivel) : '—'}</td><td class="num">${pct(p.taxa)}</td>
          <td class="num">${p.partidas != null ? nf(0).format(p.partidas) : '—'}</td><td class="num">${pct(p.meta)}</td></tr>`).join('')
          || '<tr><td colspan="5" class="vazio">Sem partidas recentes.</td></tr>'}
      </table></div></div>`;

  const ameacas = `
    <div class="caixa"><h3>Para quem você mais perde</h3>
      <div class="tabela-wrap" style="max-height:none"><table class="tabela">
        <tr><th>Adversário</th><th class="num" title="Derrotas contra ele na temporada">Derrotas</th><th class="num">Sua taxa</th><th class="num" title="Derrotas recentes em que ele estava no time do outro">Recentes</th><th>Do seu time, sofre</th><th>Resiste</th></tr>
        ${d.ameacas.map((a) => `<tr><td style="white-space:normal">${esc(a.nome)}<br>${tagsTipo(a.tipos)}</td>
          <td class="num">${nf(0).format(a.derrotas)}${a.partidas ? ` <span class="tag">${nf(0).format(a.partidas)}</span>` : ''}</td>
          <td class="num">${pct(a.taxa)}</td><td class="num">${a.derrotas_recentes || '—'}</td>
          <td style="white-space:normal">${a.sofrem.length ? esc(a.sofrem.join(', ')) : '<span class="aviso">ninguém</span>'}</td>
          <td style="white-space:normal">${a.resistem.length ? esc(a.resistem.join(', ')) : '<span class="aviso">ninguém</span>'}</td></tr>`).join('')
          || '<tr><td colspan="6" class="vazio">Ainda sem derrotas suficientes para apontar um padrão.</td></tr>'}
      </table></div>
      <p class="aviso">Sofre / resiste: pelos golpes do mesmo tipo do adversário (tabela de tipos do jogo).</p></div>`;

  const tiposHtml = `
    <div class="caixa"><h3>Tipos que te castigam</h3>
      <p>${d.tipos_castigam.map((x) => `<span class="tipo-tag">${esc(x.nome)}</span> ${x.parte}%`).join(' &nbsp; ') || '—'}</p>
      <h3 style="margin-top:10px">Buracos do time</h3>
      <p>${d.buracos.filter((b) => b.fracos >= 2).map((b) => `<span class="tipo-tag">${esc(b.nome)}</span> ${b.fracos} sofrem, ${b.resistem} resistem`).join('<br>')
        || 'Nenhum tipo pega 2 ou mais do seu time.'}</p></div>`;

  const soLoja = $('#pvp-soloja')?.checked ?? !!d.orcamento;
  const sugs = d.sugestoes.filter((s) => !soLoja || !d.orcamento || s.mais_forte);
  const anuncio = (a) => (a ? `${htmlPreco(a.preco, m)} <span class="aviso">Nv ${nf(0).format(a.nivel)} · P${a.potencia ?? '?'} · ${nf(0).format(a.poder || 0)} de poder${a.ivs_nota ? ' · ' + htmlIvsChave(a.ivs_nota) : ''}${a.shiny ? ' · shiny' : ''}</span>` : '');
  const sugestoes = `
    <div class="caixa"><h3>Quem comprar para o seu time</h3>
      ${d.orcamento ? `<label class="check"><input type="checkbox" id="pvp-soloja" ${soLoja ? 'checked' : ''}> só o que tem anúncio até ${fmtNum(d.orcamento, m)} ${m === 'gems' ? 'gemas' : 'coins'}</label>` : '<p class="aviso">Ponha um orçamento para ver os anúncios da loja de cada sugestão.</p>'}
      <div class="tabela-wrap" style="max-height:none"><table class="tabela">
        <tr><th>#</th><th>Pokémon</th><th>Por quê</th><th class="num">Meta</th>${d.orcamento ? '<th title="Pelo ⚔ (40%) e pela nota dos IVs (60%): o IV do ataque da espécie e o de SPD pesam mais">Na loja: o melhor</th><th>O mais barato</th>' : ''}</tr>
        ${sugs.map((s, i) => {
          const porque = [];
          if (s.respostas.length) porque.push('ganha de ' + s.respostas.map((v) => `${esc(v.nome)} (${pct(v.taxa)} em ${nf(0).format(v.partidas)})`).join(', '));
          if (s.resiste_a.length) porque.push('resiste a ' + esc(s.resiste_a.join(', ')));
          if (s.tampa.length) porque.push('tapa o buraco de ' + esc(s.tampa.join(', ')));
          if (s.sofre_de.length) porque.push('<span class="desce">cuidado: sofre de ' + esc(s.sofre_de.join(', ')) + '</span>');
          const fora = d.orcamento && !s.mais_forte
            ? `<td colspan="2" class="aviso" style="white-space:normal">${s.anuncios_fora ? `nada até o orçamento (${nf(0).format(s.anuncios_fora)} anúncios, a partir de ${fmtNum(s.mais_barato_fora, m)})` : 'sem anúncio na loja'}</td>` : '';
          return `<tr><td>${i + 1}</td><td style="white-space:normal">${esc(s.nome)}<br>${tagsTipo(s.tipos)}</td>
            <td style="white-space:normal;min-width:260px">${porque.join('; ') || 'forte no meta do rank'}</td>
            <td class="num">${s.meta_taxa != null ? `${pct(s.meta_taxa)} <span class="tag">${nf(0).format(s.meta_partidas)}</span>` : '<span class="aviso">pouco usado</span>'}</td>
            ${d.orcamento ? (fora || `<td style="white-space:normal">${anuncio(s.mais_forte)}</td><td style="white-space:normal">${s.mais_barato && s.mais_barato.id !== s.mais_forte.id ? anuncio(s.mais_barato) : '<span class="aviso">o mesmo</span>'}${s.anuncios > 1 ? ` <span class="tag">${s.anuncios} anúncios</span>` : ''}</td>`) : ''}</tr>`;
        }).join('') || `<tr><td colspan="6" class="vazio">${d.orcamento ? 'Nenhuma sugestão tem anúncio até esse orçamento. Desmarque o filtro para ver todas.' : 'Sem sugestões.'}</td></tr>`}
      </table></div>
      <p class="aviso">A ordem soma três coisas: quanto a espécie ganha das suas ameaças no PvP inteiro (com pelo menos 20 confrontos), a taxa dela no meta do rank e o encaixe de tipos. A loja é lida a cada 3 h; confira o anúncio no jogo antes de comprar.</p></div>`;

  const mt = d.meta || {};
  const linhaMeta = (x) => `<tr><td style="white-space:normal">${esc(x.nome)}<br>${tagsTipo(x.tipos)}</td><td class="num">${nf(0).format(x.partidas)}</td><td class="num">${pct(x.taxa)}</td></tr>`;
  const meta = `
    <div class="duas-col">
      <div class="caixa"><h3>Meta: mais usados (${esc(NOME_FAIXA[mt.faixa] || mt.faixa || '')})</h3>
        <table class="tabela"><tr><th>Pokémon</th><th class="num">Partidas</th><th class="num">Vitórias</th></tr>${(mt.mais_usados || []).map(linhaMeta).join('')}</table></div>
      <div class="caixa"><h3>Meta: melhor taxa (500+ partidas)</h3>
        <table class="tabela"><tr><th>Pokémon</th><th class="num">Partidas</th><th class="num">Vitórias</th></tr>${(mt.melhor_taxa || []).map(linhaMeta).join('')}</table></div>
    </div>
    <div class="caixa" style="margin-top:10px"><h3>Times do topo do ranking</h3>
      ${(mt.repetidos_topo || []).length ? `<p>Mais repetidos: ${mt.repetidos_topo.map(([n, c]) => `${esc(n)} <span class="tag">${c}</span>`).join(' ')}</p>` : ''}
      <div class="tabela-wrap" style="max-height:none"><table class="tabela">
        <tr><th>#</th><th>Treinador</th><th class="num">PR</th><th class="num">Vitórias</th><th>Time (últimas 5 partidas)</th></tr>
        ${(mt.times_topo || []).map((j) => `<tr><td>${j.posicao}</td><td>${esc(j.nick)}</td><td class="num">${nf(0).format(j.pontos)}</td><td class="num">${pct(j.taxa)}</td>
          <td style="white-space:normal">${esc(j.time.map((x) => x.nome).join(', '))}</td></tr>`).join('') || '<tr><td colspan="5" class="vazio">Sem dados do topo agora.</td></tr>'}
      </table></div></div>`;

  $('#pvp-corpo').innerHTML = tiles + `<div class="duas-col">${timeHtml}${tiposHtml}</div>` + `<div style="margin-top:10px">${ameacas}</div>`
    + `<div style="margin-top:10px">${sugestoes}</div>` + `<div style="margin-top:10px">${meta}</div>`;
}

function ligarPvp() {
  $('#pvp-nick').value = lerLocal('pvp_nick');
  $('#pvp-form').addEventListener('submit', analisarPvp);
  $('#pvp-forcar').addEventListener('click', () => analisarPvp(null, true));
  $('#pvp-corpo').addEventListener('change', (e) => { if (e.target.id === 'pvp-soloja') desenharPvp(); });
  ligarPlanejar();
}

// ------------------------------------------------------------------ PvP: planejar time (simulador)
const plj = { timer: null, timerAc: null, d: null };
const fmtPos = (p) => (p >= 99999 ? 'além do último da amostra' : `#${nf(0).format(p)}`);
const fmtXp = (v) => (v == null ? '—' : `${nf(1).format(v / 1e6)} mi/h`);
const venceEm = (ms) => {
  if (!ms) return '';
  const h = (ms - Date.now()) / 3600e3;
  return h <= 0 ? '<span class="var desce">vencido</span>' : h < 24 ? `vence em ${nf(0).format(h)} h` : `vence em ${nf(0).format(h / 24)} d`;
};

function pljPokemon(x) {
  const a = x.anuncio;
  const tags = [x.shiny ? '<span class="tag shiny">shiny</span>' : '', x.z ? `<span class="tag" title="Z-Move do anúncio: golpe extra de poder 1800">Z ${esc(TIPOS_PK[x.z] || x.z)}</span>` : '',
    x.passiva ? `<span class="tag" title="Passiva da espécie no PvP">${esc(x.passiva)}</span>` : '',
    x.chuva ? '<span class="tag" title="Ganha com a Rain Dance de um aliado (+20% de dano, −10% de recarga)">chuva</span>' : ''].join(' ');
  let det = `<span class="aviso">Nv arena ${nf(0).format(x.nivel_arena)}`;
  if (a) {
    det += ` · Nv ${nf(0).format(a.nivel)} · anúncio #${a.id} · ${nf(0).format(a.preco)} gemas`;
    det += a.justo ? ` (justo ~${nf(0).format(a.justo)}${a.caro ? ', <span class="var desce">caro</span>' : ''})` : ' (sem preço justo)';
    det += a.expira_ms ? ` · ${venceEm(a.expira_ms)}` : '';
  } else det += x.origem === 'seu' ? ' · seu' : '';
  det += '</span>';
  return `<div class="plj-pk${x.novo ? ' plj-novo' : ''}">${x.novo ? '<b>entra:</b> ' : ''}${esc(x.nome)} ${tags}<br>${det}</div>`;
}

// a faixa de 80% da previsão (reamostrando a amostra) e quantos times dela há perto
function pljMargem(o) {
  const m = o && o.margem && o.margem.length === 2 ? ` <span class="aviso">(80%: #${nf(0).format(o.margem[0])} a #${nf(0).format(o.margem[1])})</span>` : '';
  return m;
}
function pljPerto(o) {
  const p = o && o.perto;
  if (!p) return '';
  const txt = `${p.abaixo} times da amostra logo acima no ranking e ${p.acima} logo abaixo (÷1,3 a ×1,3)`;
  return p.baixa ? `<span class="var desce">Poucos times perto dessa posição (${txt}): a previsão é menos firme.</span>` : txt;
}
function pljIdade(ms) {
  if (!ms) return '';
  const h = (Date.now() - ms) / 3600000;
  return h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} dias`;
}
function pljAvisoAmostra(ms) {
  const velha = ms && Date.now() - ms > 86400000;
  $('#plj-renovar-rot').classList.toggle('plj-alerta', !!velha);
  if (velha && !plj.renovarTocado) $('#plj-renovar').checked = true;
  return velha ? `<p class="plj-velha"><b>A amostra de times do ranking tem ${pljIdade(ms)}</b> (de ${new Date(ms).toLocaleString('pt-BR')}). O ranking fica mais forte ao longo da semana e uma amostra velha deixa a previsão otimista (em 30/12 uma de 2 dias e meio errou ~700 posições). Marque <b>baixar os times de hoje</b> e clique em Recalcular.</p>` : '';
}

function pljOpcao(o, hoje, titulo) {
  const ganho = hoje && o.empata < hoje.empata ? ` <span class="var sobe">(hoje ${fmtPos(hoje.empata)})</span>` : '';
  return `<div class="caixa plj-op"><h3>${titulo}</h3>
    <div class="tiles">
      <div class="tile"><div class="rot">Empata perto do</div><div class="val">${fmtPos(o.empata)}</div><div class="det">${o.margem && o.margem.length === 2 ? `80%: #${nf(0).format(o.margem[0])} a #${nf(0).format(o.margem[1])}` : ''}${ganho || ' rank equivalente'}</div></div>
      <div class="tile"><div class="rot">Gasto</div><div class="val">${nf(0).format(o.gasto)}</div><div class="det">sobram ${nf(0).format(o.sobra)} gemas</div></div>
      <div class="tile"><div class="rot">Sai do time</div><div class="val" style="font-size:15px">${esc(o.saem.join(', ') || '—')}</div><div class="det">taxa na amostra ${pct(o.taxa)}</div></div>
    </div>
    <div class="plj-time">${o.time.map(pljPokemon).join('')}</div>
    ${o.perto ? `<p class="aviso">${pljPerto(o)}</p>` : ''}
    ${o.anuncios.length ? '<p class="aviso">Antes de comprar, confira no jogo se o anúncio tem o selo ▼ (passou pelo leilão de banidos: bate 10% menos para sempre). O banco não guarda isso.</p>' : ''}</div>`;
}

function desenharPlanejar() {
  const d = plj.d;
  if (!d) return;
  const h = d.hoje;
  const am = d.amostra;
  $('#plj-sub').textContent = `${d.nick} · ${nf(0).format(d.orcamento)} gemas · ${new Date(d.ms).toLocaleString('pt-BR')} · ${d.segundos} s`;
  let html = pljAvisoAmostra(plj.amostraMs || am.ms);
  html += `<p class="aviso">Referência: <b>${am.times} times reais do ranking</b> (#${nf(0).format(am.de)} a #${nf(0).format(am.ate)}), montada em ${new Date(am.ms).toLocaleString('pt-BR')} (há ${pljIdade(am.ms)})${am.rivais_seus ? `, com ${am.rivais_seus} rivais das suas partidas` : ''}${am.reforco ? ` e ${am.reforco} times a mais perto da previsão` : ''}. A posição prevista é a de hoje: o ranking fica mais forte durante a semana, e 50% de vitórias só mantém a posição jogando sem parar.${am.nova === false ? ' <span class="var desce">Amostra do formato antigo (posição do rival aproximada): marque "baixar os times de hoje".</span>' : ''}</p>`;
  const saiu = d.sairam_agora || [];
  if (saiu.length) html += `<p class="aviso"><span class="var desce">Saíram da loja desde esta recomendação:</span> ${saiu.map((x) => `${esc(x.nome)} #${x.id}`).join(', ')}. Clique em <b>Recalcular</b> para refazer com a loja de agora.</p>`;
  if ((d.sairam || []).length) html += `<p class="aviso">Desde a recomendação anterior saíram: ${d.sairam.map((x) => `${esc(x.nome)} #${x.id}`).join(', ')}.</p>`;
  const re = d.real;
  html += `<div class="caixa"><h3>Hoje: empata perto do ${fmtPos(h.empata)}${pljMargem(h)} <span class="aviso">(taxa ${pct(h.taxa)} na amostra; posição real ${d.rank.posicao ? '#' + nf(0).format(d.rank.posicao) : '—'})</span></h3>
    ${re ? `<p><b>Pelo resultado real</b> (${re.partidas} lutas deste time, ${re.vitorias} vitórias, contra a posição de hoje de cada rival): empata perto do <b>${fmtPos(re.empata)}</b>${pljMargem(re)}. <span class="aviso">Previsão do simulador: ${fmtPos(h.empata)}.</span></p>` : '<p class="aviso">Pelo resultado real: ainda poucas lutas deste time guardadas (precisa de 15).</p>'}
    ${h.perto ? `<p class="aviso">${pljPerto(h)}</p>` : ''}
    <div class="plj-time">${h.time.map(pljPokemon).join('')}</div>
    <p class="aviso">${d.exatos.length} dos seus com stats exatos (achei o anúncio que você comprou); os outros medidos pelas suas partidas.${d.time_manual ? ' Time escolhido à mão.' : ''}</p></div>`;
  if (d.melhor) html += pljOpcao(d.melhor, h, `Melhor para ${nf(0).format(d.orcamento)} gemas`);
  else html += '<div class="caixa"><h3>Nenhuma troca até esse orçamento melhora o seu time no simulador.</h3></div>';
  const linhas = (lista) => lista.map((o) => `<tr><td class="num">${fmtPos(o.empata)}</td><td class="num">${nf(0).format(o.gasto)}</td>
    <td style="white-space:normal">${o.time.filter((x) => x.novo).map((x) => `${esc(x.nome)}${x.shiny ? '*' : ''}${x.z ? ' Z' : ''}${x.anuncio ? ` <span class="aviso">#${x.anuncio.id} · ${nf(0).format(x.anuncio.preco)}${x.anuncio.justo ? ` (justo ~${nf(0).format(x.anuncio.justo)})` : ''}${x.anuncio.caro ? ' <span class="var desce">caro</span>' : ''} · ${venceEm(x.anuncio.expira_ms)}</span>` : ' <span class="aviso">(seu)</span>'}`).join('<br>')}</td>
    <td style="white-space:normal">${esc(o.saem.join(', '))}</td></tr>`).join('');
  const tab = (titulo, lista) => (lista.length ? `<div class="caixa"><h3>${titulo}</h3><div class="tabela-wrap" style="max-height:none"><table class="tabela">
    <tr><th class="num">Empata perto do</th><th class="num">Gasto</th><th>Entra</th><th>Sai</th></tr>${linhas(lista)}</table></div></div>` : '');
  html += `<div class="duas-col">${tab('Melhor compra única', d.unicas)}${tab('Combinações', d.combos)}</div>`;
  // sobra e hunt
  let sob = '';
  if (d.sobra) {
    const a = d.sobra.entra.anuncio;
    sob += `<p>Próxima troca com a sobra: <b>${esc(d.sobra.entra.nome)}</b> no lugar de ${esc(d.sobra.sai)} por ${nf(0).format(d.sobra.preco)} gemas → empata perto do ${fmtPos(d.sobra.empata)}${pljMargem(d.sobra)}.`;
    if (a && a.caro) sob += ` <span class="var desce">Está bem acima do preço justo (~${nf(0).format(a.justo)}): melhor guardar as gemas.</span>`;
    else if (a && a.justo) sob += ` Preço justo ~${nf(0).format(a.justo)}.`;
    sob += a ? ` <span class="aviso">#${a.id} · ${venceEm(a.expira_ms)}</span></p>` : '</p>';
  } else if (d.melhor && d.melhor.sobra > 0) sob += '<p>Nada que caiba na sobra melhora mais o time: guarde as gemas.</p>';
  const hu = d.hunt;
  if (hu && hu.anuncio) {
    sob += `<p>Para a <b>hunt</b> (só luta até o Nv ${nf(0).format(hu.teto)}, treinador + 5): ${esc(hu.anuncio.nome)}${hu.anuncio.shiny ? '*' : ''} Nv ${nf(0).format(hu.anuncio.nivel)} por ${nf(0).format(hu.anuncio.preco)} gemas, ${fmtXp(hu.anuncio.xp_h)}${hu.meu ? ` contra ${fmtXp(hu.meu.xp_h)} do seu melhor (${esc(hu.meu.nome)})${hu.anuncio.ganho ? `, ${nf(2).format(hu.anuncio.ganho)}×` : ''}` : ''}. <span class="aviso">#${hu.anuncio.id} · ${venceEm(hu.anuncio.expira_ms)}</span></p>`;
  }
  if (sob) html += `<div class="caixa"><h3>O que fazer com a sobra</h3>${sob}</div>`;
  // seus pokémon
  const meus = [...h.time.map((x) => ({ ...x, noTime: true })), ...d.reserva, ...d.fora.map((x) => ({ ...x, fora: true }))];
  html += `<div class="caixa"><h3>Seus Pokémon <span class="aviso">(a reserva entra na busca de graça)</span></h3>
    <div class="tabela-wrap" style="max-height:none"><table class="tabela"><tr><th>Usar</th><th>Pokémon</th><th>Onde</th><th></th></tr>
    ${meus.map((x) => `<tr><td><input type="checkbox" class="plj-esc" value="${esc(x.chave)}" ${x.noTime ? 'checked' : ''} ${x.fora ? 'disabled' : ''}></td>
      <td>${esc(x.nome)}${x.shiny ? ' <span class="tag shiny">shiny</span>' : ''}</td><td>${x.noTime ? 'time' : x.fora ? 'vendido' : 'reserva'}</td>
      <td>${x.noTime ? '' : `<button type="button" class="chip" data-plj-acao="${x.fora ? 'volta' : 'fora'}" data-chave="${esc(x.chave)}">${x.fora ? 'Ainda tenho' : 'Vendi'}</button>`}</td></tr>`).join('')}
    </table></div>
    <div class="pk-form" style="margin-top:6px"><button type="button" class="chip" id="plj-usar5">Usar os 5 marcados como time</button>
      <button type="button" class="chip" id="plj-auto">Usar o da última partida</button>
      <label>Tenho também o anúncio # <input id="plj-add" class="campo" type="number" min="1" style="width:110px"></label><button type="button" class="chip" id="plj-add-ir">Acrescentar</button></div>
    ${d.avisos.length ? `<p class="aviso">${d.avisos.map(esc).join('; ')}</p>` : ''}
    <p class="aviso">Mudou algo aqui? Clique em <b>Recalcular</b>.</p></div>`;
  $('#plj-corpo').innerHTML = html;
  $('#plj-ir').textContent = 'Recalcular';
}

function pljProgresso(t, alvo) {
  if (!t || t.estado !== 'rodando') { $(alvo).innerHTML = t && t.estado === 'erro' ? `<p class="aviso"><span class="var desce">Não deu:</span> ${esc(t.erro)}</p>` : ''; return; }
  const p = t.total ? Math.round(100 * t.feito / t.total) : null;
  const seg = Math.round((Date.now() - t.inicio_ms) / 1000);
  $(alvo).innerHTML = `<p class="aviso">⏳ ${esc(t.etapa)}${p != null ? ` · ${p}%` : ''} · ${seg} s</p>`;
}

async function carregarPlanejar(iniciar = false) {
  const nick = $('#pvp-nick').value.trim();
  if (!nick) { $('#pvp-nick').reportValidity(); return; }
  gravarLocal('pvp_nick', nick);
  clearTimeout(plj.timer);
  let d;
  try {
    const p = { nick };
    if (iniciar) Object.assign(p, { iniciar: 1, orcamento: $('#plj-orc').value, trocas: $('#plj-trocas').value, renovar: $('#plj-renovar').checked ? 1 : 0 });
    d = await api('/api/pvp/planejar', p);
  } catch (err) { $('#plj-prog').innerHTML = `<p class="aviso">Não deu: ${esc(err.message)}</p>`; return; }
  if (iniciar) { $('#plj-renovar').checked = false; plj.renovarTocado = false; }
  plj.amostraMs = d.amostra_ms;
  if (!d.ultimo && !plj.d) $('#plj-corpo').innerHTML = pljAvisoAmostra(d.amostra_ms);
  pljProgresso(d.trabalho, '#plj-prog');
  if (d.ultimo && (!plj.d || d.ultimo.ms !== plj.d.ms || iniciar === false)) {
    plj.d = d.ultimo;
    if (!$('#plj-orc').value) $('#plj-orc').value = d.ultimo.orcamento;
    desenharPlanejar();
  }
  if (d.trabalho.estado === 'rodando') plj.timer = setTimeout(() => carregarPlanejar(false), 1500);
}

function desenharAcomp(r) {
  if (!r || !r.marco) return;
  const m = r.marco, a = r.agora || {}, ds = r.desde;
  let h = `<p>Desde ${new Date(m.ms).toLocaleString('pt-BR')} (${esc(r.time_novo.map((x) => x.nome + (x.shiny ? '*' : '')).join(', '))}):`;
  if (ds) h += ` <b>${ds.vitorias}V · ${ds.derrotas}D</b> (${pct(ds.vitorias / Math.max(1, ds.vitorias + ds.derrotas))}), PR ${ds.pontos >= 0 ? '+' : ''}${nf(0).format(ds.pontos)}, posição #${nf(0).format(m.posicao)} → #${nf(0).format(a.posicao)} <span class="var ${ds.posicao >= 0 ? 'sobe' : 'desce'}">(${ds.posicao >= 0 ? 'subiu' : 'caiu'} ${nf(0).format(Math.abs(ds.posicao))})</span>`;
  h += '.</p>';
  const c = r.comparativo;
  if (c) {
    h += `<p>Nas ${c.partidas} partidas do time novo guardadas, ele venceu <b>${c.venceu}</b>${c.novo_simulado != null ? ` (o simulador previa ${nf(1).format(c.novo_simulado)})` : ''}. O <b>time antigo</b>, contra esses mesmos rivais, venceria <b>${nf(1).format(c.antigo_venceria)}</b> <span class="aviso">(calibrado pelas ${c.calibracao.partidas} partidas reais dele: ${c.calibracao.reais} vitórias reais contra ${nf(1).format(c.calibracao.simuladas)} simuladas; sem calibrar, ${nf(1).format(c.antigo_cru)})</span>.</p>`;
    if (c.rivais_mais_fortes) h += `<p class="aviso"><span class="var desce">Os rivais ficaram mais fortes:</span> vida média dos times rivais ${nf(0).format(c.vida_rivais.antigo)} → ${nf(0).format(c.vida_rivais.novo)}, nível de arena ${c.nivel_rivais.antigo} → ${c.nivel_rivais.novo}. Parte da diferença é isso, não o time.</p>`;
  } else if (r.aviso) h += `<p class="aviso">${esc(r.aviso)}</p>`;
  if ((r.serie || []).length > 1) {
    h += `<div class="tabela-wrap" style="max-height:220px"><table class="tabela"><tr><th>Quando</th><th class="num">Posição</th><th class="num">PR</th><th class="num">V · D</th></tr>
      ${r.serie.slice().reverse().map((s) => `<tr><td>${new Date(s.ms).toLocaleString('pt-BR')}</td><td class="num">#${nf(0).format(s.posicao)}</td><td class="num">${nf(0).format(s.pontos)}</td><td class="num">${s.vitorias - m.vitorias} · ${s.derrotas - m.derrotas}</td></tr>`).join('')}</table></div>`;
  }
  $('#plj-acomp-corpo').innerHTML = h;
}

async function carregarAcomp(iniciar = false) {
  const nick = $('#pvp-nick').value.trim();
  if (!nick) return;
  clearTimeout(plj.timerAc);
  let d;
  try { d = await api('/api/pvp/acompanhar', { nick, iniciar: iniciar ? 1 : '' }); } catch (err) { $('#plj-acomp-corpo').innerHTML = `<p class="aviso">Não deu: ${esc(err.message)}</p>`; return; }
  if (d.resultado) desenharAcomp(d.resultado);
  const t = d.trabalho;
  if (t.estado === 'rodando') {
    if (!d.resultado) pljProgresso(t, '#plj-acomp-corpo');
    plj.timerAc = setTimeout(() => carregarAcomp(false), 2000);
  } else if (t.estado === 'erro') $('#plj-acomp-corpo').insertAdjacentHTML('beforeend', `<p class="aviso">Não deu: ${esc(t.erro)}</p>`);
  else if (!d.resultado && d.tem_marco && !iniciar && t.estado === 'parado') carregarAcomp(true);
}

function ligarPlanejar() {
  $('#plj-form').addEventListener('submit', (e) => { e.preventDefault(); carregarPlanejar(true); });
  $('#plj-renovar').addEventListener('change', () => { plj.renovarTocado = true; });
  $('#plj-atualizar').addEventListener('click', () => carregarAcomp(true));
  $('#plj-marcar').addEventListener('click', async () => {
    const nick = $('#pvp-nick').value.trim();
    if (!nick) { $('#pvp-nick').reportValidity(); return; }
    try { await postar('/api/pvp/planejar/marcar', { nick }); } catch (err) { $('#plj-acomp-corpo').innerHTML = `<p class="aviso">Não deu: ${esc(err.message)}</p>`; return; }
    $('#plj-acomp-corpo').innerHTML = '<p class="aviso">⏳ Guardando o ponto de partida…</p>';
    carregarAcomp(false);
  });
  $('#plj-corpo').addEventListener('click', async (e) => {
    const nick = $('#pvp-nick').value.trim();
    const b = e.target.closest('button');
    if (!b || !nick) return;
    let corpo = null;
    if (b.dataset.pljAcao) corpo = { nick, acao: b.dataset.pljAcao, chave: b.dataset.chave };
    else if (b.id === 'plj-usar5') corpo = { nick, acao: 'time', chaves: $$('.plj-esc:checked').map((x) => x.value) };
    else if (b.id === 'plj-auto') corpo = { nick, acao: 'auto' };
    else if (b.id === 'plj-add-ir') corpo = { nick, acao: 'add', anuncio: $('#plj-add').value };
    if (!corpo) return;
    try { await postar('/api/pvp/planejar/meus', corpo); b.textContent = 'feito ✓'; } catch (err) { alert(err.message); }
  });
}

// ------------------------------------------------------------------ pokémon (Fase 4)
const TIPOS_PK = { NORMAL: 'Normal', FIRE: 'Fogo', WATER: 'Água', GRASS: 'Planta', ELECTRIC: 'Elétrico', ICE: 'Gelo',
  FIGHTING: 'Lutador', POISON: 'Veneno', GROUND: 'Terra', FLYING: 'Voador', PSYCHIC: 'Psíquico', BUG: 'Inseto',
  ROCK: 'Pedra', GHOST: 'Fantasma', DRAGON: 'Dragão', DARK: 'Sombrio', STEEL: 'Aço', FAIRY: 'Fada' };
// 1.234.567 → "1,2 mi": o XP/h vai de milhares a bilhões.
const curto = (v) => (v >= 1e9 ? `${nf(2).format(v / 1e9)} bi` : v >= 1e6 ? `${nf(1).format(v / 1e6)} mi` : v >= 1e3 ? `${nf(0).format(v / 1e3)} mil` : nf(0).format(v));
const OBJETIVOS_PK = {
  equilibrado: 'equilibrado: bom de caça e com preço justo',
  xp: 'mais XP por hora caçando (simula a melhor hunt)',
  caca: 'melhor para caçar e upar (dano com o ataque da espécie e o SPD)',
  forte: 'o maior ⚔ do jogo (soma dos 6 atributos)',
  barganha: 'o maior desconto vs preço justo',
  custo: 'mais dano de caça por gema/coin',
  nota: 'a maior nota',
  pvp: 'melhor para PvP (meta do rank + contra quem você perde + IVs de ataque e SPD)',
  ponte: 'transferir gemas entre contas: o melhor Pokémon no piso de preço',
};
// O texto de baixo do formulário muda com o objetivo: a ponte pede o passo a passo.
const EXPLICA_PK = {
  ponte: '<b>Ponte de gemas:</b> 1) a conta que vai receber compra aqui um Pokémon de piso (em coins, o padrão); '
    + '2) anuncia esse Pokémon em gemas pelo valor a transferir (ex.: 310); 3) a outra conta compra logo em seguida (ninguém mais paga isso num Pokémon de piso); '
    + '4) a que anunciou recebe o valor menos a comissão. O Pokémon fica na conta que mandou as gemas e vai para o PvP dela, '
    + 'por isso a lista vem do mais decente para PvP (meta do rank, + ⚔; com o nick da aba PvP, também contra quem você perde).',
};
let explicaPadraoPk = '';

function trocarObjetivoPk() {
  const ponte = $('#pkb-obj').value === 'ponte';
  $('#pkb-transf-rot').classList.toggle('hidden', !ponte);
  // Na ponte o teto é o piso do mercado; o orçamento vira opcional.
  $('#pkb-orc').required = !ponte;
  $('#pkb-orc').placeholder = ponte ? 'opcional' : 'ex.: 300';
  if (ponte) $('#pkb-moeda').value = 'coins';
  $('#pkb-explica').innerHTML = EXPLICA_PK[$('#pkb-obj').value] || explicaPadraoPk;
  if (!ponte) $('#pkb-ponte').classList.add('hidden');
}

function resumoPonte(p, m) {
  if (!p) return 'Nenhum anúncio nessa moeda com esses filtros: sem piso para calcular.';
  let t = `Piso agora: <b>${fmtNum(p.piso, m)}</b>. Entram os anúncios até ${fmtNum(p.teto, m)} (até ${p.folga_pct}% acima do piso, ou o orçamento se for menor).`;
  if (!p.transferir) return t + ' Preencha "quanto vou transferir" para ver a conta.';
  t += `<br>Transferindo <b>${fmtNum(p.transferir, 'gems')} gemas</b>: comissão de ${fmtNum(p.comissao, 'gems')} (${nf(1).format(p.comissao / p.transferir * 100)}%), a conta que anunciou recebe <b>${fmtNum(p.recebe, 'gems')} gemas</b>.`;
  if (p.custo_total_gemas == null) return t;
  t += ` Custo total com o 1º da lista: <b>${nf(1).format(p.custo_total_gemas)} gemas</b> (${nf(1).format(p.custo_pct)}% do valor) = comissão`
    + (p.pokemon_gemas != null ? ` + Pokémon ${nf(1).format(p.pokemon_gemas)}` : '')
    + (p.diaria_gemas != null ? ` + diária de anúncio ${nf(1).format(p.diaria_gemas)}` : '');
  t += p.coins_por_gema
    ? ` (câmbio de ${fmtNum(p.coins_por_gema, 'coins')} coins por gema).`
    : `, mais ${fmtNum(p.custo_coins_sem_cambio, 'coins')} coins (sem câmbio do mercado ainda para converter).`;
  return t;
}
estado.pksub = 'buscar';
estado.pkdias = 7;

function mostrarSubPk(sub) {
  estado.pksub = sub;
  $$('[data-pksub]').forEach((b) => b.classList.toggle('ativa', b.dataset.pksub === sub));
  $$('.pk-painel').forEach((p) => p.classList.toggle('hidden', p.id !== 'pk-' + sub));
  if (sub === 'padroes') carregarPadroesPk();
  if (sub === 'vendas') carregarPokemon();
  if (sub === 'pvp' && !estado.pvp && $('#pvp-nick').value.trim()) analisarPvp();
  if (sub === 'pvp' && !plj.carregado && $('#pvp-nick').value.trim()) { plj.carregado = true; carregarPlanejar(false); carregarAcomp(false); }
  if (sub === 'evolucao') carregarEspeciesPk();
}

const tagsTipo = (tipos) => (tipos || []).map((t) => `<span class="tipo-tag">${esc(TIPOS_PK[t] || t)}</span>`).join('');


// IVs individuais (pokemon.nota_ivs): o IV do ataque que a espécie usa e o de SPD, com os horríveis em vermelho.
const NOME_LADO_IV = { físico: 'ATQ', especial: 'SP.ATQ', misto: 'ATQ/SP.ATQ' };
function htmlIvsChave(n) {
  if (!n) return '';
  const v = (k, rot) => `<span class="${n.ruins.includes(k) ? 'margem-neg' : ''}">${rot} ${n[k]}</span>`;
  return `${v('ataque', NOME_LADO_IV[n.lado] || 'ATQ')} · ${v('speed', 'SPD')}`;
}
function tituloIvs(x) {
  const n = x.ivs_nota;
  const todos = Object.entries(x.ivs || {}).map(([k, v]) => k + ' ' + v).join(' · ');
  if (!n) return `IVs: ${todos}`;
  return `IVs: ${todos} | nota dos IVs ${nf(1).format(n.nota)}/10 (ataque ${n.lado}): pesa 40% o IV de ataque da espécie, 30% o de SPD e 10% cada HP, DEF e SP.DEF; um IV de ataque ou SPD abaixo de 11 castiga a nota${n.ruins.length ? ' (este tem ' + n.ruins.map((k) => (k === 'speed' ? 'SPD' : 'ataque')).join(' e ') + ' horrível)' : ''}`;
}
// Botão "Atualizar loja": pede uma leitura ao robô e acompanha até ela terminar; aí refaz a busca.
let tLojaPk = null, lojaPkAntes = null, buscouPk = false;
function textoLojaPk(s) {
  if (s.lendo) return `lendo a loja agora: ${nf(0).format(s.lendo.vistos || 0)} de ~${nf(0).format(s.lendo.total || 0)} anúncios…`;
  if (s.retomar_em) return `a ligação com o jogo caiu no meio da leitura: o robô continua de onde parou às ${fHora.format(s.retomar_em)}`;
  if (!s.pedido_em) return '';
  if (s.pedido_em > Date.now() + 60_000) return `leitura marcada para ${fHora.format(s.pedido_em)} (a última começou há menos de 15 min)`;
  return s.robo_ligado ? 'leitura pedida: o robô começa em até 1 min' : 'leitura pedida: o robô começa quando estiver ligado ao jogo (aba do Idle Deck)';
}
async function acompanharLojaPk(pedir = false) {
  clearTimeout(tLojaPk);
  let s;
  try {
    s = pedir ? await postar('/api/pk/loja/atualizar', {}) : await api('/api/pk/loja');
  } catch (err) {
    $('#pkb-loja').textContent = pedir ? 'não deu para pedir: ' + err.message : '';
    return;
  }
  const ocupado = !!(s.lendo || s.pedido_em || s.retomar_em);
  if (pedir || (ocupado && lojaPkAntes == null)) lojaPkAntes = s.varredura_ms || 0;
  $('#pkb-atualizar').disabled = ocupado;
  $('#pkb-loja').textContent = textoLojaPk(s);
  if (!ocupado && lojaPkAntes != null && (s.varredura_ms || 0) > lojaPkAntes) {
    lojaPkAntes = null;
    $('#pkb-loja').textContent = `loja relida às ${fHora.format(s.varredura_ms)}${s.completa ? '' : ' (leitura incompleta: os anúncios antigos ficaram)'}`;
    if (buscouPk) buscarPk();
    return;
  }
  if (!ocupado && lojaPkAntes != null) {   // estava lendo e parou sem gravar uma varredura nova
    lojaPkAntes = null;
    $('#pkb-loja').textContent = 'a leitura parou no meio (veja o status do robô); dá para pedir de novo';
    return;
  }
  if (ocupado) tLojaPk = setTimeout(acompanharLojaPk, s.lendo ? 5000 : 15000);
}

async function buscarPk(e) {
  e?.preventDefault();
  buscouPk = true;
  const moeda = $('#pkb-moeda').value;
  $('#pkb-tabela').innerHTML = '<tr><td class="vazio">procurando…</td></tr>';
  const d = await api('/api/pk/buscar', {
    orcamento: $('#pkb-orc').value, moeda, objetivo: $('#pkb-obj').value, especie: $('#pkb-esp').value.trim(),
    tipo: $('#pkb-tipo').value, pmin: $('#pkb-pmin').value, nivel: $('#pkb-nivel').value, nota: $('#pkb-nota').value,
    shiny: $('#pkb-shiny').checked ? 1 : '', treinador: $('#pkb-treinador').value,
    // Objetivo PvP: o meta do high elo e, se o nick já foi preenchido na aba PvP, as suas ameaças.
    pvp_nick: ['pvp', 'ponte'].includes($('#pkb-obj').value) ? lerLocal('pvp_nick') : '', pvp_faixa: 'alto',
    transferir: $('#pkb-obj').value === 'ponte' ? $('#pkb-transf').value : '',
  });
  if ($('#pkb-obj').value === 'ponte') gravarLocal('pk_transferir', $('#pkb-transf').value);
  gravarLocal('pk_treinador', $('#pkb-treinador').value);
  $('#pkb-sub').textContent = d.varredura_ms
    ? `loja lida às ${fDiaHora.format(d.varredura_ms)} · ${nf(0).format(d.anuncios_na_loja)} anúncios · ${nf(0).format(d.total)} cabem no orçamento`
      + (d.funil_xp ? ` · XP/h calculado nos ${d.funil_xp} que mais batem` : '')
    : 'a loja ainda não foi lida pelo robô';
  if (d.aviso_xp) $('#pkb-sub').textContent += ` · XP/h: ${d.aviso_xp}`;
  if (d.aviso_pvp) $('#pkb-sub').textContent += ` · PvP: ${d.aviso_pvp} (ordenado só pelo ⚔)`;
  const m = d.moeda;
  $('#pkb-ponte').classList.toggle('hidden', d.objetivo !== 'ponte');
  if (d.objetivo === 'ponte') $('#pkb-ponte').innerHTML = resumoPonte(d.ponte, m);
  $('#pkb-tabela').innerHTML = `
    <tr><th>#</th><th>Pokémon</th><th class="num">Nv</th><th class="num">P</th><th class="num" title="Soma dos IVs e, embaixo, o IV do ataque que a espécie usa e o de SPD (em vermelho, abaixo de 11). Passe o mouse na linha para ver todos e a nota dos IVs.">IV</th><th class="num">Qual.</th><th class="num">Nota</th>
      <th class="num" title="⚔ do jogo: a soma dos 6 atributos em escala de log (a régua do ranking)">Poder</th>
      <th class="num" title="Dano na caça: (2 × nível ÷ 5 + 2) × o ataque que a espécie usa (ATK nos golpes físicos, SP.ATK nos especiais), × a cadência do IV de SPD (1 no IV 16), ÷ 100. É o que decide quem mata mais rápido.">Caça</th>
      <th class="num" title="XP por hora na melhor hunt liberada para o seu nível de treinador, sem bônus, AoE, TM, bike ou casa. Passe o mouse no número para ver a hunt.">XP/h</th><th class="num">Preço</th><th class="num">Preço justo</th><th class="num">Desconto</th><th>Confiança</th>
      <th class="num">Lucro revendendo</th><th>Vendedor</th></tr>
    ${d.itens.map((x, i) => `<tr title="${esc(tituloIvs(x))}${x.faixa ? ` | vendas parecidas entre ${fmtNum(x.faixa[0], m)} e ${fmtNum(x.faixa[1], m)}` : ''}">
      <td>${i + 1}</td>
      <td style="white-space:normal">${esc(x.especie)} ${x.shiny ? '<span class="tag shiny">shiny</span>' : ''}${x.tm ? ' <span class="tag">TM</span>' : ''}${x.nota_pvp != null ? ` <span class="tag" title="Nota de PvP da espécie (0 a 1): meta do high elo e as suas ameaças">PvP ${nf(2).format(x.nota_pvp)}</span>` : ''}<br>${tagsTipo(x.tipos)} <button type="button" class="chip pke-btn" data-evoluir="${x.id}" title="Simular este Pokémon até a evolução final: nota, XP/h, tempo e preço">Evoluir</button></td>
      <td class="num">${nf(0).format(x.nivel ?? 0)}</td><td class="num">${x.potencia ?? '—'}</td><td class="num" style="white-space:nowrap">${x.iv ?? '—'}${x.ivs_nota ? `<br><span class="aviso">${htmlIvsChave(x.ivs_nota)}</span>` : ''}</td>
      <td class="num">${x.qualidade != null ? nf(3).format(x.qualidade) : '—'}</td><td class="num">${x.nota != null ? nf(3).format(x.nota) : '—'}</td>
      <td class="num">${nf(0).format(x.poder ?? 0)}</td>
      <td class="num" title="${x.ataque ? 'ataque ' + x.ataque : ''}">${x.caca != null ? nf(0).format(x.caca) : '—'}</td>
      <td class="num" title="${x.xp_hunt ? esc(`${x.xp_hunt.nome} (Nv ${nf(0).format(x.xp_hunt.nivel)}) · ${nf(0).format(x.xp_hunt.abates_h)} abates/h · ${nf(1).format(x.xp_hunt.luta_s)} s de luta por abate${x.xp_hunt.morre ? ' · morre às vezes' : ''}`) : ''}">${x.xp_h != null ? curto(x.xp_h) : '—'}</td>
      <td class="num">${htmlPreco(x.preco, m)}</td>
      <td class="num">${x.justo != null ? fmtNum(x.justo, m) + ` <span class="tag">${x.comps}</span>` : '<span class="aviso">sem vendas parecidas</span>'}</td>
      <td class="num">${x.desconto != null ? htmlVar(x.desconto) : '—'}</td>
      <td>${x.confianca ? `<span class="conf ${x.confianca}">${x.confianca}</span>` : '—'}</td>
      <td class="num ${x.lucro_revenda > 0 ? 'margem-pos' : 'margem-neg'}">${x.lucro_revenda != null ? (x.lucro_revenda > 0 ? '+' : '') + fmtNum(x.lucro_revenda, m) : '—'}</td>
      <td>${esc(x.vendedor)}</td></tr>`).join('')
      || `<tr><td colspan="16" class="vazio" style="padding:20px">${d.varredura_ms ? 'Nenhum Pokémon da loja cabe nesse orçamento com esses filtros.' : 'O robô ainda não leu a loja de Pokémon (ele faz isso a cada 3 h).'}</td></tr>`}`;
}

async function carregarPadroesPk() {
  const moeda = estado.moeda;
  const d = await api('/api/pk/padroes', { moeda, dias: estado.pkdias });
  const r = d.resumo;
  $('#pkp-sub').textContent = `em ${moeda === 'gems' ? 'gemas' : 'coins'} · dados de ${nf(1).format(Math.min(d.dias_cobertos, d.dias))} dia(s)`;
  $('#pkp-tiles').innerHTML = `
    <div class="tile"><div class="rot">Vendas</div><div class="val">${nf(0).format(r.vendas)}</div><div class="det">+${nf(0).format(r.vendas_outra_moeda)} na outra moeda</div></div>
    <div class="tile"><div class="rot">Volume</div><div class="val">${htmlPreco(r.volume, moeda)}</div><div class="det">${moeda === 'gems' ? usd(r.volume) : '&nbsp;'}</div></div>
    <div class="tile"><div class="rot">Preço mediano</div><div class="val">${htmlPreco(r.mediana, moeda)}</div><div class="det">${r.especies} espécies vendidas</div></div>
    <div class="tile"><div class="rot">Shiny</div><div class="val">${r.shiny_pct != null ? nf(1).format(r.shiny_pct) + '%' : '—'}</div><div class="det">das vendas</div></div>
    <div class="tile"><div class="rot">Na loja agora</div><div class="val">${nf(0).format(r.anuncios_loja)}</div><div class="det">${r.especies_loja} espécies${r.varredura_ms ? ' · lida ' + fHora.format(r.varredura_ms) : ''}</div></div>
    <div class="tile"><div class="rot">Saíram da loja (24h)</div><div class="val">${nf(0).format(r.sumiram_24h)}</div><div class="det">vendidos, cancelados ou vencidos</div></div>`;
  // Multiplicadores (escala logarítmica de 0,25× a o maior valor; a marca é 1×).
  const nomes = { potencia: 'Potência', nota: 'Nota', nivel: 'Nível', iv: 'IV total', qualidade: 'Qualidade', shiny: 'Shiny' };
  const todos = Object.values(d.premios).flat().map((x) => x.mult).filter((x) => x != null);
  const lo = Math.log(0.25), hi = Math.log(Math.max(4, ...todos));
  const pos = (v) => Math.max(0, Math.min(1, (Math.log(v) - lo) / (hi - lo))) * 100;
  $('#pkp-premios').innerHTML = Object.entries(d.premios).map(([dim, linhas]) => `
    <div class="premio-bloco"><h4>${nomes[dim]}</h4>
      ${linhas.map((l) => `<div class="premio-linha" title="${l.vendas} vendas">
        <span>${esc(l.faixa)}</span>
        <span class="premio-barra">${l.mult != null ? `<i style="width:${pos(l.mult)}%"></i>` : ''}<b style="left:${pos(1)}%"></b></span>
        <span class="v">${l.mult != null ? nf(2).format(l.mult) + '×' : `<span class="aviso">${l.vendas} vendas</span>`}</span></div>`).join('')}
    </div>`).join('');
  // Espécies
  $('#pkp-especies').innerHTML = `
    <tr><th>Espécie</th><th class="num">Vendas</th><th class="num">/dia</th><th class="num">Mediana</th><th class="num">p25–p75</th><th class="num">Na loja</th><th class="num">Menor anúncio</th><th class="num">Dias de estoque</th></tr>
    ${d.especies.map((e) => `<tr class="clicavel" data-pkesp="${esc(e.especie)}" title="clique para procurar essa espécie na loja">
      <td>${esc(e.especie)}</td><td class="num">${e.vendas}</td><td class="num">${nf(1).format(e.vendas_dia)}</td>
      <td class="num">${htmlPreco(e.mediana, moeda)}</td><td class="num">${fmtNum(e.p25, moeda)}–${fmtNum(e.p75, moeda)}</td>
      <td class="num">${e.anuncios}</td><td class="num">${fmtNum(e.menor_anuncio, moeda)}</td><td class="num">${e.dias_estoque ?? '—'}</td></tr>`).join('')}`;
  // Horas (barras; o hover de cada barra diz o número)
  const max = Math.max(1, ...d.horas.map((h) => h.vendas));
  const W = Math.max(300, $('#pkp-horas').clientWidth), H = 120, bw = (W - 40) / 24;
  $('#pkp-horas').innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Vendas por hora">
    <line x1="30" x2="${W - 6}" y1="${H - 18}" y2="${H - 18}" stroke="var(--grade)"/>
    <text x="24" y="14" text-anchor="end">${max}</text>
    ${d.horas.map((h, i) => { const hh = (h.vendas / max) * (H - 34); return `<rect x="${32 + i * bw}" y="${H - 18 - hh}" width="${Math.max(2, bw - 2)}" height="${Math.max(1, hh)}" fill="var(--serie-1)"><title>${h.hora}h: ${h.vendas} vendas</title></rect>`
      + (i % 3 === 0 ? `<text x="${32 + i * bw + bw / 2}" y="${H - 3}" text-anchor="middle">${h.hora}h</text>` : ''); }).join('')}
  </svg>`;
  const tabTop = (lista, titulo) => `<tr><th>${titulo}</th><th class="num">Qtd</th><th class="num">Mediana</th></tr>`
    + lista.map((x) => `<tr><td>${esc(x.nome)}</td><td class="num">${x.qtd}</td><td class="num">${fmtNum(x.mediana, moeda)}</td></tr>`).join('');
  $('#pkp-compradores').innerHTML = tabTop(d.compradores, 'Compradores');
  $('#pkp-vendedores').innerHTML = tabTop(d.vendedores, 'Vendedores');
  const piso = d.compradores.filter((c) => c.qtd >= 10 && c.mediana <= (r.mediana || 0) * 0.6);
  $('#pkp-piso').textContent = piso.length
    ? `Padrão: ${piso.map((c) => c.nome).join(', ')} compram em volume perto do piso (${fmtNum(piso[0].mediana, moeda)}). Esse é o preço mínimo prático de um Pokémon comum. Hipótese: viram matéria-prima (ex.: Oferenda, 5 Pokémon = 1 pedra garantida).`
    : '';
  $('#pkp-taxa').innerHTML = '<tr><th class="num">Vendendo por</th><th class="num">Taxa</th><th class="num">%</th><th class="num">Você recebe</th></tr>'
    + d.taxa_exemplos.map((x) => `<tr><td class="num">${htmlPreco(x.preco, moeda)}</td><td class="num">${fmtNum(x.taxa, moeda)}</td><td class="num">${nf(1).format(x.taxa / x.preco * 100)}%</td><td class="num">${fmtNum(x.preco - x.taxa, moeda)}</td></tr>`).join('');
}

// ------ análise de um Pokémon com a evolução final (analise/evolucao.py)
const NOMES_STAT = { hp: 'HP', atk: 'ATK', def: 'DEF', spAtk: 'SP.ATK', spDef: 'SP.DEF', speed: 'SPD' };
let especiesPk = null;
async function carregarEspeciesPk() {
  if (especiesPk) return;
  try {
    especiesPk = (await api('/api/pk/especies')).especies;
  } catch (err) {
    $('#pke-sub').textContent = err.message;
    return;
  }
  // As que evoluem primeiro: são as que interessam aqui.
  const ordem = [...especiesPk].sort((a, b) => (b.evolui - a.evolui) || a.nome.localeCompare(b.nome));
  $('#pke-lista').innerHTML = ordem.map((e) => `<option value="${esc(e.nome)}">${e.evolui ? 'evolui' : 'última forma'}</option>`).join('');
}
function fmtHoras(h) {
  if (h == null) return '—';
  if (h <= 0) return 'agora';
  if (h < 1) return `${nf(0).format(Math.max(1, h * 60))} min`;
  if (h < 48) return `${nf(1).format(h)} h`;
  return `${nf(h < 240 ? 1 : 0).format(h / 24)} dias`;
}
function htmlPrecoPk(p) {
  if (!p) return '<span class="aviso">sem vendas para estimar</span>';
  return Object.entries(p).map(([m, x]) => `<span title="${esc(`${x.metodo}, confiança ${x.confianca}, ${x.comps} vendas · faixa ${fmtNum(x.faixa[0], m)} a ${fmtNum(x.faixa[1], m)}`)}">${htmlPreco(x.justo, m)} <span class="conf ${x.confianca}">${x.confianca}</span></span>`).join('<br>');
}
const tituloHunt = (h) => (h ? `${h.nome} (Nv ${nf(0).format(h.nivel)}) · ${nf(0).format(h.abates_h)} abates/h · ${nf(1).format(h.luta_s)} s de luta por abate${h.morre ? ' · morre às vezes' : ''}` : 'não mata em nenhuma hunt liberada');
const htmlNota = (n, faixa) => `N= <b>${nf(3).format(n)}</b> <span class="aviso">${esc(faixa)}</span>`;
function htmlStats(...formas) {
  return `<table class="tabela pke-stats"><tr><th></th>${Object.values(NOMES_STAT).map((n) => `<th class="num">${n}</th>`).join('')}</tr>
    ${formas.filter(Boolean).map((f) => `<tr><td>${esc(f.nome)} Nv ${nf(0).format(f.nivel)}</td>${Object.keys(NOMES_STAT).map((k) => `<td class="num">${nf(0).format(f.stats[k])}</td>`).join('')}</tr>`).join('')}</table>`;
}
// A ficha que o jogo copia ("# Larvitar — ficha do PokeIdle", em Markdown): espécie com o número, shiny, nível,
// potência, qualidade, nota, poder e a tabela de stats (base, IV, stat atual). Os stats vão junto para o servidor:
// com eles a conta já inclui lendário e refino. Mexer no formulário depois descarta os stats colados.
let fichaColada = null;
const LINHAS_FICHA = [['HP', 'hp'], ['ATK', 'atk'], ['DEF', 'def'], ['SP.ATK', 'spAtk'], ['SP.DEF', 'spDef'], ['SPD', 'speed']];
function lerFichaJogo(txt) {
  const t = String(txt || '').replace(/\r/g, '');
  const pega = (re) => (re.exec(t) || [])[1];
  const inteiro = (s) => (s == null ? null : parseInt(String(s).replace(/\D/g, ''), 10) || null);
  const dec = (s) => (s == null ? null : parseFloat(String(s).replace(',', '.')));
  const esp = /Esp[ée]cie:\s*(.+?)\s*\(#(\d+)\)/i.exec(t);
  if (!esp) throw new Error('não achei a linha "Espécie: Nome (#número)" na ficha');
  const f = {
    nome: esp[1].trim(), id: esp[2], shiny: /Shiny:\s*sim/i.test(t), ivs: {}, stats: {}, refino: false,
    nivel: inteiro(pega(/N[íi]vel:\s*([\d.,]+)/i)), potencia: inteiro(pega(/Pot[êe]ncia:\s*P(\d)/i)) || 1,
    qualidade: dec(pega(/Qualidade:\s*([\d.,]+)/i)), nota: dec(pega(/Nota da Calculadora:\s*([\d.,]+)/i)),
    poder: inteiro(pega(/Poder[^:\n]*:\s*([\d.,]+)/i)),
  };
  for (const [rot, k] of LINHAS_FICHA) {
    const m = new RegExp(`^\\|\\s*${rot.replace('.', '\\.')}\\s*\\|([^|]*)\\|([^|]*)\\|([^|]*)\\|`, 'mi').exec(t);
    if (!m) throw new Error(`não achei a linha de ${rot} na tabela de stats`);
    if (/\+\s*\d/.test(m[1])) f.refino = true;
    f.ivs[k] = inteiro(m[2]);
    f.stats[k] = inteiro(m[3]);
  }
  if (!f.nivel) throw new Error('não achei o nível na ficha');
  return f;
}
function colarFicha() {
  let f;
  try {
    f = lerFichaJogo($('#pke-texto').value);
  } catch (err) {
    $('#pke-ler-msg').textContent = err.message;
    return;
  }
  $('#pke-esp').value = f.nome;
  $('#pke-nivel').value = f.nivel;
  $('#pke-qual').value = f.qualidade ?? '';
  $('#pke-pot').value = String(f.potencia);
  $('#pke-shiny').checked = f.shiny;
  $$('[data-pkeiv]').forEach((i) => { i.value = f.ivs[i.dataset.pkeiv] ?? ''; });
  fichaColada = f;
  $('#pke-ler-msg').textContent = `${f.nome} Nv ${nf(0).format(f.nivel)} lido.`;
  analisarEvolucao();
}
async function analisarEvolucao(e, anuncio = null) {
  e?.preventDefault();
  const p = { treinador: $('#pke-treinador').value, alvo: $('#pke-alvo').value, valor_hora: $('#pke-hora').value };
  if (anuncio) p.anuncio = anuncio;
  else {
    if (!$('#pke-form').reportValidity()) return;
    Object.assign(p, { especie: $('#pke-esp').value.trim(), nivel: $('#pke-nivel').value, qualidade: $('#pke-qual').value,
      potencia: $('#pke-pot').value, shiny: $('#pke-shiny').checked ? 1 : '' });
    $$('[data-pkeiv]').forEach((i) => { p[i.dataset.pkeiv] = i.value; });
    if (fichaColada) {
      Object.assign(p, { especie_id: fichaColada.id, nota: fichaColada.nota ?? '', poder: fichaColada.poder ?? '',
        refino: fichaColada.refino ? 1 : '' });
      Object.entries(fichaColada.stats).forEach(([k, v]) => { p['st_' + k] = v ?? ''; });
    }
  }
  gravarLocal('pk_treinador', $('#pke-treinador').value);
  gravarLocal('pk_valor_hora', $('#pke-hora').value);
  const botao = $('#pke-form button[type=submit]');
  botao.disabled = true;
  $('#pke-corpo').innerHTML = '<div class="vazio">simulando nível a nível…</div>';
  let d;
  try {
    d = await api('/api/pk/evolucao', p);
  } catch (err) {
    $('#pke-corpo').innerHTML = `<div class="vazio">Não deu: ${esc(err.message)}</div>`;
    return;
  } finally {
    botao.disabled = false;
  }
  if (anuncio) fichaColada = null;
  if (anuncio) {   // a ficha do anúncio vai para o formulário, para poder mexer e simular de novo
    $('#pke-esp').value = d.atual.nome;
    $('#pke-nivel').value = d.atual.nivel;
    $('#pke-qual').value = d.qualidade;
    $('#pke-pot').value = String(d.potencia);
    $('#pke-shiny').checked = d.shiny;
    $$('[data-pkeiv]').forEach((i) => { i.value = d.ivs[i.dataset.pkeiv] ?? ''; });
  }
  desenharEvolucao(d);
  carregarPvpEvolucao(p);
}
// A ficha da forma final no mesmo modelo que o jogo copia (e que `lerFichaJogo` lê de volta).
const BANDAS_QUALIDADE = [[0.8, 0.9, 5], [0.9, 1.0, 5], [1.0, 1.1, 34.03846], [1.1, 1.2, 20], [1.2, 1.3, 10], [1.3, 1.4, 10],
  [1.4, 1.5, 10], [1.5, 1.6, 5], [1.7, 1.8, 0.67308], [1.8, 1.8, 0.28846]];
function percentilQualidade(q) {   // percentilQualidade de shared/nota-pokemon.mjs
  const v = Math.min(1.8, Math.max(0.8, Number(q) || 0.8));
  let acc = 0;
  for (const [lo, hi, ch] of BANDAS_QUALIDADE) {
    if (v < lo) break;
    if (v >= hi) { acc += ch; continue; }
    acc += ch * ((v - lo) / (hi - lo));
    break;
  }
  return Math.min(100, Math.max(0, acc));
}
const POTENCIA_TXT = { 1: 'P1 (sem bônus)', 2: 'P2 (×1.05)', 3: 'P3 (×1.1)', 4: 'P4 (×1.25)', 5: 'P5 (×2)' };
const num2 = (v) => String(Math.round(v * 100) / 100);
// A forma final em qualquer nível a partir do da evolução: stat = (base + 2·IV) × nível/100 × fator (o mesmo
// `_fatores` do servidor) e ⚔ = nível × 10 × score, como no jogo.
function formaNoNivel(d, f, nivel) {
  const ev = f.na_evolucao;
  const n = Math.max(ev.nivel, Math.round(nivel) || ev.nivel);
  const stats = {};
  for (const k of Object.keys(NOMES_STAT)) stats[k] = Math.round((ev.bases[k] + 2 * d.ivs[k]) * n / 100 * d.fatores[k]);
  return { ...ev, nivel: n, stats, poder: Math.max(1, Math.round(n * 10 * ev.score)) };
}
function fichaSimulada(d, f, nivel) {
  const x = formaNoNivel(d, f, nivel);
  const ivs = Object.keys(NOMES_STAT).map((k) => d.ivs[k]);
  const bases = Object.keys(NOMES_STAT).map((k) => x.bases[k]);
  const stats = Object.keys(NOMES_STAT).map((k) => x.stats[k]);
  const soma = (v) => v.reduce((s, n) => s + n, 0);
  const faixa = f.faixa.charAt(0).toUpperCase() + f.faixa.slice(1);
  const caminho = [`${d.atual.nome} Nv ${d.atual.nivel}`].concat(f.caminho.map((c) => `${c.nome} (Nv ${c.nivel_jogo}${c.pedra ? ', ' + c.pedra : ''})`)).join(' → ');
  return `# ${x.nome} — ficha do PokeIdle (simulada)

Ficha de um pokemon do PokeIdle, um MMO idle de pokemon. Os números são os do jogo, que tem regras próprias: use a regra de cálculo do fim desta ficha, e não a dos jogos oficiais.

Esta ficha é uma SIMULAÇÃO do PokeIdle Tracker: é o ${d.atual.nome} de nível ${d.atual.nivel} depois de evoluir (${caminho}). A evolução mantém nível, IVs, qualidade, potência e shiny, e troca as bases da espécie.

## O pokemon

- Espécie: ${x.nome} (#${x.id}) — ${x.tipos.join(' / ')}
- Shiny: ${d.shiny ? 'sim' : 'não'}
- Nível: ${x.nivel}
- Potência: ${POTENCIA_TXT[d.potencia] || 'P' + d.potencia}
- Qualidade: ${num2(d.qualidade)} (melhor que ${Math.floor(percentilQualidade(d.qualidade))}% dos nascimentos)
- IV somado: ${soma(ivs)} de 192
- Nota da Calculadora: ${num2(f.nota)} de 10 (${faixa})
- Poder (⚔): ${x.poder}
- HP de combate: ${x.stats.hp * 12} (o HP do stat × 12)

## Stats

| Stat | Base da espécie | IV (1–32) | Stat atual (nível ${x.nivel}) |
|---|---|---|---|
${Object.values(NOMES_STAT).map((n, i) => `| ${n} | ${bases[i]} | ${ivs[i]} | ${stats[i]} |`).join('\n')}
| Total | ${soma(bases)} | ${soma(ivs)} | ${soma(stats)} |

## Como o jogo calcula

- Stat = (base + refino + 2 × IV) × (nível ÷ 100) × qualidade^expoente × potência × shiny × lendário
- Expoente da qualidade: 0.95 no HP e no SPD; 0.8 no ATK, DEF, SP.ATK e SP.DEF
- Potência: P1 ×1 · P2 ×1.05 · P3 ×1.1 · P4 ×1.25 · P5 ×2
- Shiny: ×3 em todos os stats
- Lendário ou Mítico: ×4 em todos os stats (vale pela espécie)
- IV: de 1 a 32 em cada stat (6 a 192 somados) · Qualidade: de 0.8 a 1.8
- O refino é o "+N" comprado com pedras: soma na base, antes do IV e de todo multiplicador.
- A Nota da Calculadora vai de 0 a 10 DENTRO da espécie: 0 é o pior nascimento possível dela, 10 é P5 + shiny + IV máximo. Evoluir nunca baixa a nota. Lendário não tem nota.
`;
}
async function copiarTexto(txt) {
  try {
    await navigator.clipboard.writeText(txt);
    return true;
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: txt });
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
// ------ precificação (analise/precificar.py): por quanto vender e se vale evoluir/subir antes
const ROT_VENDA = { rapido: 'Rápido', normal: 'Normal', paciente: 'Paciente' };
const DICA_VENDA = {
  rapido: '1 abaixo do anúncio parecido mais barato (1º da fila), sem passar do preço justo nem descer do piso das vendas parecidas',
  normal: 'o preço justo (vendas parecidas dos últimos 14 dias, as da mesma espécie em níveis e notas vizinhos ou o modelo)',
  paciente: 'o p75 das vendas parecidas, pelo menos 15% acima do justo: espera o comprador certo',
};
const gemasTxt = (v) => (v == null ? '—' : htmlPreco(v, 'gems'));
function htmlPrecosVenda(p, pr) {
  if (!p || !p.pode_vender) return `<p class="aviso">${esc(p ? p.motivo : 'sem dados')}</p>`;
  const ordem = [p.moeda, ...Object.keys(p.moedas).filter((m) => m !== p.moeda)];
  let h = `<p class="explica" style="margin:4px 0 6px">Anuncie em <b>${p.moeda === 'gems' ? 'gemas' : 'coins'}</b>. ${esc(p.motivo)}</p>`;
  for (const m of ordem) {
    const x = p.moedas[m];
    if (!x) continue;
    const conc = [];
    conc.push(x.anuncios_parecidos ? `${x.anuncios_parecidos} anúncio(s) parecido(s) na loja, o mais barato por ${fmtNum(x.menor_parecido, m)}` : 'nenhum anúncio parecido na loja');
    if (x.teto_melhor) conc.push(`<span class="margem-neg">${x.anuncios_melhores} anúncio(s) melhor(es) (nível, nota e potência pelo menos iguais), o mais barato por ${fmtNum(x.menor_melhor, m)}: o rápido fica abaixo do 1º${x.teto_normal ? ', o normal abaixo do 2º e o paciente abaixo do 3º' : ''}</span>`);
    if (x.concorrencia_abaixo_do_piso) conc.push('o anúncio parecido mais barato está abaixo do que essas vendas costumam sair: o rápido fica no piso, sem ficar em 1º da fila');
    h += `<table class="tabela pkv-tab${m === p.moeda ? '' : ' pkv-outra'}">
      <tr><th>${m === 'gems' ? 'Em gemas' : 'Em coins'}</th><th class="num">Anunciar por</th><th class="num">Comissão</th><th class="num">Você recebe</th>${m === 'coins' ? '<th class="num">Em gemas</th>' : ''}<th class="num" title="Das vendas parecidas dos últimos 14 dias, quantas saíram por esse preço ou mais">Vendas ≥</th></tr>
      ${['rapido', 'normal', 'paciente'].map((k) => { const o = x.opcoes[k]; return `<tr title="${esc(DICA_VENDA[k])}"><td>${ROT_VENDA[k]}</td><td class="num">${htmlPreco(o.preco, m)}</td><td class="num">${fmtNum(o.taxa, m)}</td><td class="num"><b>${fmtNum(o.liquido, m)}</b></td>${m === 'coins' ? `<td class="num">${gemasTxt(o.liquido_gemas)}</td>` : ''}<td class="num">${o.vendas_acima == null ? '—' : o.vendas_acima + '%'}</td></tr>`; }).join('')}
    </table>
    <p class="aviso" style="margin:2px 0 8px">Preço justo ${htmlPreco(x.justo, m)} <span class="conf ${x.confianca}">${x.confianca}</span> (${esc(x.metodo)}, ${x.comps} vendas) · ${x.vendas_parecidas_14d} vendas parecidas em 14 dias (${nf(1).format(x.vendas_dia)}/dia) · ${conc.join(' · ')}</p>`;
  }
  return h + `<p class="aviso">A diária do anúncio é de ${fmtNum(pr.diaria_coins, 'coins')} coins por dia${pr.coins_por_gema ? ` (~${nf(1).format(pr.diaria_coins / pr.coins_por_gema)} gema)` : ''}; "em gemas" já desconta 1 diária.</p>`;
}
const txtHorizonte = (pr) => (ultimaEvolucao && ultimaEvolucao.nivel_treinador ? ' (o seu treinador + 5, o teto do jogo para lutar)' : ' (sem nível de treinador)');
function htmlVale(v, pr, f, nome) {
  const base = pr.valor_agora;
  const hora = pr.valor_hora;
  const pedras = f && v.pedras.length
    ? `Pedras: ${v.pedras.map((x) => `${esc(x.nome)} ${x.gemas == null ? '<span class="margem-neg">sem preço no mercado, fora da conta</span>' : `(~${x.moeda === 'coins' ? fmtNum(x.preco, 'coins') + ' coins = ' : ''}${nf(x.gemas < 1 ? 2 : 1).format(x.gemas)} gema)`}`).join(', ')}.` : '';
  let titulo;
  const m = v.melhor;
  if (v.sem_preco) titulo = `<span class="margem-neg">Sem preço de mercado para ${esc(nome)} com essa nota: não dá para dizer.</span>`;
  else if (!v.vale) {
    const porque = hora != null ? `nenhum ponto paga ${nf(1).format(hora)} gemas por hora caçada`
      : m && m.gemas_h != null ? `o melhor ponto (Nv ${nf(0).format(m.nivel)}, em ${fmtHoras(m.horas)}) rende só ${nf(2).format(m.gemas_h)} gema por hora, menos de ${nf(1).format(pr.min_gemas_h)}`
        : `até o Nv ${nf(0).format(pr.horizonte)} nenhum ponto rende mais que isso`;
    titulo = `<span class="margem-neg">Não vale a pena${f ? ' evoluir' : ' subir'} para vender.</span> ${base > 0 ? `Vender agora rende ~${nf(1).format(base)} gemas líquidas` : 'Agora ele não vai ao mercado'}, e ${porque}.`;
  } else {
    const ate = f && m.nivel === f.caminho[f.caminho.length - 1].nivel ? `evolua (Nv ${nf(0).format(m.nivel)}) e venda` : `${f ? 'evolua e suba' : 'suba'} até o <b>Nv ${nf(0).format(m.nivel)}</b> e venda`;
    titulo = `<span class="margem-pos">Vale: ${ate}.</span> Em ${fmtHoras(m.horas)} caçando, ele passa a valer ~${nf(1).format(m.valor)} gemas líquidas, <b>+${nf(1).format(m.ganho)}</b> sobre vender agora${f ? ' (já sem as pedras)' : ''}: <b>${m.gemas_h == null ? '—' : nf(2).format(m.gemas_h)} gemas por hora</b>${hora != null ? `, ${nf(1).format(m.lucro_tempo)} depois de pagar a sua hora` : ''}.`;
  }
  const linhas = v.pontos.map((x) => `<tr class="${x.melhor ? 'pkv-melhor' : ''}"><td class="num">${nf(0).format(x.nivel)}</td><td class="num">${fmtHoras(x.horas)}</td><td class="num">${x.valor == null ? '<span class="aviso">não vende</span>' : gemasTxt(x.valor)}${x.moeda === 'coins' ? ' <span class="aviso">(coins)</span>' : ''}</td><td class="num">${x.ganho == null ? '—' : `<span class="${x.ganho > 0 ? 'margem-pos' : 'margem-neg'}">${x.ganho > 0 ? '+' : ''}${nf(1).format(x.ganho)}</span>`}</td><td class="num">${x.gemas_h == null ? '—' : nf(2).format(x.gemas_h)}</td>${hora != null ? `<td class="num">${x.lucro_tempo == null ? '—' : nf(1).format(x.lucro_tempo)}</td>` : ''}<td>${x.confianca ? `<span class="conf ${x.confianca}">${x.confianca}</span>` : ''}</td></tr>`).join('');
  const noMelhor = v.no_melhor && v.no_melhor.pode_vender ? `<details class="pke-trilha"><summary>Preço de venda no Nv ${nf(0).format(m.nivel)}</summary>${htmlPrecosVenda(v.no_melhor, pr)}</details>` : '';
  const naEvol = f && v.na_evolucao && v.na_evolucao.pode_vender && (!m || m.nivel !== f.caminho[f.caminho.length - 1].nivel)
    ? `<details class="pke-trilha"><summary>Preço de venda logo ao evoluir (Nv ${nf(0).format(f.caminho[f.caminho.length - 1].nivel)})</summary>${htmlPrecosVenda(v.na_evolucao, pr)}</details>` : '';
  return `<p style="margin:4px 0">${titulo}</p>
    <p class="aviso" style="margin:2px 0 6px">Base: vender agora ~${nf(1).format(base)} gemas líquidas pelo preço normal. ${pedras} Procura até o Nv ${nf(0).format(pr.horizonte)}${txtHorizonte(pr)}. O preço de mercado sobe em degraus (faixas de nível &lt;100, 100, 101-200, 201-500, 501-1000, 1000+): o melhor ponto costuma ser a entrada de uma faixa.</p>
    ${noMelhor}${naEvol}
    <details class="pke-trilha"${v.vale ? '' : ' open'}><summary>Valor em cada nível</summary>
      <div class="tabela-wrap" style="max-height:360px"><table class="tabela">
        <tr><th class="num">Nv</th><th class="num">Tempo desde agora</th><th class="num">Vale (líquido)</th><th class="num">Ganho</th><th class="num" title="Ganho ÷ horas caçando desde agora">Gemas/h</th>${hora != null ? '<th class="num" title="Ganho − o valor da sua hora × as horas">Lucro − hora</th>' : ''}<th>Confiança</th></tr>
        ${linhas || '<tr><td colspan="7" class="aviso">sem pontos com tempo (não mata em nenhuma hunt liberada?)</td></tr>'}
      </table></div>
    </details>`;
}
let ultimaEvolucao = null;
function desenharEvolucao(d) {
  ultimaEvolucao = d;
  const a = d.atual;
  const an = d.anuncio;
  $('#pke-sub').textContent = an ? `anúncio ${an.id}${an.ativo ? '' : ' (já saiu da loja)'}` : '';
  const notaJogo = a.nota_jogo != null && Math.abs(a.nota_jogo - a.nota) >= 0.01
    ? ` <span class="aviso" title="A nota que o jogo mandou no anúncio é diferente da calculada aqui (refino ou mudança na fórmula do jogo)">(jogo: ${nf(3).format(a.nota_jogo)})</span>` : '';
  let h = `${d.avisos.map((x) => `<p class="aviso">⚠ ${esc(x)}</p>`).join('')}
    <div class="tiles">
      <div class="tile"><div class="rot">Agora</div><div class="val">${esc(a.nome)}${d.shiny ? ' <span class="tag shiny">shiny</span>' : ''}</div><div class="det">Nv ${nf(0).format(a.nivel)} · P${d.potencia} · Q ${nf(3).format(d.qualidade)} · ${tagsTipo(a.tipos)}</div></div>
      <div class="tile"><div class="rot">Nota</div><div class="val">${nf(3).format(a.nota)}</div><div class="det">${esc(a.faixa)}${notaJogo}</div></div>
      <div class="tile"><div class="rot">Poder</div><div class="val">${nf(0).format(a.poder_jogo ?? a.poder)}</div><div class="det">⚔ do jogo</div></div>
      <div class="tile" title="${esc(tituloHunt(a.hunt))}"><div class="rot">XP/h agora</div><div class="val">${a.xp_h != null ? curto(a.xp_h) : '—'}</div><div class="det">${a.hunt ? esc(a.hunt.nome) : 'não mata em nenhuma hunt'}${d.nivel_treinador ? '' : ' · sem limite de treinador'}</div></div>
      <div class="tile"><div class="rot">Preço justo agora</div><div class="val" style="font-size:15px">${htmlPrecoPk(a.preco)}</div>${an ? `<div class="det">anunciado por ${fmtNum(an.preco, an.moeda)} ${an.moeda === 'gems' ? 'gemas' : 'coins'}</div>` : ''}</div>
    </div>`;
  const pr = d.precificacao;
  if (pr) {
    h += `<div class="caixa pkv"><h4 class="pke-tit">Preço de venda agora</h4>${htmlPrecosVenda(pr.agora, pr)}</div>`;
    h += pr.avisos.map((x) => `<p class="aviso">⚠ ${esc(x)}</p>`).join('');
  }
  h += '<div class="caixa pkv" id="pke-pvp"></div>';
  if (d.ja_e_final) {
    h += '<div class="vazio">Este já é a última forma: não há evolução para simular.</div>';
    if (pr && pr.subir) {
      h += `<div class="caixa pkv"><h4 class="pke-tit">Vale a pena subir de nível antes de vender?</h4>
        ${htmlVale(pr.subir, pr, null, a.nome)}</div>`;
    }
  }
  for (const [i, f] of d.finais.entries()) {
    const ev = f.na_evolucao;
    const alvo = f.no_alvo;
    const ganho = ev.xp_h && a.xp_h ? ev.xp_h / a.xp_h : null;
    const caminho = [`${esc(a.nome)}`].concat(f.caminho.map((x) => `${esc(x.nome)} <span class="aviso">(Nv ${nf(0).format(x.nivel_jogo)}${x.pedra ? ', ' + esc(x.pedra) : ''})</span>`)).join(' → ');
    h += `<div class="caixa pke-final">
      <h4 class="pke-tit">${esc(f.final.nome)} ${tagsTipo(f.final.tipos)} <span class="pke-copiar"><button type="button" class="chip pke-btn" data-copiar-ficha="${i}" title="Copia a ficha de ${esc(f.final.nome)} no nível ao lado, no mesmo modelo que o jogo copia">Copiar ficha simulada</button>
        no Nv <input type="number" class="campo pke-nivel-ficha" data-nivel-ficha="${i}" min="${ev.nivel}" step="1" value="${(alvo || ev).nivel}" title="Qualquer nível a partir do ${nf(0).format(ev.nivel)} (o da evolução)"></span></h4>
      <p class="explica" style="margin:4px 0 8px">${caminho}</p>
      <div class="tiles">
        <div class="tile"><div class="rot">Nota na evolução final</div><div class="val">${nf(3).format(f.nota)}</div><div class="det">${esc(f.faixa)} · ${f.mercado_ok ? '<span class="margem-pos">pode ir ao mercado</span>' : '<span class="margem-neg">abaixo de 3,5: não vai ao mercado</span>'}</div></div>
        <div class="tile"><div class="rot">Tempo até evoluir</div><div class="val">${fmtHoras(f.horas_ate_evoluir)}</div><div class="det">até o Nv ${nf(0).format(ev.nivel)}, caçando sem parar</div></div>
        <div class="tile" title="${esc(tituloHunt(ev.hunt))}"><div class="rot">XP/h ao evoluir</div><div class="val">${ev.xp_h != null ? curto(ev.xp_h) : '—'}</div><div class="det">${ev.hunt ? esc(ev.hunt.nome) : '—'}${ganho ? ` · ${nf(1).format(ganho)}× o de agora` : ''}</div></div>
        <div class="tile"><div class="rot">Poder ao evoluir</div><div class="val">${nf(0).format(ev.poder)}</div><div class="det">⚔ no Nv ${nf(0).format(ev.nivel)}</div></div>
        <div class="tile"><div class="rot">Preço justo ao evoluir</div><div class="val" style="font-size:15px">${htmlPrecoPk(ev.preco)}</div><div class="det">Nv ${nf(0).format(ev.nivel)}, N= ${nf(2).format(f.nota)}</div></div>
        ${alvo ? `<div class="tile" title="${esc(tituloHunt(alvo.hunt))}"><div class="rot">No Nv ${nf(0).format(alvo.nivel)}</div><div class="val">${alvo.xp_h != null ? curto(alvo.xp_h) + ' XP/h' : '—'}</div><div class="det">${fmtHoras(f.horas_ate_alvo)} até lá · ⚔ ${nf(0).format(alvo.poder)}</div></div>
          <div class="tile"><div class="rot">Preço justo no Nv ${nf(0).format(alvo.nivel)}</div><div class="val" style="font-size:15px">${htmlPrecoPk(alvo.preco)}</div></div>` : ''}
      </div>
      ${pr && pr.finais[i] ? `<div class="pkv"><h4 class="pke-tit">Vale a pena evoluir para vender?</h4>${htmlVale(pr.finais[i], pr, f, f.final.nome)}</div>` : ''}
      ${htmlStats(a, ev, alvo)}
      <details class="pke-trilha"><summary>Trilha nível a nível</summary>
        <div class="tabela-wrap" style="max-height:420px"><table class="tabela">
          <tr><th class="num">Nv</th><th>Forma</th><th class="num">XP/h</th><th>Melhor hunt</th><th class="num">Tempo acumulado</th></tr>
          ${f.trilha.map((p) => `<tr><td class="num">${nf(0).format(p.nivel)}</td><td>${esc(p.nome)}</td><td class="num">${p.xp_h != null ? curto(p.xp_h) : '—'}</td><td>${esc(p.hunt || '—')}</td><td class="num">${fmtHoras(p.horas)}</td></tr>`).join('')}
        </table></div>
      </details>
    </div>`;
  }
  $('#pke-corpo').innerHTML = h;
}
// ------ vale evoluir para o PvP? (analise/arena.py): ⚔ do PvP, nota para o seu time e duelos contra as suas ameaças
const VEREDITO_PVP = {
  vale: ['margem-pos', 'Vale evoluir para o PvP'],
  melhora_fora: ['', 'Fica mais forte, mas não entra no seu time'],
  igual: ['', 'Evoluir quase não muda no PvP'],
  nao: ['margem-neg', 'Não vale evoluir para o PvP'],
};
let pedidoPvpEvol = 0;
async function carregarPvpEvolucao(p, forcar = false) {
  const caixa = $('#pke-pvp');
  if (!caixa) return;
  const nick = lerLocal('pvp_nick');
  const meu = ++pedidoPvpEvol;
  caixa.innerHTML = `<h4 class="pke-tit">Vale evoluir para o PvP?</h4><p class="aviso">lendo o Tracker do jogo${nick ? ` para ${esc(nick)}` : ''}… (a primeira vez leva uns 30 s)</p>`;
  let d;
  try {
    d = await api('/api/pk/evolucao/pvp', { ...p, nick, forcar: forcar ? 1 : '' });
  } catch (err) {
    if (meu === pedidoPvpEvol) caixa.innerHTML = `<h4 class="pke-tit">Vale evoluir para o PvP?</h4><p class="aviso">Não deu: ${esc(err.message)}</p>`;
    return;
  }
  if (meu !== pedidoPvpEvol || !$('#pke-pvp')) return;
  $('#pke-pvp').innerHTML = htmlPvpEvolucao(d);
  $('#pke-pvp-forcar')?.addEventListener('click', () => carregarPvpEvolucao(p, true));
}
function htmlPvpEvolucao(d) {
  const temNick = !!d.nick;
  const duelosTxt = (x) => (x.duelos.length ? `${x.duelos.filter((u) => u.chance >= 0.5).length} de ${x.duelos.length}` : '—');
  const tituloDuelos = (x) => x.duelos.map((u) => `${u.nome} Nv ${u.nivel}: ${pct(u.chance)}`).join('\n');
  const notaTxt = (n) => `<span class="${n.pontos > 0.05 ? 'margem-pos' : n.pontos < -0.05 ? 'margem-neg' : ''}">${n.pontos > 0 ? '+' : ''}${nf(2).format(n.pontos)}</span>`;
  const metaTxt = (n) => (n.meta_taxa == null ? '<span class="aviso">pouco jogado</span>' : `${pct(n.meta_taxa)} <span class="aviso">(${nf(0).format(n.meta_partidas)} part.${n.meta_posicao ? `, ${n.meta_posicao}º em uso` : ''})</span>`);
  const pronto = (f) => {
    if (!f.prontos) return '<span class="aviso">nenhum</span>';
    const g = f.prontos.moedas.gems;
    const c = f.prontos.moedas.coins;
    return [g ? `${htmlPreco(g.menor, 'gems')} <span class="aviso">(${g.anuncios})</span>` : '', c ? `${fmtNum(c.menor, 'coins')} coins <span class="aviso">(${c.anuncios})</span>` : ''].filter(Boolean).join('<br>');
  };
  const veredito = (f) => (f.veredito === 'melhora_fora' && !temNick ? ['', 'Fica mais forte, mas a espécie vai mal no meta'] : VEREDITO_PVP[f.veredito]);
  const linha = (x, f) => `<tr${f && d.melhor !== null && d.finais[d.melhor] === f ? ' class="pkv-melhor"' : ''}>
      <td>${esc(x.nome)} ${tagsTipo(x.tipos)}${x.no_time ? ' <span class="tag">no seu time</span>' : ''}</td>
      <td class="num" title="O ⚔ que a ficha do jogo chama de Poder no PvP, no nível de arena ${x.nivel_arena} (Nv ${x.nivel_pvp})">${nf(0).format(x.poder_pvp)}${f ? ` <span class="aviso">${nf(1).format(f.ganho_poder)}×</span>` : ''}</td>
      <td class="num" title="A mesma nota das sugestões da aba PvP: 45% ganha das suas ameaças, 35% a taxa no meta do rank, 20% o encaixe de tipos">${notaTxt(x.nota)}</td>
      <td class="num">${metaTxt(x.nota)}</td>
      ${temNick ? `<td class="num" title="${esc(tituloDuelos(x))}">${duelosTxt(x)}</td>` : ''}
      <td class="num">${f ? (f.horas_ate_pvp ? fmtHoras(f.horas_ate_pvp) : 'já') : (x.nivel < d.nivel_min ? `<span class="aviso">precisa do Nv ${d.nivel_min}</span>` : '—')}</td>
      <td class="num">${f ? pronto(f) : ''}</td>
      <td>${f ? `<span class="${veredito(f)[0]}">${veredito(f)[1]}</span>` : '<span class="aviso">agora</span>'}</td>
    </tr>`;
  let titulo;
  const m = d.melhor !== null ? d.finais[d.melhor] : null;
  if (!m) {
    const a = d.atual;
    const p = d.pior_do_time;
    const time = a.no_time ? ' Ele já está no seu time.'
      : p ? (a.nota.pontos >= p.pontos ? ` <span class="margem-pos">Para o seu time, a espécie tem nota maior que ${esc(p.nome)}, o mais fraco dele.</span>` : ` Para o seu time, a espécie fica abaixo de ${esc(p.nome)}, o mais fraco dele.`) : '';
    titulo = `${esc(a.nome)} já é a última forma: ⚔ ${nf(0).format(a.poder_pvp)} no PvP${a.nivel < d.nivel_min ? ` quando chegar ao Nv ${d.nivel_min}` : ''}${a.duelos.length ? `, ganha de ${duelosTxt(a)} das suas ameaças nos duelos` : ''}.${time}`;
  } else {
    const [cls, txt] = veredito(m);
    const porque = [];
    porque.push(`${nf(1).format(m.ganho_poder)}× o ⚔ do PvP de agora`);
    if (m.duelos.length) porque.push(`ganha de ${duelosTxt(m)} das suas ameaças nos duelos (agora: ${duelosTxt(d.atual)})`);
    if (m.no_time) porque.push(`${esc(m.nome)} já está no seu time`);
    else if (d.pior_do_time) porque.push(m.entra ? `para o seu time, ${esc(m.nome)} tem nota maior que ${esc(d.pior_do_time.nome)}, o mais fraco dele` : `para o seu time, ${esc(m.nome)} fica abaixo de ${esc(d.pior_do_time.nome)}, o mais fraco dele`);
    else if (!temNick) porque.push(m.entra ? 'a espécie vai bem no meta' : 'a espécie perde mais do que ganha no meta');
    titulo = `<span class="${cls}">${d.finais.length > 1 ? `Melhor caminho: ${esc(m.nome)}. ` : ''}${txt}.</span> ${porque.join('; ')}.`;
  }
  const cab = `<tr><th>Forma</th><th class="num" title="Poder no PvP (o do ginásio): acima do Nv 150 o nível é achatado">⚔ PvP</th><th class="num">${temNick ? 'Nota p/ o time' : 'Nota no meta'}</th><th class="num">Taxa no meta</th>${temNick ? '<th class="num" title="Duelos 1×1 do comparador do jogo contra as suas 5 ameaças, no nível em que elas aparecem nas suas partidas">Duelos</th>' : ''}<th class="num">Tempo até o PvP</th><th class="num" title="Anúncios ativos da forma final, mesma condição de shiny, nível pelo menos o do seu no PvP (mínimo 150) e nota parecida (até 0,05 abaixo da projetada): o menor preço e quantos">Pronto na loja</th><th>Veredito</th></tr>`;
  const time = d.time.length ? `Seu time: ${d.time.map((t) => `${esc(t.nome)} <span class="aviso">(${t.pontos > 0 ? '+' : ''}${nf(2).format(t.pontos)})</span>`).join(', ')}.` : '';
  const rivais = d.ameacas.length ? ` Duelos contra ${d.ameacas.map((a) => `${esc(a.nome)} Nv ${nf(0).format(a.nivel)}`).join(', ')} (rival típico: IV 16, qualidade 1, P1).` : '';
  const quem = temNick ? `Para <b>${esc(d.nick)}</b> (${esc(d.rank || NOME_FAIXA[d.faixa] || d.faixa)}, meta de ${esc(NOME_FAIXA[d.faixa] || d.faixa)}).`
    : `Sem nick salvo: só o meta de ${esc(NOME_FAIXA[d.faixa] || d.faixa)}. Analise o seu nick uma vez na sub-aba PvP para cruzar com o seu time e as suas ameaças.`;
  return `<h4 class="pke-tit">Vale evoluir para o PvP? <button type="button" class="chip pke-btn" id="pke-pvp-forcar" title="Relê o seu perfil e o meta no Tracker">Atualizar</button></h4>
    <p style="margin:4px 0">${titulo}</p>
    <div class="tabela-wrap"><table class="tabela">${cab}${linha(d.atual, null)}${d.finais.map((f) => linha(f, f)).join('')}</table></div>
    <p class="aviso" style="margin:4px 0 0">${quem} ${time}${rivais} No PvP o nível acima do 150 é achatado (Nv ${d.nivel_rivais ? `${nf(0).format(d.nivel_rivais)} luta como ${nf(0).format(d.nivel_arena_rivais)}` : '300 luta como 205'}), então evoluir pesa mais que subir. O ranqueado pede Nv ${d.nivel_min}.${d.velho ? ' <span class="margem-neg">O Tracker não respondeu: dados da última leitura.</span>' : ''}</p>`;
}
function ligarEvolucao() {
  $('#pke-treinador').value = lerLocal('pk_treinador');
  $('#pke-hora').value = lerLocal('pk_valor_hora');
  $('#pke-form').addEventListener('submit', (e) => analisarEvolucao(e));
  $('#pke-ler').addEventListener('click', colarFicha);
  $('#pke-corpo').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copiar-ficha]');
    if (!b || !ultimaEvolucao) return;
    const i = +b.dataset.copiarFicha;
    const nivel = +$(`[data-nivel-ficha="${i}"]`).value;
    const ok = await copiarTexto(fichaSimulada(ultimaEvolucao, ultimaEvolucao.finais[i], nivel));
    b.textContent = ok ? 'Copiada!' : 'Não deu para copiar';
    setTimeout(() => { b.textContent = 'Copiar ficha simulada'; }, 2000);
  });
  // Mexeu no formulário: os stats da ficha colada não valem mais (a conta volta para a fórmula).
  // Treinador e "simular até" não mudam a ficha.
  $('#pke-form').addEventListener('input', (e) => {
    if (!['pke-treinador', 'pke-alvo', 'pke-hora'].includes(e.target.id)) fichaColada = null;
  });
  // "Evoluir" num anúncio da busca: abre a análise com a ficha dele.
  $('#pkb-tabela').addEventListener('click', (e) => {
    const b = e.target.closest('[data-evoluir]');
    if (!b) return;
    if ($('#pkb-treinador').value) $('#pke-treinador').value = $('#pkb-treinador').value;
    mostrarSubPk('evolucao');
    analisarEvolucao(null, b.dataset.evoluir);
  });
}

function ligarPokemon() {
  $('#pkb-obj').innerHTML = Object.entries(OBJETIVOS_PK).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  $('#pkb-treinador').value = lerLocal('pk_treinador');
  $('#pkb-transf').value = lerLocal('pk_transferir');
  explicaPadraoPk = $('#pkb-explica').innerHTML;
  $('#pkb-obj').addEventListener('change', trocarObjetivoPk);
  $('#pkb-tipo').innerHTML = '<option value="">qualquer</option>' + Object.entries(TIPOS_PK).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  $('#pkb-form').addEventListener('submit', buscarPk);
  $('#pkb-atualizar').addEventListener('click', () => acompanharLojaPk(true));
  acompanharLojaPk();
  ligarPvp();
  ligarEvolucao();
  $$('[data-pksub]').forEach((b) => b.addEventListener('click', () => mostrarSubPk(b.dataset.pksub)));
  $$('[data-pkdias]').forEach((b) => b.addEventListener('click', () => {
    estado.pkdias = +b.dataset.pkdias;
    $$('[data-pkdias]').forEach((x) => x.classList.toggle('ativa', x === b));
    carregarPadroesPk();
  }));
  $('#pkp-especies').addEventListener('click', (e) => {
    const l = e.target.closest('[data-pkesp]');
    if (!l) return;
    $('#pkb-esp').value = l.dataset.pkesp;
    $('#pkb-moeda').value = estado.moeda;
    mostrarSubPk('buscar');
    buscarPk();
  });
}

let tPk = null;
async function carregarPokemon() {
  const d = await api('/api/pokemon', { busca: $('#pk-busca').value.trim(), moeda: $('#pk-moeda').value, shiny: $('#pk-shiny').checked ? 1 : '', limite: 300 });
  $('#pk-tabela').innerHTML = `
    <tr><th>Quando</th><th>Pokémon</th><th class="num">Nv</th><th>Shiny</th><th class="num">IV</th><th class="num">P</th><th class="num">Qual.</th><th class="num">Nota</th><th class="num">Preço</th><th>Vendedor → comprador</th></tr>
    ${d.vendas.map((v) => `<tr>
      <td>${fDiaHora.format(v.t)}</td><td>${esc(v.especie)}</td><td class="num">${v.nivel ?? '—'}</td>
      <td>${v.shiny ? '<span class="tag shiny">shiny</span>' : ''}</td><td class="num">${v.iv ?? '—'}</td><td class="num">${v.potencia ?? '—'}</td>
      <td class="num">${v.qualidade != null ? nf(3).format(v.qualidade) : '—'}</td><td class="num">${v.nota != null ? nf(3).format(v.nota) : '—'}</td>
      <td class="num">${htmlPreco(v.preco, v.moeda)}</td><td>${esc(v.vendedor)} → ${esc(v.comprador)}</td></tr>`).join('') || '<tr><td colspan="10">Nenhuma venda.</td></tr>'}`;
}

// ------------------------------------------------------------------ status do coletor
async function carregarStatus() {
  try {
    const s = await api('/api/status');
    const led = $('#status .led');
    const ult = s.ultimo_export ? s.ultimo_export.split(' ')[1] : null;
    $('#status-txt').textContent = ult ? `export ${ult} · próximo ${s.proximo_export === 'agora' ? 'agora' : s.proximo_export.split(' ')[1]}` : 'sem export ainda';
    // Atraso: comparar a venda mais recente com agora.
    const recente = s.venda_mais_recente ? Date.parse(s.venda_mais_recente.replace(' ', 'T') + ':00-03:00') : 0;
    const atraso = (Date.now() - recente) / 60000;
    led.className = 'led ' + (atraso < 90 ? 'ok' : atraso < 240 ? 'alerta' : 'ruim');
    $('#status').title = `Venda mais recente: ${s.venda_mais_recente} (${Math.round(atraso)} min atrás)`;
    $('#status-corpo').innerHTML = `
      <div class="calc-linha"><span>Vendas no banco</span><b>${nf(0).format(s.vendas_no_banco)} (${nf(0).format(s.vendas_com_ms)} com horário exato)</b></div>
      <div class="calc-linha"><span>Venda mais recente</span><b>${esc(s.venda_mais_recente)}</b></div>
      <div class="calc-linha"><span>Último export · próximo</span><b>${esc(s.ultimo_export)} · ${esc(s.proximo_export)}</b></div>
      <div class="calc-linha"><span>Vitrine (snapshots)</span><b>${esc(s.ultima_vitrine)} (${s.snapshots_vitrine})</b></div>
      <div class="calc-linha"><span>Buracos na coleta</span><b>${s.buracos}</b></div>
      ${s.buracos_lista.map((b) => `<div class="aviso">• faltam vendas antes de ${esc(b.antes_de)}</div>`).join('')}
      <pre>${esc(s.robo_log.join('\n'))}</pre>`;
  } catch (e) {
    $('#status .led').className = 'led ruim';
    $('#status-txt').textContent = e.desligado ? 'painel desligado: abra o iniciar.bat' : 'erro no painel: ' + e.message;
    $('#status').title = e.desligado
      ? 'O servidor do painel (python src/painel.py) não está rodando. Os números na tela são da última vez que ele respondeu.'
      : e.message;
  }
}

// ------------------------------------------------------------------ navegação
function mostrarAba(aba) {
  if (!['mercado', 'sinais', 'montagem', 'pokemon', 'cesta'].includes(aba)) aba = 'mercado';
  estado.aba = aba;
  $$('.abas .aba').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === aba));
  $$('.aba-corpo').forEach((s) => s.classList.toggle('hidden', s.id !== 'aba-' + aba));
  $('.moeda-toggle').classList.toggle('hidden', !['mercado', 'sinais', 'pokemon'].includes(aba));
  gravarHash();
  if (aba === 'sinais') carregarSinais();
  if (aba === 'montagem') carregarMontagem();
  if (aba === 'pokemon') mostrarSubPk(estado.pksub);
  if (aba === 'cesta') mostrarCesta();
  if (aba === 'mercado' && estado.ultimoItem) desenharGraficos(estado.ultimoItem);
}

function ligar() {
  pintarIcones();
  ligarControlesGrafico();
  ligarSinais();
  ligarSom();
  ligarPokemon();
  $$('.abas .aba').forEach((b) => b.addEventListener('click', () => mostrarAba(b.dataset.aba)));
  $$('.btn-moeda').forEach((b) => b.addEventListener('click', async () => {
    estado.moeda = b.dataset.moeda;
    $$('.btn-moeda').forEach((x) => x.classList.toggle('ativa', x === b));
    if (estado.aba === 'sinais') carregarSinais();
    if (estado.aba === 'pokemon' && estado.pksub === 'padroes') carregarPadroesPk();
    await carregarResumo();
    if (estado.item) selecionar(estado.item);
  }));
  $$('[data-janela]').forEach((b) => b.addEventListener('click', () => {
    estado.janela = b.dataset.janela;
    $$('[data-janela]').forEach((x) => x.classList.toggle('ativa', x === b));
    if (estado.item) selecionar(estado.item);
  }));
  $$('[data-ordem]').forEach((b) => b.addEventListener('click', () => {
    estado.ordem = b.dataset.ordem;
    $$('[data-ordem]').forEach((x) => x.classList.toggle('ativa', x === b));
    desenharLista();
  }));
  $$('[data-fonte]').forEach((b) => b.addEventListener('click', () => {
    estado.fonte = b.dataset.fonte;
    $$('[data-fonte]').forEach((x) => x.classList.toggle('ativa', x === b));
    carregarMontagem();
  }));
  $('#busca').addEventListener('input', (e) => { estado.busca = e.target.value; desenharLista(); });
  $('#categorias').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    estado.categoria = b.dataset.cat;
    gravarHash();
    desenharLista();
  });
  $$('[data-tipo]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.tipo === 'pokemon') mostrarAba('pokemon'); }));
  $('#lista').addEventListener('click', (e) => {
    const v = e.target.closest('[data-vender]');
    if (v) return abrirVenda(v.dataset.vender);
    const b = e.target.closest('.linha-item');
    if (b) selecionar(b.dataset.nome);
  });
  ligarVenda();
  ligarCesta();
  const pk = () => { clearTimeout(tPk); tPk = setTimeout(carregarPokemon, 250); };
  $('#pk-busca').addEventListener('input', pk);
  $('#pk-moeda').addEventListener('change', pk);
  $('#pk-shiny').addEventListener('change', pk);
  $('#status').addEventListener('click', () => $('#status-pop').classList.toggle('hidden'));
  let tr = null;
  addEventListener('resize', () => { clearTimeout(tr); tr = setTimeout(() => estado.ultimoItem && estado.aba === 'mercado' && desenharGraficos(estado.ultimoItem), 150); });
}

async function iniciar() {
  lerHash();
  ligar();
  $$('.btn-moeda').forEach((x) => x.classList.toggle('ativa', x.dataset.moeda === estado.moeda));
  $$('[data-janela]').forEach((x) => x.classList.toggle('ativa', x.dataset.janela === estado.janela));
  carregarStatus();
  await carregarResumo();
  if (estado.item && estado.ultimoItem?.nome !== estado.item) selecionar(estado.item);
  mostrarAba(estado.aba);
  setInterval(carregarStatus, 60_000); // o selo de status (e o aviso de painel desligado) a cada minuto
  setInterval(async () => { // a cada 5 min, acompanha o coletor
    carregarStatus();
    await carregarResumo();
    if (estado.item && estado.aba === 'mercado') selecionar(estado.item);
    if (estado.aba === 'sinais') carregarSinais();
  }, 5 * 60_000);
}
iniciar();
