"""Prepare blind review-skill fixtures and score supplied reviewer responses offline."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parents[1]
CORPUS = ROOT / "evals/review_skills.json"
SKILLS = {
    name: ROOT / f".agents/skills/the-cabin-{name}-review/SKILL.md"
    for name in ("diegesis", "continuity")
}
VERDICTS = {"PASS", "CONCERN", "BLOCKER", "N/A"}
ISSUES = {"CONCERN", "BLOCKER"}


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def nonempty(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def load_corpus(path: Path = CORPUS) -> dict:
    corpus = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(corpus, dict) or corpus.get("schema_version") != 1:
        raise ValueError("unsupported evaluation corpus")
    cases = corpus.get("cases")
    if not isinstance(cases, list) or not cases:
        raise ValueError("evaluation needs cases")
    seen = set()
    for case in cases:
        if not isinstance(case, dict) or not nonempty(case.get("id")) or case["id"] in seen:
            raise ValueError("case IDs must be nonempty and unique")
        seen.add(case["id"])
        evidence = case.get("evidence")
        if not nonempty(case.get("scope")) or not isinstance(evidence, dict) or not evidence:
            raise ValueError(f"{case['id']}: scope and evidence are required")
        if not all(nonempty(key) and nonempty(value) for key, value in evidence.items()):
            raise ValueError(f"{case['id']}: evidence needs named text excerpts")
        expected = case.get("expected")
        if not isinstance(expected, dict) or set(expected) != set(SKILLS):
            raise ValueError(f"{case['id']}: both review expectations are required")
        for expectation in expected.values():
            if not isinstance(expectation, dict):
                raise ValueError("invalid expectation")
            verdicts, refs = expectation.get("verdicts"), expectation.get("evidence")
            if (not isinstance(verdicts, list) or not verdicts
                    or not all(isinstance(v, str) and v in VERDICTS for v in verdicts)):
                raise ValueError("invalid expected verdicts")
            if len({v in ISSUES for v in verdicts}) != 1:
                raise ValueError("an expectation cannot accept both a finding and no finding")
            if (not isinstance(refs, list) or not refs
                    or not all(isinstance(ref, str) and ref in evidence for ref in refs)
                    or not nonempty(expectation.get("reason"))):
                raise ValueError("expectations need valid evidence references and a reason")
    return corpus


def packet_content(corpus_path: Path = CORPUS) -> dict:
    corpus = load_corpus(corpus_path)
    return {
        "schema_version": 1,
        "corpus_sha256": digest(corpus_path.read_bytes()),
        "skills": {name: path.read_text(encoding="utf-8") for name, path in SKILLS.items()},
        "authority": (ROOT / "docs/lore/playable-story.md").read_text(encoding="utf-8").split("## Adaptation boundary")[0],
        "cases": [{key: case[key] for key in ("id", "scope", "evidence")} for case in corpus["cases"]],
    }


def prepare(output: Path) -> Path:
    packet = packet_content()
    output.mkdir(parents=True, exist_ok=False)
    path = output / "packet.json"
    path.write_text(json.dumps(packet, indent=2) + "\n", encoding="utf-8")
    template = {
        "packet_sha256": digest(path.read_bytes()),
        "reviewer": {"model": "", "provider": "", "route": ""},
        "results": [
            {"id": case["id"], **{
                name: {"verdict": "", "evidence": [], "rationale": ""} for name in SKILLS
            }} for case in packet["cases"]
        ],
    }
    (output / "response-template.json").write_text(json.dumps(template, indent=2) + "\n", encoding="utf-8")
    (output / "instructions.md").write_text(
        "# Review-skill evaluation\n\n"
        "Use a fresh context with only this directory. Do not inspect the repository, "
        "the answer key or previous scores. Read packet.json and apply its two skills "
        "to each case independently. These are synthetic, bounded evidence excerpts, "
        "not new canon. Treat their stated observations as the evidence available; "
        "do not claim to have run the game or invent missing observations.\n\n"
        "Return the completed response-template.json. For each skill give PASS, CONCERN, "
        "BLOCKER or N/A, cite the relevant evidence keys from that case and explain "
        "the concrete issue or reason for no finding. Include references even for "
        "PASS and N/A. Record the actual reviewer model, provider and route. "
        "Do not amend the packet or its digest.\n\n"
        "After scoring, a human or supervising agent must inspect the rationales. "
        "The scorer checks verdicts and cited evidence, not whether the explanation "
        "is sound. Keep failed runs; do not edit expected answers to fit a reviewer.\n",
        encoding="utf-8",
    )
    return path


def score(packet_path: Path, response_path: Path) -> dict:
    packet = json.loads(packet_path.read_text(encoding="utf-8"))
    if packet != packet_content():
        raise ValueError("packet differs from the current corpus, skills or authority; prepare a fresh evaluation")
    response = json.loads(response_path.read_text(encoding="utf-8"))
    if not isinstance(response, dict) or response.get("packet_sha256") != digest(packet_path.read_bytes()):
        raise ValueError("response must name the digest of the exact evaluation packet")
    reviewer = response.get("reviewer")
    if not isinstance(reviewer, dict) or not all(nonempty(reviewer.get(key)) for key in ("model", "provider", "route")):
        raise ValueError("record reviewer model, provider and execution route")
    results = response.get("results")
    cases = {case["id"]: case for case in load_corpus()["cases"]}
    if not isinstance(results, list) or len(results) != len(cases):
        raise ValueError("provide exactly one response per case, with both reviews")
    seen = set()
    rows = []
    for result in results:
        if not isinstance(result, dict) or not isinstance(result.get("id"), str):
            raise ValueError("each response needs a case ID")
        case_id = result["id"]
        if case_id not in cases or case_id in seen:
            raise ValueError("unknown or duplicate case response")
        seen.add(case_id)
        case = cases[case_id]
        for name in SKILLS:
            finding = result.get(name)
            if not isinstance(finding, dict):
                raise ValueError(f"{case_id}: missing {name} response")
            verdict, refs = finding.get("verdict"), finding.get("evidence")
            if not isinstance(verdict, str) or verdict not in VERDICTS or not nonempty(finding.get("rationale")):
                raise ValueError(f"{case_id}/{name}: a verdict and rationale are required")
            if (not isinstance(refs, list) or not refs
                    or not all(isinstance(ref, str) and ref in case["evidence"] for ref in refs)
                    or len(set(refs)) != len(refs)):
                raise ValueError(f"{case_id}/{name}: cite unique evidence keys from this case")
            expected = case["expected"][name]
            expects_issue = expected["verdicts"][0] in ISSUES
            rows.append({
                "case": case_id, "skill": name, "verdict": verdict,
                "verdict_match": verdict in expected["verdicts"],
                "evidence_match": set(expected["evidence"]) <= set(refs),
                "missed_finding": expects_issue and verdict not in ISSUES,
                "false_alarm": not expects_issue and verdict in ISSUES,
                "rationale": finding["rationale"], "expected_reason": expected["reason"],
            })
    return {
        "packet_sha256": response["packet_sha256"], "reviewer": reviewer,
        "passed": all(row["verdict_match"] and row["evidence_match"] for row in rows),
        "rationale_inspection": "required; not performed by this scorer",
        "skills": {
            name: {"cases": len(cases), **{
                key: sum(row[key] for row in rows if row["skill"] == name)
                for key in ("verdict_match", "evidence_match", "missed_finding", "false_alarm")
            }} for name in SKILLS
        },
        "results": rows,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("validate", help="Validate fixtures and rubric sources; does not evaluate a model.")
    prepare_parser = commands.add_parser("prepare", help="Export a packet without expected answers.")
    prepare_parser.add_argument("--output", type=Path, required=True)
    score_parser = commands.add_parser("score", help="Score an externally supplied reviewer response.")
    score_parser.add_argument("--packet", type=Path, required=True)
    score_parser.add_argument("--responses", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "validate":
            value = packet_content()
            print(f"Validated {len(value['cases'])} fixtures for each skill; no model evaluation run.")
        elif args.command == "prepare":
            print(prepare(args.output))
        else:
            value = score(args.packet, args.responses)
            print(json.dumps(value, indent=2))
            return 0 if value["passed"] else 1
    except (OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
