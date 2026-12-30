"""Simulador do PvP ranqueado: a luta 5 contra 5 no tabuleiro, tick a tick, como o jogo faz.

Para que serve: dizer quanto um time ganha de outro sem esperar centenas de partidas. É a base da seção
"Planejar time" da aba PvP (`analise/planejar_pvp.py`): a melhor compra para um orçamento, a sobra, o
acompanhamento do time novo e o "o time antigo venceria N".

Como funciona (as regras saem dos módulos públicos do jogo, `shared/*.mjs`, baixados 1 vez por dia):
- **Tabuleiro:** cada lado tem 30 casas (5 fileiras); o "autoposicionar" do jogo põe cada Pokémon pela fila
  de casas do alcance dele (1 corpo a corpo, 4 o mais de trás). A cada 250 ms todos agem numa ordem sorteada.
- **Alvo:** o que já alcança vem antes; depois o mais perto (diagonal vale 1,5), o que já era o alvo e um
  sorteio. Quem não alcança anda uma casa a cada 500 ms pelo caminho mais curto (BFS).
- **Golpe:** o que mais bate no alvo entre os que já recarregaram; sem nenhum, a Investida (poder 30, 2 s).
  Dano `((2·nível/5 + 2)·poder·ATK/DEF/50 + 2)·STAB·efetividade`, com a efetividade ampliada do PvP (×2 vira
  ×2,5; ×0,5 vira ×0,33), variação de 85% a 100%. A recarga cai com o SPD (IV de velocidade e base).
- **Passivas por espécie** (`shared/pvp-passivas.mjs`): Rain Dance (+20% de dano e −10% de recarga para quem
  tem soma de stats base até 500 e não é nem tem mega), Swarm, Intimidate, Rocky Helmet, Iron Defense e as de
  ciclo (queimar, envenenar, congelar, paralisar, Leech Seed, Dig, Confusion, Fear, Rock Smash, Whirlwind,
  Assurance, Charm, Recover), que disparam quando o Pokémon usa todos os golpes dele.
- **Z-Move** do anúncio (`tm_elemental`): golpe extra de poder 1800, recarga 60 s.
- Fim: um lado sem ninguém de pé ou 300 s (aí vence quem tem mais vida em proporção).

Os stats dos rivais saem das partidas registradas no Tracker (`partida`, golpe a golpe): cada golpe com
dano dá uma medida de ATK/DEF entre os dois envolvidos, e uma regressão com prior (os stats-base da
espécie, pela vida exata que o registro mostra) junta tudo. Contra as lutas reais do dono, este simulador
(na versão em Rust de onde veio) acertou 35 de 40 e a posição de 119 times do ranking (correlação 0,97).

Só biblioteca padrão. Uma luta leva alguns milissegundos; as buscas grandes repartem as lutas entre
processos (`Avaliador`).
"""
from __future__ import annotations

import json
import math
import os
import random
import re
import time
from concurrent.futures import ProcessPoolExecutor

import caminhos
from analise import arena, pvp

# ---------------------------------------------------------------- regras do jogo

URL_SHARED = "https://pokeidle.io/shared/"
ARQ_REGRAS = ("alcances-pvp.mjs", "pvp-passivas.mjs", "megas.mjs", "golpes-especiais.mjs", "golpes-planilhas.mjs")
REGRAS_TTL_S = 24 * 3600
TIPOS = pvp.TIPOS
TI = {t: i for i, t in enumerate(TIPOS)}
PASSIVAS = ("rocky_helmet", "rain_dance", "swarm", "intimidate", "iron_defense", "burn", "poison", "freeze",
            "paralyze", "leech_seed", "dig", "confusion", "fear", "rock_smash", "whirlwind", "assurance", "charm",
            "recover")
PI = {n: i for i, n in enumerate(PASSIVAS)}
NOME_PASSIVA = {"rocky_helmet": "Rocky Helmet", "rain_dance": "Rain Dance", "swarm": "Swarm", "intimidate": "Intimidate",
                "iron_defense": "Iron Defense", "burn": "Burn", "poison": "Poison", "freeze": "Freeze",
                "paralyze": "Paralyze", "leech_seed": "Leech Seed", "dig": "Dig", "confusion": "Confusion",
                "fear": "Fear", "rock_smash": "Rock Smash", "whirlwind": "Whirlwind", "assurance": "Assurance",
                "charm": "Charm", "recover": "Recover"}
(ROCKY, RAIN, SWARM, INTIM, IRON, BURN, POISON, FREEZE, PARA, LEECH, DIG, CONF, FEAR, RSMASH, WHIRL, ASSUR, CHARM,
 RECOV) = range(18)
BUG, DRAGON = TI["BUG"], TI["DRAGON"]
PODER_Z, PODER_TM, CD_Z_MS = 1800, 900, 60_000
ORRE = range(13_000, 14_000)
OUTLAND = range(2001, 2100)
OUTLAND_LEGADO, OUTLAND_DESLOCA = range(10_501, 10_548), 10_501 - 2001


class SemRegras(Exception):
    pass


def _arq_regras():
    return caminhos.JOGO / "pvp-regras.json"


