"""Scoring catches misses and false alarms without calling a reviewer model."""

import json

import pytest

from tools import review_skill_eval as evaluation


@pytest.fixture
def prepared(tmp_path):
    packet = evaluation.prepare(tmp_path / "eval")
    response_path = packet.parent / "responses.json"
    response = json.loads((packet.parent / "response-template.json").read_text())
    response["reviewer"] = {"model": "fixture", "provider": "fixture", "route": "test fixture, not a model run"}
    for answer, case in zip(response["results"], evaluation.load_corpus()["cases"]):
        for name, expected in case["expected"].items():
            answer[name] = {"verdict": expected["verdicts"][0], "evidence": expected["evidence"], "rationale": expected["reason"]}
    response_path.write_text(json.dumps(response))
    return packet, response_path, response


def test_prepared_cases_withhold_answer_key_and_scoring_separates_skill_errors(prepared):
    packet, response_path, response = prepared
    assert all("expected" not in case for case in json.loads(packet.read_text())["cases"])
    assert evaluation.score(packet, response_path)["passed"]
    response["results"][0]["diegesis"]["verdict"] = "PASS"
    response["results"][3]["continuity"]["verdict"] = "BLOCKER"
    response_path.write_text(json.dumps(response))
    result = evaluation.score(packet, response_path)
    assert not result["passed"]
    assert result["skills"]["diegesis"]["missed_finding"] == 1
    assert result["skills"]["diegesis"]["false_alarm"] == 0
    assert result["skills"]["continuity"]["false_alarm"] == 1
    assert result["skills"]["continuity"]["missed_finding"] == 0
    assert "not performed" in result["rationale_inspection"]


def test_right_label_with_wrong_evidence_does_not_pass(prepared):
    packet, response_path, response = prepared
    response["results"][0]["diegesis"]["evidence"] = ["contract"]
    response_path.write_text(json.dumps(response))
    result = evaluation.score(packet, response_path)
    assert not result["passed"]
    assert result["skills"]["diegesis"]["verdict_match"] == 8
    assert result["skills"]["diegesis"]["evidence_match"] == 7


@pytest.mark.parametrize("fault", ["omitted", "duplicate", "unknown", "invalid-reference", "no-provenance", "no-rationale", "wrong-packet"])
def test_incomplete_or_unbound_responses_are_errors(prepared, fault):
    packet, response_path, response = prepared
    if fault == "omitted":
        response["results"].pop()
    elif fault == "duplicate":
        response["results"][-1] = response["results"][0]
    elif fault == "unknown":
        response["results"][0]["id"] = "unknown"
    elif fault == "invalid-reference":
        response["results"][0]["diegesis"]["evidence"] = ["invented"]
    elif fault == "no-provenance":
        response["reviewer"]["model"] = ""
    elif fault == "no-rationale":
        response["results"][0]["continuity"]["rationale"] = ""
    else:
        response["packet_sha256"] = "wrong"
    response_path.write_text(json.dumps(response))
    with pytest.raises(ValueError):
        evaluation.score(packet, response_path)


def test_rubric_change_invalidates_earlier_packet(prepared, tmp_path, monkeypatch):
    packet, response_path, _ = prepared
    revised = tmp_path / "revised-skill.md"
    revised.write_text("Different review instructions\n")
    monkeypatch.setitem(evaluation.SKILLS, "diegesis", revised)
    with pytest.raises(ValueError, match="current corpus, skills or authority"):
        evaluation.score(packet, response_path)
