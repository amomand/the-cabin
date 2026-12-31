"""Shared review packets retain executable evidence without inventing coverage."""

import ast
from dataclasses import replace
import json
import os
from pathlib import Path
import py_compile
import shutil
import subprocess
import sys

import pytest

from tools import review_evidence as evidence
from tools import playtest_runner


def commit(root):
    subprocess.run(["git", "add", "."], cwd=root, check=True, capture_output=True)
    subprocess.run(
        ["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
         "-c", "commit.gpgsign=false", "commit", "-m", "fixture"],
        cwd=root, check=True, capture_output=True,
    )


@pytest.fixture
def checkout(tmp_path):
    root = tmp_path / "checkout"
    root.mkdir()
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    subprocess.run(["git", "config", "core.autocrlf", "false"], cwd=root, check=True)
    for directory in ("game", "server", "tools"):
        shutil.copytree(evidence.ROOT / directory, root / directory,
                        ignore=shutil.ignore_patterns("__pycache__"))
    for relative in evidence.REVIEW_CONTEXT:
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("Fixture review context.\n")
    (root / ".gitignore").write_text("reports/\n__pycache__/\nsaves/\n*.log\n")
    scenario = root / "playtests/scenarios/selected.yaml"
    scenario.parent.mkdir(parents=True)
    scenario.write_text("name: selected\nsurface: both\noffline_ai: true\ncommands:\n  - look\n")
    contract = root / "docs/contract.md"
    contract.write_text("Original contract.\n")
    commit(root)
    base = evidence.git(root, "rev-parse", "HEAD").strip()
    contract.write_text("Updated contract.\n")
    commit(root)
    return root, base


@pytest.mark.parametrize("fails", [False, True], ids=["passing-route", "failing-route"])
def test_packet_retains_real_both_surface_run_and_failure(checkout, monkeypatch, fails):
    root, base = checkout
    if fails:
        with (root / "playtests/scenarios/selected.yaml").open("a") as stream:
            stream.write("required_phrases:\n  - deliberately absent review fixture\n")
        commit(root)
    original_run = subprocess.run
    credentials = ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "CABIN_LOCAL_OPENAI_API_KEY", "CABIN_LOCAL_ANTHROPIC_API_KEY")
    for name in credentials:
        monkeypatch.setenv(name, "fixture-do-not-send")

    def check_child(command, **kwargs):
        if "tools.playtest_runner" in command:
            assert not set(credentials) & kwargs["env"].keys()
        return original_run(command, **kwargs)

    monkeypatch.setattr(subprocess, "run", check_child)
    output = root / "reports/packet"
    packet = evidence.prepare(root, output, base=base, context=[Path("docs/contract.md")])
    report = (output / packet["scenarios"][0]["report"]).read_text()
    assert packet["source_sha"] == evidence.git(root, "rev-parse", "HEAD").strip()
    assert packet["runner_returncode"] == int(fails)
    assert packet["scenarios"][0]["surface"] == "both"
    assert "## > look" in report
    assert "## Story state at start" in report and "## Story state at close" in report
    assert ("required phrase not found" in report) == fails
    assert "Updated contract" in (output / "changes.patch").read_text()
    assert "browser-rendering" in packet["inspection_gaps"]
    assert "terminal" not in packet["inspection_gaps"]
    assert "web-session" not in packet["inspection_gaps"]
    assert json.loads((output / "manifest.json").read_text()) == packet
    assert evidence.git(root, "status", "--porcelain") == ""
    with pytest.raises(FileExistsError):
        evidence.prepare(root, output, base=base)


def test_source_comparison_does_not_claim_gameplay_coverage(checkout):
    root, base = checkout
    output = root / "reports/source-pair"
    packet = evidence.prepare(root, output, base=base, sources_only=True,
                              context=[Path("docs/contract.md")])
    assert packet["mode"] == "sources-only"
    assert packet["runner_returncode"] is None and packet["scenarios"] == []
    assert {"terminal", "web-session", "ios-simulator"} <= set(packet["inspection_gaps"])
    assert (output / "context/docs/contract.md").read_text() == "Updated contract.\n"
    assert not (output / "transcripts").exists()


def test_patch_preserves_source_bytes_despite_user_git_config(checkout):
    root, base = checkout
    subprocess.run(["git", "config", "color.ui", "always"], cwd=root, check=True)
    (root / "docs/contract.md").write_bytes(b"Caf\xe9 contract.\r\n")
    commit(root)
    output = root / "reports/raw-diff"
    evidence.prepare(root, output, base=base, sources_only=True, context=[Path("docs/contract.md")])
    assert b"+Caf\xe9 contract.\r\n" in (output / "changes.patch").read_bytes()


@pytest.mark.parametrize("fault", ["dirty", "untracked", "external", "symlink", "live", "duplicate",
                                   "hidden-untracked", "excluded-config"])