def baixar_regras(forcar: bool = False) -> dict:
    """Baixa os módulos do jogo que o PvP usa e grava só o que importa em data/jogo/pvp-regras.json.
    Falhou e há um arquivo antigo: fica com o antigo."""
    from analise import caca
    arq = _arq_regras()
    if arq.exists() and not forcar and time.time() - arq.stat().st_mtime < REGRAS_TTL_S:
        return json.loads(arq.read_text(encoding="utf-8"))
    try:
        txt = {n: caca._baixar_texto(URL_SHARED + n) for n in ARQ_REGRAS}
    except Exception:
        if arq.exists():
            return json.loads(arq.read_text(encoding="utf-8"))
        raise SemRegras("não consegui baixar as regras do PvP do site do jogo") from None
    ids = lambda s: [int(x) for x in re.findall(r"\d+", s)]  # noqa: E731
    alc = {}
    corpo = txt["alcances-pvp.mjs"]
    corpo = corpo[corpo.find("POR_ALCANCE"):]
    for a, lista in re.findall(r"(\d+): \[([^\]]*)\]", corpo):
        for i in ids(lista):
            alc[i] = int(a)
    p = txt["pvp-passivas.mjs"]
    p = p[p.index("const ESPECIES_DA_PASSIVA"):p.index("export const PASSIVA_POR_ESPECIE")]
    pas = {}
    for nome, lista in re.findall(r"(\w+): \[([^\]]*)\]", p):
        for i in ids(lista):
            pas[i] = nome
    megadex = sorted({int(x) for x in re.findall(r"dex:\s*(\d+)", txt["megas.mjs"])})
    g600 = sorted(set(re.findall(r"name: ['\"]([^'\"]+)['\"], power: 600", txt["golpes-especiais.mjs"]))
                  | set(caca.GOLPE_600_B.values()) | set(caca.GOLPE_600_RESERVA.values()))
    ordem, _f, megas, outl, _o = caca.ler_planilhas(txt["golpes-planilhas.mjs"])
    nomes: dict[str, dict] = {}
    for t in list(ordem) + [megas, outl]:
        for pid, gs in t.items():
            nomes[str(pid)] = {g["name"]: [g["power"], g["type"], 0 if g["category"] == "SPECIAL" else 1] for g in gs}
    dados = {"salvo_ms": int(time.time() * 1000), "alcance": {str(k): v for k, v in alc.items()},
             "passiva": {str(k): v for k, v in pas.items()}, "megadex": megadex, "golpes600": g600,
             "golpes": nomes}
    caminhos.JOGO.mkdir(parents=True, exist_ok=True)
    tmp = arq.with_suffix(".tmp")
    tmp.write_text(json.dumps(dados, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, arq)
    return dados


class Regras:
    """Catálogo de espécies (o mesmo da caça) + as regras do PvP."""

    def __init__(self, motor, dados: dict):
        self.esp = motor.esp
        self.alc = {int(k): v for k, v in dados["alcance"].items()}
        self.pas = {int(k): v for k, v in dados["passiva"].items()}
        self.megadex = set(dados["megadex"])
        self.g600 = set(dados["golpes600"])
        self.nomes = {int(k): v for k, v in dados["golpes"].items()}
        por_nome = {v["n"]: k for k, v in self.esp.items() if k < 2000}
        # Variante da Outland → a espécie nacional dela (para saber se "tem mega" e achar golpes pelo nome).
        self.base_outland = {k: por_nome.get(" ".join(str(v["n"]).split()[1:])) for k, v in self.esp.items()
                             if k in OUTLAND}

    @staticmethod
    def atual(sid: int) -> int:
        """`pokeIdAtual` do jogo: clones de Orre e ids antigos da Outland → o id que vale nas tabelas."""
        if sid in ORRE:
            return sid - ORRE.start
        if sid in OUTLAND_LEGADO:
            return sid - OUTLAND_DESLOCA
        return sid

    def alcance(self, sid: int) -> int:
        a = self.alc.get(self.atual(sid))
        if a:
            return a
        b = self.esp[sid]["b"]
        f = b[3] - max(b[1], b[0])
        return 1 if f <= 0 else 2 if f < 25 else 3 if f < 50 else 4

    def passiva(self, sid: int) -> str | None:
        return self.pas.get(self.atual(sid))

    def recebe(self, sid: int) -> bool:
        """`recebeDoAliado`: soma dos stats base até 500 e não é nem tem mega (quem ganha com a Rain Dance)."""
        e = self.esp[sid]
        if e.get("mega") or str(e.get("n") or "").startswith("Mega ") or 3000 <= sid < 4000 or 9000 <= sid < 10000:
            return False
        base = self.base_outland.get(sid) or self.atual(sid)
        return sum(e["b"]) <= 500 and base not in self.megadex

    def golpe(self, sid: int, nome: str, tipo: str):
        """(poder, tipo, físico?) de um golpe do registro da partida, pelo nome; None se não der para saber."""
        if nome == "Investida":
            return (30, tipo, 1)
        if nome.startswith("Z-Move"):
            return (PODER_Z, tipo, None)
        if nome.startswith("TM "):
            return (PODER_TM, tipo, None)
        e = self.esp.get(sid)
        for k in (sid, self.atual(sid), self.base_outland.get(sid)):
            g = (self.nomes.get(k) or {}).get(nome) if k else None
            if g:
                c = [x for x in (e["g"] if e else []) if x[0] == g[0] and x[1] == g[1]]
                cat = c[0][2] if c and len({x[2] for x in c}) == 1 else g[2]
                return (g[0], g[1], cat)
        if e:
            mesmo = {(x[0], x[2]) for x in e["g"] if x[1] == tipo}
            if nome in self.g600:
                mesmo = {m for m in mesmo if m[0] >= 600} or mesmo
            if len(mesmo) == 1:
                pw, cat = next(iter(mesmo))
                return (pw, tipo, cat)
        return None


_regras_cache: dict = {}


def regras(baixar: bool = True) -> Regras:
    from analise import caca
    m = caca.motor()
    arq = _arq_regras()
    if baixar:
        dados = baixar_regras()
    elif arq.exists():
        dados = json.loads(arq.read_text(encoding="utf-8"))
    else:
        raise SemRegras("sem as regras do PvP ainda")
    marca = (id(m), dados.get("salvo_ms"))
    r = _regras_cache.get(marca)
    if r is None:
        _regras_cache.clear()
        r = _regras_cache[marca] = Regras(m, dados)
    return r


# ---------------------------------------------------------------- lutador

def ef_pvp(atq: str, defesa) -> float:
    """Efetividade do PvP: a da série, com a vantagem e a desvantagem ampliadas (×1,5)."""
    v = pvp.mult(atq, list(defesa))
    return 0.0 if v == 0 else 1 + (v - 1) * 1.5 if v > 1 else v / 1.5 if v < 1 else 1.0


def lutador(R: Regras, sid: int, nivel_arena: int, st: dict, iv_spd: int, z: str | None = None,
            hp18: int | None = None, z_fisico: bool | None = None, nome: str | None = None) -> dict:
    """Um Pokémon pronto para a luta (o formato que `luta` usa). `st` são os stats no nível de arena."""
    e = R.esp[sid]
    t = e["t"]
    bspd = e["b"][5]
    d = min(7, bspd / 20 if bspd <= 120 else 6 + (bspd - 120) / 40) * iv_spd / 32 / 100
    mv = [(float(g[0]), TI[g[1]], g[2], float(round(g[3] * (1 - d))), 0)
          for g in e["g"] if g[0] > 0 and g[1] in TI and (len(g) < 5 or g[4] <= max(nivel_arena, 150))]
    if z and z in TI:
        fis = (st["atk"] >= st["spAtk"]) if z_fisico is None else z_fisico
        mv.append((float(PODER_Z), TI[z], 1 if fis else 0, float(CD_Z_MS), 1))
    mv.sort(key=lambda x: -x[0])
    pas = R.passiva(sid)
    return {"sid": sid, "nome": nome or e["n"], "lvl": float(nivel_arena),
            "hp": float(hp18 if hp18 else round(st["hp"]) * 18),
            "atk": float(st["atk"]), "def": float(st["def"]), "spa": float(st["spAtk"]), "spd": float(st["spDef"]),
            "gap": 900 - 10 * iv_spd, "inv": 2000 - 10 * iv_spd, "t1": TI[t[0]], "t2": TI[t[1]] if len(t) > 1 else -1,
            "range": R.alcance(sid), "pas": PI[pas] if pas else -1, "rec": R.recebe(sid), "mv": mv[:16],
            "z": z or None}


def lutador_do_anuncio(R: Regras, row) -> dict | None:
    """Um anúncio da loja (`pk_anuncios`) no nível de arena: os stats reais do anúncio, achatados pelo nível."""
    sid = row["species_id"]
    if sid not in R.esp or not row["stats"] or not row["nivel"] or row["nivel"] < arena.NIVEL_MIN_PVP:
        return None
    s = json.loads(row["stats"])
    iv = json.loads(row["ivs"]) if row["ivs"] else {}
    n = row["nivel"]
    a = arena.nivel_arena(n)
    st = {k: s[k] * a / n for k in ("hp", "atk", "def", "spAtk", "spDef")}
    z = None
    if row["tm_elemental"]:
        try:
            z = json.loads(row["tm_elemental"])
        except (ValueError, TypeError):
            z = row["tm_elemental"]
        z = z if isinstance(z, str) else None
    return lutador(R, sid, a, st, int(iv.get("speed") or 16), z)


def por100(lut: dict) -> dict:
    """Os stats de um lutador por 100 níveis de arena (para levar a outro nível)."""
    f = lut["lvl"] / 100
    return {"hp": lut["hp"] / 18 / f, "atk": lut["atk"] / f, "def": lut["def"] / f, "spAtk": lut["spa"] / f,
            "spDef": lut["spd"] / f}


# ---------------------------------------------------------------- medir os stats pelo registro da partida

KS = ("atk", "def", "spAtk", "spDef")


def _multpas(R: Regras, pk, lado: int, a: int) -> float:
    """As passivas que mudam o dano de um golpe e dá para saber pelo time (as de ciclo não entram)."""
    ps = [R.passiva(p["id"]) for p in pk[lado]]
    pi = [R.passiva(p["id"]) for p in pk[1 - lado]]
    q = 1.0
    if ps[a] == "swarm":
        q += min(0.5, 0.35 + 0.05 * (sum("BUG" in R.esp[p["id"]]["t"] for p in pk[lado]) - 1))
    if "rain_dance" in ps and R.recebe(pk[lado][a]["id"]):
        q += 0.2
    if "intimidate" in pi and sum("DRAGON" in R.esp[p["id"]]["t"] for p in pk[1 - lado]) == 1:
        q -= 0.1
    return max(0.5, q)


def amostras(R: Regras, L: dict) -> dict:
    """(lado, atacante, alvo, físico?) → medidas de ATK/DEF × variação (85% a 100%), golpe a golpe."""
    pk = [L["eu"]["pks"], L["ele"]["pks"]]
    tab = L.get("tabelaGolpes") or []
    out: dict = {}
    for x in L.get("golpes") or []:
        ms, lado, a, v, gi, dano, hp, efp = x[:8]
        g = tab[gi] if gi < len(tab) else {}
        if g.get("passiva") or hp == 0 or dano <= 60 or efp == 0:
            continue
        if a >= len(pk[lado]) or v >= len(pk[1 - lado]):
            continue
        p, alvo = pk[lado][a], pk[1 - lado][v]
        if p["id"] not in R.esp or alvo["id"] not in R.esp:
            continue
        gg = R.golpe(p["id"], g.get("nome", ""), g.get("tipo", ""))
        if not gg or gg[2] is None:
            continue
        e = ef_pvp(g["tipo"], R.esp[alvo["id"]]["t"])
        if abs(e * 100 - efp) > 1.5:
            e = efp / 100
        stab = 1.5 if g["tipo"] in R.esp[p["id"]]["t"] else 1.0
        base = dano / _multpas(R, pk, lado, a) / (e * stab)
        r = (base - 2) * 50 / ((2 * p["nivel"] / 5 + 2) * gg[0])
        if r > 0:
            out.setdefault((lado, a, v, gg[2]), []).append(r)
    return out


def _est(v: list) -> float:
    """ATK/DEF de um par pelas medidas: a variação vai de 85% a 100%, então o meio geométrico das pontas."""
    return math.sqrt(max(v) * min(v) / 0.85) if len(v) > 1 else v[0] / 0.925


def medir_partida(R: Regras, L: dict, fixos: dict | None = None) -> list[list[dict]] | None:
    """Os dois times de uma partida registrada, como lutadores. Vida e nível exatos do registro; ATK e DEF
    pelos danos trocados (regressão em log com prior pelos stats-base e a vida). `fixos`: {(lado, i): stats
    por 100 níveis} de quem já se conhece (os do dono, pelos anúncios comprados), que ancoram a conta."""
    pk = [L["eu"]["pks"], L["ele"]["pks"]]
    if any(p["id"] not in R.esp for t in pk for p in t) or not pk[0] or not pk[1]:
        return None
    fixos = fixos or {}
    o = amostras(R, L)
    mu, x, obs = {}, {}, {}
    for lado in (0, 1):
        for i, p in enumerate(pk[lado]):
            b = R.esp[p["id"]]["b"]
            f = p["nivel"] / 100
            u = p["hp"] / 18 / f / (b[0] + 34)
            fx = fixos.get((lado, i))
            for j, k in enumerate(KS):
                mu[(lado, i, k)] = math.log((b[j + 1] + 34) * u * 0.922 * f)
                x[(lado, i, k)] = math.log(fx[k] * f) if fx else mu[(lado, i, k)]
    for (lado, a, v, cat), vv in o.items():
        ks, kd = ("atk", "def") if cat == 1 else ("spAtk", "spDef")
        r = math.log(_est(vv))
        w = 1 / (0.05 ** 2 / len(vv) + 0.02 ** 2)
        obs.setdefault((lado, a, ks), []).append(((1 - lado, v, kd), r, w))
        obs.setdefault((1 - lado, v, kd), []).append(((lado, a, ks), -r, w))
    w0 = 1 / 0.17 ** 2
    livres = [k for k in x if (k[0], k[1]) not in fixos]
    for _ in range(60):
        for k in livres:
            s, w = w0 * mu[k], w0
            for q, r, ww in obs.get(k, ()):
                s += ww * (x[q] + r)
                w += ww
            x[k] = s / w
    tab = L.get("tabelaGolpes") or []
    out = []
    for lado in (0, 1):
        time_ = []
        for i, p in enumerate(pk[lado]):
            st = {k: math.exp(x[(lado, i, k)]) for k in KS}
            st["hp"] = p["hp"] / 18
            ev = [z for z in L.get("golpes") or [] if z[1] == lado and z[2] == i
                  and not (tab[z[4]] if z[4] < len(tab) else {}).get("passiva")]
            d = [c[0] - a[0] for a, c in zip(ev, ev[1:]) if c[3] == a[3]]
            iv = 8 if len(d) >= 3 and min(d) >= 1000 else 22
            z = None
            for e in ev:
                g = tab[e[4]] if e[4] < len(tab) else {}
                if str(g.get("nome", "")).startswith("Z-Move"):
                    z = g.get("tipo")
            lut = lutador(R, p["id"], p["nivel"], st, iv, z, hp18=p["hp"], nome=p.get("nome"))
            lut["shiny"] = bool(p.get("shiny"))
            time_.append(lut)
        out.append(time_)
    return out


# ---------------------------------------------------------------- tabuleiro

ROWS = ((13, 12, 17), (14, 11, 18), (15, 11, 18), (16, 13, 16), (17, 13, 16))
FILA = {1: (2, 3, 1, 4, 0, 5, 9, 10, 8, 11, 7, 12, 6, 13, 17, 18, 16, 19, 15, 20, 14, 21, 23, 24, 22, 25, 27, 28, 26, 29),
        2: (9, 10, 8, 11, 7, 12, 6, 13, 17, 18, 16, 19, 15, 20, 14, 21, 2, 3, 1, 4, 0, 5, 23, 24, 22, 25, 27, 28, 26, 29),
        3: (17, 18, 16, 19, 23, 24, 22, 25, 15, 20, 27, 28, 26, 29, 14, 21, 9, 10, 8, 11, 7, 12, 6, 13, 2, 3, 1, 4, 0, 5),
        4: (23, 24, 22, 25, 17, 18, 16, 19, 15, 20, 14, 21, 27, 28, 26, 29, 9, 10, 8, 11, 7, 12, 6, 13, 2, 3, 1, 4, 0, 5)}
CASAS = [(x, y) for y, a, b in ROWS for x in range(a, b + 1)]


def autoposicionar(alcances) -> list[int]:
    """O "autoposicionar" do jogo: cada um na primeira casa livre da fila do alcance dele."""
    usadas, out = set(), []
    for r in alcances:
        for c in FILA.get(r, FILA[4]):
            if c not in usadas:
                usadas.add(c)
                out.append(c)
                break
    return out


def _casa(c: int, lado: int):
    x, y = CASAS[c]
    return (x, y) if lado == 0 else (29 - x, 25 - y)


def _livre(x: int, y: int) -> bool:
    if y < 8 or y > 17:
        return False
    yy = y if y >= 13 else 25 - y
    return 11 <= x <= 18 if yy <= 15 else 13 <= x <= 16


_LIVRE = {(x, y): _livre(x, y) for x in range(9, 21) for y in range(6, 20)}
_DIRS = ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1))
_VIZ = {}
for _c in range(80):
    _x, _y = _c % 8 + 11, _c // 8 + 8
    _VIZ[_c] = [((_y + dy - 8) * 8 + (_x + dx - 11)) for dx, dy in _DIRS if _LIVRE.get((_x + dx, _y + dy))]
