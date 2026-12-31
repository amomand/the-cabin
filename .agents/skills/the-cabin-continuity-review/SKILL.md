---
name: the-cabin-continuity-review
description: Review reachable state and concrete code, client and documentation contradictions while respecting the raw notes, unresolved decisions and the existing adaptation.
---

# The Cabin Continuity Review

Run locally for behaviour, tests, configuration, documentation, published
snapshots, clients or story contracts. Review the final diff against
`origin/main...HEAD` (state another base if necessary), plus the authoritative
context needed to check the changed contract. Revisit affected scope after
substantive changes and reconfirm unaffected evidence on each new head. Do not
post findings automatically; include the result in an authorised PR or update.

Prepare evidence once for this review and diegesis using the
[shared verification workflow](../../../docs/architecture/playtesting.md#shared-diegesis-and-continuity-evidence).
Use its source-only mode for a source/contract comparison without gameplay.
Check route coverage and relevant inspection gaps before forming a verdict;
a runner PASS is not a review PASS. The same guide describes the small advisory
evaluation set; repeat it after rubric/model changes and inspect rationales.

## Establish authority first

Read the [story authority boundary](../../../docs/lore/playable-story.md#story-authority-while-the-story-is-in-flux).
For narrative work, read the live Obsidian raw notes it identifies. Distinguish:

- the author's stated direction, which overrides older lore and drafts;
- tentative proposals and open questions, which a reviewer must not settle;
- manuscript snapshots, whose publication does not adopt game canon;
- the existing playable adaptation, which remains the regression baseline;
- each viewpoint character's knowledge, including the separate *No Further*
  prequel and visual novel.

The old plotline is not a required source or a constraint on new work. Do not
use it to overrule raw notes, restore abandoned rules or declare known
draft/game divergence a regression. A changed narrative contract must identify
the author's decision it implements. If it depends on an unresolved choice,
flag that dependency without inventing an answer or blocking unrelated work.
If raw notes are unavailable, say so and limit the verdict accordingly.

For non-narrative work, choose the relevant contract from
`docs/game_mechanics/mechanics.md`; do not read the whole docs tree.

## Follow reachable behaviour

1. Identify the changed contract and its inputs. Follow `game/turn.py` into
   authored handlers and state updates, model-assisted input boundaries,
   observation order, persistence and `RenderFrame`s where affected.
2. Exercise the shortest real route that can expose a contradiction. Include
   before/after state and a revisit, repeated observation or save/reload when
   persistence or one-time discovery is involved. Check that an event cannot
   be learnt early or discovered twice.
3. Check terminal, web and iOS where affected. Clients must agree in meaning
   and hold no independent story truth. Use offline scenarios, behaviour tests
   and client fixtures; never call a live model. Record rendered/simulator
   inspection gaps rather than extrapolating a pass.
4. Compare implementation with adjacent docs, configuration and tests. For a
   manuscript snapshot, verify the requested source/version and publication
   behaviour; do not apply the adventure's voice rules. Source identity checks
   are review evidence, not permanent prose-hash tests.

Report actionable contradictions: changed defaults/commands that disagree
with docs; reachable state, observation or save inconsistency; client divergence;
a renamed contract left behind; or unauthorised promotion of a tentative story
idea. Existing technical contradictions in affected scope still matter while
the story is in flux. This is not permission for a general audit.

Ignore incomplete docs, clearly historical material, open questions, broad
architecture preferences and minor polish. Tests do not override an agreed
contract. Diegetic tone belongs to diegesis unless it also contradicts a fact.

## Evidence and verdict

Use `PASS`, `CONCERN`, `BLOCKER`, or `N/A`. A concrete likely contradiction is
a CONCERN; one that misleads implementation or breaks the affected story/state
contract is a BLOCKER. N/A needs a scope reason.

Applicable verdicts cite a concrete input/state, transcript, rendered result,
test or inspected source/configuration pair. Name inspection limits. Findings
include conflicting paths/lines, reproduction, expected versus observed
behaviour and the smallest useful fix. Unresolved authorial choices remain
named dependencies, not proposed new canon.

Record the full current SHA and use the PR format in
`docs/architecture/review-gate.md`: verdict plus evidence (or N/A reason).
CONCERN needs a concrete resolution or explicit reasoned override before
readiness; BLOCKER must be fixed and re-reviewed. PASS still states what was
checked. Field validation cannot certify editorial judgement.
