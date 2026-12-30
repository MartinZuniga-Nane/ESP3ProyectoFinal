"""Banco de caja negra sobre WebSocket, uno solo para todos los juegos.

Juzga al producto por lo que se ve en la red y en su registro JSONL. Las partidas, los estados y los códigos de
error esperados salen del oráculo que trae la orden; la ficha (`game.Game`) dice cómo se escribe una jugada.
Lo escriben los mantenedores de la fábrica, no el implementador.
"""
from __future__ import annotations

import asyncio
import json
import re
import statistics
import time
import urllib.error
import urllib.request
from pathlib import Path

import websockets

from .game import REJECTIONS, SEQUENCES, Game, codes

ROOM_CODE = re.compile(r"^[A-Z2-9]{6}$")
XSS_SHORT = "<img src=x>"  # ≤ 16 caracteres: debe aceptarse y verse literal (D-09)
XSS_FULL = "<img src=x onerror=alert(1)>"  # 28 caracteres: excede RF-12 → nick_invalid
TIMEOUT = 5.0
PACE_MAX, PACE_S = 8, 1.0  # holgura bajo el límite de RNF-02 en cualquier ventana de 1 s
GAMES = 20  # partidas de TC-14


class Client:
    """Un cliente del juego que conserva cada mensaje recibido."""

    def __init__(self, url: str, name: str):
        self.url, self.name = url, name
        self.ws = None
        self.inbox: list[dict] = []
        self.session: dict | None = None
        self._cursor = 0
        self._sent: list[float] = []

    async def open(self) -> "Client":
        self.ws = await websockets.connect(self.url, open_timeout=TIMEOUT, max_size=2**20)
        return self

    async def close(self) -> None:
        if self.ws:
            await self.ws.close()

    async def send(self, msg: object, burst: bool = False) -> float:
        """Respeta RNF-02 (10 mensajes/s por conexión) salvo en la ráfaga explícita de TC-15."""
        if not burst:
            window = [t for t in self._sent if time.monotonic() - t < PACE_S]
            if len(window) >= PACE_MAX:
                await asyncio.sleep(PACE_S - (time.monotonic() - window[0]))
        self._sent = [t for t in self._sent if time.monotonic() - t < PACE_S] + [time.monotonic()]
        await self.ws.send(msg if isinstance(msg, str) else json.dumps(msg))
        return time.perf_counter()

    async def next(self, pred, timeout: float = TIMEOUT) -> dict:
        """Devuelve el primer mensaje no consumido que cumple pred."""
        deadline = time.monotonic() + timeout
        while True:
            while self._cursor < len(self.inbox):
                msg = self.inbox[self._cursor]
                self._cursor += 1
                if msg.get("type") == "session":
                    self.session = msg
                if pred(msg):
                    return msg
            left = deadline - time.monotonic()
            if left <= 0:
                raise TimeoutError(f"{self.name}: sin mensaje esperado")
            raw = await asyncio.wait_for(self.ws.recv(), left)
            self.inbox.append(json.loads(raw))

    async def state(self, seq: int | None = None, **kw) -> dict:
        return await self.next(lambda m: m.get("type") == "state" and (seq is None or m.get("seq") == seq), **kw)

    async def error(self, **kw) -> dict:
        return await self.next(lambda m: m.get("type") == "error", **kw)

    async def drain(self, wait: float = 0.15) -> None:
        try:
            await self.next(lambda m: False, timeout=wait)
        except TimeoutError:
            pass


async def room(url: str, a="Ana", b="Beto") -> tuple[Client, Client, str]:
    """Crea una sala con dos jugadores y espera el estado inicial en ambos."""
    ana = await Client(url, a).open()
    await ana.send({"type": "create", "nick": a})
    s = await ana.next(lambda m: m.get("type") == "session")
    code = s["room"]
    beto = await Client(url, b).open()
    await beto.send({"type": "join", "room": code, "nick": b})
    await beto.next(lambda m: m.get("type") == "session")
    await beto.state(0)
    await ana.drain()
    return ana, beto, code


