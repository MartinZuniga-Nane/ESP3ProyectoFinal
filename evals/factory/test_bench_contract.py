import asyncio
import time

from FACTORY.harness import bench_e1
from FACTORY.skills.product_contract.check import check

PKG = ('{"type":"module","scripts":{"start":"node server/main.ts","test":"node --test \\"test/**/*.test.ts\\"",'
       '"typecheck":"tsc --noEmit"}}')


def test_forbidden_server_calls_ignore_comments():
    files = {"package.json": PKG, "test/a.test.ts": "", "server/http.ts": "// Sin child_process ni eval(\n/* new Function( */\n"}
    assert check(files) == []
    files["server/http.ts"] += 'import { execSync } from "node:child_process";\n'
    assert check(files) == ["server/http.ts: ejecución de comandos o eval en el servidor (E1-TC-16)"]


class Wire:
    def __init__(self):
        self.at = []

    async def send(self, _):
        self.at.append(time.monotonic())


def test_bench_paces_under_the_rate_limit_except_in_bursts():
    async def go(burst):
        client = bench_e1.Client("ws://unused", "x")
        client.ws = Wire()
        for _ in range(bench_e1.PACE_MAX + 2):
            await client.send({}, burst=burst)
        return client.ws.at

    paced, burst = asyncio.run(go(False)), asyncio.run(go(True))
    assert paced[-1] - paced[0] >= bench_e1.PACE_S * 0.9
    assert burst[-1] - burst[0] < 0.2