def test_invalid_source_or_selection_is_rejected_before_execution(checkout, tmp_path, fault):
    root, base = checkout
    paths = [Path("playtests/scenarios/selected.yaml")]
    if fault in {"dirty", "untracked"}:
        (root / ("docs/contract.md" if fault == "dirty" else "unexpected.txt")).write_text("changed")
    elif fault == "hidden-untracked":
        subprocess.run(["git", "config", "status.showUntrackedFiles", "no"], cwd=root, check=True)
        (root / "game/forgotten.py").write_text("VALUE = 1\n")
    elif fault == "excluded-config":
        (root / ".git/info/exclude").write_text("config.json\n")
        (root / "config.json").write_text('{"debug_mode": true}')
    elif fault in {"external", "symlink"}:
        outside = tmp_path / "private.yaml"
        outside.write_text((root / paths[0]).read_text())
        if fault == "symlink":
            link = root / "playtests/scenarios/link.yaml"
            link.symlink_to(outside)
            commit(root)
            paths = [link]
        else:
            paths = [outside]
    elif fault == "live":
        path = root / paths[0]
        path.write_text(path.read_text().replace("offline_ai: true", "offline_ai: false"))
        commit(root)
    else:
        paths *= 2
    output = root / "reports/rejected"
    with pytest.raises(ValueError):
        evidence.prepare(root, output, base=base, scenarios=paths)
    assert not (output / "manifest.json").exists()
    assert not (output / "transcripts").exists()


def test_source_move_during_run_does_not_produce_a_complete_manifest(checkout, monkeypatch):
    root, base = checkout
    original = subprocess.run

    def change_source(command, **kwargs):
        result = original(command, **kwargs)
        if "tools.playtest_runner" in command:
            (root / "docs/contract.md").write_text("Moved during execution\n")
            commit(root)
        return result

    monkeypatch.setattr(subprocess, "run", change_source)
    output = root / "reports/moved"
    with pytest.raises(ValueError, match="HEAD changed"):
        evidence.prepare(root, output, base=base)
    assert not (output / "manifest.json").exists()


def test_requested_unavailable_ios_lane_retains_the_gap_and_fails_the_command(checkout, monkeypatch):
    root, base = checkout
    monkeypatch.setattr(evidence, "ROOT", root)
    monkeypatch.setattr(evidence, "ios_evidence", lambda *_: {"status": "unavailable", "summary": "No simulator"})
    output = root / "reports/no-ios"
    assert evidence.main(["--base", base, "--output", str(output), "--ios"]) == 1
    packet = json.loads((output / "manifest.json").read_text())
    assert packet["ios_evidence"]["status"] == "unavailable"
    assert "ios-simulator" in packet["inspection_gaps"]


@pytest.mark.parametrize("relative", ["playtests/scenarios/selected.yaml", "game/config.py", "docs/contract.md"])
def test_hidden_tracked_edits_cannot_be_attributed_to_the_commit(checkout, relative):
    root, base = checkout
    subprocess.run(["git", "update-index", "--assume-unchanged", relative], cwd=root, check=True)
    with (root / relative).open("a") as stream:
        stream.write("\n# hidden local edit\n")
    assert evidence.git(root, "status", "--porcelain") == ""
    output = root / "reports/hidden-edit"
    with pytest.raises(ValueError, match="tracked file differs from reviewed commit"):
        evidence.prepare(root, output, base=base)
    assert not output.exists()


def test_gameplay_logs_stay_in_packet_without_rotating_existing_logs(checkout, tmp_path, monkeypatch):
    root, base = checkout
    logs = tmp_path / "existing-game-logs"
    logs.mkdir()
    for name in ("the_cabin_first.log", "the_cabin_second.log"):
        (logs / name).write_text("Existing log\n")
    before = {path.name: path.read_bytes() for path in logs.iterdir()}
    monkeypatch.setenv("CABIN_LOG_DIR", str(logs))
    monkeypatch.setenv("CABIN_MAX_LOGS", "1")
    monkeypatch.setenv("CABIN_AI_LOG", "1")
    output = root / "reports/isolated-logs"
    evidence.prepare(root, output, base=base)
    assert {path.name: path.read_bytes() for path in logs.iterdir()} == before
    assert list((output / "game-logs").glob("*.log"))


def test_inherited_debug_mode_does_not_create_a_surface_difference(checkout, monkeypatch):
    root, base = checkout
    monkeypatch.setenv("CABIN_DEBUG", "1")
    packet = evidence.prepare(root, root / "reports/debug", base=base)
    assert packet["runner_returncode"] == 0


def test_inherited_import_path_cannot_replace_the_reviewed_game(checkout, tmp_path, monkeypatch):
    root, base = checkout
    external = tmp_path / "external/game"
    shutil.copytree(root / "game", external)
    (external / "__init__.py").touch()
    (external / "intro.py").write_text('INTRO_LINES = ["External game code"]\n')
    monkeypatch.setenv("PYTHONPATH", str(external.parent))
    output = root / "reports/import-path"
    packet = evidence.prepare(root, output, base=base)
    transcript = (output / packet["scenarios"][0]["report"]).read_text()
    assert "External game code" not in transcript


