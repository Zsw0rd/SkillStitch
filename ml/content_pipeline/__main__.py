"""python -m ml.content_pipeline {create|ingest-drafts|blind-packet|ingest-blind|ingest-reviews|finalize|report|check-drafts|export-serving}"""
from __future__ import annotations

import argparse
import json
import sys

from . import batches


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="python -m ml.content_pipeline", description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("create")
    c.add_argument("--topic", required=True)
    c.add_argument("--objectives", nargs="*", default=[], help="objective ids to cover")
    c.add_argument("-n", type=int, required=True)
    c.add_argument("--generator", required=True, help="generator label")
    for name in ("ingest-drafts", "ingest-blind", "ingest-reviews"):
        s = sub.add_parser(name)
        s.add_argument("batch_id")
        s.add_argument("path")
    for name in ("blind-packet", "finalize"):
        sub.add_parser(name).add_argument("batch_id")
    sub.add_parser("report")
    k = sub.add_parser("check-drafts", help="self-check a drafts file against the finalize gates")
    k.add_argument("path")
    k.add_argument("--topic")
    sub.add_parser("export-serving")
    a = p.parse_args(argv)
    try:
        if a.cmd == "create":
            print(batches.create_batch(a.topic, a.objectives, a.n, a.generator))
        elif a.cmd == "ingest-drafts":
            print(json.dumps(batches.ingest_drafts(a.batch_id, a.path)))
        elif a.cmd == "blind-packet":
            print(batches.blind_solve_packet(a.batch_id))
        elif a.cmd == "ingest-blind":
            print(json.dumps(batches.ingest_blind_solutions(a.batch_id, a.path)))
        elif a.cmd == "ingest-reviews":
            print(json.dumps(batches.ingest_reviews(a.batch_id, a.path)))
        elif a.cmd == "finalize":
            res = batches.finalize(a.batch_id)
            print(json.dumps({k: v for k, v in res.items() if k != "items"}, indent=2))
        elif a.cmd == "check-drafts":
            res = batches.check_drafts(a.path, a.topic)
            print(json.dumps(res, indent=2))
            return 0 if not res["problems"] and not res["unparseable"] else 2
        elif a.cmd == "export-serving":
            from pathlib import Path
            from ml.generated_serving import export_serving
            from ml.onnx_encoder import OnnxEncoder
            artifacts = Path(__file__).resolve().parents[1] / "artifacts/cloud"
            print(json.dumps(export_serving(OnnxEncoder(artifacts)), indent=2))
        else:
            print(json.dumps(batches.report(), indent=2))
    except (FileNotFoundError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
