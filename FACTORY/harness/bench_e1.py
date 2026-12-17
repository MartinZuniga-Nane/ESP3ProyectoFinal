"""Banco del producto E1-TC-01…15: cliente de caja negra sobre el contrato WebSocket.

Lo escriben los mantenedores de la fábrica a partir del enunciado, no el implementador.
Juzga al producto solo por lo que observa en la red y en el registro JSONL, y compara cada
estado canónico con el oráculo del docente (INPUT/raw/e1_esperado.json) por SHA-256.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import re
import statistics
import time
import urllib.error
import urllib.request
from pathlib import Path

import websockets

CANON = ("board", "seq", "status", "turn", "winner", "win_cells")
ROOM_CODE = re.compile(r"^[A-Z2-9]{6}$")
XSS_SHORT = "<img src=x>"  # ≤ 16 caracteres: debe aceptarse y verse literal (D-09)
XSS_FULL = "<img src=x onerror=alert(1)>"  # 28 caracteres: excede E1-RF-12 → nick_invalid
TIMEOUT = 5.0
PACE_MAX, PACE_S = 8, 1.0  # holgura bajo el límite de E1-RNF-02 en cualquier ventana de 1 s


def state_hash(state: dict) -> str:
    canon = {k: state[k] for k in CANON}
    text = json.dumps(canon, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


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
        """Respeta E1-RNF-02 (10 mensajes/s por conexión) salvo en la ráfaga explícita de TC-15."""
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


async def play(ana: Client, beto: Client, code: str, cols: list[int]) -> dict:
    """Juega columnas alternando según el color de cada cliente; devuelve el último estado."""
    by_color = {ana.session["role"]: ana, beto.session["role"]: beto}
    last = None
    for i, col in enumerate(cols):
        mover = by_color["R" if i % 2 == 0 else "A"]
        await mover.send({"type": "move", "room": code, "col": col})
        last = await ana.state(i + 1)
        await beto.state(i + 1)
    return last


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


def dims(oracle: dict) -> tuple[int, int]:
    """Filas y columnas del tablero según el oráculo (7×6 original, 8×7 en la perturbación)."""
    board = oracle["estado_inicial"]["estado"]["board"]
    return len(board), len(board[0])


async def case_sequence(ctx: dict, tc: str) -> list[str]:
    exp, errs = ctx["oracle"][tc], []
    ana, beto, code = await room(ctx["url"])
    try:
        last = await play(ana, beto, code, exp["input_cols"])
        check(state_hash(last) == exp["sha256"], f"hash {state_hash(last)[:16]} ≠ oráculo {exp['sha256'][:16]}", errs)
        check(last["win_cells"] == exp["estado_final"]["win_cells"], "win_cells distintas del oráculo", errs)
        other = beto.inbox[-1] if beto.inbox and beto.inbox[-1].get("type") == "state" else await beto.state(last["seq"])
        check(state_hash(other) == state_hash(last), "los clientes difieren en el estado final", errs)
        await asyncio.sleep(0.05)
        logged = log_final_hash(ctx["log"], code)
        check(logged == exp["sha256"], f"registro JSONL sin hash final del oráculo ({(logged or 'ausente')[:16]})", errs)
    finally:
        await ana.close(); await beto.close()
    return errs


async def tc05(ctx):
    exp, errs = ctx["oracle"]["E1-TC-05"], []
    ana, beto, code = await room(ctx["url"])
    try:
        await ana.send({"type": "move", "room": code, "col": 3})
        s1 = await ana.state(1)
        await ana.send({"type": "move", "room": code, "col": 4})
        e = await ana.error()
        check(e.get("code") == "not_your_turn", f"código {e.get('code')} ≠ not_your_turn", errs)
        await ana.drain()
        late = [m for m in ana.inbox if m.get("type") == "state" and m.get("seq", 0) > 1]
        check(not late, "el estado cambió tras una jugada fuera de turno", errs)
        check(state_hash(s1) == exp["sha256"], "hash tras TC-05 distinto del oráculo", errs)
    finally:
        await ana.close(); await beto.close()
    return errs


async def tc06(ctx):
    exp, errs = ctx["oracle"]["E1-TC-06"], []
    ana, beto, code = await room(ctx["url"])
    try:
        rows, _ = dims(ctx["oracle"])
        last = await play(ana, beto, code, [0] * rows)
        color = "R" if rows % 2 == 0 else "A"  # con filas impares (8×7) el turno siguiente es de Amarillo
        mover = ana if ana.session["role"] == color else beto
        await mover.send({"type": "move", "room": code, "col": 0})
        e = await mover.error()
        check(e.get("code") == "column_full", f"código {e.get('code')} ≠ column_full", errs)
        check(state_hash(last) == exp["sha256"] and last["seq"] == rows, "estado tras columna llena distinto del oráculo", errs)
    finally:
        await ana.close(); await beto.close()
    return errs


async def tc07(ctx):
    exp, errs = ctx["oracle"]["E1-TC-07"], []
    ana, beto, code = await room(ctx["url"])
    try:
        init = [m for m in ana.inbox if m.get("type") == "state"][-1]
        got = []
        for col in (dims(ctx["oracle"])[1], -1, "x"):
            await ana.send({"type": "move", "room": code, "col": col})
            got.append((await ana.error()).get("code"))
        want = [r["code"] for r in exp["respuestas"]]
        check(got == want, f"códigos {got} ≠ {want}", errs)
        await ana.send("{no es json")
        bad = await ana.error()
        check(bad.get("code") == "invalid_message", "JSON mal formado no devolvió invalid_message", errs)
        await ana.drain()
        check(not [m for m in ana.inbox if m.get("type") == "state" and m.get("seq", 0) > 0], "el estado cambió", errs)
        check(state_hash(init) == exp["sha256"], "estado inicial distinto del oráculo", errs)
    finally:
        await ana.close(); await beto.close()
    return errs


async def _disconnect(ctx, advance_ms: int) -> tuple[list[str], dict]:
    errs = []
    ana, beto, code = await room(ctx["url"])
    try:
        await play(ana, beto, code, [3, 4, 3])
        token = beto.session["token"]
        await beto.close()
        await asyncio.sleep(0.1)
        await ana.send({"type": "__clock", "advance_ms": advance_ms})
        if advance_ms < 60_000:
            back = await Client(ctx["url"], "Beto-2").open()
            await back.send({"type": "resume", "room": code, "token": token})
            s = await back.state()
            check(s["seq"] == 3 and s["status"] == "playing", f"reanudación devolvió seq {s.get('seq')} {s.get('status')}", errs)
            await back.send({"type": "move", "room": code, "col": 4})
            s4 = await back.state(4)
            check(s4["status"] == "playing", "la partida no continuó tras reanudar", errs)
            await back.close()
            return errs, s
        s = await ana.next(lambda m: m.get("type") == "state" and m.get("status") == "forfeit")
        check(s.get("winner") == "R", f"ganador por abandono {s.get('winner')} ≠ R", errs)
        return errs, s
    finally:
        await ana.close()


async def tc09(ctx):
    return (await _disconnect(ctx, 30_000))[0]


async def tc10(ctx):
    return (await _disconnect(ctx, 61_000))[0]


async def tc11(ctx):
    errs, extra = [], []
    ana, beto, code = await room(ctx["url"])
    try:
        third = await Client(ctx["url"], "Caro").open()
        extra.append(third)
        await third.send({"type": "join", "room": code, "nick": "Caro"})
        sess = await third.next(lambda m: m.get("type") == "session")
        check(sess.get("role") == "spectator", f"el tercero entró como {sess.get('role')}", errs)
        await third.state()
        await third.send({"type": "move", "room": code, "col": 0})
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
        check(roles.get("R") == "Ana" and roles.get("A") == "Beto", f"roles {roles}", errs)
        check(last.get("turn") == "R", "el creador (Rojo) no mueve primero", errs)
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
    errs, codes = [], []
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
    # Revancha tras TC-01
    ana, beto, code = await room(ctx["url"])
    try:
        await play(ana, beto, code, ctx["oracle"]["E1-TC-01"]["input_cols"])
        await ana.send({"type": "rematch", "room": code})
        await beto.send({"type": "rematch", "room": code})
        s = await ana.next(lambda m: m.get("type") == "state" and m.get("seq") == 0)
        check(state_hash(s) == ctx["oracle"]["estado_inicial"]["sha256"], "la revancha no parte del estado inicial del oráculo", errs)
        roles = {p.get("nick"): p.get("color") for p in s.get("players", [])}
        check(roles.get("Ana") == "A" and roles.get("Beto") == "R", f"colores tras revancha {roles}", errs)
    finally:
        await ana.close(); await beto.close()
    return errs


GAME = [0, 5, 1, 6, 2, 6, 0, 6, 1, 6]  # 10 jugadas válidas; Amarillo gana en vertical en la 10.ª


async def tc14(ctx):
    errs, lat = [], []
    ana, beto, code = await room(ctx["url"])
    spec = await Client(ctx["url"], "Espectador").open()
    try:
        await spec.send({"type": "join", "room": code, "nick": "Espectador"})
        await spec.next(lambda m: m.get("type") == "session")
        await spec.state()
        for g in range(20):
            by_color = {ana.session["role"]: ana, beto.session["role"]: beto}
            base = 0
            for i, col in enumerate(GAME):
                mover = by_color["R" if i % 2 == 0 else "A"]
                t0 = await mover.send({"type": "move", "room": code, "col": col})
                got = [await c.state(base + i + 1) for c in (ana, beto, spec)]
                lat.append((time.perf_counter() - t0) * 1000)
                if len({state_hash(s) for s in got}) != 1:
                    errs.append(f"partida {g + 1}, jugada {i + 1}: hash distinto entre clientes")
            if g < 19:
                await ana.send({"type": "rematch", "room": code})
                await beto.send({"type": "rematch", "room": code})
                before = {c: c.session["role"] for c in (ana, beto)}
                for c in (ana, beto, spec):
                    await c.next(lambda m: m.get("type") == "state" and m.get("seq") == 0)
                for c in (ana, beto):
                    # Los colores se intercambian (E1-RF-09); si el servidor ya envió una sesión nueva, manda ella.
                    if c.session["role"] == before[c]:
                        c.session = {**c.session, "role": "A" if before[c] == "R" else "R"}
        p95 = statistics.quantiles(lat, n=20)[18] if len(lat) >= 20 else max(lat or [0])
        ctx["metrics"]["E1-TC-14"] = {"moves": len(lat), "p95_ms": round(p95, 2), "p50_ms": round(statistics.median(lat), 2)}
        check(len(lat) == 200, f"{len(lat)} jugadas medidas ≠ 200", errs)
        check(p95 <= 250, f"p95 {p95:.1f} ms > 250 ms", errs)
    finally:
        for c in (ana, beto, spec):
            await c.close()
    return errs[:5]


async def tc15(ctx):
    errs = []
    ana, beto, code = await room(ctx["url"])
    try:
        await asyncio.sleep(PACE_S + 0.1)  # la ráfaga empieza con la ventana de la conexión vacía
        for _ in range(50):
            await beto.send({"type": "move", "room": code, "col": 0}, burst=True)  # Amarillo fuera de turno
        codes = []
        for _ in range(50):
            codes.append((await beto.error()).get("code"))
        limited = [i + 1 for i, c in enumerate(codes) if c == "rate_limited"]
        check(limited and limited[0] == 11 and all(c != "rate_limited" for c in codes[:10]), f"primer rate_limited en el mensaje {limited[0] if limited else 'ninguno'} (esperado 11)", errs)
        check(codes[10:] == ["rate_limited"] * 40, "los mensajes 11 a 50 deben quedar limitados", errs)
        await asyncio.sleep(1.1)
        await beto.send({"type": "move", "room": code, "col": 0})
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


CASES = {
    "E1-TC-01": lambda c: case_sequence(c, "E1-TC-01"),
    "E1-TC-02": lambda c: case_sequence(c, "E1-TC-02"),
    "E1-TC-03": lambda c: case_sequence(c, "E1-TC-03"),
    "E1-TC-04": lambda c: case_sequence(c, "E1-TC-04"),
    "E1-TC-05": tc05, "E1-TC-06": tc06, "E1-TC-07": tc07,
    "E1-TC-08": lambda c: case_sequence(c, "E1-TC-08"),
    "E1-TC-09": tc09, "E1-TC-10": tc10, "E1-TC-11": tc11, "E1-TC-12": tc12,
    "E1-TC-13": tc13, "E1-TC-14": tc14, "E1-TC-15": tc15,
}


async def _run(port: int, oracle: dict, log: Path, only: list[str] | None) -> dict:
    ctx = {"url": f"ws://127.0.0.1:{port}/ws", "http": f"http://127.0.0.1:{port}", "oracle": oracle, "log": log, "metrics": {}}
    results = []
    for tc, fn in CASES.items():
        if only and tc not in only:
            continue
        t0 = time.perf_counter()
        try:
            errs = await asyncio.wait_for(fn(ctx), 60)
        except Exception as exc:  # el producto puede colgarse o cerrar el socket
            errs = [f"{type(exc).__name__}: {str(exc)[:160]}"]
        results.append({"id": tc, "passed": not errs, "errors": errs, "ms": round((time.perf_counter() - t0) * 1000)})
    if not only or "E1-TC-16" in only:
        errs = tc16_http(ctx)
        results.append({"id": "E1-TC-16", "passed": not errs, "errors": errs, "ms": 0, "scope": "producto: GET /admin → 404"})
    return {"cases": results, "metrics": ctx["metrics"]}


def run_bench(port: int, oracle: dict, log: Path, only: list[str] | None = None) -> dict:
    return asyncio.run(_run(port, oracle, log, only))