_EF = [[pvp.mult(a, [d]) for d in TIPOS] for a in TIPOS]


def _ef(a: int, t1: int, t2: int) -> float:
    v = _EF[a][t1]
    if t2 >= 0 and t2 != t1:
        v *= _EF[a][t2]
    return 0.0 if v == 0 else 1 + (v - 1) * 1.5 if v > 1 else v / 1.5 if v < 1 else 1.0


def _base(a: dict, b: dict, pw: float, ty: int, fis) -> float:
    e = _ef(ty, b["t1"], b["t2"])
    if e == 0:
        return 0.0
    ad = a["atk"] / b["def"] if fis else a["spa"] / b["spd"]
    st = 1.5 if ty == a["t1"] or ty == a["t2"] else 1.0
    return ((2 * a["lvl"] / 5 + 2) * pw * ad / 50 + 2) * st * e


class _S:
    __slots__ = ("hp", "x", "y", "viva", "vt", "rd", "inv", "act", "step", "alvo", "used", "frz", "fear", "par",
                 "burn", "burno", "burnn", "poi", "poio", "poin", "lee", "leeo", "leen", "leeh", "rs", "dig", "conf",
                 "recr")

    def __init__(self):
        self.hp = 0.0
        self.x = self.y = 0
        self.viva = False
        self.vt = 0.0
        self.rd = [0.0] * 17
        self.inv = 0.0
        self.act = 0
        self.step = 0
        self.alvo = -1
        self.used = 0
        self.frz = self.fear = self.par = 0
        self.burn = self.burnn = self.poi = self.poin = self.lee = self.leen = 0
        self.burno = self.poio = self.leeo = 0
        self.leeh = 0.0
        self.rs = 0
        self.dig = False
        self.conf = -1
        self.recr = True


