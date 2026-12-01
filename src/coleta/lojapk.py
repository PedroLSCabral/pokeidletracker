"""Loja de Pokémon: guarda os anúncios abertos lidos pelo robô (market.listar, 24 por página).

Cada varredura completa atualiza `pk_anuncios`: anúncio novo entra, anúncio visto de novo tem o
preço e o horário atualizados, e anúncio que sumiu (vendido, cancelado ou vencido) vira inativo.
"""
from __future__ import annotations

import json
import time

INTERVALO_MS = 3 * 3600_000       # uma varredura completa a cada 3 h
PAUSA_ENTRE_PAGINAS_S = 1.0       # ~270 páginas → ~5 min por varredura, leve para o servidor
# Botão "Atualizar loja" do painel: pede uma varredura fora da agenda, mas nunca antes de 15 min do
# começo da última (a leitura inteira são ~270 páginas; cliques seguidos não podem pesar no servidor).
PEDIDO_MIN_MS = 15 * 60_000
# Com a loja maior que as passadas alcançam, os anúncios do meio dos preços nunca são relidos: um
# anúncio que nenhuma varredura viu nas últimas 24 h sai da lista (se ainda estiver lá, volta quando
# for visto de novo).
VALIDADE_MS = 24 * 3600_000
ULTIMA_PAGINA = 200               # o servidor não passa da página 200 (pedir 240 devolve a 200 de novo)
# Por isso a varredura vai moeda por moeda e, se uma moeda passar de ~4.800 anúncios, lê também do
# mais caro para o mais barato até encontrar o que já viu. As duas passadas alcançam ~9.600; uma moeda
# maior que CABE_SEM_FATIAR é lida em fatias de potência (cada fatia com as duas passadas).
CABE_SEM_FATIAR = 9000
POTENCIAS = (1, 2, 3, 4, 5)

# Os mesmos campos que a tela do jogo manda, todos "sem filtro".
FILTRO_TUDO = dict(
    tipo="pokemon", moeda="", busca="", ordem="recentes", criterios=[], elementos=[], categoria="",
    soShiny=False, soP5=False, soMega=False, soLendario=False, soTmElemental=False, soTmAoe=False,
    semOutland=False, nivelMin="", nivelMax="", potenciaMin="", potenciaMax="", ivMin="", ivMax="",
    qualidadeMin="", qualidadeMax="", notaMin="", notaMax="",
)

