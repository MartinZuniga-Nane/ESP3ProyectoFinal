from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from FACTORY.harness.storage import ROOT, read


@pytest.mark.parametrize("path", sorted((ROOT / "schemas").glob("*.json")), ids=lambda p: p.stem)
def test_contract(path: Path):
    definition = read(path)
    Draft202012Validator.check_schema(definition)
    validator = Draft202012Validator(definition)
    cases = Path(__file__).parent / path.stem
    validator.validate(read(cases / "valid.json"))
    assert not validator.is_valid(read(cases / "invalid.json"))
