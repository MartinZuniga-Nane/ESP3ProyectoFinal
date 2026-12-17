"""CLI JSON con códigos de salida aptos para CI."""
import argparse

from .bench import bench
from .doctor import doctor
from .intake import admit
from .session import Session, replay
from .storage import ROOT, canonical, failure, identifier, safe


def dispatch(args: argparse.Namespace) -> dict:
    if args.command == "doctor":
        return doctor()
    if args.command == "bench":
        if args.suite == "product":
            from .bench import bench_product
            return bench_product(safe(ROOT, f"PROJECTS/{identifier(args.project)}"), args.k)
        return bench(args.k)
    if args.command == "impact":
        from .impact import impact
        return impact(safe(ROOT, f"PROJECTS/{identifier(args.project)}"), args.old, args.new)
    if args.command == "retro":
        from .retro import retro
        return retro(safe(ROOT, f"PROJECTS/{identifier(args.project)}"), args.run)
    if args.command == "domain":
        from .domain import run_case
        result = run_case(args.case, args.run)
        return {**result, "status": "pass" if result["passed"] else "fail"}
    if args.command == "ui":
        from .observatory import serve
        serve(args.port)
        return {"status": "pass"}
    if args.command == "replay":
        return replay(args.run, args.strict)
    name = identifier(args.project.removeprefix("PROJECTS/").rstrip("/"))
    project = safe(ROOT, f"PROJECTS/{name}")
    if args.command == "admit":
        return admit(project)
    if args.command == "provision":
        from .runners import provision
        return provision(project)
    return Session(project).start(getattr(args, "run", None))


def main() -> int:
    parser = argparse.ArgumentParser(prog="factory")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("doctor")
    for name in ("admit", "run", "resume", "provision"):
        command = commands.add_parser(name)
        command.add_argument("project")
        if name == "resume":
            command.add_argument("--run", required=True)
    command = commands.add_parser("impact", help="análisis de impacto entre dos incrementos")
    command.add_argument("project")
    command.add_argument("--from", dest="old", default="v1.0")
    command.add_argument("--to", dest="new", default="v1.1")
    command = commands.add_parser("retro", help="propuestas de memoria desde la traza de una corrida")
    command.add_argument("project")
    command.add_argument("--run", required=True)
    command = commands.add_parser("domain", help="casos de fábrica del dominio E1-TC-16…18")
    command.add_argument("--case", choices=["E1-TC-16", "E1-TC-17", "E1-TC-18"], required=True)
    command.add_argument("--run")
    command = commands.add_parser("ui", help="observatorio de solo lectura en 127.0.0.1")
    command.add_argument("--port", type=int, default=8765)
    command = commands.add_parser("replay")
    command.add_argument("--run", required=True)
    command.add_argument("--strict", action="store_true")
    command = commands.add_parser("bench")
    command.add_argument("--suite", choices=["factory", "product"], required=True)
    command.add_argument("--project", default="PRJ-E1-zuniga")
    command.add_argument("-k", type=int, default=5)
    args = parser.parse_args()
    try:
        result = dispatch(args)
    except Exception as exc:
        result = failure("invalid_run", f"Revisa contratos, rutas y estado de {args.command} ({type(exc).__name__}).")
    print(canonical(result))
    return 0 if result.get("status") in {"pass", "complete"} else 1
