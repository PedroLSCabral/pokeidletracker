"""Testa a varredura da loja de Pokémon contra uma loja FALSA, sem tocar no jogo nem no banco de verdade.

    python testes/teste_loja_pokemon.py

Confere:
  1. uma moeda pequena é lida inteira só do mais barato;
  2. uma moeda maior que as duas passadas alcançam é lida em fatias de potência e a varredura fecha completa;
  3. o que foi vendido entre duas varreduras vira inativo (e o que segue na loja continua ativo);
  4. se o jogo ignorar o filtro de potência, a leitura volta às duas passadas e só marca como saído o
     que estava nas faixas de preço lidas inteiras (o meio fica como estava);
  5. o botão "Atualizar loja": o pedido adianta a varredura e some quando ela começa;
  6. a ligação cai no meio: a próxima tentativa vem 2 min depois e continua da parte que faltava.
"""
import asyncio
import random
import sys
import tempfile
from pathlib import Path

TMP = Path(tempfile.mkdtemp(prefix="pokeidle-teste-loja-"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.stdout.reconfigure(encoding="utf-8")

import robo  # noqa: E402
from coleta import coletor, importer, lojapk  # noqa: E402

db = TMP / "teste.db"
_conectar = importer.connect
importer.connect = lambda p=db: _conectar(p)
robo.LOG = TMP / "robo.log"
robo.AGORA = TMP / "robo_agora.json"
lojapk.PAUSA_ENTRE_PAGINAS_S = 0
lojapk.ULTIMA_PAGINA = 20          # teto de 21 páginas (504 anúncios por ordem) para o teste ser rápido
lojapk.CABE_SEM_FATIAR = 900       # as duas passadas alcançam ~1.000

random.seed(7)
LOJA = []
for i in range(1, 2201):           # 1.600 em gemas (precisa fatiar) e 600 em moedas (duas passadas)
    LOJA.append({"id": i, "tipo": "pokemon", "moeda": "orb" if i <= 1600 else "gold",
                 "preco": random.randint(1, 10_000), "criadoEm": 1, "expiraEm": 4 * 10**12,
                 "ficha": {"nome": "Teste", "level": 100, "potencia": random.randint(1, 5)}})


class Sessao:
    def __init__(self, respeita_potencia=True, cair_em=None):
        self.respeita = respeita_potencia
        self.paginas = 0
        self.cair_em = cair_em

    async def pedir(self, msg, condicao, prazo_s=0):
        self.paginas += 1
        if self.paginas == self.cair_em:
            raise ConnectionError("a aba caiu")
        pmin = msg.get("potenciaMin") or ""
        pmax = msg.get("potenciaMax") or ""
        sel = [a for a in LOJA if a["moeda"] == msg["moeda"]
               and (not self.respeita or not pmin or a["ficha"]["potencia"] >= int(pmin))
               and (not self.respeita or not pmax or a["ficha"]["potencia"] <= int(pmax))]
        sel.sort(key=lambda a: (a["preco"], a["id"]), reverse=msg["ordem"] == "caros")
        pag = min(msg["pagina"], lojapk.ULTIMA_PAGINA)
        return {"t": "market", "aba": "vitrine", "linhas": sel[pag * 24:(pag + 1) * 24], "total": len(sel),
                "pagina": pag, "porPagina": 24}


def ativos():
    con = importer.connect()
    try:
        return {r[0] for r in con.execute("SELECT id FROM pk_anuncios WHERE ativo=1")}
    finally:
        con.close()


def ultima():
    con = importer.connect()
    try:
        return tuple(con.execute("SELECT anuncios, completa FROM pk_varreduras ORDER BY snap_ms DESC LIMIT 1").fetchone())
    finally:
        con.close()


async def main():
    s = Sessao()
    await robo.varrer_loja_pokemon(s)
    assert ativos() == {a["id"] for a in LOJA}, "não leu a loja inteira"
    assert ultima() == (2200, 1), ultima()
    print(f"1-2) loja inteira lida em {s.paginas} páginas, com fatias de potência nas gemas: {ultima()}")

    vendidos = {a["id"] for a in random.sample(LOJA, 300)}
    LOJA[:] = [a for a in LOJA if a["id"] not in vendidos]
    await asyncio.sleep(0.01)
    await robo.varrer_loja_pokemon(Sessao())
    assert ativos() == {a["id"] for a in LOJA}, "vendido continua ativo ou anúncio da loja sumiu"
    print(f"3) {len(vendidos)} vendidos viraram inativos, {len(LOJA)} seguem ativos")

    vendidos = {a["id"] for a in random.sample(LOJA, 300)}
    LOJA[:] = [a for a in LOJA if a["id"] not in vendidos]
    await asyncio.sleep(0.01)
    await robo.varrer_loja_pokemon(Sessao(respeita_potencia=False))
    sobrou = ativos()
    na_loja = {a["id"] for a in LOJA}
    assert na_loja <= sobrou, "anúncio que está na loja virou inativo"
    fantasmas = sobrou - na_loja
    assert 0 < len(fantasmas) < len(vendidos), len(fantasmas)
    assert ultima()[1] == 0
    print(f"4) sem o filtro: {len(vendidos) - len(fantasmas)} de {len(vendidos)} vendidos saíram (o resto está no meio dos preços)")

    con = importer.connect()
    try:
        assert not robo.proximas_tarefas(con)[3], "a loja não devia estar na hora"
        lojapk.pedir_leitura(con, {})
        coletor.put(con, pokemon_tentativa_em=coletor.agora_ms() - lojapk.PEDIDO_MIN_MS)
        assert robo.proximas_tarefas(con)[3], "o pedido não adiantou a loja"
    finally:
        con.close()
    await robo.varrer_loja_pokemon(Sessao())
    con = importer.connect()
    try:
        assert not lojapk.pedido_pendente(con) and not robo.proximas_tarefas(con)[3], "o pedido ficou pendurado"
    finally:
        con.close()
    assert ativos() == {a["id"] for a in LOJA}
    print("5) o pedido do painel adiantou a varredura e foi atendido")

    vendidos = {a["id"] for a in random.sample(LOJA, 200)}
    LOJA[:] = [a for a in LOJA if a["id"] not in vendidos]
    con = importer.connect()
    try:
        coletor.put(con, pokemon_em=0)   # na hora da varredura
    finally:
        con.close()
    await asyncio.sleep(0.01)
    try:
        await robo.varrer_loja_pokemon(Sessao(cair_em=40))   # cai no meio das fatias das gemas
        raise AssertionError("devia ter caído")
    except ConnectionError:
        pass
    con = importer.connect()
    try:
        par = lojapk.parcial(con)
        assert par and par["feitas"], par
        espera = lojapk.retomar_em(con) - coletor.agora_ms()
        assert 0 < espera <= lojapk.RETOMAR_APOS_MS, espera
        assert lojapk.situacao(con)["retomar_em"], "o painel não mostra que vai continuar"
        coletor.put(con, pokemon_tentativa_em=coletor.agora_ms() - lojapk.RETOMAR_APOS_MS - 1)
        con.execute("UPDATE coleta SET valor = ? WHERE chave = 'pokemon_parcial'",
                    (__import__("json").dumps(par | {"em": coletor.agora_ms() - lojapk.RETOMAR_APOS_MS - 1}),))
        con.commit()
        assert robo.proximas_tarefas(con)[3], "não está na hora de continuar"
    finally:
        con.close()
    s2 = Sessao()
    await robo.varrer_loja_pokemon(s2)
    assert ativos() == {a["id"] for a in LOJA}, "a leitura retomada não fechou certo"
    assert tuple(ultima()) == (len(LOJA), 1), ultima()
    con = importer.connect()
    try:
        assert lojapk.parcial(con) is None and not robo.proximas_tarefas(con)[3]
    finally:
        con.close()
    print(f"6) caiu depois de {len(par['feitas'])} parte(s); a retomada leu só o resto ({s2.paginas} páginas) e fechou completa")
    print("tudo certo")


asyncio.run(main())