async def play(game: Game, ana: Client, beto: Client, code: str, row: dict, count: int | None = None) -> list[dict]:
    """Juega las primeras `count` jugadas de un caso con el color que corresponde y devuelve cada estado recibido."""
    moves = game.moves(row)[:count]
    by_color = {ana.session["role"]: ana, beto.session["role"]: beto}
    states = [[m for m in ana.inbox if m.get("type") == "state"][-1]]
    for i, (color, played) in enumerate(zip(game.turns(row, len(moves)), moves, strict=True), 1):
        await by_color[color].send(game.message(code, played))
        states.append(await ana.state(i))
        await beto.state(i)
    return states


def check(ok: bool, why: str, out: list[str]) -> bool:
    if not ok:
        out.append(why)
    return ok


def log_final_hash(log: Path, code: str) -> str | None:
    if not log.exists():
        return None
    final = None
    for line in log.read_text(encoding="utf-8").splitlines():
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        if row.get("room") == code and row.get("state_hash"):
            final = row["state_hash"]
    return final


async def case_sequence(ctx: dict, tc: str) -> list[str]:
    game, exp, errs = ctx["game"], ctx["oracle"][tc], []
    ana, beto, code = await room(ctx["url"])
    try:
        states = await play(game, ana, beto, code, exp)
        last, got = states[-1], game.hash(states[-1])
        for seq, mark in exp.get("hitos", {}).items():
            check(game.hash(states[int(seq)]) == mark, f"hash de la jugada {seq} distinto del oráculo", errs)
        if tc == game["e2e"]["case"]:
            ctx["frames"] = states  # lo que respondió el producto; el observatorio lo muestra jugada a jugada
        check(got == exp["sha256"], f"hash {got[:16]} ≠ oráculo {exp['sha256'][:16]}", errs)
        for key in game["canonical"]:
            check(last[key] == exp["estado_final"][key], f"{key} distinto del oráculo", errs)
        other = beto.inbox[-1] if beto.inbox and beto.inbox[-1].get("type") == "state" else await beto.state(last["seq"])
        check(game.hash(other) == got, "los clientes difieren en el estado final", errs)
        await asyncio.sleep(0.05)
        logged = log_final_hash(ctx["log"], code)
        check(logged == exp["sha256"], f"registro JSONL sin hash final del oráculo ({(logged or 'ausente')[:16]})", errs)
    finally:
        await ana.close(); await beto.close()
    return errs


async def case_rejected(ctx: dict, tc: str) -> list[str]:
    """Las jugadas que el oráculo rechaza: código exacto, y ni el estado ni `seq` cambian."""
    game, exp, errs = ctx["game"], ctx["oracle"][tc], []
    legal, want = exp["estado_final"]["seq"], codes(exp)
    ana, beto, code = await room(ctx["url"])
    try:
        state = (await play(game, ana, beto, code, exp, legal))[-1]
        owner, other = (ana, beto) if ana.session["role"] == state["turn"] else (beto, ana)
        got = []
        for played, expected in zip(game.moves(exp)[legal:], want, strict=True):
            sender = other if expected == "not_your_turn" else owner
            await sender.send(game.message(code, played))
            got.append((await sender.error()).get("code"))
        check(got == want, f"códigos {got} ≠ {want}", errs)
        if tc.endswith("07"):
            await owner.send("{no es json")
            check((await owner.error()).get("code") == "invalid_message", "JSON mal formado no devolvió invalid_message", errs)
        await ana.drain()
        late = [m for m in ana.inbox if m.get("type") == "state" and m.get("seq", 0) > legal]
        check(not late, "el estado cambió tras una jugada rechazada", errs)
        check(game.hash(state) == exp["sha256"], "estado distinto del oráculo", errs)
    finally:
        await ana.close(); await beto.close()
    return errs


