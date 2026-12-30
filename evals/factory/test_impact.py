from FACTORY.harness.impact import impact
from FACTORY.harness.storage import ROOT, write

TABLE = "| E1-RF-03 | Tablero de {dims}. | AC | TC |\n| E1-RF-04 | Columna llena. | AC | TC |\n| E1-TC-01 | 3,3 | `{h}` | RF-03 |\n"


def run(project, run_id, version, dims, h):
    raw = project / "TRACE" / f"inputs-{run_id}" / "INPUT" / "raw"
    write(raw.parent / "game.yaml", (ROOT / "PROJECTS/PRJ-E1-zuniga-f2/INPUT/game.yaml").read_text())
    write(raw / "enunciado_e1.md", TABLE.format(dims=dims, h=h))
    write(raw / "e1_esperado.json", {"E1-TC-01": {"sha256": h}, "E1-TC-02": {"sha256": "same"}})
    write(project / "MANIFESTS" / f"state-{run_id}.json",
          {"run_id": run_id, "version": version, "status": "complete", "order": {"acceptance": [{"id": "E1-AC-01"}]}, "seal": {"INPUT/raw/enunciado_e1.md": dims},
           "outputs": {"specify": {"requirements": [{"rf": "E1-RF-04", "ac": dims}]}}})
    write(project / "OUTPUT" / version / "app" / "server" / "engine.ts", f"const DIMS = '{dims}';\n")
    cases = [{"id": f"E1-TC-{i:02d}", "passed": True} for i in range(1, 17)]
    write(project / "OUTPUT" / version / "tests" / "report.json", {"evidence": {"run_tests": [{"cases": cases}]}})


def test_impact_reads_the_frozen_tables_and_scores_the_prediction(tmp_path):
    run(tmp_path, "a", "v1.0", "7x6", "old")
    run(tmp_path, "b", "v1.1", "8x7", "new")
    write(tmp_path / "EVIDENCE" / "impact-prediction-v1.1.json", {"requirements": ["E1-RF-03"], "tests": ["E1-TC-01"]})
    result = impact(tmp_path, "v1.0", "v1.1")
    assert result["requirements_changed"] == ["E1-RF-03"] and result["tests_changed"] == ["E1-TC-01"]
    assert result["spec_text_changed"] == ["E1-RF-04"]  # redacción del modelo: informativo, no diverge
    assert result["prediction_matches"] and result["status"] == "pass"
    write(tmp_path / "EVIDENCE" / "impact-prediction-v1.1.json", {"requirements": ["E1-RF-03", "E1-RF-04"], "tests": []})
    miss = impact(tmp_path, "v1.0", "v1.1")
    assert miss["status"] == "fail" and miss["divergences"]["tests"]["touched_not_listed"] == ["E1-TC-01"]
