"""Shared review packets retain executable evidence without inventing coverage."""

import json
from pathlib import Path
import shutil
import subprocess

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


@pytest.mark.parametrize("fault", ["dirty", "untracked", "external", "symlink", "live", "duplicate"])
def test_invalid_source_or_selection_is_rejected_before_execution(checkout, tmp_path, fault):
    root, base = checkout
    paths = [Path("playtests/scenarios/selected.yaml")]
    if fault in {"dirty", "untracked"}:
        (root / ("docs/contract.md" if fault == "dirty" else "unexpected.txt")).write_text("changed")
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
    assert not output.exists()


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


def test_offline_runner_rejects_entire_mixed_selection_before_any_route(tmp_path, monkeypatch):
    paths = []
    for name, offline in [("offline", "true"), ("live", "false")]:
        path = tmp_path / f"{name}.yaml"
        path.write_text(f"name: {name}\nsurface: web\noffline_ai: {offline}\ncommands:\n  - look\n")
        paths.append(path)
    monkeypatch.setattr(playtest_runner, "run_scenario", lambda _: pytest.fail("a route started"))
    assert playtest_runner.main(["--offline-only", *map(str, paths)]) == 2