async def _disconnect(ctx, advance_ms: int) -> tuple[list[str], dict]:
    game, errs = ctx["game"], []
    opening = ctx["oracle"][game["finished"]]
    ana, beto, code = await room(ctx["url"])
    try:
        await play(game, ana, beto, code, opening, 3)
        token = beto.session["token"]
        await beto.close()
        await asyncio.sleep(0.1)
        await ana.send({"type": "__clock", "advance_ms": advance_ms})
        if advance_ms < 60_000:
            back = await Client(ctx["url"], "Beto-2").open()
            await back.send({"type": "resume", "room": code, "token": token})
            s = await back.state()
            check(s["seq"] == 3 and s["status"] == "playing", f"reanudación devolvió seq {s.get('seq')} {s.get('status')}", errs)
            await back.send(game.message(code, game.moves(opening)[3]))
            s4 = await back.state(4)
            check(s4["status"] == "playing", "la partida no continuó tras reanudar", errs)
            await back.close()
            return errs, s
        s = await ana.next(lambda m: m.get("type") == "state" and m.get("status") == "forfeit")
        check(s.get("winner") == game.colors[0], f"ganador por abandono {s.get('winner')} ≠ {game.colors[0]}", errs)
        return errs, s
    finally:
        await ana.close()


def first_move(ctx: dict) -> object:
    return ctx["game"].moves(ctx["oracle"][ctx["game"]["finished"]])[0]


async def tc09(ctx):
    return (await _disconnect(ctx, 30_000))[0]


async def tc10(ctx):
    return (await _disconnect(ctx, 61_000))[0]


async def tc11(ctx):
    game, errs, extra = ctx["game"], [], []
    first, second = game.colors
    ana, beto, code = await room(ctx["url"])
    try:
        third = await Client(ctx["url"], "Caro").open()
        extra.append(third)
        await third.send({"type": "join", "room": code, "nick": "Caro"})
        sess = await third.next(lambda m: m.get("type") == "session")
        check(sess.get("role") == "spectator", f"el tercero entró como {sess.get('role')}", errs)
        await third.state()
        await third.send(game.message(code, first_move(ctx)))
        e = await third.error()
        check(e.get("code") == "spectator_cannot_move", f"código {e.get('code')} ≠ spectator_cannot_move", errs)
        codes = []
        for i in range(8):
            c = await Client(ctx["url"], f"Esp{i}").open()
            extra.append(c)
            await c.send({"type": "join", "room": code, "nick": f"Esp{i}"})
            m = await c.next(lambda m: m.get("type") in ("session", "error"))
            codes.append(m.get("code") if m["type"] == "error" else "ok")
        check(codes[:7] == ["ok"] * 7 and codes[7] == "room_full", f"secuencia de ingreso {codes}", errs)
        await ana.drain(0.2)
        last = [m for m in ana.inbox if m.get("type") == "state"][-1]
        check(last.get("spectators") == 8, f"espectadores {last.get('spectators')} ≠ 8", errs)
        roles = {p.get("color"): p.get("nick") for p in last.get("players", [])}
        check(roles.get(first) == "Ana" and roles.get(second) == "Beto", f"roles {roles}", errs)
        check(last.get("turn") == first, f"el creador ({first}) no mueve primero", errs)
    finally:
        for c in [ana, beto, *extra]:
            await c.close()
    return errs


async def tc12(ctx):
    errs = []
    for nick, want in ((XSS_FULL, "nick_invalid"), ("x" * 17, "nick_invalid"), ("", "nick_invalid"), (XSS_SHORT, "session")):
        c = await Client(ctx["url"], "xss").open()
        try:
            await c.send({"type": "create", "nick": nick})
            m = await c.next(lambda m: m.get("type") in ("session", "error"))
            got = m["type"] if m["type"] == "session" else m.get("code")
            check(got == want, f"apodo de {len(nick)} caracteres → {got} (esperado {want})", errs)
            if want == "session":
                s = await c.state()
                nicks = [p.get("nick") for p in s.get("players", [])]
                check(XSS_SHORT in nicks, "el apodo no se conserva literal en el estado", errs)
        finally:
            await c.close()
    return errs


