"""Planejar o time de PvP: a melhor compra para um orçamento, a sobra e o acompanhamento do time novo.

Tudo roda no simulador de luta (`analise/simulador_pvp.py`) contra times reais:
- **Seu time:** o da sua última partida no Tracker. Os stats de cada um saem do anúncio que você comprou
  quando dá para achar (mesma espécie e a mesma vida por nível do registro: aí são exatos) ou, sem anúncio,
  medidos pelos golpes das suas partidas. Os que já apareceram nas suas partidas e não estão no time ficam
  na **reserva** (custam 0 na busca); dá para acrescentar um Pokémon seu pelo número do anúncio e marcar
  quem você vendeu.
- **Amostra do ranking:** jogadores de várias alturas do ladder da semana (do #1 ao ~#3.200), 2 partidas de
  cada, com os dois times medidos pelo registro golpe a golpe. Fica guardada 24 h (~160 pedidos ao Tracker,
  1,5 s entre eles: a primeira vez leva uns 4 min).
- **Rank equivalente:** a posição em que o time empata (50%) contra a amostra (`simulador_pvp.posicao_empate`).
- **Busca:** cada anúncio de gemas que cabe no orçamento, em cada vaga (triagem rápida contra os rivais da sua
  altura, depois mais lutas para os melhores); depois combinações de 2 a N trocas em feixe. O resultado traz
  o preço justo de cada anúncio (o mesmo da busca de Pokémon), o vencimento e o aviso do selo ▼ (quem passou
  pelo leilão de banidos bate 10% menos para sempre; o banco não guarda isso).
- **Sobra:** a próxima troca que cabe no que sobra (com aviso quando está bem acima do preço justo) e o
  anúncio de mais XP/h para a hunt, com a trava de HUNT (nível de treinador + 5; no PvP ela não existe).
- **Acompanhamento:** "Marquei o time novo" guarda o ponto de partida; o robô junta as suas partidas a cada
  20 min (o Tracker só mostra as 20 últimas) e o painel mostra a evolução e quantas o time antigo venceria
  contra os mesmos rivais (simulação calibrada pelas partidas reais do time antigo).

As contas pesadas rodam numa thread do painel, com progresso (`iniciar` / `estado`).
"""
from __future__ import annotations

import json
import math
import random
import threading
import time
import traceback
import urllib.parse

from analise import arena, pvp
from analise import simulador_pvp as sim

PARTIDA_TTL_S = 30 * 86400          # o registro de uma partida não muda
AMOSTRA_TTL_S = 24 * 3600
AMOSTRA_FORCAR_MIN_S = 3600         # "renovar a amostra" à mão: no máximo 1 vez por hora
LADDER_PAGINAS = 40                 # páginas de 100 do ranking (#1 a ~#4.000), para a posição de cada nick
FAIXAS_AMOSTRA = ((1, 300, 3), (300, 700, 4), (700, 1000, 4), (1000, 1500, 6), (1500, 2000, 6),
                  (2000, 2500, 5), (2500, 3300, 4), (3300, 4000, 3))   # (de, até, jogadores sorteados)
PERTO_EXTRA = 12                    # jogadores a mais perto da sua posição (÷1,69 a ×1,69)
PARTIDAS_POR_JOGADOR = 2
PARTIDA_MAX_IDADE_S = 36 * 3600     # só partidas recentes: o ranking fica mais forte ao longo da semana
RIVAIS_DO_DONO = 40                 # os rivais das suas últimas partidas entram na amostra
JANELA_PERTO = 1.3                  # "perto" de uma posição: ÷1,3 a ×1,3
DENSIDADE_MIN = 12                  # times de cada lado da previsão para confiar nela
REFORCO_JOGADORES = 8               # jogadores a mais quando a previsão cai num buraco da amostra
MARGEM_REAMOSTRAS = 100
REAL_MIN_PARTIDAS = 15
MAX_TROCAS = 5
NSIM_TRIAGEM, NSIM_MEIO, NSIM_FINAL = 1, 2, 4
RIVAIS_TRIAGEM = 36
RIVAIS_PRE, PASSAM_PRE = 12, 900   # pré-triagem barata: 12 rivais; só os 900 melhores vão à triagem
SOBRA_OPCOES = 120                  # na sobra, só as opções que foram melhor na pré-triagem
ACIMA_DO_JUSTO = 1.3                # pedir 30% acima do justo já é caro
NSIM_ACOMPANHAR = 24
COLETA_A_CADA_MS = 20 * 60_000      # o robô junta as partidas de quem marcou um time

SCHEMA = """
CREATE TABLE IF NOT EXISTS pvp_meus (          -- ajustes à mão nos Pokémon do dono (planejar time)
    nick       TEXT NOT NULL,
    chave      TEXT NOT NULL,                  -- 'sid:<espécie>' (visto nas partidas) ou 'anuncio:<id>'
    anuncio_id INTEGER,                        -- anúncio comprado (stats exatos)
    fora       INTEGER NOT NULL DEFAULT 0,     -- vendi / não usar
    no_time    INTEGER NOT NULL DEFAULT 0,     -- time escolhido à mão (no lugar do da última partida)
    ms         INTEGER,
    PRIMARY KEY (nick, chave)
);
CREATE TABLE IF NOT EXISTS pvp_marcos (        -- "Marquei o time novo": o ponto de partida
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    nick        TEXT NOT NULL,
    ms          INTEGER NOT NULL,
    posicao     INTEGER, pontos INTEGER, vitorias INTEGER, derrotas INTEGER,
    desde_em    TEXT,                          -- 1ª partida do time novo (UTC, como o Tracker)
    time_novo   TEXT,                          -- JSON: [{sid, nome, shiny}]
    time_antigo TEXT,                          -- JSON: lutadores do time antigo (para simular)
    antigo_em   TEXT                           -- JSON: partidas do time antigo usadas na calibração
);
CREATE TABLE IF NOT EXISTS pvp_placar (        -- retratos do rank de quem marcou um time (a cada coleta)
    nick TEXT NOT NULL, ms INTEGER NOT NULL, posicao INTEGER, pontos INTEGER, vitorias INTEGER, derrotas INTEGER,
    PRIMARY KEY (nick, ms)
);
CREATE TABLE IF NOT EXISTS pvp_planos (        -- a última recomendação (para marcar o que saiu da loja)
    nick TEXT NOT NULL, ms INTEGER NOT NULL, orcamento REAL, json TEXT NOT NULL,
    PRIMARY KEY (nick, ms)
);
CREATE TABLE IF NOT EXISTS pvp_amostra (       -- times do ranking medidos (rank equivalente)
    ms INTEGER PRIMARY KEY, json TEXT NOT NULL
);
"""


def preparar(con) -> None:
    tem = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    if not {"pvp_meus", "pvp_marcos", "pvp_placar", "pvp_planos", "pvp_amostra"} <= tem:
        con.executescript(SCHEMA)
    pvp.preparar(con)


def _agora_ms() -> int:
    return int(time.time() * 1000)


# ---------------------------------------------------------------- partidas no Tracker

def _cinco(L: dict) -> bool:
    return bool(L.get("golpes")) and len((L.get("eu") or {}).get("pks") or []) == 5 \
        and len((L.get("ele") or {}).get("pks") or []) == 5


def partida(con, nick: str, em: str) -> dict | None:
    try:
        L = pvp.tracker(con, "partida", ttl_s=PARTIDA_TTL_S, nick=nick, em=em)
    except pvp.ErroPvP:
        return None
    return L if L.get("golpes") else None


def coletar_partidas(con, nick: str, progresso=None) -> dict:
    """Lê as 20 últimas partidas do nick e baixa o registro golpe a golpe das que ainda não estão guardadas.
    Devolve o resumo da lista (`partidas`), já com o rank do perfil."""
    lista = pvp.tracker(con, "partidas", ttl_s=60, nick=nick)
    itens = lista.get("partidas") or []
    guardadas = {L["em"] for L in partidas_guardadas(con, nick)}
    falta = [x for x in itens if x.get("em") and x["em"] not in guardadas]
    for k, x in enumerate(falta):
        if progresso:
            progresso(f"lendo suas partidas no Tracker ({k + 1}/{len(falta)})", k, len(falta))
        partida(con, nick, x["em"])
    return lista


