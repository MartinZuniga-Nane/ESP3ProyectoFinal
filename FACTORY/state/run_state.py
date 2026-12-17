"""Estado serializable. Solo el motor mueve el cursor tras un evento persistido."""
from dataclasses import dataclass, field
from uuid import uuid4

FINAL = {"complete", "needs_user_input", "not_answerable", "error"}


@dataclass
class RunState:
    project: str
    order: dict
    seal: dict
    run_id: str = field(default_factory=lambda: uuid4().hex)
    version: str = "v1.0"
    phase: str = "intake"
    status: str = "running"
    reason: str = ""
    seq: int = 0
    head: str = "0" * 64
    closed: list[str] = field(default_factory=list)
    revisits: dict = field(default_factory=dict)
    failures: dict = field(default_factory=dict)
    outputs: dict = field(default_factory=dict)
    artifacts: dict = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    questions: list[dict] = field(default_factory=list)
    spent: dict = field(default_factory=lambda: dict(turns=0, tool_calls=0, wall_clock_s=0.0, cost_usd=0.0))
    phase_cost: dict = field(default_factory=dict)
    pending: dict = field(default_factory=dict)
    fingerprint: str = ""
    simulation: bool = False
    task_cursor: int = 0  # tarea T-nn en curso dentro de implement; solo el motor lo mueve