def test_ios_helper_runs_with_isolated_environment_and_retains_its_result(tmp_path, monkeypatch):
    root = tmp_path / "checkout"
    helper = root / ".agents/skills/the-cabin-playtest-review/scripts/run_ios_lane.py"
    helper.parent.mkdir(parents=True)
    helper.write_text(
        "import json, os, pathlib, sys\n"
        "assert 'OPENAI_API_KEY' not in os.environ\n"
        "output = pathlib.Path(sys.argv[sys.argv.index('--output-dir') + 1])\n"
        "assert pathlib.Path(os.environ['CABIN_LOG_DIR']).is_relative_to(output)\n"
        "assert os.environ['CABIN_AI_LOG'] == '0'\n"
        "(output / 'ios-evidence.json').write_text(json.dumps({'status': 'unavailable'}))\n"
    )
    monkeypatch.setenv("OPENAI_API_KEY", "fixture-do-not-send")
    monkeypatch.setenv("CABIN_LOG_DIR", "/must-not-write")
    assert evidence.ios_evidence(root, tmp_path / "ios") == {"status": "unavailable"}


def test_packet_executes_committed_source_despite_timestamp_valid_old_bytecode(checkout):
    root, base = checkout
    intro = root / "game/intro.py"
    original = intro.read_text()
    assignment = next(node for node in ast.parse(original).body if isinstance(node, ast.Assign))
    first_line = assignment.value.elts[0]
    literal = ast.get_source_segment(original, first_line)
    marker = "X" * (len(literal.encode()) - 2)
    timestamp = intro.stat().st_mtime_ns
    intro.write_text(original.replace(literal, f'"{marker}"', 1))
    os.utime(intro, ns=(timestamp, timestamp))
    py_compile.compile(str(intro), doraise=True, invalidation_mode=py_compile.PycInvalidationMode.TIMESTAMP)
    intro.write_text(original)
    os.utime(intro, ns=(timestamp, timestamp))
    cached = subprocess.run(
        [sys.executable, "-c", "from game.intro import INTRO_LINES; print(INTRO_LINES[0])"],
        cwd=root, text=True, capture_output=True, check=True,
    )
    assert marker in cached.stdout
    output = root / "reports/no-stale-bytecode"
    packet = evidence.prepare(root, output, base=base)
    transcript = (output / packet["scenarios"][0]["report"]).read_text()
    assert first_line.value in transcript
    assert marker not in transcript


def test_surface_coverage_comes_from_execution_despite_a_stale_parent_parser(checkout, monkeypatch):
    root, base = checkout
    scenario = root / "playtests/scenarios/selected.yaml"
    scenario.write_text(scenario.read_text().replace("surface: both", "surface: web"))
    commit(root)
    current_parser = playtest_runner.load_scenario
    monkeypatch.setattr(playtest_runner, "load_scenario",
                        lambda path: replace(current_parser(path), surface="both"))
    output = root / "reports/actual-coverage"
    packet = evidence.prepare(root, output, base=base)
    assert packet["scenarios"][0]["surface"] == "web"
    assert "terminal" in packet["inspection_gaps"]
    assert "web-session" not in packet["inspection_gaps"]
    report = (output / packet["scenarios"][0]["report"]).read_text()
    assert "Surface: web" in report


def test_route_that_crashes_at_startup_is_not_counted_as_coverage(checkout):
    root, base = checkout
    runner = root / "tools/playtest_runner.py"
    guard = 'if __name__ == "__main__":'
    runner.write_text(runner.read_text().replace(
        guard, f"def _crash(self):\n    raise RuntimeError('fixture')\n\n\nWebScenarioDriver.start = _crash\n\n{guard}",
    ))
    scenarios = root / "playtests/scenarios"
    for surface in ("terminal", "web"):
        (scenarios / f"{surface}.yaml").write_text(
            f"name: {surface}\nsurface: {surface}\noffline_ai: true\ncommands:\n  - look\n"
        )
    commit(root)
    packet = evidence.prepare(root, root / "reports/crashed", base=base, scenarios=[
        Path("playtests/scenarios/terminal.yaml"), Path("playtests/scenarios/web.yaml"),
    ])
    assert [(route["surface"], route["passed"]) for route in packet["scenarios"]] == [
        ("terminal", True), ("web", False),
    ]
    assert "web-session" in packet["inspection_gaps"]
    assert "terminal" not in packet["inspection_gaps"]


def test_offline_runner_rejects_entire_mixed_selection_before_any_route(tmp_path, monkeypatch):
    paths = []
    for name, offline in [("offline", "true"), ("live", "false")]:
        path = tmp_path / f"{name}.yaml"
        path.write_text(f"name: {name}\nsurface: web\noffline_ai: {offline}\ncommands:\n  - look\n")
        paths.append(path)
    monkeypatch.setattr(playtest_runner, "run_scenario", lambda _: pytest.fail("a route started"))
    assert playtest_runner.main(["--offline-only", *map(str, paths)]) == 2
