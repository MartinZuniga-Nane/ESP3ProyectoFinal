"""Producto mínimo para ejercitar el banco sin gastar en modelos: sala, turnos, reconexión y registro.

Recibe las reglas de cualquier juego (`initial`, `move`) y su ficha. `bug` siembra un defecto que el banco debe ver.
"""
import asyncio
import json
import secrets
import threading
import time
from contextlib import contextmanager

from websockets.asyncio.server import serve
from websockets.datastructures import Headers
from websockets.http11 import Response

ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789"


class Product:
    def __init__(self, game, rules, log, bug=""):
        self.game, self.rules, self.log, self.bug = game, rules, log, bug
        self.rooms, self.skew = {}, 0

    def http(self, _, request):
        if request.path == "/ws":
            return None
        found = request.path in ("/", "/healthz") or (self.bug == "admin" and request.path == "/admin")
        return Response(200 if found else 404, "", Headers({"Content-Length": "2", "Connection": "close"}), b"ok")

    def now(self):
        return time.monotonic() * 1000 + self.skew

    async def cast(self, room):
        players = [{"nick": p["nick"], "color": c, "connected": p["gone"] is None} for c, p in room["players"].items()]
        text = json.dumps({"type": "state", "room": room["id"], **room["state"], "players": players, "spectators": len(room["watch"])})
        for ws in [p["ws"] for p in room["players"].values() if p["gone"] is None] + list(room["watch"]):
            try:
                await ws.send(text)
            except Exception:  # se está cerrando
                pass

    async def session(self, room, role, player):
        await player["ws"].send(json.dumps({"type": "session", "room": room["id"], "token": player["token"], "role": role,
                                            "nick": player["nick"]}))

    async def expire(self):
        for room in self.rooms.values():
            for color, p in room["players"].items():
                if p["gone"] is not None and self.now() - p["gone"] > 60_000 and room["state"]["status"] == "playing":
                    rival = next(c for c in self.game.colors if c != color)
                    room["state"] = {**room["state"], "status": "forfeit", "winner": rival, "turn": None}
                    await self.cast(room)

    async def enter(self, ws, msg):
        if not 1 <= len(msg["nick"]) <= 16:
            return "nick_invalid"
        first, second = self.game.colors
        if msg["type"] == "create":
            code = "".join(secrets.choice(ALPHABET) for _ in range(6))
            self.rooms[code] = {"id": code, "state": self.rules.initial(), "players": {}, "watch": set(), "again": set()}
        room = self.rooms[msg["room"] if msg["type"] == "join" else code]
        role = next((c for c in (first, second) if c not in room["players"]), "spectator")
        player = {"nick": msg["nick"], "ws": ws, "token": secrets.token_hex(16), "gone": None}
        if role != "spectator":
            room["players"][role] = player
        elif len(room["watch"]) >= 8:
            return "room_full"
        else:
            room["watch"].add(ws)
        await self.session(room, role, player)
        await self.cast(room)

    async def move(self, ws, room, msg, mine):
        state, values = room["state"], [msg.get(f) for f in self.game["message"]]
        if any(type(v) is not int for v in values):
            return "invalid_message"
        if ws in room["watch"]:
            return "spectator_cannot_move"
        if state["status"] != "playing":
            return "game_over"
        if state["turn"] != mine and self.bug != "turno":
            return "not_your_turn"
        after, code = self.rules.move(state, values if len(values) > 1 else values[0])
        if code:
            return code if self.bug != "codigo" else "invalid_message"
        room["state"] = after
        with open(self.log, "a") as out:
            out.write(json.dumps({"room": room["id"], "seq": after["seq"], "state_hash": self.game.hash(after)}) + "\n")
        await self.cast(room)

    async def act(self, ws, msg):
        kind, room = msg["type"], self.rooms.get(msg.get("room"))
        if kind == "__clock":
            self.skew += msg["advance_ms"]
            return await self.expire()
        if kind in ("create", "join"):
            return await self.enter(ws, msg)
        if room is None:
            return "invalid_message"
        mine = next((c for c, p in room["players"].items() if p["ws"] is ws), None)
        if kind == "move":
            return await self.move(ws, room, msg, mine)
        if kind == "resume":
            role, player = next((c, p) for c, p in room["players"].items() if p["token"] == msg["token"])
            player.update(ws=ws, gone=None)
            await self.session(room, role, player)
        else:
            room["again"].add(mine)
            if len(room["again"]) < 2:
                return None
            first, second = self.game.colors
            room.update(again=set(), state=self.rules.initial(),
                        players={first: room["players"][second], second: room["players"][first]})
            for role, player in room["players"].items():
                await self.session(room, role, player)
        await self.cast(room)

    async def serve(self, ws):
        times = []
        async for raw in ws:
            times = [t for t in times if time.monotonic() - t < 1]
            if len(times) >= 10 and self.bug != "limite":
                error = "rate_limited"
            else:
                times.append(time.monotonic())
                try:
                    error = await self.act(ws, json.loads(raw))
                except ValueError:
                    error = "invalid_message"
            if error:
                await ws.send(json.dumps({"type": "error", "code": error, "message": error}))
        for room in self.rooms.values():
            room["watch"].discard(ws)
            for player in room["players"].values():
                if player["ws"] is ws and player["gone"] is None:
                    player["gone"] = self.now()
                    await self.cast(room)


@contextmanager
def running(game, rules, log, bug=""):
    """Sirve el producto en otro hilo y entrega el puerto."""
    ready, box = threading.Event(), {}

    async def main():
        product = Product(game, rules, log, bug)
        async with serve(product.serve, "127.0.0.1", 0, process_request=product.http) as server:
            box.update(port=server.sockets[0].getsockname()[1], loop=asyncio.get_running_loop(), stop=asyncio.Event())
            ready.set()
            await box["stop"].wait()

    thread = threading.Thread(target=asyncio.run, args=(main(),), daemon=True)
    thread.start()
    ready.wait(10)
    try:
        yield box["port"]
    finally:
        box["loop"].call_soon_threadsafe(box["stop"].set)
        thread.join(10)
