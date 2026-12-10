"""Deterministic verification of GENERATED items only (never learner code).

WARNING: this is NOT a full OS sandbox. Windows has no seccomp; the guards are
an AST allowlist scan before execution, `python -I -S`, a scrubbed environment,
a fresh temp working directory, a 5 s timeout and a 10 KB stdout cap. They stop
accidents and casual abuse by a generator, not a determined attacker. Do not
route learner-submitted code here.

Each verifier returns {"kind": str, "passed": bool, "output": str}.
"""
from __future__ import annotations

import ast
import math
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import threading

TIMEOUT_SECONDS = 5
STDOUT_CAP = 10 * 1024
ALLOWED_IMPORTS = {"math", "itertools", "functools", "collections", "string", "re", "json", "statistics",
                   "fractions", "decimal", "operator", "dataclasses", "typing", "heapq", "bisect"}
BANNED_NAMES = {"open", "exec", "eval", "__import__", "compile", "input", "os", "sys", "subprocess", "socket",
                "globals", "locals", "vars", "getattr", "setattr", "delattr", "breakpoint", "exit", "quit",
                "memoryview", "help"}
ALLOWED_DUNDER_ATTRS = {"__init__", "__name__", "__repr__", "__str__"}


def applicable_kind(item: dict) -> str | None:
    if item.get("fixture_sql") and item.get("query"):
        return "sql"
    if item.get("check_expression"):
        return "numerical"
    if item.get("type") == "code_output" and item.get("code") and item.get("language", "python") == "python":
        return "python"
    return None


def verify_item(item: dict) -> dict | None:
    kind = applicable_kind(item)
    if kind == "python":
        return verify_python(item)
    if kind == "sql":
        return verify_sql(item)
    if kind == "numerical":
        return verify_numerical(item)
    return None


def _keyed(item: dict) -> str:
    return str(item["options"][item["correct_index"]])


def _result(kind, passed, output):
    return {"kind": kind, "passed": bool(passed), "output": str(output)[:2000]}


# ---- python code_output -------------------------------------------------------------------------

def scan_python(code: str) -> str | None:
    """Return a refusal reason, or None when the code passes the static scan."""
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        return f"syntax error: {exc.msg}"
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.split(".")[0] not in ALLOWED_IMPORTS:
                    return f"import not allowed: {alias.name}"
        elif isinstance(node, ast.ImportFrom):
            if node.level or (node.module or "").split(".")[0] not in ALLOWED_IMPORTS:
                return f"import not allowed: {node.module}"
        elif isinstance(node, ast.Name) and node.id in BANNED_NAMES:
            return f"name not allowed: {node.id}"
        elif isinstance(node, ast.Attribute):
            if node.attr in BANNED_NAMES or (node.attr.startswith("__") and node.attr not in ALLOWED_DUNDER_ATTRS):
                return f"attribute not allowed: {node.attr}"
        elif isinstance(node, (ast.Global, ast.Nonlocal)):
            return "global/nonlocal not allowed"
    return None


def _minimal_env() -> dict:
    env = {}
    for key in ("SYSTEMROOT", "PATH"):
        if os.environ.get(key):
            env[key] = os.environ[key]
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONHASHSEED"] = "0"
    return env


def run_python(code: str) -> tuple[bool, str]:
    reason = scan_python(code)
    if reason:
        return False, "refused: " + reason
    with tempfile.TemporaryDirectory(prefix="ss-verify-") as work:
        path = os.path.join(work, "snippet.py")
        with open(path, "w", encoding="utf8") as fh:
            fh.write(code)
        proc = subprocess.Popen([sys.executable, "-I", "-S", "snippet.py"], cwd=work, env=_minimal_env(),
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        buf = {"out": b"", "over": False}

        def pump():
            data = proc.stdout.read(STDOUT_CAP + 1)
            buf["out"] = data
            if len(data) > STDOUT_CAP:
                buf["over"] = True
                proc.kill()
            else:
                proc.stdout.read()  # drain

        thread = threading.Thread(target=pump, daemon=True)
        thread.start()
        try:
            proc.wait(timeout=TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
            thread.join(1)
            return False, "timeout"
        thread.join(2)
        err = proc.stderr.read(2000).decode("utf8", "replace")
        if buf["over"]:
            return False, "stdout exceeded cap"
        if proc.returncode != 0:
            return False, f"exit {proc.returncode}: {err.strip()[-300:]}"
        return True, buf["out"].decode("utf8", "replace").replace("\r\n", "\n").strip()


def verify_python(item: dict) -> dict:
    ok, out = run_python(item["code"])
    if not ok:
        return _result("python", False, out)
    return _result("python", out == _keyed(item).replace("\r\n", "\n").strip(), out)


# ---- sql ---------------------------------------------------------------------------------------

def render_rows(rows) -> str:
    return "; ".join(", ".join("NULL" if v is None else str(v) for v in row) for row in rows)


def verify_sql(item: dict) -> dict:
    conn = sqlite3.connect(":memory:")
    try:
        conn.executescript(item["fixture_sql"])
        allowed = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION}

        def authorizer(action, *_):
            return sqlite3.SQLITE_OK if action in allowed else sqlite3.SQLITE_DENY

        conn.set_authorizer(authorizer)
        rows = conn.execute(item["query"]).fetchmany(200)
    except (sqlite3.Error, ValueError) as exc:
        return _result("sql", False, f"error: {exc}")
    finally:
        conn.close()
    got = render_rows(rows)
    want = re.sub(r"\s*\n\s*", "; ", _keyed(item).strip())
    return _result("sql", re.sub(r"\s+", " ", got) == re.sub(r"\s+", " ", want), got)


# ---- numerical ---------------------------------------------------------------------------------

_FUNCS = {"sqrt": math.sqrt, "abs": abs, "round": round, "min": min, "max": max, "log": math.log,
          "log2": math.log2, "log10": math.log10, "exp": math.exp, "floor": math.floor, "ceil": math.ceil}
_CONSTS = {"pi": math.pi, "e": math.e}


def safe_eval(expression: str):
    def ev(node):
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
            return node.value
        if isinstance(node, ast.Name) and node.id in _CONSTS:
            return _CONSTS[node.id]
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
            v = ev(node.operand)
            return -v if isinstance(node.op, ast.USub) else v
        if isinstance(node, ast.BinOp):
            a, b = ev(node.left), ev(node.right)
            op = node.op
            if isinstance(op, ast.Add): return a + b
            if isinstance(op, ast.Sub): return a - b
            if isinstance(op, ast.Mult): return a * b
            if isinstance(op, ast.Div): return a / b
            if isinstance(op, ast.FloorDiv): return a // b
            if isinstance(op, ast.Mod): return a % b
            if isinstance(op, ast.Pow):
                if abs(b) > 1000 or abs(a) > 1e6:
                    raise ValueError("exponent too large")
                return a ** b
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _FUNCS
                and not node.keywords and len(node.args) <= 3):
            return _FUNCS[node.func.id](*[ev(a) for a in node.args])
        raise ValueError(f"unsupported expression element: {type(node).__name__}")
    if len(expression) > 300:
        raise ValueError("expression too long")
    return ev(ast.parse(expression, mode="eval"))


def verify_numerical(item: dict) -> dict:
    try:
        value = safe_eval(item["check_expression"])
        keyed = float(re.sub(r"[,\s%$]", "", _keyed(item)))
    except (ValueError, ArithmeticError, SyntaxError, TypeError) as exc:
        return _result("numerical", False, f"error: {exc}")
    return _result("numerical", math.isclose(float(value), keyed, rel_tol=1e-6, abs_tol=1e-9), value)