MOEDA = {"gold": "coins", "orb": "gems"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS pk_anuncios (
    id          INTEGER PRIMARY KEY,   -- id do anúncio no jogo
    pokemon_id  INTEGER,
    especie     TEXT,                  -- nome da espécie (ficha.nome)
    species_id  INTEGER,
    nivel       INTEGER,
    shiny       INTEGER,
    nota        REAL,
    poder       INTEGER,               -- força de combate calculada pelo jogo
    iv_total    INTEGER,
    ivs         TEXT,                  -- JSON {hp, atk, def, spAtk, spDef, speed}
    stats       TEXT,                  -- JSON dos atributos finais
    qualidade   REAL,
    potencia    INTEGER,
    tipos       TEXT,                  -- JSON ["FIRE", ...]
    refino      INTEGER,
    tm_elemental TEXT,
    tm_aoe      INTEGER,
    preco       INTEGER,
    moeda       TEXT,                  -- gems | coins
    vendedor    TEXT,
    criado_ms   INTEGER,
    expira_ms   INTEGER,
    favoritos   INTEGER,
    primeiro_ms INTEGER,               -- primeira vez que o robô viu o anúncio
    visto_ms    INTEGER,               -- última varredura em que ele estava lá
    ativo       INTEGER NOT NULL DEFAULT 1,
    sumiu_ms    INTEGER                -- varredura em que ele não estava mais
);
CREATE INDEX IF NOT EXISTS pk_anuncios_ativos ON pk_anuncios(ativo, moeda, preco);
CREATE INDEX IF NOT EXISTS pk_anuncios_especie ON pk_anuncios(especie, shiny);
CREATE TABLE IF NOT EXISTS pk_varreduras (
    snap_ms  INTEGER PRIMARY KEY,
    anuncios INTEGER,
    completa INTEGER
);
"""


def preparar(con) -> None:
    con.executescript(SCHEMA)


def _linha(a: dict, t0: int) -> tuple | None:
    f = a.get("ficha") or {}
    if a.get("tipo") != "pokemon" or not f:
        return None
    return (
        int(a["id"]), a.get("pokemonId"), f.get("nome"), f.get("speciesId"), f.get("level"),
        1 if f.get("shiny") else 0, f.get("nota"), f.get("poder"), f.get("ivTotal"),
        json.dumps(f.get("ivs") or {}), json.dumps(f.get("stats") or {}), f.get("quality"), f.get("potencia"),
        json.dumps(f.get("tipos") or []), f.get("refinoTotal"),
        json.dumps(f["tmElemental"]) if f.get("tmElemental") else None, 1 if f.get("tmAoe") else 0,
        a.get("preco"), MOEDA.get(a.get("moeda"), a.get("moeda")), a.get("vendedor"),
        a.get("criadoEm"), a.get("expiraEm"), a.get("favoritos"), t0, t0,
    )


def gravar(con, anuncios: list[dict], t0: int, completa: bool = False) -> int:
    """Grava um lote de anúncios vistos na varredura `t0`. Só na última chamada (`completa=True`)
    os anúncios que não apareceram viram inativos."""
    preparar(con)
    linhas = [x for x in (_linha(a, t0) for a in anuncios) if x]
    with con:
        con.executemany("""
            INSERT INTO pk_anuncios (id, pokemon_id, especie, species_id, nivel, shiny, nota, poder, iv_total, ivs,
                stats, qualidade, potencia, tipos, refino, tm_elemental, tm_aoe, preco, moeda, vendedor, criado_ms,
                expira_ms, favoritos, primeiro_ms, visto_ms, ativo, sumiu_ms)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,NULL)
            ON CONFLICT(id) DO UPDATE SET preco=excluded.preco, moeda=excluded.moeda, nivel=excluded.nivel,
                poder=excluded.poder, nota=excluded.nota, expira_ms=excluded.expira_ms, favoritos=excluded.favoritos,
                visto_ms=excluded.visto_ms, ativo=1, sumiu_ms=NULL""", linhas)
    return len(linhas)


def limpar(con, t0: int, regioes: list[dict]) -> int:
    """Marca como inativo o que não foi visto na varredura `t0` dentro das regiões lidas inteiras.
    Cada região é uma moeda (e, na leitura em fatias, uma `potencia`) com a faixa de preço coberta:
    `ate` (abaixo desse preço, da passada do mais barato; infinito = a região inteira) e `desde`
    (acima desse, da do mais caro). O preço exato da borda fica de fora (pode ter empate na página
    seguinte). Devolve quantos saíram."""
    sumiram = 0
    with con:
        for r in regioes:
            ate, desde = r.get("ate"), r.get("desde")
            if ate == float("inf"):
                faixa, args = "1", ()
            else:
                partes = [(c, v) for c, v in (("preco < ?", ate), ("preco > ?", desde)) if v is not None]
                if not partes:
                    continue
                faixa, args = " OR ".join(c for c, _ in partes), tuple(v for _, v in partes)
            onde, mais = "moeda = ?", (r["moeda"],)
            if r.get("potencia") is not None:
                onde, mais = onde + " AND potencia = ?", mais + (r["potencia"],)
            sumiram += con.execute(f"UPDATE pk_anuncios SET ativo=0, sumiu_ms=? WHERE ativo=1 AND visto_ms < ? "
                                   f"AND {onde} AND ({faixa})", (t0, t0, *mais, *args)).rowcount
    return sumiram


def finalizar(con, t0: int, total_visto: int, completa: bool) -> int:
    """Registra a varredura e marca como inativo o que saiu da loja (o que `limpar` já não marcou).
    Devolve quantos saíram aqui.

    Completa: tudo o que não foi visto saiu. Em qualquer caso, anúncio vencido (`expira_ms` no
    passado) ou sem ser visto há mais de `VALIDADE_MS` sai da lista."""
    preparar(con)
    sumiram = 0
    with con:
        if completa:
            sumiram += con.execute("UPDATE pk_anuncios SET ativo=0, sumiu_ms=? WHERE ativo=1 AND visto_ms < ?",
                                   (t0, t0)).rowcount
        # expira_ms vem em ms do jogo; o filtro > 1e12 descarta um valor em outra unidade.
        sumiram += con.execute("UPDATE pk_anuncios SET ativo=0, sumiu_ms=? WHERE ativo=1 AND visto_ms < ? "
                               "AND ((expira_ms > 1000000000000 AND expira_ms < ?) OR visto_ms < ?)",
                               (t0, t0, t0, t0 - VALIDADE_MS)).rowcount
        con.execute("INSERT OR REPLACE INTO pk_varreduras VALUES (?,?,?)", (t0, total_visto, int(completa)))
    return sumiram


# ---------------------------------------------------------------- leitura que caiu no meio
# O andamento fica na tabela `coleta`, chave `pokemon_parcial` (JSON): t0, partes feitas ("orb",
# "gold" ou "orb:3" = fatia P3), os totais e quantos foram vistos. Vale por RETOMAR_ATE_MS.

RETOMAR_ATE_MS = 3600_000        # depois de 1 h, recomeça do zero
RETOMAR_APOS_MS = 2 * 60_000     # espera depois de uma queda (a aba do Idle Deck religa em segundos)


def parcial(con) -> dict | None:
    """O andamento de uma leitura que não terminou, se ainda vale continuar."""
    r = con.execute("SELECT valor FROM coleta WHERE chave = 'pokemon_parcial'").fetchone()
    try:
        par = json.loads(r[0]) if r and r[0] else None
    except ValueError:
        return None
    if not par or time.time() * 1000 - par.get("t0", 0) > RETOMAR_ATE_MS:
        return None
    return par


def salvar_parcial(con, par: dict | None) -> None:
    valor = json.dumps(par | {"em": int(time.time() * 1000)}) if par else ""
    with con:
        con.execute("INSERT INTO coleta (chave, valor) VALUES ('pokemon_parcial', ?) "
                    "ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor", (valor,))


def retomar_em(con) -> int:
    """Quando (ms) continuar a leitura que caiu, ou 0 se não há o que continuar."""
    par = parcial(con)
    if not par:
        return 0
    tentativa = _get(con, "pokemon_tentativa_em")
    return max(par.get("em", 0), tentativa) + RETOMAR_APOS_MS


# ---------------------------------------------------------------- leitura pedida pelo painel
# O painel grava `pokemon_pedido_em` na tabela `coleta`; o robô vê na próxima volta (no máximo ~1 min,
# a vitrine o acorda a cada minuto) e faz a varredura. A agenda de 3 h continua contando da última.

def _get(con, chave: str) -> int:
    r = con.execute("SELECT valor FROM coleta WHERE chave = ?", (chave,)).fetchone()
    return int(r[0]) if r and r[0] is not None else 0


def pedido_pendente(con) -> int:
    """Quando (ms) a varredura pedida pelo painel pode começar, ou 0 se não há pedido em aberto."""
    pedido, tentativa = _get(con, "pokemon_pedido_em"), _get(con, "pokemon_tentativa_em")
    if pedido <= tentativa:   # já começou uma varredura depois do pedido
        return 0
    return max(pedido, tentativa + PEDIDO_MIN_MS)


def pedir_leitura(con, robo: dict | None = None) -> dict:
    """Pede ao robô uma varredura da loja agora. Responde quando ela pode começar."""
    t = int(time.time() * 1000)
    # Com uma leitura já andando, ou um pedido em aberto, não pede outra: só mostra o estado.
    if not situacao(con, robo)["lendo"] and not pedido_pendente(con):
        with con:
            con.execute("INSERT INTO coleta (chave, valor) VALUES ('pokemon_pedido_em', ?) "
                        "ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor", (str(t),))
    return situacao(con, robo)


def situacao(con, robo: dict | None = None) -> dict:
    """O estado da loja para o painel: última varredura, pedido em aberto e o progresso da leitura
    (de `robo`, o conteúdo de data/robo_agora.json)."""
    preparar(con)
    t = int(time.time() * 1000)
    ultima = con.execute("SELECT snap_ms, anuncios, completa FROM pk_varreduras ORDER BY snap_ms DESC LIMIT 1").fetchone()
    robo = robo or {}
    # O arquivo do robô só vale se foi escrito há pouco (um robô parado deixa a última fase lá).
    vivo = t - int(robo.get("atualizado_ms") or 0) < 5 * 60_000
    lendo = robo.get("loja") if vivo and robo.get("fase") == "loja" else None
    pendente = pedido_pendente(con)
    return {
        "varredura_ms": ultima[0] if ultima else None,
        "anuncios": ultima[1] if ultima else None,
        "completa": bool(ultima[2]) if ultima else None,
        "lendo": lendo and {k: lendo.get(k) for k in ("inicio_ms", "vistos", "total", "passada")},
        "pedido_em": pendente or None,
        "retomar_em": None if lendo else (retomar_em(con) or None),   # caiu no meio: continua nessa hora
        # Ligado ao jogo: numa tarefa ou esperando a próxima ("desconectado, esperando…" não conta).
        "robo_ligado": vivo and (robo.get("fase") in ("export", "vitrine", "loja", "alertas")
                                 or str(robo.get("detalhe") or "").startswith("conectado")),
    }
