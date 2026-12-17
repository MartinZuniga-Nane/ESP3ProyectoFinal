"""El estado pendiente permite completar un append interrumpido una sola vez."""
import json
import os
from dataclasses import asdict
from pathlib import Path

from FACTORY.state.run_state import RunState
from .ledger import summarize
from .storage import canonical, digest, identifier, read, safe, schema, write


class Journal:
    def __init__(self, project: Path, run_id: str):
        self.run_id = identifier(run_id)
        self.path = safe(project, f"TRACE/run-{run_id}.jsonl")
        self.state = safe(project, f"MANIFESTS/state-{run_id}.json")
        self.ledger = safe(project, f"TRACE/ledger-{run_id}.json")

    def events(self) -> list[dict]:
        rows = []
        prev = "0" * 64
        if self.path.exists():
            for line in self.path.read_text().splitlines():
                event = json.loads(line)
                schema("trace_event").validate(event)
                body = {k: v for k, v in event.items() if k != "hash"}
                if (event["seq"] != len(rows) + 1 or event["prev_hash"] != prev
                        or event["hash"] != digest(body) or event["run_id"] != self.run_id):
                    raise ValueError("Cadena de eventos inválida")
                rows.append(event)
                prev = event["hash"]
        return rows

    def save(self, state: RunState) -> None:
        data = asdict(state)
        schema("run_state").validate(data)
        write(self.state, data)

    def load(self) -> RunState:
        data = read(self.state)
        schema("run_state").validate(data)
        if data["run_id"] != self.run_id:
            raise ValueError("Corrida incorrecta")
        return RunState(**data)

    def sync(self, state: RunState) -> None:
        events = self.events()
        if state.pending and len(events) + 1 == state.seq:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.path.open("a", encoding="utf-8") as stream:
                stream.write(canonical(state.pending) + "\n")
                stream.flush()
                os.fsync(stream)
            events = self.events()
        if len(events) != state.seq or (events and events[-1]["hash"] != state.head):
            raise ValueError("La traza no corresponde al estado")
        write(self.ledger, summarize(events))

    def record(self, state: RunState, event: dict) -> None:
        event.update(seq=state.seq + 1, prev_hash=state.head, phase=state.phase, run_id=state.run_id)
        event["hash"] = digest(event)
        schema("trace_event").validate(event)
        state.seq, state.head, state.pending = event["seq"], event["hash"], event
        self.save(state)
        self.sync(state)
