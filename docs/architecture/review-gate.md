# PR review gate

The main ruleset requires `review-evidence` alongside `test`. The review
check verifies the PR's local records and, for Reviewed agent-authored work,
a completed hosted review of the exact current head.
The weekly playtest review remains separate and is never a PR gate.

This status has a new name because the legacy `independent-review` publisher
did not require local evidence. [GitHub reruns retain their original revision](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs),
so an old run can still publish the legacy status. It cannot satisfy or overwrite
`review-evidence`.

## Evidence records

Every PR, including Routine and human-only work, declares both local reviews
and their shared full head SHA in the PR body. Use one line per field, outside
code blocks and HTML comments. Start each declaration at the beginning of
its line, without indentation:

```text
- Review head: <full 40-character current head SHA>
- Diegesis review: N/A | reason: developer documentation only; no player-facing behaviour changes
- Continuity review: PASS | evidence: compared the documented default with config and the configuration test
```

Replace placeholders with the actual evidence. Applicable reviews cite an
input/state, transcript, test, rendered result or source/contract comparison.
N/A needs a scope reason. PASS is not a substitute for an inspection that could
not be done. Record material limitations and unresolved dependencies.

Use the [shared verification workflow](playtesting.md#shared-diegesis-and-continuity-evidence)
to prepare one source-bound packet for both local reviews. Its deterministic
results and CI artifacts are evidence for a reviewer, never editorial verdicts
or inputs to this trusted publisher. Skill evaluation scores are advisory too.

A CONCERN needs evidence and either `| resolution: <fix and verification>` or
`| override: <explicit decision and reason>`. An unresolved CONCERN or any
BLOCKER fails the gate. Fix and re-review a BLOCKER; it cannot be overridden.
Missing, malformed, duplicate, placeholder or stale local records stay pending.
Do not use literal pipes inside evidence text; they separate fields.

After a new commit, review affected scope and reconfirm unaffected evidence
before updating `Review head`. This is an attestation of work actually done,
not an instruction to replay every check for a metadata change. The gate checks
presence, format, head binding and recorded disposition; it cannot decide
applicability, prove that an agent inspected anything, or certify editorial
judgement. Reviewers must challenge unsupported declarations.

The two local skills follow the [story authority boundary](../lore/playable-story.md#story-authority-while-the-story-is-in-flux).
The raw notes govern authorial direction; open ideas remain open. The existing
adaptation remains the regression baseline until a story change is authorised.
A prose snapshot may pass continuity and be N/A for adventure diegesis.

## Hosted review and provenance

The gate recognises Claude, Codex, Copilot and Human as service categories on
`Authoring agent(s):`. List all authoring services on a single line, separated
by commas. Missing or duplicate declarations and unknown names stay pending.
A current local failure takes precedence. Record actual model IDs,
providers and execution routes separately: service separation does not prove
cross-provider independence. A local different-model review does not satisfy
the hosted lane.

The write-controlled `review:routine` label exempts Routine work from hosted
review, not local review evidence. Human-only work also needs no hosted review.
The publisher fetches hosted reviews only when the verdict depends on them.
Other PRs need a completed review of the current head from a recognised hosted
service absent from every authoring service. Completion is not approval: findings
still need visible dispositions under `AGENTS.md`, and unresolved review threads
remain subject to the repository's merge rules.

## Trusted execution and recovery

`review-request.yml` responds to PR changes (including body, labels, pushes
and closure) and review events with a token without permissions and no checkout. Its
completion wakes `review-gate.yml` through `workflow_run`, even if the request
job failed. The publisher runs only from the default branch, fetches live open
PRs and reviews from GitHub, and publishes their statuses. It never executes
PR code or consumes PR artifacts, caches, verdicts or purported PR identities.
This works when a fork event has no associated PR in the workflow payload.

All publisher runs share a concurrency group. Each evaluation refreshes the PR
metadata rather than trusting its notification or an earlier list response.
PRs sharing a head SHA share its commit status, so the publisher aggregates
their verdicts and requires every one to pass. A passing PR cannot overwrite
another PR's blocker. An evaluation error is visible in the workflow and, where possible, replaces
an older status with `error`; it does not silently report a successful sweep.

Before publishing any result, the publisher rechecks every evaluated PR's head,
body, labels and open state. Changed metadata makes that PR pending for another
sweep. A head move also contributes pending to the destination head's aggregate,
preventing success without concealing another PR's blocker or evaluation error.
Each head receives one combined verdict. GitHub commit statuses cannot bind
atomically to PR metadata: edits, review dismissal or a newly opened PR can still
precede their notification being processed. A green status alone is therefore
not permission to merge. Immediately before merging, inspect the live evidence,
labels and current-head hosted review (including findings); after changes, wait
for a fresh publisher run and check the exact head again.

GitHub can hold a bot-triggered workflow for approval. A missing or delayed
notification does not invalidate a completed hosted review. The scheduled
sweep checks every ten minutes, though GitHub can delay it. To recover now,
run the publisher on `main` and inspect the status on the PR's current commit.
Replace `PR_NUMBER` with the number of the open PR.

```bash
gh workflow run review-gate.yml --repo amomand/the-cabin --ref main
gh run list --repo amomand/the-cabin --workflow review-gate.yml --limit 5
head_sha=$(gh pr view PR_NUMBER --repo amomand/the-cabin --json headRefOid --jq .headRefOid)
gh api "repos/amomand/the-cabin/commits/$head_sha/status" --jq '.statuses[] | select(.context == "review-evidence") | {state, description}'
```

Wait for the manual run to finish before checking the status. An unchanged
verdict keeps its original timestamp. The publisher logs the commit and
whether its verdict changed. If the status is missing, check that the latest
run evaluated this PR's commit. Correct stale evidence in the PR body or
obtain the missing current-head review before running it again. Keep GitHub's
public-repository `pull_request_target` protection enabled.

To verify enforcement, check the [main ruleset](https://github.com/amomand/the-cabin/rules/20612052)
and run `gh pr checks PR_NUMBER --repo amomand/the-cabin --required`. Both
`review-evidence` and `test` must come from GitHub Actions. A successful
`notify` job means only that evaluation was requested.
