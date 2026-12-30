"""Única puerta de ejecución para código, agentes, skills y herramientas."""
from pathlib import Path

from FACTORY.state.run_state import RunState
from . import context, game, gates, models, registry, runners
from .budget import BudgetManager
from .crosscheck import crosscheck
from .intake import inventory
from .paths import PathResolver
from .policy import PolicyEngine
from .storage import ROOT, digest, failure, identifier, read, safe, schema, write
from .trace import Journal
from .taint import SECRET


class Harness:
    def __init__(self, project: Path, root: Path = ROOT):
        self.root, self.project = root, project
        self.paths = PathResolver(project, root / "FACTORY")
        self.policy = PolicyEngine(root)
        self.profiles = read(root / "models.manifest.json")["profiles"]
        self.limits = read(root / "budgets.manifest.json")
        config = root / "config/budget.json"
        self.config = read(config) if config.exists() else {}

    def role(self, node: dict, state: RunState) -> dict:
        role, wanted = node["node"], node.get("context", [])
        base = {"id": role, "allowed_tools": [], "context": wanted}
        agent_path = safe(self.root, f"FACTORY/agents/{identifier(role)}.yaml")
        if node["type"] == "model" and (agent_path.exists() or self.profiles[node["profile"]]["provider"] != "replay"):
            base = self.policy.agent(role)
            if "allowed_tools" in node:
                base["allowed_tools"] = sorted(set(base["allowed_tools"]).intersection(node["allowed_tools"]))
            if "context" in node:
                base["context"] = sorted(set(base["context"]).intersection(wanted))
        elif node["type"] == "model" or "tool" in node:
            base["allowed_tools"] = node.get("allowed_tools", [])
        permitted = set(state.order["constraints"]["allowed_tools"]) & set(base["allowed_tools"])
        for name in node.get("skills", []):
            if name not in base.get("skills", []):
                raise ValueError("Skill ajena al contrato")
            skill = self.policy.skill(name, permitted)
            permitted.intersection_update(skill["allowed-tools"])
            base.setdefault("procedures", []).append(skill["body"])
        base["allowed_tools"] = sorted(permitted.intersection(self.policy.tools))
        return base

    def call(self, state: RunState, role: dict, call: dict, budget: BudgetManager,
             event: dict, quarantine: list) -> dict:
        name, args = call["name"], call["args"]
        result = self.policy.authorize(name, role["id"], role["allowed_tools"], state.phase)
        if result["ok"]:
            result = budget.check(calls=1)
        if result["ok"]:
            state.spent["tool_calls"] += 1

            def put(path: str, text: str) -> dict:
                if not path.startswith("project:WORK/"):
                    denial = self.paths.resolve(path, phase=state.phase, writing=True)
                    return denial if not denial["ok"] else failure("write_denied", "Usa WORK/.")
                if SECRET.search(text):
                    return failure("secret_detected", "Retira el secreto antes de escribir.")
                saved = self.paths.put(path, text, state.phase, state.version)
                if saved["ok"]:
                    state.artifacts[path.removeprefix("project:")] = digest(text.encode())
                return saved

            def run(tool: str, data: dict) -> dict:
                handler = {"run_tests": runners.run_tests, "e2e_browser": runners.e2e_browser}.get(tool)
                if handler:
                    return handler(self.project, state.run_id, state.seq + 1, data)
                if tool == "secret_scan":
                    return runners.secret_scan(self.project)
                if tool == "dep_audit":
                    return runners.dependency_audit(self.project)
                return failure("tool_denied", "Herramienta con proceso no registrada en el arnés.")

            result = registry.invoke(self.policy.tools[name], args, put, quarantine, budget.remaining(), run)
        event["tools"].append(dict(name=name, args_hash=digest(args), ok=result["ok"],
                                   error_code=result.get("error_code"), result_hash=digest(result)))
        return result

    def execute(self, node: dict, state: RunState, event: dict, quarantine: list, journal: Journal,
                budget: BudgetManager) -> dict:
        role = self.role(node, state)
        own = self.config.get("work_order_id") in (None, state.order["work_order_id"])
        limits = self.config.get("per_phase_cost_usd", {}) if own else {}
        budget.phase_limits = limits
        # La reserva por llamada sale del manifiesto; una persona puede recalibrarla en config/budget.json
        # (fuera de la huella) y reanudar la misma corrida.
        reserves = {**self.limits["reserve_usd"], **(self.config.get("reserve_usd", {}) if own else {})}
        if "tool" in node:
            return self.call(state, role, {"name": node["tool"], "args": node["args"]}, budget, event, quarantine)
        if "write" in node:
            path = node["write"]
            check = self.paths.resolve(path, phase=state.phase, writing=True,
                                       version=state.version, data=node["data"])
            if not check["ok"]:
                return check
            if not path.startswith("project:MEMORY/proposals/"):
                return failure("write_denied", "Usa fs_work o el publicador del arnés.")
            check = budget.check(calls=1)
            if not check["ok"]:
                return check
            state.spent["tool_calls"] += 1
            return self.paths.put(path, node["data"], state.phase, state.version)
        is_model = node["type"] == "model"
        cost = reserves[state.phase] if is_model else 0
        check = budget.check(turns=int(is_model), cost=cost)
        if not check["ok"]:
            return check
        if inventory(self.project) != state.seal:
            return failure("input_changed", "Restaura INPUT según el sello.", False)
        if any(digest(safe(self.project, key).read_bytes()) != value for key, value in state.artifacts.items()):
            return failure("artifact_changed", "Restaura los artefactos registrados.", False)
        pack, prompt = context.build(self.project, state, role, self.limits["context_budget_tokens"], quarantine,
                                     game.load(self.project).files)
        schema("context_pack").validate(pack)
        write(safe(self.project, f"CONTEXT/packs/{state.run_id}-{state.seq + 1}.json"), pack)
        event["input"]["pack_hash"] = digest(pack)
        event.update(context_hash=pack["context_hash"], prefix_hash=pack["prefix_hash"])
        if not pack["within_budget"]:
            return failure("context_budget", "Reduce el contexto del nodo.")
        data, receipts = {}, {}
        if is_model:
            profile = self.profiles[node["profile"]]
            check = budget.check(turns=1, cost=cost)
            if not check["ok"]:
                return check
            state.spent["turns"] += 1
            event.update(cost_usd=cost, estimated=True)
            try:
                data, metrics = models.generate(profile, self.root, state.phase, state.revisits.get(state.phase, 0),
                                                prompt, cost, budget.remaining())
            except TimeoutError:
                return failure("budget", "Amplía el tiempo autorizado.", blockers=["wall_clock_s"])
            except models.InvalidModelOutput as exc:
                # Respuesta no parseable: se cobra lo informado y la corrida queda reanudable en el mismo punto.
                event.update(exc.metrics)
                return failure("budget", "La respuesta del modelo no fue un objeto JSON válido; reanuda.",
                               blockers=["invalid_model_output"])
            except models.ProviderUnavailable as exc:
                # Cuota o reserva agotada en el proveedor: bloqueo reanudable, se cobra lo informado.
                event.update(cost_usd=cost if exc.cost is None else exc.cost, estimated=exc.cost is None)
                hint = {"provider_quota": "Espera a que el proveedor restablezca la cuota y reanuda.",
                        "provider_reserve": "Recalibra la reserva de la fase y reanuda."}
                return failure("budget", hint.get(exc.kind, "Revisa el proveedor y reanuda."), blockers=[exc.kind])
            event.update(metrics)
            if metrics["cost_usd"] > cost:
                return failure("budget", "Recalibra la reserva del proveedor.")
            if data.get("abstain"):
                return failure("not_answerable", "Aporta la evidencia faltante.", evidence=data["abstain"])
            calls = data.pop("calls", [])
            if any(field in data for field in ("simulation", "promoted", "complete")):
                return failure("reserved_field", "Retira los campos exclusivos del arnés.")
            if not isinstance(calls, list) or any(not isinstance(c, dict) or not isinstance(c.get("name"), str)
                                                   or not c["name"].strip() or not isinstance(c.get("args"), dict)
                                                   for c in calls):
                return failure("invalid_calls", "Envía una lista de llamadas con name y args.")
            for call in calls:
                decision = self.policy.authorize(call["name"], role["id"], role["allowed_tools"], state.phase)
                if not decision["ok"]:
                    return self.call(state, role, call, budget, event, quarantine)
            check = budget.check(calls=len(calls))
            if not check["ok"]:
                return check
            for call in calls:
                result = self.call(state, role, call, budget, event, quarantine)
                if not result["ok"]:
                    return result
                receipts.setdefault(call["name"], []).append(result.get("data", {}))
            if "report" in data:
                checked = crosscheck(data["report"], journal.events() + [{**event, "seq": state.seq + 1}])
                data["report"] = checked["report"]
                if not checked["ok"]:
                    return failure("unbacked_claim", "Elimina las afirmaciones sin llamada.", report=data["report"])
        try:
            result = gates.evaluate(self.project, state, node["gate"], data, receipts)
        except (KeyError, TypeError, AttributeError):
            if not is_model:  # un nodo de código con un fallo es un error del arnés, no del modelo
                raise
            # JSON válido pero sin los campos del contrato de la fase: reanudable como una respuesta ilegible.
            return failure("budget", "La respuesta del modelo no cumple el contrato de la fase; reanuda.",
                           blockers=["invalid_model_output"])
        if result["ok"]:
            state.outputs[state.phase] = data
            result["output_hash"] = digest(data)
        return result

    def run(self, node: dict, state: RunState) -> dict:
        """Ejecuta una iteración y deja el evento pendiente de transición."""
        journal = Journal(self.project, state.run_id)
        if state.project != self.project.name or state.status != "running":
            raise ValueError("Estado ajeno o cerrado")
        budget = BudgetManager(state, {})
        quarantine = []
        event = dict(node=node["node"], input={"node_hash": digest(node), "seal": digest(state.seal),
                                              "spent_before": state.spent.copy()},
                     context_hash="0" * 64, prefix_hash="0" * 64, tools=[], tokens=dict(input=0, output=0, cached=0),
                     cost_usd=0, provider_latency_ms=None, estimated=False)
        try:
            result = self.execute(node, state, event, quarantine, journal, budget)
        except Exception as exc:
            result = failure("node_error", f"Revisa el contrato de {node['node']} ({type(exc).__name__}).", False)
        elapsed = budget.settle(event["cost_usd"])
        if result["ok"] and state.spent["wall_clock_s"] > budget.limits["wall_clock_s"]:
            result = failure("budget", "Amplía el tiempo autorizado.", blockers=["wall_clock_s"])
        warnings = sorted({item["location"] for item in quarantine})
        if warnings:
            write(safe(self.project, f"CONTEXT/quarantine/{state.run_id}-{state.seq + 1}.json"), quarantine)
            state.warnings = sorted(set(state.warnings + warnings))
        event.update(output=result, latency_ms=elapsed, warnings=warnings)
        event["input"]["order_hash"] = digest(state.order)
        event["input"]["work_hash"] = digest(state.artifacts)
        journal.record(state, event)
        return event


def run(node: dict, state: RunState) -> dict:
    return Harness(safe(ROOT, f"PROJECTS/{identifier(state.project)}")).run(node, state)
