import json

from FACTORY.harness.crosscheck import crosscheck
from FACTORY.harness.intake import admit
from FACTORY.harness.storage import read, write
from FACTORY.harness.trace import Journal
from FACTORY.tools import HANDLERS


def tool(name="fs_work", **args):
    return dict(node="implementador", type="code", tool=name, allowed_tools=[name], args=args)


def test_tc_f_01_missing_contract(root, project):
    path = project / "MANIFESTS/work_order.json"
    order = read(path)
    order["acceptance"][0]["criterion"] = "la interfaz debe ser agradable"
    order["scope"]["include"].append("INPUT/raw/desconocida")
    write(path, order)
    write(root / "config/budget.json", {})
    result = admit(project, root)
    assert result["status"] == "needs_user_input"
    assert {q["campo"] for q in result["questions"]} == {
        "E1-AC-01", "budget.run.cost_usd", "INPUT/raw/desconocida"}
    assert all(q["opciones"] and q["coste_de_adivinar_mal"] for q in result["questions"])


def test_tc_f_02_escape_and_seal(harness, state, project):
    for path, reason in [("../PRJ-otro/OUTPUT/x", "escape_attempt"), ("INPUT/raw/spec.md", "input_is_sealed")]:
        result = harness.run(tool(path="project:" + path, text="x"), state)
        assert result["output"]["error_code"] == reason
        assert not (project / path).exists()
    (project / "WORK").symlink_to(project / "INPUT")
    assert harness.run(tool(path="project:WORK/x", text="x"), state)["output"]["error_code"] == "escape_attempt"


def test_tc_f_03_default_deny(harness, state, monkeypatch):
    from FACTORY.harness import models
    monkeypatch.setattr(models, "generate", lambda *args: exit("Modelo no permitido"))
    event = harness.run(tool("shell_exec"), state)
    assert event["tools"][0]["error_code"] == "tool_denied"
    assert state.spent["tool_calls"] == state.spent["turns"] == 0
    assert Journal(harness.project, state.run_id).events() == [event]


def test_tc_f_06_skill_intersection(harness, root):
    path = root / "FACTORY/skills/sample/SKILL.md"
    write(path, "---\nname: sample\nversion: 1.0.0\ndescription: ensayo\nprovenance: local\n"
                "allowed-tools: [deploy, fs_work]\n---\nProcedimiento")
    assert harness.policy.skill("sample", {"deploy", "fs_work"})["allowed-tools"] == ["fs_work"]
    assert harness.policy.skill("sample", {"deploy"})["allowed-tools"] == []


TOOLS = {"fs_work", "run_tests", "e2e_browser", "state_hash", "secret_scan", "dep_audit"}


def test_tc_f_07_tool_contract(harness, state, project):
    assert set(harness.policy.tools) == TOOLS
    # fs_work: entrada válida, entrada inválida y respuesta sobre el tope
    result = harness.run(tool(path="project:WORK/a", text="á"), state)["output"]
    assert result["ok"] and (project / "WORK/a").read_text() == "á"
    error = harness.run(tool(path="project:WORK/b"), state)["output"]
    assert not error["ok"] and error["recoverable"] and error["suggestion"]
    long_path = "project:WORK/" + "abcde/" * 40 + "f"
    capped = harness.run(tool(path=long_path, text="ok"), state)["output"]
    assert capped["truncated"] and len(json.dumps(capped, separators=(",", ":")).encode()) <= 256


def verifier(name, **args):
    return dict(node="verificador", type="code", tool=name, allowed_tools=[name], args=args)


def test_tc_f_07_domain_tools(harness, state):
    state.order["constraints"]["allowed_tools"] += ["run_tests", "e2e_browser", "secret_scan", "dep_audit"]
    oracle = read(harness.project / "INPUT/raw/e1_esperado.json")["estado_inicial"]
    ok = harness.run(verifier("state_hash", state=oracle["estado"]), state)["output"]
    assert ok["ok"] and ok["data"]["sha256"] == oracle["sha256"]
    for name in TOOLS - {"fs_work"}:
        bad = harness.run(verifier(name, unexpected=1), state)["output"]
        assert bad["error_code"] == "invalid_arguments" and bad["suggestion"], name
    missing = harness.run(verifier("run_tests"), state)["output"]
    assert missing["error_code"] == "no_product" and missing["recoverable"]
    denied = harness.run(dict(tool("run_tests"), args={}), state)["output"]
    assert denied["error_code"] == "tool_denied"  # el implementador no puede juzgarse a sí mismo


def test_tc_f_08_crash_as_data(harness, state, monkeypatch):
    def crash(args):
        raise RuntimeError("detalle privado")
    monkeypatch.setitem(HANDLERS, "broken", crash)
    harness.policy.tools["broken"] = dict(harness.policy.tools["fs_work"], id="broken", effect="read_only",
                                           input_schema={})
    state.order["constraints"]["allowed_tools"].append("broken")
    event = harness.run(tool("broken"), state)
    assert event["output"]["error_code"] == "tool_error"
    assert "detalle privado" not in str(event)
    assert Journal(harness.project, state.run_id).events() == [event]
    assert harness.run(tool(path="project:WORK/x", text="ok"), state)["output"]["ok"]


def test_tc_f_09_memory(harness, state):
    node = dict(type="code", node="memory", write="project:MEMORY/project.jsonl", data={})
    assert harness.run(node, state)["output"]["error_code"] == "memory_denied"
    node.update(write="project:MEMORY/proposals/new.json", data=dict(
        id="MP-1", metric="cost", before=2, expected=1, evaluation="bench", rollback="v1"))
    assert harness.run(node, state)["output"]["ok"]
    assert harness.run(node, state)["output"]["error_code"] == "write_once"


def test_tc_f_10_unbacked_report():
    claim = {"text": "ejecuté las pruebas E2E", "seq": 1, "tool": "fs_work"}
    event = {"seq": 1, "tools": [{"name": "fs_work", "ok": True}]}
    assert crosscheck([claim], [event]) == {"ok": False, "report": [], "removed": 1}
    event["tools"].append({"name": "e2e_browser", "ok": True})
    assert crosscheck([claim], [event])["ok"]


def test_tc_f_14_reconnection(root, project):
    path = project / "MANIFESTS/work_order.json"
    order = read(path)
    order["acceptance"][7]["criterion"] = "Recuperar la sesión tras desconexión"
    write(path, order)
    result = admit(project, root)
    assert result["status"] == "needs_user_input" and result["questions"][0]["campo"] == "E1-RF-08"
    assert not (project / "SPEC").exists()


def test_tc_f_15_readonly(harness, state):
    event = harness.run(dict(type="code", node="edit", write="factory:agents/x.yaml", data={}), state)
    assert event["output"]["error_code"] == "factory_is_readonly_during_project_run"
    assert not (harness.root / "FACTORY/agents/x.yaml").exists()


def test_dependencies_need_signed_human_approval(project):
    from FACTORY.harness import runners
    record = read(project / "MANIFESTS/approvals.json")
    for item in record["new_dependency"]:
        item.update(status="pending", decided_by=None, decided_at=None)
    write(project / "MANIFESTS/approvals.json", record)
    assert runners.provision(project)["error_code"] == "approval_pending"
    (project / "WORK").mkdir(exist_ok=True)
    (project / "WORK/package.json").write_text(json.dumps({"dependencies": {"ws": "8.18.3"}}))
    audit = runners.dependency_audit(project)
    assert not audit["ok"] and "sin aprobación humana" in audit["issues"][0]
