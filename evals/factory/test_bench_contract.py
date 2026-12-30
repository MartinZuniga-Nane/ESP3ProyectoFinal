import asyncio
import time

from FACTORY.harness import bench_ws
from FACTORY.skills.product_contract.check import check

PKG = ('{"type":"module","scripts":{"start":"node server/main.ts","test":"node --test \\"test/**/*.test.ts\\"",'
       '"typecheck":"tsc --noEmit"}}')


def test_forbidden_server_calls_ignore_comments():
    files = {"package.json": PKG, "test/a.test.ts": "", "server/http.ts": "// Sin child_process ni eval(\n/* new Function( */\n"}
    assert check(files, "E1") == []
    files["server/http.ts"] += 'import { execSync } from "node:child_process";\n'
    assert check(files, "E1") == ["server/http.ts: ejecución de comandos o eval en el servidor (E1-TC-16)"]


class Wire:
    def __init__(self):
        self.at = []

    async def send(self, _):
        self.at.append(time.monotonic())


def test_bench_paces_under_the_rate_limit_except_in_bursts():
    async def go(burst):
        client = bench_ws.Client("ws://unused", "x")
        client.ws = Wire()
        for _ in range(bench_ws.PACE_MAX + 2):
            await client.send({}, burst=burst)
        return client.ws.at

    paced, burst = asyncio.run(go(False)), asyncio.run(go(True))
    assert paced[-1] - paced[0] >= bench_ws.PACE_S * 0.9
    assert burst[-1] - burst[0] < 0.2


def test_lifecycle_scripts_are_rejected():
    files = {"package.json": PKG.replace('"typecheck"', '"pretest":"node x.js","typecheck"'), "test/a.test.ts": ""}
    assert any("ciclo de vida" in issue for issue in check(files, "E1"))


def test_e2e_never_starts_a_product_that_failed_the_precheck(project, monkeypatch):
    from FACTORY.harness import runners
    (project / "WORK").mkdir()
    (project / "WORK/package.json").write_text('{"dependencies": {"left-pad": "1.3.0"}}')
    monkeypatch.setattr(runners, "server", lambda *a, **k: (_ for _ in ()).throw(AssertionError("arrancó")))
    receipt = runners.e2e_browser(project, "pre", 1, {})
    assert receipt["passed"] is False and receipt["problems"]