def partidas_guardadas(con, nick: str) -> list[dict]:
    """Os registros de partida do nick que já estão no cache, da mais antiga para a mais nova."""
    fim = "&nick=" + urllib.parse.quote_plus(nick)
    out = []
    for (js,) in con.execute("SELECT json FROM pvp_cache WHERE chave LIKE 'partida?em=%' AND substr(chave, -?) = ?",
                             (len(fim), fim)):
        try:
            L = json.loads(js)
        except ValueError:
            continue
        if _cinco(L):
            out.append(L)
    out.sort(key=lambda L: L["em"])
    return out


# ---------------------------------------------------------------- os Pokémon do dono

def _casar_anuncio(con, R, p: dict, usados: set, medido: dict | None = None):
    """O anúncio que deu este Pokémon do registro: mesma espécie e shiny, a mesma vida por nível (até 0,15%)
    e, entre esses, o de ATK e DEF mais parecidos com os medidos nas partidas (até ~15% de diferença).
    Sem medida, só aceita se todos os que batem a vida forem o mesmo Pokémon."""
    cands = []
    for r in con.execute("""SELECT * FROM pk_anuncios WHERE species_id = ? AND stats IS NOT NULL AND nivel >= ?
                            ORDER BY ativo, COALESCE(sumiu_ms, visto_ms) DESC""", (p["id"], arena.NIVEL_MIN_PVP)):
        if r["id"] in usados or bool(r["shiny"]) != bool(p.get("shiny")):
            continue
        try:
            s = json.loads(r["stats"])
        except ValueError:
            continue
        erro = abs(s["hp"] / r["nivel"] * p["nivel"] * 18 - p["hp"]) / max(1, p["hp"])
        if erro <= 0.0015:
            cands.append((erro, r, s))
    if not cands:
        return None
    if medido is None:
        return min(cands, key=lambda c: c[0])[1] if len({c[1]["pokemon_id"] for c in cands}) == 1 else None
    b = R.esp[p["id"]]["b"]
    principal = "atk" if b[1] >= b[3] else "spAtk"
    chave_lut = {"atk": "atk", "spAtk": "spa", "def": "def", "spDef": "spd"}
    melhor = None
    for erro, r, s in cands:
        d = sum(abs(math.log(max(s[k] / r["nivel"] * p["nivel"], 1e-6) / max(medido[chave_lut[k]], 1e-6)))
                for k in (principal, "def", "spDef")) / 3
        if melhor is None or d < melhor[0]:
            melhor = (d, r)
    return melhor[1] if melhor[0] <= 0.15 else None


def _lutador_de_anuncio_no_nivel(R, r, nivel_arena: int, hp18: int | None = None) -> dict:
    s = json.loads(r["stats"])
    iv = json.loads(r["ivs"]) if r["ivs"] else {}
    st = {k: s[k] / r["nivel"] * nivel_arena for k in ("hp", "atk", "def", "spAtk", "spDef")}
    z = None
    if r["tm_elemental"]:
        try:
            z = json.loads(r["tm_elemental"])
        except (ValueError, TypeError):
            z = r["tm_elemental"]
    return sim.lutador(R, r["species_id"], nivel_arena, st, int(iv.get("speed") or 16),
                       z if isinstance(z, str) else None, hp18=hp18)


def _media_log(luts: list[dict]) -> dict:
    """Junta as medidas de várias partidas do mesmo Pokémon (média geométrica dos stats por nível)."""
    ult = luts[-1]
    ps = [sim.por100(x) for x in luts]
    m = {k: math.exp(sum(math.log(max(p[k], 1e-6)) for p in ps) / len(ps)) for k in ("atk", "def", "spAtk", "spDef")}
    f = ult["lvl"] / 100
    out = dict(ult)
    out.update(atk=m["atk"] * f, **{"def": m["def"] * f}, spa=m["spAtk"] * f, spd=m["spDef"] * f)
    return out


def _info(lut: dict, **extra) -> dict:
    """O que a página mostra de um lutador."""
    return {"sid": lut["sid"], "nome": lut["nome"], "shiny": bool(lut.get("shiny")), "nivel_arena": int(lut["lvl"]),
            "z": lut.get("z"), "passiva": sim.NOME_PASSIVA.get(sim.PASSIVAS[lut["pas"]]) if lut["pas"] >= 0 else None,
            "chuva": bool(lut.get("rec")), **extra}


def meus_pokemon(con, R, nick: str, logs: list[dict]) -> dict:
    """O time (o da última partida, ou o escolhido à mão) e a reserva, como lutadores com origem."""
    preparar(con)
    ajustes = {r["chave"]: dict(r) for r in con.execute("SELECT * FROM pvp_meus WHERE nick = ?", (nick,))}
    usados: set = set()
    conhecidos: dict[str, dict] = {}
    avisos = []
    # Do mais novo para o mais antigo: cada espécie fica com o registro mais recente.
    por_sid: dict[int, list] = {}
    for L in reversed(logs):
        for i, p in enumerate(L["eu"]["pks"]):
            por_sid.setdefault(p["id"], []).append((L, i))
    medidas_cache: dict = {}

    def medida(L):
        if L["em"] not in medidas_cache:
            medidas_cache[L["em"]] = sim.medir_partida(R, L)
        return medidas_cache[L["em"]]

    # 1º a medida de cada um pelas partidas; com ela, o anúncio que você comprou (stats exatos).
    brutos: dict = {}
    for sid, onde in por_sid.items():
        if sid not in R.esp:
            continue
        luts = []
        for L, i in onde[:4]:
            m = medida(L)
            if m:
                luts.append(m[0][i])
        if luts:
            brutos[sid] = _media_log(list(reversed(luts)))
    for sid, onde in por_sid.items():
        if sid not in R.esp:
            continue
        L, i = onde[0]
        p = L["eu"]["pks"][i]
        aj = ajustes.get(f"sid:{sid}") or {}
        r = None
        if aj.get("anuncio_id"):
            r = con.execute("SELECT * FROM pk_anuncios WHERE id = ?", (aj["anuncio_id"],)).fetchone()
        if r is None:
            r = _casar_anuncio(con, R, p, usados, brutos.get(sid))
        if r is not None and r["stats"]:
            usados.add(r["id"])
            lut = _lutador_de_anuncio_no_nivel(R, r, p["nivel"], p["hp"])
            lut["shiny"] = bool(p.get("shiny"))
            conhecidos[f"sid:{sid}"] = {"lut": lut, "_anuncio": r["id"], "visto": L["em"]}
        elif sid in brutos:
            conhecidos[f"sid:{sid}"] = {"lut": brutos[sid], "_anuncio": None, "visto": L["em"]}
    # Os acrescentados à mão pelo anúncio.
    for chave, aj in ajustes.items():
        if not chave.startswith("anuncio:") or not aj.get("anuncio_id"):
            continue
        r = con.execute("SELECT * FROM pk_anuncios WHERE id = ?", (aj["anuncio_id"],)).fetchone()
        lut = sim.lutador_do_anuncio(R, r) if r else None
        if lut:
            usados.add(r["id"])
            lut["shiny"] = bool(r["shiny"])
            conhecidos[chave] = {"lut": lut, "_anuncio": r["id"], "visto": None}
        else:
            avisos.append(f"o anúncio #{aj['anuncio_id']} não está no banco (ou é abaixo do Nv 150)")
    ult = [p["id"] for p in logs[-1]["eu"]["pks"]] if logs else []
    manual = [c for c, aj in ajustes.items() if aj.get("no_time") and not aj.get("fora") and c in conhecidos]
    if len(manual) == 5:
        chaves_time = manual
    else:
        chaves_time = [f"sid:{s}" for s in ult if f"sid:{s}" in conhecidos]
    itens = []
    for chave, c in conhecidos.items():
        aj = ajustes.get(chave) or {}
        lut = c["lut"]
        lut["chave"] = chave
        lut["anuncio"] = c["_anuncio"]
        itens.append({"chave": chave, "lut": lut, "fora": bool(aj.get("fora")), "no_time": chave in chaves_time,
                      "exato": bool(c["_anuncio"]), "visto": c["visto"]})
    time_ = [next(x for x in itens if x["chave"] == k) for k in chaves_time]
    reserva = [x for x in itens if not x["no_time"] and not x["fora"]]
    fora = [x for x in itens if x["fora"] and not x["no_time"]]
    return {"time": time_, "reserva": reserva, "fora": fora, "anuncios_meus": usados, "avisos": avisos,
            "manual": len(manual) == 5}


