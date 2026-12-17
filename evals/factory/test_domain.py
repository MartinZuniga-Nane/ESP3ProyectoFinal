from FACTORY.harness.domain import DEADLINE, without_deadline
from FACTORY.harness.intake import admit
from FACTORY.harness.storage import read, write


def test_e1_tc_17_missing_deadline_is_asked_not_invented(project, root):
    raw = project / "INPUT/raw/enunciado_e1.md"
    raw.write_text(without_deadline(raw.name, raw.read_text()))
    order = read(project / "MANIFESTS/work_order.json")
    for item in order["acceptance"]:
        if item["id"] == "E1-AC-08":
            item["criterion"] = "Quien vuelve dentro del plazo de reconexión recupera el mismo estado; fuera del plazo, forfeit."
    write(project / "MANIFESTS/work_order.json", order)
    assert not DEADLINE.search(raw.read_text())
    result = admit(project, root)
    assert result["status"] == "needs_user_input"
    assert any(q["campo"] == "E1-RF-08" for q in result["questions"])
    assert not (project / "SPEC").exists()