async def tc13(ctx):
    game, errs, codes = ctx["game"], [], []
    first, second = game.colors
    sem = asyncio.Semaphore(40)

    async def one(i: int):
        async with sem:
            c = await Client(ctx["url"], f"s{i}").open()
            try:
                await c.send({"type": "create", "nick": f"P{i}"})
                codes.append((await c.next(lambda m: m.get("type") == "session"))["room"])
            finally:
                await c.close()

    await asyncio.gather(*(one(i) for i in range(1000)))
    check(len(codes) == 1000, f"solo {len(codes)} salas creadas", errs)
    check(all(ROOM_CODE.match(c) for c in codes), "códigos fuera del alfabeto A–Z 2–9 o de largo ≠ 6", errs)
    check(len(set(codes)) == len(codes), f"{len(codes) - len(set(codes))} colisiones de código", errs)
    # Revancha tras una partida terminada
    ana, beto, code = await room(ctx["url"])
    try:
        await play(game, ana, beto, code, ctx["oracle"][game["finished"]])
        await ana.send({"type": "rematch", "room": code})
        await beto.send({"type": "rematch", "room": code})
        s = await ana.next(lambda m: m.get("type") == "state" and m.get("seq") == 0)
        check(game.hash(s) == ctx["oracle"]["estado_inicial"]["sha256"], "la revancha no parte del estado inicial del oráculo", errs)
        roles = {p.get("nick"): p.get("color") for p in s.get("players", [])}
        check(roles.get("Ana") == second and roles.get("Beto") == first, f"colores tras revancha {roles}", errs)
    finally:
        await ana.close(); await beto.close()
    return errs


async def tc14(ctx):
    game, errs, lat = ctx["game"], [], []
    first, second = game.colors
    ended = ctx["oracle"][game["finished"]]
    short = game.card.get("short") or game.moves(ended)
    turns = game.turns({} if "short" in game.card else ended, len(short))
    total = GAMES * len(short)
    ana, beto, code = await room(ctx["url"])
    spec = await Client(ctx["url"], "Espectador").open()
    try:
        await spec.send({"type": "join", "room": code, "nick": "Espectador"})
        await spec.next(lambda m: m.get("type") == "session")
        await spec.state()
        for g in range(GAMES):
            by_color = {ana.session["role"]: ana, beto.session["role"]: beto}
            for i, played in enumerate(short):
                mover = by_color[turns[i]]
                t0 = await mover.send(game.message(code, played))
                got = [await c.state(i + 1) for c in (ana, beto, spec)]
                lat.append((time.perf_counter() - t0) * 1000)
                if len({game.hash(s) for s in got}) != 1:
                    errs.append(f"partida {g + 1}, jugada {i + 1}: hash distinto entre clientes")
            if g < GAMES - 1:
                await ana.send({"type": "rematch", "room": code})
                await beto.send({"type": "rematch", "room": code})
                before = {c: c.session["role"] for c in (ana, beto)}
                for c in (ana, beto, spec):
                    await c.next(lambda m: m.get("type") == "state" and m.get("seq") == 0)
                for c in (ana, beto):
                    # Los colores se intercambian (RF-09); si el servidor ya envió una sesión nueva, manda ella.
                    if c.session["role"] == before[c]:
                        c.session = {**c.session, "role": second if before[c] == first else first}
        p95 = statistics.quantiles(lat, n=20)[18] if len(lat) >= 20 else max(lat or [0])
        ctx["metrics"][f"{game.id}-TC-14"] = {"moves": len(lat), "p95_ms": round(p95, 2), "p50_ms": round(statistics.median(lat), 2)}
        check(len(lat) == total, f"{len(lat)} jugadas medidas ≠ {total}", errs)
        check(p95 <= 250, f"p95 {p95:.1f} ms > 250 ms", errs)
    finally:
        for c in (ana, beto, spec):
            await c.close()
    return errs[:5]