def ajustar_meus(con, b: dict) -> dict:
    """POST /api/pvp/planejar/meus: {nick, acao: add|fora|volta|time|auto, anuncio, chave, chaves}."""
    preparar(con)
    nick = str(b.get("nick") or "").strip()[:20]
    if not nick:
        raise ValueError("falta o nick")
    acao = b.get("acao")
    t = _agora_ms()
    if acao == "add":
        aid = int(b.get("anuncio") or 0)
        if not con.execute("SELECT 1 FROM pk_anuncios WHERE id = ?", (aid,)).fetchone():
            raise ValueError(f"o anúncio #{aid} não está no banco")
        con.execute("INSERT OR REPLACE INTO pvp_meus (nick, chave, anuncio_id, ms) VALUES (?,?,?,?)",
                    (nick, f"anuncio:{aid}", aid, t))
    elif acao in ("fora", "volta"):
        chave = str(b.get("chave") or "")
        con.execute("INSERT INTO pvp_meus (nick, chave, ms) VALUES (?,?,?) ON CONFLICT(nick, chave) DO NOTHING",
                    (nick, chave, t))
        con.execute("UPDATE pvp_meus SET fora = ?, no_time = 0, ms = ? WHERE nick = ? AND chave = ?",
                    (1 if acao == "fora" else 0, t, nick, chave))
    elif acao == "time":
        chaves = [str(c) for c in b.get("chaves") or []][:5]
        if len(chaves) != 5:
            raise ValueError("escolha 5 Pokémon para o time")
        con.execute("UPDATE pvp_meus SET no_time = 0 WHERE nick = ?", (nick,))
        for c in chaves:
            con.execute("INSERT INTO pvp_meus (nick, chave, ms) VALUES (?,?,?) ON CONFLICT(nick, chave) DO NOTHING",
                        (nick, c, t))
            con.execute("UPDATE pvp_meus SET no_time = 1, fora = 0 WHERE nick = ? AND chave = ?", (nick, c))
    elif acao == "auto":
        con.execute("UPDATE pvp_meus SET no_time = 0 WHERE nick = ?", (nick,))
    else:
        raise ValueError("ação desconhecida")
    con.commit()
    return {"ok": True}


# ---------------------------------------------------------------- amostra do ranking

def _ladder(con, progresso=None) -> tuple[dict, int]:
    """Posição de cada nick no ranking de agora (páginas de 100, até ~#4.000), pelo cache de 1 h."""
    pos: dict[str, int] = {}
    ms = 0
    for pg in range(LADDER_PAGINAS):
        if progresso:
            progresso(f"lendo o ranking de hoje (página {pg + 1} de {LADDER_PAGINAS})", pg, LADDER_PAGINAS)
        try:
            lad = pvp.tracker(con, "ladder", ttl_s=3600, pagina=pg, limite=100)
        except pvp.ErroPvP:
            break
        linhas = lad.get("linhas") or []
        if not linhas:
            break
        ms = max(ms, int(lad.get("_ms") or 0))
        for j in linhas:
            if j.get("nick") and j.get("posicao"):
                pos.setdefault(j["nick"].lower(), int(j["posicao"]))
    return pos, ms


def _medir_jogadores(con, R, d: dict, nicks: list[tuple[str, int]], dono: str, progresso=None, rotulo="") -> int:
    """Mede os times das partidas recentes de cada jogador (o dele e o do rival, com a posição de hoje de cada
    um) e acrescenta em `d["times"]`. Devolve quantos times entraram."""
    limite = time.strftime("%Y-%m-%dT%H:%M", time.gmtime(time.time() - PARTIDA_MAX_IDADE_S))
    posicoes = d["posicoes"]
    vistos = {(t.get("nick", ""), tuple(sorted(p["sid"] for p in t["time"]))) for t in d["times"]}
    usados = set(d.setdefault("jogadores", []))
    antes = len(d["times"])
    for k, (nk, p) in enumerate(nicks):
        if progresso:
            progresso(f"medindo times do ranking{rotulo} (#{p}, {k + 1}/{len(nicks)})", k, len(nicks))
        usados.add(nk.lower())
        try:
            ps = pvp.tracker(con, "partidas", ttl_s=1800, nick=nk)
        except pvp.ErroPvP:
            continue
        n = 0
        for x in ps.get("partidas") or []:
            if n >= PARTIDAS_POR_JOGADOR:
                break
            if (x.get("em") or "") < limite:
                continue
            if len((x.get("eu") or {}).get("pks") or []) != 5 or len((x.get("ele") or {}).get("pks") or []) != 5:
                continue
            L = partida(con, nk, x["em"])
            if not L or not _cinco(L):
                continue
            m = sim.medir_partida(R, L)
            if not m:
                continue
            n += 1
            for lado, t in enumerate(m):
                quem = ((L["eu"] if lado == 0 else L["ele"]).get("nick") or "").lower()
                q = posicoes.get(quem)
                chave = (quem, tuple(sorted(z["sid"] for z in t)))
                if not q or quem == dono or chave in vistos:
                    continue
                vistos.add(chave)
                d["times"].append({"pos": q, "time": t, "nick": quem})
    d["jogadores"] = sorted(usados)
    return len(d["times"]) - antes


def _rivais_do_dono(R, d: dict, logs: list[dict], dono: str) -> int:
    """Os rivais reais das suas últimas partidas (posição de hoje): caem bem perto de onde você está."""
    limite = time.strftime("%Y-%m-%dT%H:%M", time.gmtime(time.time() - PARTIDA_MAX_IDADE_S))
    vistos = {(t.get("nick", ""), tuple(sorted(p["sid"] for p in t["time"]))) for t in d["times"]}
    antes = len(d["times"])
    for L in [L for L in logs if L["em"] >= limite][-RIVAIS_DO_DONO:]:
        quem = (L["ele"].get("nick") or "").lower()
        q = d["posicoes"].get(quem)
        if not q or quem == dono:
            continue
        m = sim.medir_partida(R, L)
        if not m:
            continue
        chave = (quem, tuple(sorted(z["sid"] for z in m[1])))
        if chave in vistos:
            continue
        vistos.add(chave)
        d["times"].append({"pos": q, "time": m[1], "nick": quem, "rival": True})
    return len(d["times"]) - antes


def _guardar_amostra(con, d: dict) -> None:
    con.execute("INSERT OR REPLACE INTO pvp_amostra (ms, json) VALUES (?,?)", (d["ms"], json.dumps(d)))
    con.execute("DELETE FROM pvp_amostra WHERE ms < ?", (d["ms"] - 7 * 86400_000,))
    con.commit()


def ultima_amostra(con) -> dict | None:
    preparar(con)
    r = con.execute("SELECT json FROM pvp_amostra ORDER BY ms DESC LIMIT 1").fetchone()
    return json.loads(r[0]) if r else None


def amostra_ms(con) -> int | None:
    """Quando a amostra mais nova foi montada (sem carregar o JSON)."""
    preparar(con)
    return con.execute("SELECT MAX(ms) FROM pvp_amostra").fetchone()[0]


def renovar_amostra_do_robo(con) -> str | None:
    """Chamado pelo robô: com a amostra de mais de 20 h e alguém usando o planejador, monta a de hoje, para a
    previsão nunca sair de times de dias atrás."""
    ms = amostra_ms(con)
    if ms and time.time() - ms / 1000 < AMOSTRA_TTL_S - 4 * 3600 and "posicoes" in (ultima_amostra(con) or {}):
        return None
    r = con.execute("SELECT nick FROM pvp_planos ORDER BY ms DESC LIMIT 1").fetchone()
    if not r:
        return None
    with _cpu:
        d = amostra(con, sim.regras(), r[0], forcar=True, logs=partidas_guardadas(con, r[0]))
    return f"amostra do ranking renovada ({len(d['times'])} times)"


