"""Reserva antes de despachar. El reloj contabiliza solo trabajo activo."""
from time import monotonic

from FACTORY.state.run_state import RunState
from .storage import failure


class BudgetManager:
    def __init__(self, state: RunState, phase_limits: dict):
        self.state = state
        self.limits = state.order["budget"]["run"]
        self.phase_limits = phase_limits
        self.start = monotonic()

    def remaining(self) -> float:
        return self.limits["wall_clock_s"] - self.state.spent["wall_clock_s"] - (monotonic() - self.start)

    def check(self, *, turns: int = 0, calls: int = 0, cost: float = 0) -> dict:
        state = self.state
        extra = {"turns": turns, "tool_calls": calls, "cost_usd": cost}
        exhausted = [k for k, v in extra.items() if round(state.spent[k] + v, 9) > self.limits[k]]
        if self.remaining() <= 0:
            exhausted.append("wall_clock_s")
        if round(state.phase_cost.get(state.phase, 0) + cost, 9) > self.phase_limits.get(state.phase, float("inf")):
            exhausted.append("phase_cost_usd")
        if exhausted:
            return failure("budget", "Amplía el presupuesto autorizado y reanuda.", blockers=exhausted)
        return {"ok": True}

    def settle(self, cost: float) -> float:
        state = self.state
        elapsed = monotonic() - self.start
        state.spent["wall_clock_s"] += elapsed
        state.spent["cost_usd"] = round(state.spent["cost_usd"] + cost, 9)
        state.phase_cost[state.phase] = round(state.phase_cost.get(state.phase, 0) + cost, 9)
        return elapsed * 1000
