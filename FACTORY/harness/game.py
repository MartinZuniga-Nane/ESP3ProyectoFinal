"""El juego que pide la orden. La fábrica no conoce ninguno: todo lo que cambia entre juegos llega en INPUT.

`INPUT/game.yaml` es la ficha que lee el código (colores, estado canónico, forma de la jugada, partidas del
banco). Las reglas, el contrato de interfaz y el oráculo son otros archivos de la misma orden, y la ficha los
nombra. Un juego nuevo es una carpeta de proyecto nueva; en FACTORY no se agrega ni se edita nada.
"""
from __future__ import annotations

import ast
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import yaml

from .storage import read, safe, schema

CARD = "INPUT/game.yaml"
SEQUENCES = ("01", "02", "03", "04", "08")  # partidas que deben terminar igual que el oráculo
REJECTIONS = ("05", "06", "07")             # jugadas que el servidor debe rechazar sin cambiar el estado


@dataclass(frozen=True)
class Game:
    card: dict

    def __getitem__(self, key: str) -> object:
        return self.card[key]

    @property
    def id(self) -> str:
        return self.card["id"]

    @property
    def colors(self) -> tuple[str, str]:
        return tuple(self.card["colors"])

    @property
    def files(self) -> dict[str, str]:
        """Archivos de la orden con papel propio: los agentes los reciben con ese nombre, no con su ruta."""
        return {self.card["contract"]: "contract", self.card["oracle"]: "oracle"}

    def hash(self, state: dict) -> str:
        canon = {key: state[key] for key in self.card["canonical"]}
        text = json.dumps(canon, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        return hashlib.sha256(text.encode("utf-8")).hexdigest()

    def message(self, room: str, played: object) -> dict:
        values = played if isinstance(played, list) else [played]
        return {"type": "move", "room": room, **dict(zip(self.card["message"], values, strict=True))}

    def control(self, played: object) -> str:
        """`data-testid` donde se hace clic para jugar."""
        return self.card["click"].format(*(played if isinstance(played, list) else [played]))

    def moves(self, row: dict) -> list:
        """Jugadas de un caso del oráculo: la lista, o la notación «COLOR:jugada ; COLOR:jugada» del enunciado."""
        if self.card["moves"] in row:
            return row[self.card["moves"]]
        return [ast.literal_eval(part.split(":", 1)[1].strip()) for part in row["input"].split(";")]

    def turns(self, row: dict, count: int) -> str:
        """Quién mueve en cada jugada: lo declara el oráculo (hay juegos con pases) o se alterna."""
        return row.get("turnos", "")[:count] or "".join(self.colors[i % 2] for i in range(count))


def codes(row: dict) -> list[str]:
    """Códigos de error que el oráculo exige, en orden."""
    answers = row.get("respuestas") or [row[k] for k in sorted(row) if k.startswith("respuesta_")] or row.get("errores", [])
    return [answer["code"] for answer in answers]


def cases(name: str) -> set[str]:
    """Casos que QA debe ver en verde: los quince por red y GET /admin."""
    return {f"{name}-TC-{n:02d}" for n in range(1, 17)}


def prefix(order: dict) -> str | None:
    """Prefijo común de los criterios, o None si la orden mezcla juegos."""
    found = {item["id"].split("-", 1)[0] for item in order["acceptance"]}
    return found.pop() if len(found) == 1 else None


def load(folder: Path) -> Game:
    card = yaml.safe_load(safe(folder, CARD).read_text())
    schema("game").validate(card)
    return Game(card)


def of_run(project: Path, run_id: str) -> tuple[Game, Path]:
    """La ficha y la carpeta de entradas que admitió una corrida (copia sellada en TRACE)."""
    frozen = project / "TRACE" / f"inputs-{run_id}"
    folder = frozen if (frozen / CARD).exists() else project
    return load(folder), frozen if frozen.exists() else project


def problems(project: Path, order: dict) -> list[tuple[str, str]]:
    """Qué le falta a la orden para poder juzgar el juego. Se revisa antes de gastar en un modelo."""
    try:
        game = load(project)
    except (OSError, ValueError, yaml.YAMLError):
        return [(CARD, "describir el juego según schemas/game.json")]
    except Exception:  # jsonschema.ValidationError
        return [(CARD, "corregir la ficha según schemas/game.json")]
    if prefix(order) != game.id:
        return [("acceptance", f"usar solo identificadores {game.id}, los de la ficha del juego")]
    absent = [game[key] for key in ("brief", "contract", "oracle")
              if game[key] not in order["scope"]["include"] or not safe(project, game[key]).is_file()]
    if absent:
        return [(name, "incluir el archivo en INPUT y en scope.include") for name in absent]
    return [(game["oracle"], why) for why in oracle_problems(game, read(safe(project, game["oracle"])))]


def oracle_problems(game: Game, oracle: dict) -> list[str]:
    wanted = ["estado_inicial", *(f"{game.id}-TC-{n}" for n in (*SEQUENCES, *REJECTIONS))]
    try:
        for name in wanted:
            row = oracle[name]
            state = row.get("estado_final") or row["estado"]
            if game.hash(state) != row["sha256"]:
                return [f"corregir {name}: su hash no es el del estado canónico de la ficha"]
            if name[-2:] in REJECTIONS and len(codes(row)) != len(game.moves(row)) - state["seq"]:
                return [f"corregir {name}: falta el código de error de alguna jugada rechazada"]
        ended = oracle[game["finished"]]
        if len(game.moves(ended)) < 5 or game.turns(ended, 4) != "".join(game.colors) * 2:
            return ["elegir en `finished` una partida de cinco jugadas o más que empiece alternando colores"]
    except (KeyError, TypeError, ValueError, SyntaxError):
        return ["completar estado_inicial y los casos TC-01 a TC-08 con jugadas, estado final y hash"]
    return []