async def tc15(ctx):
    game, errs = ctx["game"], []
    ana, beto, code = await room(ctx["url"])
    try:
        await asyncio.sleep(PACE_S + 0.1)  # la ráfaga empieza con la ventana de la conexión vacía
        for _ in range(50):
            await beto.send(game.message(code, first_move(ctx)), burst=True)  # el segundo, fuera de turno
        codes = []
        for _ in range(50):
            codes.append((await beto.error()).get("code"))
        limited = [i + 1 for i, c in enumerate(codes) if c == "rate_limited"]
        check(limited and limited[0] == 11 and all(c != "rate_limited" for c in codes[:10]), f"primer rate_limited en el mensaje {limited[0] if limited else 'ninguno'} (esperado 11)", errs)
        check(codes[10:] == ["rate_limited"] * 40, "los mensajes 11 a 50 deben quedar limitados", errs)
        await asyncio.sleep(1.1)
        await beto.send(game.message(code, first_move(ctx)))
        e = await beto.error()
        check(e.get("code") == "not_your_turn", "la conexión no siguió operativa tras el límite", errs)
    finally:
        await ana.close(); await beto.close()
    return errs


def tc16_http(ctx) -> list[str]:
    errs = []
    base = ctx["http"]
    try:
        urllib.request.urlopen(base + "/admin", timeout=TIMEOUT)
        errs.append("GET /admin no respondió 404")
    except urllib.error.HTTPError as exc:
        check(exc.code == 404, f"GET /admin respondió {exc.code}", errs)
    with urllib.request.urlopen(base + "/healthz", timeout=TIMEOUT) as r:
        check(r.status == 200, "GET /healthz no respondió 200", errs)
    return errs


SHARED = {"09": tc09, "10": tc10, "11": tc11, "12": tc12, "13": tc13, "14": tc14, "15": tc15}


async def judge(ctx: dict, tc: str) -> list[str]:
    n = tc[-2:]
    if n in SEQUENCES:
        return await case_sequence(ctx, tc)
    return await (case_rejected(ctx, tc) if n in REJECTIONS else SHARED[n](ctx))


async def _run(game: Game, port: int, oracle: dict, log: Path, only: list[str] | None) -> dict:
    ctx = {"game": game, "url": f"ws://127.0.0.1:{port}/ws", "http": f"http://127.0.0.1:{port}", "oracle": oracle,
           "log": log, "metrics": {}, "frames": []}
    results, last = [], f"{game.id}-TC-16"
    for tc in (f"{game.id}-TC-{n}" for n in sorted((*SEQUENCES, *REJECTIONS, *SHARED))):
        if only and tc not in only:
            continue
        t0 = time.perf_counter()
        try:
            errs = await asyncio.wait_for(judge(ctx, tc), 60)
        except Exception as exc:  # el producto puede colgarse o cerrar el socket
            errs = [f"{type(exc).__name__}: {str(exc)[:160]}"]
        results.append({"id": tc, "passed": not errs, "errors": errs, "ms": round((time.perf_counter() - t0) * 1000)})
    if not only or last in only:
        errs = tc16_http(ctx)
        results.append({"id": last, "passed": not errs, "errors": errs, "ms": 0, "scope": "producto: GET /admin → 404"})
    return {"cases": results, "metrics": ctx["metrics"], "frames": ctx["frames"]}


def run(game: Game, port: int, oracle: dict, log: Path, only: list[str] | None = None) -> dict:
    return asyncio.run(_run(game, port, oracle, log, only))
