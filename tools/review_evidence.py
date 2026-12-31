"""Prepare one offline evidence packet for diegesis and continuity review."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from typing import Sequence

from game.env import MODEL_API_KEY_VARS


ROOT = Path(__file__).resolve().parents[1]
REVIEW_CONTEXT = (
    "AGENTS.md",
    "docs/lore/playable-story.md",
    ".agents/skills/the-cabin-diegesis-review/SKILL.md",
    ".agents/skills/the-cabin-continuity-review/SKILL.md",
)


def git(root: Path, *args: str) -> str:
    result = subprocess.run(["git", *args], cwd=root, text=True, capture_output=True)
    if result.returncode:
        raise ValueError(result.stderr.strip() or "git command failed")
    return result.stdout


def tracked_file(root: Path, path: Path) -> Path:
    absolute = path if path.is_absolute() else root / path
    resolved = absolute.resolve()
    try:
        relative = resolved.relative_to(root)
    except ValueError as exc:
        raise ValueError(f"evidence sources must be inside the checkout: {path}") from exc
    if absolute.is_symlink() or not resolved.is_file():
        raise ValueError(f"evidence source must be a regular tracked file: {path}")
    git(root, "ls-files", "--error-unmatch", "--", str(relative))
    return relative


def require_source(root: Path, source_sha: str) -> None:
    if git(root, "rev-parse", "HEAD").strip() != source_sha:
        raise ValueError("HEAD changed during evidence preparation")
    if git(root, "status", "--porcelain").strip():
        raise ValueError("review evidence requires a clean checkout of the reviewed commit")
    object_format = git(root, "rev-parse", "--show-object-format").strip()
    for entry in git(root, "ls-tree", "-r", "-z", source_sha).split("\0"):
        if not entry:
            continue
        metadata, relative = entry.split("\t", 1)
        mode, kind, object_id = metadata.split()
        path = root / relative
        if kind != "blob":
            raise ValueError(f"source verification does not support gitlinks: {relative}")
        if mode == "120000":
            content = os.fsencode(os.readlink(path))
        else:
            if path.is_symlink():
                raise ValueError(f"tracked file differs from reviewed commit: {relative}")
            content = path.read_bytes()
        blob = f"blob {len(content)}\0".encode() + content
        if hashlib.new(object_format, blob).hexdigest() != object_id:
            raise ValueError(f"tracked file differs from reviewed commit: {relative}")


def offline_environment(log_dir: Path) -> dict[str, str]:
    env = os.environ.copy()
    for name in (*MODEL_API_KEY_VARS, "CABIN_LOCAL_OPENAI_API_KEY", "CABIN_LOCAL_ANTHROPIC_API_KEY"):
        env.pop(name, None)
    env["CABIN_LOG_DIR"] = str(log_dir)
    env["CABIN_AI_LOG"] = "0"
    env["CABIN_MAX_LOGS"] = "10"
    return env


def isolated_python(output: Path) -> list[str]:
    return [sys.executable, "-B", "-X", f"pycache_prefix={output / '.python-cache'}"]


def ios_evidence(root: Path, output: Path) -> dict:
    helper = root / ".agents/skills/the-cabin-playtest-review/scripts/run_ios_lane.py"
    output.mkdir(parents=True)
    completed = subprocess.run(
        [*isolated_python(output), str(helper), "--root", str(root), "--output-dir", str(output)],
        cwd=root, env=offline_environment(output / "game-logs"), text=True, capture_output=True,
    )
    (output / "runner.log").write_text(completed.stdout + completed.stderr, encoding="utf-8")
    if completed.returncode:
        raise ValueError(f"iOS helper could not produce evidence; see {output / 'runner.log'}")
    return json.loads((output / "ios-evidence.json").read_text(encoding="utf-8"))


def prepare(
    root: Path, output: Path, *, base: str, scenarios: list[Path] | None = None,
    context: Sequence[Path] = (), sources_only: bool = False, ios: bool = False,
) -> dict:
    root = root.resolve()
    output = output.resolve()
    source_sha = git(root, "rev-parse", "HEAD").strip()
    require_source(root, source_sha)
    base_sha = git(root, "rev-parse", "--verify", "--end-of-options", f"{base}^{{commit}}").strip()
    merge_base = git(root, "merge-base", base_sha, source_sha).strip()
    if sources_only and (scenarios or ios):
        raise ValueError("--sources-only cannot be combined with scenarios or --ios")
    if sources_only and not context:
        raise ValueError("--sources-only needs --context naming the source/contract pair")
    if output.is_relative_to(root) and not output.is_relative_to(root / "reports"):
        raise ValueError("write packets under reports/ or outside the checkout")

    paths = [] if sources_only else (
        scenarios if scenarios is not None else sorted((root / "playtests/scenarios").glob("*.yaml"))
    )
    scenario_paths = [tracked_file(root, path) for path in paths]
    if not sources_only and not scenario_paths:
        raise ValueError("no playtest scenarios selected")
    contexts = sorted({tracked_file(root, Path(path)) for path in (*REVIEW_CONTEXT, *context)})
    # Validate the complete selection before either client is launched.
    from tools.playtest_runner import _safe_report_stem, load_scenario

    loaded = [load_scenario(root / path) for path in scenario_paths]
    if any(not scenario.offline_ai for scenario in loaded):
        raise ValueError("review evidence requires offline_ai: true for every scenario")
    stems = [_safe_report_stem(scenario.name) for scenario in loaded]
    if len(set(stems)) != len(stems):
        raise ValueError("scenario names must produce unique report filenames")

    output.mkdir(parents=True, exist_ok=False)
    for relative in sorted(set(contexts + scenario_paths)):
        destination = output / "context" / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes((root / relative).read_bytes())
    (output / "changes.patch").write_text(
        git(root, "diff", "--no-ext-diff", "--no-textconv", merge_base, source_sha, "--"),
        encoding="utf-8",
    )

    runner_returncode = None
    if loaded:
        completed = subprocess.run(
            [*isolated_python(output), "-m", "tools.playtest_runner", "--offline-only",
             "--report-dir", str(output / "transcripts"), *map(str, scenario_paths)],
            cwd=root, env=offline_environment(output / "game-logs"), text=True, capture_output=True,
        )
        (output / "runner.log").write_text(completed.stdout + completed.stderr, encoding="utf-8")
        runner_returncode = completed.returncode
        if runner_returncode not in {0, 1}:
            raise ValueError(f"playtest runner failed to prepare evidence; see {output / 'runner.log'}")
        if len(list((output / "transcripts").glob("*.txt"))) != len(loaded):
            raise ValueError("playtest runner did not retain every selected transcript")

    ios_result = ios_evidence(root, output / "ios") if ios else {"status": "not-run"}
    require_source(root, source_sha)
    gaps = ["live-model", "ios-device", "browser-rendering", "authorial-source-not-staged"]
    if ios_result["status"] != "passed":
        gaps.append("ios-simulator")
    surfaces = sorted({scenario.surface for scenario in loaded})
    if not any(surface in surfaces for surface in ("terminal", "both")):
        gaps.append("terminal")
    if not any(surface in surfaces for surface in ("web", "both")):
        gaps.append("web-session")
    manifest = {
        "schema_version": 1,
        "source_sha": source_sha,
        "base_sha": base_sha,
        "merge_base_sha": merge_base,
        "changed_paths": [path for path in git(
            root, "diff", "--name-only", "-z", merge_base, source_sha,
        ).split("\0") if path],
        "mode": "sources-only" if sources_only else "playtest",
        "runner_returncode": runner_returncode,
        "scenarios": [
            {"path": str(path), "surface": scenario.surface,
             "report": f"transcripts/{stem}.txt"}
            for path, scenario, stem in zip(scenario_paths, loaded, stems)
        ],
        "context": [f"context/{path}" for path in contexts],
        "ios_evidence": ios_result,
        "inspection_gaps": sorted(gaps),
    }
    (output / "README.md").write_text(
        "# Shared review evidence\n\n"
        f"Source: `{source_sha}`. Read `manifest.json` and `changes.patch` first.\n\n"
        "Read the staged authority boundary and both review skills, then every selected "
        "transcript in full, including starting state, commands and aftermath. "
        "Compare the selected source/contract files for documentation changes. "
        "Use the checkout for adjacent code and further offline probes.\n\n"
        "The packet records execution, not editorial approval or complete coverage. "
        "Assess each listed inspection gap against the changed scope. Browser rendering "
        "needs separate inspection; a web-session transcript is not a browser check. "
        "Read private authorial notes locally when needed; never add them to this packet.\n\n"
        "Record separate diegesis and continuity verdicts with concrete evidence and "
        "limitations in the existing PR format. A failing scenario remains review evidence. "
        "This packet is not accepted by the trusted review gate or scheduled publisher.\n",
        encoding="utf-8",
    )
    manifest["sha256"] = {
        str(path.relative_to(output)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(output.rglob("*")) if path.is_file()
    }
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="origin/main")
    parser.add_argument("--output", type=Path, required=True, help="New packet directory; never overwritten.")
    parser.add_argument("--scenario", type=Path, action="append", help="Repeat to select routes; default: all.")
    parser.add_argument("--context", type=Path, action="append", default=[], help="Additional tracked contract/source.")
    parser.add_argument("--sources-only", action="store_true", help="Prepare source comparisons without gameplay.")
    parser.add_argument("--ios", action="store_true", help="Also run the existing iPhone Air XCTest helper.")
    args = parser.parse_args(argv)
    try:
        value = prepare(ROOT, args.output, base=args.base, scenarios=args.scenario,
                        context=args.context, sources_only=args.sources_only, ios=args.ios)
    except (OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    print(f"Evidence: {args.output / 'manifest.json'} ({value['source_sha']})")
    print("Inspection gaps: " + ", ".join(value["inspection_gaps"]))
    return 1 if value["runner_returncode"] == 1 or value["ios_evidence"]["status"] in {"failed", "unavailable"} else 0


if __name__ == "__main__":
    raise SystemExit(main())