def luta(A: list[dict], B: list[dict], pa: list[int] | None = None, pb: list[int] | None = None,
         semente: int = 1) -> tuple[bool, float]:
    """Uma luta: (A venceu?, vida restante de A − de B, em fração). `pa`/`pb`: casas (None = autoposicionar)."""
    rng = random.Random(semente)
    rf = rng.random
    na_, nb_ = len(A), len(B)
    F = list(A) + [A[0]] * (5 - na_) + list(B) + [B[0]] * (5 - nb_)
    nn = (na_, nb_)
    ex = [i for i in range(10) if i % 5 < nn[i // 5]]
    S = [_S() for _ in range(10)]
    rain = [False, False]
    intim = [False, False]
    swarm = [0.0] * 10
    for lado in (0, 1):
        ts = A if lado == 0 else B
        pc = (pa if lado == 0 else pb) or autoposicionar([f["range"] for f in ts])
        drg = bug = 0
        for i, f in enumerate(ts):
            k = lado * 5 + i
            s = S[k]
            s.x, s.y = _casa(pc[i], lado)
            s.hp = f["hp"]
            s.viva = True
            q = rf()
            s.act = 750 if q < 0.21 else 1000 if q < 0.49 else 1250 if q < 0.79 else 1500
            s.step = 250
            if f["pas"] == RAIN:
                rain[lado] = True
            if f["t1"] == DRAGON or f["t2"] == DRAGON:
                drg += 1
            if f["t1"] == BUG or f["t2"] == BUG:
                bug += 1
        for i, f in enumerate(ts):
            if f["pas"] == INTIM and drg == 1:
                intim[lado] = True
            if f["pas"] == SWARM:
                swarm[lado * 5 + i] = min(0.35 + 0.05 * (bug - 1), 0.5)
    # danos-base de cada golpe contra cada rival, em ordem do maior para o menor
    bd = [[None] * 5 for _ in range(10)]
    od = [[()] * 5 for _ in range(10)]
    im = [[0] * 5 for _ in range(10)]
    todos = [0] * 10
    for i in ex:
        lado = i // 5
        fi = F[i]
        for k, g in enumerate(fi["mv"]):
            if not g[4]:
                todos[i] |= 1 << k
        for jj in range(nn[1 - lado]):
            fj = F[(1 - lado) * 5 + jj]
            idf = 1.35 if fj["pas"] == IRON else 1.0
            ds = []
            v = []
            for k, g in enumerate(fi["mv"]):
                d = _base(fi, fj, g[0], g[1], g[2]) / idf
                ds.append(d)
                if d > 0:
                    v.append((d, k))
                elif not g[4]:
                    im[i][jj] |= 1 << k
            v.sort(key=lambda t: -t[0])
            bd[i][jj] = ds
            od[i][jj] = tuple(k for _, k in v)
    ordem = list(range(10))
    for i in range(9, 0, -1):
        j = rng.randrange(i + 1)
        ordem[i], ordem[j] = ordem[j], ordem[i]
    ordem = [i for i in ordem if i in ex]
    now = 0

    def lado_de(i):
        return 0 if i < 5 else 1

    def vivos(lado):
        b = lado * 5
        return [j for j in range(b, b + nn[lado]) if S[j].viva]

    def dist(a, b):
        dx = abs(a.x - b.x)
        dy = abs(a.y - b.y)
        d = dx if dx < dy else dy
        c = dx if dx > dy else dy
        return c, (c - d) + 1.5 * d, d

    def occ(x, y):
        for j in ex:
            s = S[j]
            if s.viva and s.x == x and s.y == y:
                return True
        return False

    def recover(lado):
        for i in range(lado * 5, lado * 5 + nn[lado]):
            if F[i]["pas"] == RECOV and S[i].viva and S[i].recr:
                b, p = None, 1.0
                for j in range(lado * 5, lado * 5 + nn[lado]):
                    if S[j].viva and F[j]["rec"]:
                        q = S[j].hp / F[j]["hp"]
                        if q < p:
                            p, b = q, j
                if b is not None:
                    S[b].hp = min(S[b].hp + 0.2 * F[b]["hp"], F[b]["hp"])
                    S[i].recr = False

    def fere(quem, alvo, d):
        s = S[alvo]
        if not s.viva:
            return 0.0
        x = min(d, s.hp)
        if x < 0:
            x = 0.0
        antes = s.hp
        s.hp -= x
        mhp = F[alvo]["hp"]
        morreu = False
        if s.hp <= 0.01:
            s.hp = 0.0
            s.viva = False
            morreu = True
        if not morreu and F[alvo]["rec"] and antes > 0.5 * mhp and s.hp <= 0.5 * mhp:
            recover(lado_de(alvo))
        return x

    def perto_livre(i):
        b, bk = None, (1e9, 99)
        si = S[i]
        for j in vivos(1 - lado_de(i)):
            _, w, d = dist(si, S[j])
            if w < bk[0] or (w == bk[0] and d < bk[1]):
                bk, b = (w, d), j
        return b

    def longe(i, sem):
        si = S[i]
        for passo in (0, 1):
            b, bk = None, -1
            for j in vivos(1 - lado_de(i)):
                sj = S[j]
                tem = sj.poi > now if sem == 1 else sj.lee > now if sem == 2 else False
                if passo == 0 and tem:
                    continue
                c = dist(si, sj)[0]
                if c > bk:
                    bk, b = c, j
            if b is not None:
                return b
        return None

    def passiva(i, alvo):
        p = F[i]["pas"]
        if p < BURN:
            return
        al = alvo if alvo is not None and S[alvo].viva else perto_livre(i)
        if p == BURN:
            if al is not None:
                s = S[al]
                if s.burn <= now:
                    s.burnn = now + 1000
                s.burn = now + 5000
                s.burno = i
        elif p == POISON:
            j = longe(i, 1)
            if j is not None:
                s = S[j]
                if s.poi <= now:
                    s.poin = now + 1000
                s.poi = now + 12000
                s.poio = i
        elif p == LEECH:
            j = longe(i, 2)
            if j is not None:
                s = S[j]
                if s.lee <= now:
                    s.leen = now + 1000
                s.lee = now + 10000
                s.leeo = i
                s.leeh = 0.0
        elif p == FREEZE or p == FEAR:
            if al is not None:
                s = S[al]
                if p == FREEZE:
                    e = now + 2500
                    if e > s.frz:
                        s.act += e - max(s.frz, now)
                        s.frz = e
                else:
                    e = now + 4000
                    if e > s.fear:
                        s.act += e - max(s.fear, now)
                        s.fear = e
        elif p == PARA:
            if al is not None:
                s = S[al]
                if s.par <= now:
                    s.rd = [max(r, s.vt) + 3000 for r in s.rd]
                    s.inv = max(s.inv, s.vt) + 3000
                s.par = now + 12000
        elif p == DIG:
            S[i].dig = True
        elif p == CONF:
            if al is not None:
                S[al].conf = i
        elif p == RSMASH:
            if al is not None:
                S[al].rs = now + 15000
        elif p == WHIRL:
            if al is not None:
                fere(i, al, 0.15 * F[al]["hp"])
                s = S[al]
                if s.viva:
                    dy = 1 if lado_de(al) == 0 else -1
                    while _LIVRE.get((s.x, s.y + dy)) and not occ(s.x, s.y + dy):
                        s.y += dy
        elif p == ASSUR:
            if al is not None:
                fere(i, al, 0.25 * F[al]["hp"] + 0.25 * (F[al]["hp"] - S[al].hp))
        elif p == CHARM:
            j = longe(i, 0)
            if j is not None:
                fere(i, j, 0.10 * F[j]["hp"])
                s = S[j]
                if s.viva:
                    lj = lado_de(j)
                    ys = (13, 14, 15, 16, 17) if lj == 0 else (12, 11, 10, 9, 8)
                    for y in ys:
                        if (lj == 0 and y >= s.y) or (lj == 1 and y <= s.y):
                            break
                        bx, bdist = None, 99
                        for x in range(11, 19):
                            if _LIVRE.get((x, y)) and not occ(x, y):
                                dd = abs(x - S[i].x)
                                if dd < bdist:
                                    bdist, bx = dd, x
                        if bx is not None:
                            s.x, s.y = bx, y
                            break
        elif p == RECOV:
            S[i].recr = True

    def anda(i, j):
        rg = F[i]["range"]
        si, sj = S[i], S[j]
        tx, ty = sj.x, sj.y
        ini = (si.y - 8) * 8 + (si.x - 11)
        oc = set()
        for k in ex:
            s = S[k]
            if s.viva:
                oc.add((s.y - 8) * 8 + (s.x - 11))
        pai = {ini: -1}
        fila = [ini]
        h = 0
        fim = None
        while h < len(fila):
            c = fila[h]
            h += 1
            x, y = c % 8 + 11, c // 8 + 8
            if max(abs(x - tx), abs(y - ty)) <= rg:
                fim = c
                break
            for k in _VIZ[c]:
                if k in pai or k in oc:
                    continue
                pai[k] = c
                fila.append(k)
        if fim is None:
            bdist = 1e9
            fim = fila[0]
            for z, c in enumerate(fila):
                x, y = c % 8 + 11, c // 8 + 8
                d = max(abs(x - tx), abs(y - ty)) + 0.01 * z
                if d < bdist:
                    bdist, fim = d, c
        c = fim
        if c == ini:
            return
        while pai[c] != ini:
            c = pai[c]
        si.x, si.y = c % 8 + 11, c // 8 + 8

    def dmgmult(a, d, z):
        la, ld = lado_de(a), lado_de(d)
        m = 1.0 + swarm[a]
        if rain[la] and F[a]["rec"]:
            m += 0.2
        if la != ld and intim[ld]:
            m -= 0.1
        if not z and S[d].frz > now:
            m += 0.2
        r = m if m > 0.5 else 0.5
        if S[d].rs > now:
            i = 0.35 if F[d]["pas"] == IRON else 0.0
            r *= (1 + i) / (1 + i - 0.2)
        return r

    for i in ordem:
        if F[i]["pas"] >= BURN and F[i]["pas"] != RECOV:
            passiva(i, None)

    while True:
        now += 250
        for i in ordem:
            si = S[i]
            if not si.viva:
                continue
            fi = F[i]
            lado = 0 if i < 5 else 1
            if si.burn > 0 and now >= si.burnn and si.burnn <= si.burn:
                si.burnn += 1000
                fere(si.burno, i, 0.04 * fi["hp"])
                if not si.viva:
                    continue
            if si.poi > 0 and now >= si.poin and si.poin <= si.poi:
                si.poin += 1000
                fere(si.poio, i, 0.015 * fi["hp"])
                if not si.viva:
                    continue
            if si.lee > 0 and now >= si.leen and si.leen <= si.lee:
                si.leen += 1000
                o = si.leeo
                x = fere(o, i, 0.015 * fi["hp"])
                if S[o].viva:
                    c = min(max(x, 0.0), max(0.15 * F[o]["hp"] - si.leeh, 0.0))
                    si.leeh += c
                    S[o].hp = min(S[o].hp + c, F[o]["hp"])
                if not si.viva:
                    continue
            parado = si.frz > now or si.fear > now
            if not parado:
                q = 1.0
                if si.par > now:
                    q += 0.3
                if rain[lado] and fi["rec"]:
                    q -= 0.1
                si.vt += 250.0 / q
            if si.fear > now:
                if now >= si.step:
                    si.step = now + 500
                    dy = 1 if lado == 0 else -1
                    if _LIVRE.get((si.x, si.y + dy)) and not occ(si.x, si.y + dy):
                        si.y += dy
                continue
            if parado:
                continue
            # alvo: o que alcança, o mais perto (diagonal 1,5), menos diagonais, o que já era, sorteio
            rg = fi["range"]
            j, bk = None, None
            for jj_ in vivos(1 - lado):
                c, w, d = dist(si, S[jj_])
                k = (0 if c <= rg else 1, int(w * 2), d, 0 if si.alvo == jj_ else 1, rng.getrandbits(16))
                if bk is None or k < bk:
                    bk, j = k, jj_
            if j is None:
                break
            si.alvo = j
            jj = j % 5
            sj = S[j]
            if max(abs(si.x - sj.x), abs(si.y - sj.y)) > rg:
                if now >= si.step:
                    si.step = now + 500
                    anda(i, j)
                    if si.act < now + 500:
                        si.act = now + 500
                continue
            if now < si.act:
                continue
            vt = si.vt
            esc = None
            for k in od[i][jj]:
                if si.rd[k] <= vt:
                    esc = k
                    break
            falha = si.par > now and rf() < 0.25
            rnd = 0.85 + 0.15 * rf()
            fechou = False
            fj = F[j]
            if esc is not None:
                g = fi["mv"][esc]
                pw, z = g[0], g[4]
                si.rd[esc] = vt + g[3]
                si.act = now + fi["gap"]
                if not z:
                    si.used |= 1 << esc
                if not falha:
                    if si.conf >= 0 and not z:
                        quem = si.conf
                        si.conf = -1
                        b, bw = i, 1e9
                        for a in range(lado * 5, lado * 5 + nn[lado]):
                            if a != i and S[a].viva:
                                w = dist(si, S[a])[1]
                                if w < bw:
                                    bw, b = w, a
                        d = _base(fi, F[b], g[0], g[1], g[2]) * rnd * dmgmult(i, b, False)
                        if S[b].dig and pw >= 600:
                            S[b].dig = False
                        else:
                            fere(quem, b, d)
                    elif sj.dig and pw >= 600 and not z:
                        sj.dig = False
                    else:
                        x = fere(i, j, bd[i][jj][esc] * rnd * dmgmult(i, j, z))
                        if fj["pas"] == ROCKY and x > 0:
                            fere(j, i, 0.2 * x)
                if si.viva and todos[i] and (si.used | im[i][jj]) & todos[i] == todos[i]:
                    si.used = 0
                    fechou = True
            elif si.inv <= vt:
                t1, t2 = fi["t1"], fi["t2"]
                ty = t1 if _ef(t1, fj["t1"], fj["t2"]) > 0 else t2 if t2 >= 0 and _ef(t2, fj["t1"], fj["t2"]) > 0 else -1
                if ty < 0:
                    continue
                si.inv = vt + fi["inv"]
                si.act = now + fi["gap"]
                if not falha:
                    idf = 1.35 if fj["pas"] == IRON else 1.0
                    x = fere(i, j, _base(fi, fj, 30.0, ty, True) / idf * rnd * dmgmult(i, j, False))
                    if fj["pas"] == ROCKY and x > 0:
                        fere(j, i, 0.2 * x)
            if fechou:
                passiva(i, j)
        va = any(S[i].viva for i in range(nn[0]))
        vb = any(S[5 + i].viva for i in range(nn[1]))
        if not va or not vb or now >= 300_000:
            fa = sum(S[i].hp for i in range(nn[0])) / sum(F[i]["hp"] for i in range(nn[0]))
            fb = sum(S[5 + i].hp for i in range(nn[1])) / sum(F[5 + i]["hp"] for i in range(nn[1]))
            return (va if va != vb else fa > fb), fa - fb


# ---------------------------------------------------------------- avaliar times

def taxa(A: list[dict], B: list[dict], nsim: int = 20, semente: int = 0, pa=None, pb=None) -> float:
    """Fração das `nsim` lutas que A vence contra B."""
    v = 0
    for s in range(nsim):
        if luta(A, B, pa, pb, semente * 100_003 + s * 7919 + 1)[0]:
            v += 1
    return v / nsim


_RIVAIS: list = []


def _iniciar(rivais):
    global _RIVAIS
    _RIVAIS = rivais


def _trabalho(args):
    A, idx, nsim = args
    # A mesma semente por rival para todos os times: as comparações entre times saem menos ruidosas.
    return [taxa(A, _RIVAIS[r], nsim, r + 1) for r in idx]


class Avaliador:
    """Avalia muitos times contra uma amostra fixa de rivais. Use com `with`: as lutas grandes vão para
    processos (um por núcleo, menos um), que recebem os rivais uma vez só."""

    def __init__(self, rivais: list[list[dict]], processos: int | None = None):
        self.rivais = rivais
        self.nproc = processos if processos is not None else max(1, min(12, (os.cpu_count() or 2) - 1))
        self.ex = None

    def __enter__(self):
        return self

    def __exit__(self, *a):
        if self.ex:
            self.ex.shutdown(cancel_futures=True)
            self.ex = None

    def taxas(self, times: list[list[dict]], idx: list[int] | None = None, nsim: int = 2,
              progresso=None) -> list[list[float]]:
        """Para cada time, a taxa contra cada rival de `idx` (todos, se None)."""
        idx = list(range(len(self.rivais))) if idx is None else list(idx)
        jobs = [(t, idx, nsim) for t in times]
        if len(times) * len(idx) * nsim >= 3000 and self.nproc > 1:
            try:
                if self.ex is None:
                    self.ex = ProcessPoolExecutor(max_workers=self.nproc, initializer=_iniciar,
                                                  initargs=(self.rivais,))
                pedaco = max(1, len(jobs) // (self.nproc * 6))
                out = []
                for r in self.ex.map(_trabalho, jobs, chunksize=pedaco):
                    out.append(r)
                    if progresso and len(out) % pedaco == 0:
                        progresso(len(out), len(jobs))
                return out
            except Exception:       # sem processos (ambiente restrito): faz aqui mesmo
                self.ex = None
                self.nproc = 1
        _iniciar(self.rivais)
        out = []
        for k, j in enumerate(jobs):
            out.append(_trabalho(j))
            if progresso and k % 5 == 4:
                progresso(k + 1, len(jobs))
        return out


def posicao_empate(taxas: list[float], posicoes: list[int]) -> int:
    """A posição do ranking em que o time empata (50%): logística da taxa contra os times da amostra em
    função do log da posição de cada um. Ganha de todos: 1; perde de todos: além do último."""
    x = [math.log(max(p, 1)) for p in posicoes]
    if not x:
        return 0
    mx = sum(x) / len(x)
    x = [q - mx for q in x]
    a = b = 0.0
    for _ in range(40):
        g0 = g1 = h00 = h01 = h11 = 0.0
        for q, y in zip(x, taxas):
            z = max(-30.0, min(30.0, a + b * q))
            p = 1 / (1 + math.exp(-z))
            d = p * (1 - p) + 1e-6
            g0 += y - p
            g1 += (y - p) * q
            h00 += d
            h01 += d * q
            h11 += d * q * q
        h00 += 1e-3
        h11 += 0.02
        g1 -= 0.02 * b
        g0 -= 1e-3 * a
        D = h00 * h11 - h01 * h01
        da = (h11 * g0 - h01 * g1) / D
        db = (h00 * g1 - h01 * g0) / D
        s = min(1.0, 2 / (abs(da) + abs(db) + 1e-9))
        a += da * s
        b += db * s
    if b > 0.05:
        return max(1, round(math.exp(mx - a / b)))
    return 99_999 if a < 0 else 1


def _logit(p: float) -> float:
    p = max(0.01, min(0.99, p))
    return math.log(p / (1 - p))


def vies(previsto: list[float], real: list[int]) -> float:
    """O desvio (em logit) que faz a soma prevista bater com a real: a calibração do simulador num time."""
    a, b = -6.0, 6.0
    alvo = sum(real)
    for _ in range(50):
        c = (a + b) / 2
        if sum(1 / (1 + math.exp(-(_logit(q) + c))) for q in previsto) > alvo:
            b = c
        else:
            a = c
    return (a + b) / 2


def calibrar(p: float, c: float) -> float:
    return 1 / (1 + math.exp(-(_logit(p) + c)))