def amostra(con, R, nick: str = "", progresso=None, forcar: bool = False, logs: list[dict] | None = None) -> dict:
    """A referência do rank equivalente: times reais do ranking de HOJE, com a posição de hoje de quem usa.
    Jogadores sorteados por faixa (mais perto da sua posição), 2 partidas recentes de cada (o time dele e o do
    rival) e os rivais das suas próprias partidas. Vale 24 h; `forcar` renova (no máximo 1 vez por hora)."""
    preparar(con)
    velha = ultima_amostra(con)
    if velha and velha.get("times") and "posicoes" in velha:    # a do formato antigo (sem a posição do rival) vence já
        idade = time.time() - velha["ms"] / 1000
        if idade < AMOSTRA_TTL_S and (not forcar or idade < AMOSTRA_FORCAR_MIN_S):
            return velha
    dono = nick.lower()
    posicoes, ladder_ms = _ladder(con, progresso)
    if not posicoes:
        if velha and velha.get("times"):
            return velha                    # o Tracker não respondeu: fica a velha (a tela avisa a idade)
        raise pvp.ErroPvP("não consegui ler o ranking no Tracker")
    alvo = posicoes.get(dono)
    rnd = random.Random(int(time.time() // 86400))
    por_pos = sorted(((p, n) for n, p in posicoes.items() if n != dono))
    escolhidos: list[tuple[str, int]] = []
    for a, b, n in FAIXAS_AMOSTRA:
        v = [(nk, p) for p, nk in por_pos if a <= p < b]
        escolhidos += rnd.sample(v, min(n, len(v)))
    if alvo:                                 # mais gente perto de você, onde a previsão importa
        ja = {nk for nk, _p in escolhidos}
        v = [(nk, p) for p, nk in por_pos if alvo / JANELA_PERTO ** 2 <= p <= alvo * JANELA_PERTO ** 2 and nk not in ja]
        escolhidos += rnd.sample(v, min(PERTO_EXTRA, len(v)))
    escolhidos.sort(key=lambda x: x[1])
    d = {"ms": _agora_ms(), "ladder_ms": ladder_ms, "alvo": alvo, "posicoes": posicoes, "times": [], "jogadores": []}
    _medir_jogadores(con, R, d, escolhidos, dono, progresso)
    d["rivais_seus"] = _rivais_do_dono(R, d, logs or [], dono) if dono else 0
    if not d["times"]:
        if velha and velha.get("times"):
            return velha
        raise pvp.ErroPvP("a amostra do ranking veio vazia (o Tracker respondeu?)")
    _guardar_amostra(con, d)
    return d


def densidade(posicoes: list[int], p: int) -> dict:
    """Quantos times da amostra há perto de uma posição (÷1,3 a ×1,3), de cada lado."""
    abaixo = sum(1 for x in posicoes if p / JANELA_PERTO <= x < p)
    acima = sum(1 for x in posicoes if p <= x <= p * JANELA_PERTO)
    return {"abaixo": abaixo, "acima": acima, "baixa": min(abaixo, acima) < DENSIDADE_MIN}


def reforcar(con, R, d: dict, dono: str, p: int, progresso=None) -> int:
    """Previsão caiu num buraco da amostra: mede mais jogadores em volta dessa posição e guarda."""
    if not d.get("posicoes"):
        return 0
    usados = set(d.get("jogadores") or [])
    v = sorted(((nk, q) for nk, q in d["posicoes"].items()
                if p / JANELA_PERTO <= q <= p * JANELA_PERTO and nk not in usados and nk != dono), key=lambda x: x[1])
    if not v:
        return 0
    rnd = random.Random(p)
    lista = sorted(rnd.sample(v, min(REFORCO_JOGADORES, len(v))), key=lambda x: x[1])
    n = _medir_jogadores(con, R, d, lista, dono, progresso, rotulo=" perto da previsão")
    d["reforco"] = d.get("reforco", 0) + n
    if n:
        _guardar_amostra(con, d)
    return n


def margem(taxas: list[float], posicoes: list[int], n: int = MARGEM_REAMOSTRAS) -> list[int]:
    """A faixa de 80% da posição de empate, reamostrando os times da amostra (bootstrap). Cobre o acaso da
    amostra, não a mudança do ranking ao longo da semana."""
    k = len(taxas)
    if k < 10:
        return []
    rnd = random.Random(1)
    bs = []
    for _ in range(n):
        J = [rnd.randrange(k) for _ in range(k)]
        bs.append(sim.posicao_empate([taxas[i] for i in J], [posicoes[i] for i in J]))
    bs.sort()
    return [bs[n // 10], bs[n - 1 - n // 10]]


def pelo_real(logs: list[dict], comp: tuple, posicoes: dict) -> dict | None:
    """Onde o time empata pelas lutas reais dele: vitória ou derrota contra a posição de hoje de cada rival."""
    ys, ps = [], []
    for L in logs:
        if _comp(L) != comp:
            continue
        q = posicoes.get((L["ele"].get("nick") or "").lower())
        if q:
            ys.append(1.0 if L.get("venci") else 0.0)
            ps.append(q)
    if len(ys) < REAL_MIN_PARTIDAS:
        return None
    return {"empata": sim.posicao_empate(ys, ps), "margem": margem(ys, ps), "partidas": len(ys),
            "vitorias": int(sum(ys))}


# ---------------------------------------------------------------- candidatos da loja

def _forca(lut: dict) -> float:
    main = max(lut["atk"], lut["spa"])
    return lut["lvl"] * main * lut["hp"] * (lut["def"] + lut["spd"]) * (1.12 if lut["gap"] <= 750 else 1) \
        * (1.15 if lut.get("z") else 1)


def candidatos(con, R, orcamento: float, excluir: set, comps=None) -> list[dict]:
    """Os anúncios de gemas que cabem no orçamento, sem os dominados: dentro da mesma espécie (e Z), só
    fica um mais caro se for mais forte."""
    agora = _agora_ms()
    grupos: dict = {}
    for r in con.execute("""SELECT * FROM pk_anuncios WHERE ativo = 1 AND moeda = 'gems' AND preco > 0 AND preco <= ?
                            AND nivel >= ? AND stats IS NOT NULL""", (orcamento, arena.NIVEL_MIN_PVP)):
        if r["id"] in excluir or (r["expira_ms"] and r["expira_ms"] < agora):
            continue
        lut = sim.lutador_do_anuncio(R, r)
        if not lut:
            continue
        lut["shiny"] = bool(r["shiny"])
        lut["anuncio"] = r["id"]
        lut["chave"] = f"loja:{r['id']}"
        c = {"lut": lut, "preco": float(r["preco"]), "row": r, "forca": _forca(lut)}
        grupos.setdefault((r["species_id"], lut.get("z")), []).append(c)
    out = []
    for v in grupos.values():
        v.sort(key=lambda c: (c["preco"], -c["forca"]))
        mx = 0.0
        for c in v:
            if c["forca"] > mx * 1.01:
                out.append(c)
                mx = c["forca"]
    return out


def _anuncio_info(r, comps) -> dict:
    j = comps.preco_justo(r["especie"], r["shiny"], "gems", r["nivel"], r["nota"], r["potencia"]) if comps else None
    justo = round(j["justo"]) if j else None
    return {"id": r["id"], "preco": r["preco"], "nivel": r["nivel"], "justo": justo,
            "caro": bool(justo and r["preco"] > ACIMA_DO_JUSTO * justo),
            "justo_conf": j["confianca"] if j else None, "expira_ms": r["expira_ms"], "potencia": r["potencia"],
            "nota": r["nota"]}


# ---------------------------------------------------------------- busca

class _Busca:
    def __init__(self, av: sim.Avaliador, pos: list[int], base_p50: int, progresso=None):
        self.av = av
        self.pos = pos
        self.progresso = progresso
        alvo = math.log(max(base_p50, 30))
        w = [math.exp(-((math.log(max(p, 1)) - alvo) / 0.9) ** 2 / 2) for p in pos]
        s = sum(w) or 1
        self.w = [x / s for x in w]
        perto = sorted(range(len(pos)), key=lambda i: -self.w[i])
        self.idx_rapido = sorted(perto[:RIVAIS_TRIAGEM])
        wr = [self.w[i] for i in self.idx_rapido]
        self.w_rapido = [x / (sum(wr) or 1) for x in wr]
        self.idx_pre = sorted(perto[:RIVAIS_PRE])
        wp = [self.w[i] for i in self.idx_pre]
        self.w_pre = [x / (sum(wp) or 1) for x in wp]
        self.mem: dict = {}

    def nota(self, times: list[list[dict]], fase: int, etapa: str) -> list[float]:
        if fase < 0:
            idx, w, nsim = self.idx_pre, self.w_pre, NSIM_TRIAGEM
        elif fase == 0:
            idx, w, nsim = self.idx_rapido, self.w_rapido, NSIM_TRIAGEM
        else:
            idx, w, nsim = list(range(len(self.pos))), self.w, NSIM_MEIO

        def prog(a, b):
            if self.progresso:
                self.progresso(etapa, a, b)
        r = self.av.taxas(times, idx, nsim, prog)
        return [sum(a * b for a, b in zip(x, w)) for x in r]


def _chave_time(t) -> tuple:
    return tuple(sorted(x["chave"] for x in t))


def buscar(av, busca: _Busca, base: list[dict], opcoes: list[dict], orcamento: float, max_trocas: int) -> dict:
    """Trocas únicas (todas) e combinações (feixe). `opcoes`: [{lut, preco, ...}] (loja e reserva)."""
    singles = []
    for s in range(5):
        for k, o in enumerate(opcoes):
            if o["preco"] <= orcamento + 0.5 and o["lut"]["chave"] != base[s]["chave"] \
                    and o["lut"]["chave"] not in {x["chave"] for x in base}:
                singles.append((s, k))
    if not singles:
        return {"unicas": [], "combos": [], "pre": {}}
    ts = [[opcoes[k]["lut"] if q == s else x for q, x in enumerate(base)] for s, k in singles]
    vp = busca.nota(ts, -1, f"testando {len(ts)} trocas de 1 Pokémon")
    pre: dict[int, float] = {}          # a melhor nota de cada opção em qualquer vaga (para a sobra)
    for (s, k), v in zip(singles, vp):
        pre[k] = max(pre.get(k, -1.0), v)
    passam = sorted(range(len(singles)), key=lambda q: -vp[q])[:PASSAM_PRE]
    v0p = busca.nota([ts[q] for q in passam], 0, f"triagem das {len(passam)} melhores trocas")
    v0 = [-1.0] * len(singles)
    for q, v in zip(passam, v0p):
        v0[q] = v
    ordem = sorted(range(len(singles)), key=lambda q: (-v0[q], -vp[q]))
    top = ordem[:60]
    v1 = busca.nota([ts[q] for q in top], 1, "conferindo as melhores trocas")
    nota1 = {singles[q]: v for q, v in zip(top, v1)}
    unicas = sorted(nota1.items(), key=lambda kv: -kv[1])
    # melhores substitutos por vaga (da triagem), para montar combinações
    por_vaga: dict[int, list] = {s: [] for s in range(5)}
    for q in ordem:
        s, k = singles[q]
        if len(por_vaga[s]) < 10:
            por_vaga[s].append(k)
    combos = []
    feixe = [((), 0.0)]          # (trocas [(vaga, opção)], nota)
    melhor_ant = max(v1) if v1 else 0
    for n in range(1, max_trocas + 1):
        novos: dict = {}
        for trocas, _ in feixe:
            usadas = {s for s, _k in trocas}
            gasto = sum(opcoes[k]["preco"] for _s, k in trocas)
            chaves = {opcoes[k]["lut"]["chave"] for _s, k in trocas}
            for s in range(5):
                if s in usadas:
                    continue
                for k in por_vaga[s]:
                    o = opcoes[k]
                    if o["lut"]["chave"] in chaves or gasto + o["preco"] > orcamento + 0.5:
                        continue
                    tr = tuple(sorted(trocas + ((s, k),)))
                    novos[tr] = 0
        if not novos:
            break
        lista = list(novos)
        tl = []
        for tr in lista:
            t = list(base)
            for s, k in tr:
                t[s] = opcoes[k]["lut"]
            tl.append(t)
        if n == 1:
            notas = [nota1.get(tr[0], None) for tr in lista]
            falta = [q for q, x in enumerate(notas) if x is None]
            if falta:
                vv = busca.nota([tl[q] for q in falta], 0, "combinando")
                for q, x in zip(falta, vv):
                    notas[q] = x - 1     # só triagem: fica atrás das conferidas
        else:
            vv = busca.nota(tl, 0, f"combinando {n} trocas ({len(tl)} times)")
            o2 = sorted(range(len(tl)), key=lambda q: -vv[q])[:24]
            v2 = busca.nota([tl[q] for q in o2], 1, f"conferindo combinações de {n} trocas")
            notas = [-9.0] * len(tl)
            for q, x in zip(o2, v2):
                notas[q] = x
        ordem_n = sorted(range(len(lista)), key=lambda q: -notas[q])
        feixe = [(lista[q], notas[q]) for q in ordem_n[:8]]
        if n >= 2:
            combos += [(lista[q], notas[q]) for q in ordem_n[:3]]
            if feixe[0][1] < melhor_ant + 0.002:
                break
            melhor_ant = feixe[0][1]
    return {"unicas": [((s, k), v) for (s, k), v in unicas[:8]], "combos": combos, "pre": pre}


def _avaliar_final(av, pos, times: list[list[dict]], progresso=None) -> list[dict]:
    r = av.taxas(times, None, NSIM_FINAL, (lambda a, b: progresso("medindo o rank equivalente", a, b)) if progresso else None)
    out = []
    for x in r:
        e = sim.posicao_empate(x, pos)
        out.append({"empata": e, "taxa": round(sum(x) / len(x), 4), "margem": margem(x, pos),
                    "perto": densidade(pos, e)})
    return out


def _desc_time(t, opcoes_por_chave, comps, base_chaves) -> list[dict]:
    out = []
    for x in t:
        o = opcoes_por_chave.get(x["chave"])
        extra = {"chave": x["chave"], "novo": x["chave"] not in base_chaves, "origem": "seu" if not o or o.get("meu") else "loja"}
        if o and not o.get("meu"):
            extra["anuncio"] = _anuncio_info(o["row"], comps)
        elif x.get("anuncio"):
            extra["anuncio_id"] = x["anuncio"]
        out.append(_info(x, **extra))
    return out


def _hunt(con, nick_nivel: int | None, sobra: float, meus: list[dict], excluir: set) -> dict | None:
    """O anúncio de mais XP/h que cabe na sobra, respeitando a trava de HUNT (treinador + 5)."""
    from analise import caca
    if not nick_nivel or sobra <= 0:
        return None
    try:
        m = caca.motor()
    except caca.SemDados:
        return None
    teto = nick_nivel + 5
    melhor_meu = None
    for x in meus:
        aid = x["lut"].get("anuncio")
        if not aid:
            continue
        r = con.execute("SELECT * FROM pk_anuncios WHERE id = ?", (aid,)).fetchone()
        if not r or r["nivel"] > teto:
            continue
        v = caca.xp_do_anuncio(m, r["id"], r["species_id"], r["nivel"], r["stats"], r["ivs"], r["tipos"], nick_nivel)
        if v and (melhor_meu is None or v["xp_h"] > melhor_meu["xp_h"]):
            melhor_meu = {"nome": r["especie"], "xp_h": v["xp_h"], "nivel": r["nivel"]}
    rows = con.execute("""SELECT * FROM pk_anuncios WHERE ativo = 1 AND moeda = 'gems' AND preco > 0 AND preco <= ?
                          AND nivel <= ? AND stats IS NOT NULL""", (sobra, teto)).fetchall()
    def forca(r):
        s = json.loads(r["stats"])
        return max(s.get("atk", 0), s.get("spAtk", 0)) * r["nivel"]
    rows = sorted([r for r in rows if r["id"] not in excluir], key=lambda r: -forca(r))[:400]
    best = None
    for r in rows:
        v = caca.xp_do_anuncio(m, r["id"], r["species_id"], r["nivel"], r["stats"], r["ivs"], r["tipos"], nick_nivel)
        if v and (best is None or v["xp_h"] > best[1]["xp_h"]):
            best = (r, v)
    if not best:
        return {"meu": melhor_meu, "anuncio": None, "teto": teto}
    r, v = best
    return {"meu": melhor_meu, "teto": teto, "anuncio": {"id": r["id"], "nome": r["especie"], "shiny": bool(r["shiny"]),
            "nivel": r["nivel"], "preco": r["preco"], "xp_h": v["xp_h"], "hunt": v.get("hunt"),
            "ganho": (v["xp_h"] / melhor_meu["xp_h"]) if melhor_meu and melhor_meu["xp_h"] else None,
            "expira_ms": r["expira_ms"]}}


def planejar(con, nick: str, orcamento: float, max_trocas: int = 3, progresso=None, renovar: bool = False) -> dict:
    """A recomendação inteira para um orçamento (rode em thread: leva de 1 a 4 min)."""
    from analise import pokemon as analise_pokemon
    preparar(con)
    t0 = time.time()
    prog = progresso or (lambda *a: None)
    max_trocas = max(1, min(MAX_TROCAS, int(max_trocas)))
    prog("baixando as regras do PvP", 0, 1)
    R = sim.regras()
    perfil = pvp.tracker(con, "jogador", ttl_s=60, nick=nick)
    prog("lendo suas partidas", 0, 1)
    coletar_partidas(con, nick, prog)
    logs = partidas_guardadas(con, nick)
    if not logs:
        raise pvp.ErroPvP("não achei partidas suas com registro golpe a golpe no Tracker")
    meus = meus_pokemon(con, R, nick, logs)
    if len(meus["time"]) != 5:
        raise pvp.ErroPvP("não consegui montar o seu time de 5 (escolha à mão na lista)")
    am = amostra(con, R, nick, prog, forcar=renovar, logs=logs)
    base = [x["lut"] for x in meus["time"]]

    def base_agora():
        with sim.Avaliador([x["time"] for x in am["times"]]) as av0:
            prog("medindo o seu time", 0, 1)
            return sim.posicao_empate(av0.taxas([base], None, 6)[0], [x["pos"] for x in am["times"]])
    base_p50 = base_agora()
    if densidade([x["pos"] for x in am["times"]], base_p50)["baixa"] and \
            reforcar(con, R, am, nick.lower(), base_p50, prog):
        base_p50 = base_agora()
    pool = am["times"]
    if len(pool) < 20:
        raise pvp.ErroPvP("a amostra do ranking veio pequena demais (o Tracker respondeu?)")
    pos = [x["pos"] for x in pool]
    comps = analise_pokemon.comparaveis(con)
    cands = candidatos(con, R, orcamento, meus["anuncios_meus"], comps)
    opcoes = [{"lut": c["lut"], "preco": c["preco"], "row": c["row"]} for c in cands]
    opcoes += [{"lut": x["lut"], "preco": 0.0, "meu": True} for x in meus["reserva"]]
    por_chave = {o["lut"]["chave"]: o for o in opcoes}
    base_chaves = {x["chave"] for x in base}
    with sim.Avaliador([x["time"] for x in pool]) as av:
        bus = _Busca(av, pos, base_p50, prog)
        res = buscar(av, bus, base, opcoes, orcamento, max_trocas)
        # Os finalistas: as melhores únicas e as melhores combinações, contra a amostra inteira.
        finais = [base]
        rotulos = [("hoje", ())]
        for (s, k), _v in res["unicas"][:5]:
            t = list(base)
            t[s] = opcoes[k]["lut"]
            finais.append(t)
            rotulos.append(("unica", ((s, k),)))
        for tr, _v in sorted(res["combos"], key=lambda z: -z[1])[:6]:
            t = list(base)
            for s, k in tr:
                t[s] = opcoes[k]["lut"]
            if _chave_time(t) not in {_chave_time(f) for f in finais}:
                finais.append(t)
                rotulos.append(("combo", tr))
        av_f = _avaliar_final(av, pos, finais, prog)
        hoje = av_f[0]

        def opcao(t, rot, a):
            trocas = rot[1]
            gasto = sum(opcoes[k]["preco"] for _s, k in trocas)
            return {"tipo": rot[0], "time": _desc_time(t, por_chave, comps, base_chaves), "gasto": round(gasto),
                    "sobra": round(orcamento - gasto), "empata": a["empata"], "taxa": a["taxa"],
                    "margem": a["margem"], "perto": a["perto"],
                    "saem": [base[s]["nome"] for s, _k in trocas],
                    "anuncios": [opcoes[k]["row"]["id"] for _s, k in trocas if not opcoes[k].get("meu")]}
        lista = [opcao(t, r, a) for t, r, a in zip(finais[1:], rotulos[1:], av_f[1:])]
        unicas = sorted([o for o in lista if o["tipo"] == "unica"], key=lambda o: o["empata"])
        combos = sorted([o for o in lista if o["tipo"] == "combo"], key=lambda o: o["empata"])
        todas = sorted(lista, key=lambda o: (o["empata"], o["gasto"]))
        melhor = todas[0] if todas and todas[0]["empata"] < hoje["empata"] else None
        # A sobra: a próxima troca que cabe nela, a partir do time recomendado.
        sobra = None
        if melhor and melhor["sobra"] > 0:
            tm = [x for x in finais[1 + lista.index(melhor)]]
            usados = {x["chave"] for x in tm}
            ks = [k for k, o in enumerate(opcoes) if o["lut"]["chave"] not in usados
                  and o["preco"] <= melhor["sobra"] + 0.5]
            ks.sort(key=lambda k: -res["pre"].get(k, -1.0))
            ops2 = [opcoes[k] for k in ks[:SOBRA_OPCOES]]
            if ops2:
                prog("vendo o que fazer com a sobra", 0, 1)
                ts2, ix2 = [], []
                for s in range(5):
                    for k, o in enumerate(ops2):
                        t = list(tm)
                        t[s] = o["lut"]
                        ts2.append(t)
                        ix2.append((s, k))
                v = bus.nota(ts2, 0, "testando trocas com a sobra")
                top = sorted(range(len(ts2)), key=lambda q: -v[q])[:12]
                v1 = bus.nota([ts2[q] for q in top], 1, "conferindo trocas com a sobra")
                q = top[max(range(len(top)), key=lambda z: v1[z])]
                a2 = _avaliar_final(av, pos, [ts2[q]])[0]
                s, k = ix2[q]
                o = ops2[k]
                if a2["empata"] < melhor["empata"]:
                    sobra = {"entra": _info(o["lut"], origem="seu" if o.get("meu") else "loja",
                                            anuncio=_anuncio_info(o["row"], comps) if not o.get("meu") else None),
                             "sai": tm[s]["nome"], "preco": round(o["preco"]), "empata": a2["empata"],
                             "margem": a2["margem"]}
    hunt = _hunt(con, (perfil.get("jogador") or {}).get("nivel"), melhor["sobra"] if melhor else orcamento,
                 meus["time"] + meus["reserva"], meus["anuncios_meus"])
    d = {"nick": nick, "orcamento": orcamento, "max_trocas": max_trocas, "ms": _agora_ms(),
         "segundos": round(time.time() - t0),
         "rank": perfil.get("rank") or {}, "treinador": (perfil.get("jogador") or {}).get("nivel"),
         "hoje": {"time": _desc_time(base, por_chave, comps, base_chaves), **hoje},
         "melhor": melhor, "unicas": unicas, "combos": combos, "sobra": sobra, "hunt": hunt,
         "reserva": [_info(x["lut"], chave=x["chave"], exato=x["exato"]) for x in meus["reserva"]],
         "fora": [_info(x["lut"], chave=x["chave"]) for x in meus["fora"]],
         "time_manual": meus["manual"], "avisos": meus["avisos"],
         "exatos": [x["chave"] for x in meus["time"] + meus["reserva"] if x["exato"]],
         "amostra": {"times": len(pool), "ms": am["ms"], "de": min(pos), "ate": max(pos),
                     "ladder_ms": am.get("ladder_ms"), "rivais_seus": am.get("rivais_seus", 0),
                     "reforco": am.get("reforco", 0), "nova": "posicoes" in am},
         "real": pelo_real(logs, tuple(sorted(x["sid"] for x in base)), am.get("posicoes") or {}),
         "candidatos": len(cands)}
    # O que saiu da loja desde a recomendação anterior.
    ant = con.execute("SELECT json FROM pvp_planos WHERE nick = ? ORDER BY ms DESC LIMIT 1", (nick,)).fetchone()
    d["sairam"] = sairam(con, json.loads(ant[0])) if ant else []
    con.execute("INSERT INTO pvp_planos (nick, ms, orcamento, json) VALUES (?,?,?,?)",
                (nick, d["ms"], orcamento, json.dumps(d, ensure_ascii=False)))
    con.execute("DELETE FROM pvp_planos WHERE nick = ? AND ms < ?", (nick, d["ms"] - 30 * 86400_000))
    con.commit()
    return d


def _anuncios_do_plano(d: dict) -> dict[int, str]:
    out = {}
    for o in ([d.get("melhor")] if d.get("melhor") else []) + (d.get("unicas") or []) + (d.get("combos") or []):
        for x in o["time"]:
            if x.get("anuncio"):
                out[x["anuncio"]["id"]] = x["nome"]
    s = d.get("sobra")
    if s and s["entra"].get("anuncio"):
        out[s["entra"]["anuncio"]["id"]] = s["entra"]["nome"]
    h = (d.get("hunt") or {}).get("anuncio")
    if h:
        out[h["id"]] = h["nome"]
    return out


def sairam(con, d: dict) -> list[dict]:
    """Os anúncios de uma recomendação que não estão mais ativos na loja (vendidos ou retirados)."""
    ids = _anuncios_do_plano(d)
    if not ids:
        return []
    marcas = ",".join("?" * len(ids))
    ativos = {r[0] for r in con.execute(f"SELECT id FROM pk_anuncios WHERE ativo = 1 AND id IN ({marcas})", list(ids))}
    agora = _agora_ms()
    exp = {r[0] for r in con.execute(f"SELECT id FROM pk_anuncios WHERE expira_ms < ? AND id IN ({marcas})", [agora] + list(ids))}
    return [{"id": i, "nome": n} for i, n in ids.items() if i not in ativos or i in exp]


def ultimo_plano(con, nick: str) -> dict | None:
    preparar(con)
    r = con.execute("SELECT json FROM pvp_planos WHERE nick = ? ORDER BY ms DESC LIMIT 1", (nick,)).fetchone()
    if not r:
        return None
    d = json.loads(r[0])
    d["sairam_agora"] = sairam(con, d)
    return d


# ---------------------------------------------------------------- acompanhamento do time novo

def _comp(L) -> tuple:
    return tuple(sorted(p["id"] for p in L["eu"]["pks"]))


def marcar(con, nick: str, progresso=None) -> dict:
    """"Marquei o time novo": guarda rank, vitórias e derrotas de agora, o time novo (o da última partida) e o
    antigo (a formação anterior nas partidas guardadas), com os lutadores dele para as simulações."""
    preparar(con)
    R = sim.regras()
    perfil = pvp.tracker(con, "jogador", ttl_s=0, nick=nick)
    coletar_partidas(con, nick, progresso)
    logs = partidas_guardadas(con, nick)
    lista = pvp.tracker(con, "partidas", ttl_s=60, nick=nick).get("partidas") or []
    if not logs and not lista:
        raise pvp.ErroPvP("não achei partidas suas no Tracker")
    novo = _comp(logs[-1]) if logs else tuple(sorted(p["id"] for p in lista[0]["eu"]["pks"]))
    # a 1ª partida do time novo: a sequência mais recente com essa formação
    seq = sorted([x for x in lista if x.get("eu")], key=lambda x: x["em"])
    desde = None
    for x in reversed(seq):
        if tuple(sorted(p["id"] for p in x["eu"]["pks"])) != novo:
            break
        desde = x["em"]
    antigos = [L for L in logs if _comp(L) != novo and (not desde or L["em"] < desde)]
    time_antigo, antigo_em = None, []
    if antigos:
        comp_a = _comp(antigos[-1])
        mesmos = [L for L in antigos if _comp(L) == comp_a]
        antigo_em = [L["em"] for L in mesmos]
        meus = meus_pokemon(con, R, nick, mesmos)
        luts = {x["lut"]["sid"]: x["lut"] for x in meus["time"] + meus["reserva"] + meus["fora"]}
        time_antigo = [luts[p["id"]] for p in mesmos[-1]["eu"]["pks"] if p["id"] in luts]
        if len(time_antigo) != 5:
            time_antigo = None
    # sem registro do time antigo, o comparativo fica sem ele (o acompanhamento avisa)
    ult = logs[-1]["eu"]["pks"] if logs else lista[0]["eu"]["pks"]
    rk = perfil.get("rank") or {}
    con.execute("""INSERT INTO pvp_marcos (nick, ms, posicao, pontos, vitorias, derrotas, desde_em, time_novo,
                   time_antigo, antigo_em) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                (nick, _agora_ms(), rk.get("posicao"), rk.get("pontos"), rk.get("vitorias"), rk.get("derrotas"),
                 desde, json.dumps([{"sid": p["id"], "nome": p["nome"], "shiny": bool(p.get("shiny"))} for p in ult]),
                 json.dumps(time_antigo) if time_antigo else None, json.dumps(antigo_em)))
    con.commit()
    _retrato(con, nick, rk)
    return {"ok": True, "antigo": bool(time_antigo), "desde": desde}


def tem_marco(con, nick: str) -> bool:
    preparar(con)
    return bool(con.execute("SELECT 1 FROM pvp_marcos WHERE nick = ? LIMIT 1", (nick,)).fetchone())


def _retrato(con, nick: str, rk: dict) -> None:
    if rk.get("posicao") is None:
        return
    u = con.execute("SELECT ms, posicao, pontos, vitorias, derrotas FROM pvp_placar WHERE nick = ? ORDER BY ms DESC "
                    "LIMIT 1", (nick,)).fetchone()
    if u and _agora_ms() - u[0] < 10 * 60_000 and tuple(u[1:]) == tuple(rk.get(k) for k in
                                                                    ("posicao", "pontos", "vitorias", "derrotas")):
        return      # nada mudou desde o último retrato
    con.execute("INSERT OR REPLACE INTO pvp_placar (nick, ms, posicao, pontos, vitorias, derrotas) VALUES (?,?,?,?,?,?)",
                (nick, _agora_ms(), rk.get("posicao"), rk.get("pontos"), rk.get("vitorias"), rk.get("derrotas")))
    con.commit()


def marco_ativo(con) -> dict | None:
    """O marco mais recente (o robô junta as partidas de quem marcou, por até 14 dias)."""
    preparar(con)
    r = con.execute("SELECT * FROM pvp_marcos WHERE ms > ? ORDER BY ms DESC LIMIT 1",
                    (_agora_ms() - 14 * 86400_000,)).fetchone()
    return dict(r) if r else None


def coletar_do_robo(con) -> str | None:
    """Chamado pelo robô a cada 20 min: as partidas novas de quem marcou um time e um retrato do rank."""
    m = marco_ativo(con)
    if not m:
        return None
    nick = m["nick"]
    antes = len(partidas_guardadas(con, nick))
    perfil = pvp.tracker(con, "jogador", ttl_s=60, nick=nick)
    coletar_partidas(con, nick)
    _retrato(con, nick, perfil.get("rank") or {})
    return f"{len(partidas_guardadas(con, nick)) - antes} partidas novas"


def acompanhar(con, nick: str, progresso=None) -> dict:
    """A evolução desde o marco: posição, PR, vitórias e derrotas do time novo, e o comparativo calibrado."""
    preparar(con)
    m = con.execute("SELECT * FROM pvp_marcos WHERE nick = ? ORDER BY ms DESC LIMIT 1", (nick,)).fetchone()
    if not m:
        return {"marco": None}
    m = dict(m)
    prog = progresso or (lambda *a: None)
    perfil = pvp.tracker(con, "jogador", ttl_s=60, nick=nick)
    coletar_partidas(con, nick, prog)
    rk = perfil.get("rank") or {}
    _retrato(con, nick, rk)
    novo = tuple(sorted(x["sid"] for x in json.loads(m["time_novo"])))
    logs = partidas_guardadas(con, nick)
    desde = m["desde_em"] or ""
    ln = [L for L in logs if _comp(L) == novo and L["em"] >= desde]
    serie = [dict(r) for r in con.execute("SELECT ms, posicao, pontos, vitorias, derrotas FROM pvp_placar "
                                           "WHERE nick = ? AND ms >= ? ORDER BY ms", (nick, m["ms"]))]
    out = {"marco": {k: m[k] for k in ("ms", "posicao", "pontos", "vitorias", "derrotas", "desde_em")},
           "time_novo": json.loads(m["time_novo"]), "agora": {k: rk.get(k) for k in ("posicao", "pontos", "vitorias", "derrotas")},
           "serie": serie, "guardadas": len(ln), "vitorias_guardadas": sum(1 for L in ln if L.get("venci"))}
    if rk.get("vitorias") is not None and m["vitorias"] is not None:
        out["desde"] = {"vitorias": rk["vitorias"] - m["vitorias"], "derrotas": rk["derrotas"] - m["derrotas"],
                        "pontos": (rk.get("pontos") or 0) - (m["pontos"] or 0),
                        "posicao": (m["posicao"] or 0) - (rk.get("posicao") or 0)}
    if not m["time_antigo"] or not ln:
        out["comparativo"] = None
        out["aviso"] = ("sem o registro do time antigo: marque logo depois de trocar, com as partidas dele ainda "
                        "entre as 20 últimas") if not m["time_antigo"] else "ainda sem partidas do time novo guardadas"
        return out
    R = sim.regras()
    antigo = json.loads(m["time_antigo"])
    ems_a = set(json.loads(m["antigo_em"] or "[]"))
    la = [L for L in logs if L["em"] in ems_a]
    prog("simulando o time antigo contra os rivais do novo", 0, 1)
    # Os rivais de cada partida, medidos no registro (os do dono ancoram a medida).
    meus = meus_pokemon(con, R, nick, logs)
    fix = {x["lut"]["sid"]: sim.por100(x["lut"]) for x in meus["time"] + meus["reserva"] + meus["fora"] if x["exato"]}

    def rivais(LS):
        out_ = []
        for L in LS:
            fx = {(0, i): fix[p["id"]] for i, p in enumerate(L["eu"]["pks"]) if p["id"] in fix}
            mm = sim.medir_partida(R, L, fx)
            out_.append(mm[1] if mm else None)
        return out_
    rn, ra = rivais(ln), rivais(la)
    # o time antigo no nível de hoje de cada um não muda: os stats medidos/guardados no marco
    ok_n = [(L, B) for L, B in zip(ln, rn) if B]
    ok_a = [(L, B) for L, B in zip(la, ra) if B]
    with sim.Avaliador([B for _L, B in ok_n] + [B for _L, B in ok_a]) as av:
        idx_n = list(range(len(ok_n)))
        idx_a = list(range(len(ok_n), len(ok_n) + len(ok_a)))
        novo_t = [x["lut"] for x in meus["time"]] if len(meus["time"]) == 5 and \
            tuple(sorted(x["lut"]["sid"] for x in meus["time"])) == novo else None
        prev_a_proprio = av.taxas([antigo], idx_a, NSIM_ACOMPANHAR)[0] if idx_a else []
        prev_a_novos = av.taxas([antigo], idx_n, NSIM_ACOMPANHAR)[0] if idx_n else []
        prev_n = av.taxas([novo_t], idx_n, NSIM_ACOMPANHAR)[0] if novo_t and idx_n else []
    real_a = [1 if L.get("venci") else 0 for L, _B in ok_a]
    real_n = [1 if L.get("venci") else 0 for L, _B in ok_n]
    c = sim.vies(prev_a_proprio, real_a) if len(prev_a_proprio) >= 8 else 0.0
    cal = [sim.calibrar(p, c) for p in prev_a_novos]
    vida = lambda LS: sum(sum(p["hp"] for p in L["ele"]["pks"]) for L in LS) / max(1, len(LS))  # noqa: E731
    nivel = lambda LS: sum(sum(p["nivel"] for p in L["ele"]["pks"]) / 5 for L in LS) / max(1, len(LS))  # noqa: E731
    va, vn = vida([L for L, _ in ok_a]), vida([L for L, _ in ok_n])
    out["comparativo"] = {
        "partidas": len(ok_n), "venceu": sum(real_n),
        "novo_simulado": round(sum(prev_n), 1) if prev_n else None,
        "antigo_venceria": round(sum(cal), 1), "antigo_cru": round(sum(prev_a_novos), 1),
        "calibracao": {"partidas": len(ok_a), "reais": sum(real_a), "simuladas": round(sum(prev_a_proprio), 1),
                       "vies": round(c, 2)},
        "vida_rivais": {"antigo": round(va), "novo": round(vn)},
        "nivel_rivais": {"antigo": round(nivel([L for L, _ in ok_a])), "novo": round(nivel([L for L, _ in ok_n]))},
        "rivais_mais_fortes": bool(va and vn > va * 1.05)}
    return out


# ---------------------------------------------------------------- trabalhos em segundo plano

_trava = threading.Lock()
_trabalhos: dict = {}
_cpu = threading.Semaphore(1)


def estado(tipo: str, nick: str) -> dict:
    with _trava:
        j = _trabalhos.get((tipo, nick.lower()))
        return dict(j) if j else {"estado": "parado"}


def iniciar(tipo: str, nick: str, fn, *args, antes=None) -> dict:
    """Roda `fn(con, nick, *args, progresso=...)` numa thread; um trabalho por tipo e nick. As simulações
    rodam uma de cada vez; `antes(con, nick, progresso)` (leve, sem simular) roda sem esperar a vez."""
    from coleta import importer
    chave = (tipo, nick.lower())
    with _trava:
        j = _trabalhos.get(chave)
        if j and j["estado"] == "rodando":
            return dict(j)
        _trabalhos[chave] = j = {"estado": "rodando", "etapa": "começando", "feito": 0, "total": 0,
                                 "inicio_ms": _agora_ms(), "resultado": None, "erro": None}

    def progresso(etapa, feito=0, total=0):
        with _trava:
            j.update(etapa=etapa, feito=feito, total=total)

    def rodar():
        con = importer.connect()
        try:
            if antes:
                antes(con, nick, progresso=progresso)
            if not _cpu.acquire(blocking=False):     # um cálculo pesado por vez (todos os núcleos já vão nele)
                progresso("esperando outro cálculo do PvP terminar")
                _cpu.acquire()
            try:
                r = fn(con, nick, *args, progresso=progresso)
            finally:
                _cpu.release()
            with _trava:
                j.update(estado="pronto", resultado=r, fim_ms=_agora_ms())
        except (pvp.ErroPvP, sim.SemRegras, ValueError) as e:
            with _trava:
                j.update(estado="erro", erro=str(e))
        except Exception as e:  # noqa: BLE001 - o erro vai para a página
            traceback.print_exc()
            with _trava:
                j.update(estado="erro", erro=repr(e))
        finally:
            con.close()
    threading.Thread(target=rodar, name=f"pvp-{tipo}", daemon=True).start()
    return dict(j)
