---
name: the-cabin-diegesis-review
description: Review reachable play for immersion, viewpoint, player knowledge and agency across The Cabin's clients, with concrete evidence and the correct boundary for each adaptation.
---

# The Cabin Diegesis Review

Run locally when a PR changes fiction, authored beats, input/response behaviour,
rendering or playable clients. Review the final diff against `origin/main...HEAD`
(state another base if necessary), plus the route needed to judge what reaches
a player. Rerun affected scope after substantive changes; metadata alone does
not require replay. Reconfirm unaffected evidence on each new head. Do not post
findings automatically; include the result in an authorised PR or maintainer update.

Prepare evidence once for this review and continuity using the
[shared verification workflow](../../../docs/architecture/playtesting.md#shared-diegesis-and-continuity-evidence).
Read its source-bound transcripts and context, check the selected routes cover
the change, and inspect any relevant gaps. A runner PASS is not a review PASS.
The same guide describes the small advisory evaluation set for this skill;
repeat it after changing the rubric or reviewer model and inspect rationales.

## Authority and surface

Read the [story authority boundary](../../../docs/lore/playable-story.md#story-authority-while-the-story-is-in-flux).
For narrative work, read the live Obsidian raw notes identified there. They
override older lore, but tentative ideas remain tentative. Review does not
authorise adaptation, rewriting or restoring the old plotline. Known divergence
between the existing game and the developing story is not itself a finding.
State missing source access and any authorial decision needed by the change.

- **Text adventure:** Elli's second-person present; the Lyer is implied, never
  named or explained. Preserve the scene's register, including warmth, comfort
  and relief. Do not force every line into terse menace.
- **Visual novel:** *No Further*, Nika's viewpoint and its own authored tense
  and presentation. Do not impose the adventure's second-person rule or import
  Nika's private knowledge into Elli's play.
- **Published stories:** manuscript snapshots, not interactive narration.
  A prose-only snapshot is N/A for this skill. Review source/publication
  integrity through continuity; do not rewrite it to match the game.
- **Client controls:** navigation, accessibility labels and genuine connection,
  retry and error controls are not fictional narration. Check their separation
  from it. Honour documented mechanical exceptions, including the Health/Fear
  HUD and existing dismissal behaviour; #117 owns redesign.

## Review assembled play

1. Inspect changed files and identify the affected surface and reachable state.
   Follow `game/turn.py`, authored handlers, `RenderFrame`s and terminal, web or
   iOS rendering as needed. Include model-assisted input using offline fixtures;
   never make live model calls for a review.
2. Exercise a representative input sequence and read the assembled output
   through the changed beat and its aftermath. Where relevant, include denials,
   repeated/ambiguous input, callbacks, interruptions, transitions and a revisit
   or reload. Use existing offline scenarios/tests; temporary probes fill real
   gaps, not a quota.
3. Check what the viewpoint character has actually learnt. Flag early
   revelations, contradictory callbacks, repeated discoveries and narration
   that makes a consequential choice the player should own.
4. Fictional failure must have an in-world consequence. Parser/system/AI
   explanations in fiction are defects; developer prose and tests quoting
   forbidden examples are not. Ordinary words such as "command" need context.
5. Inspect changed client presentation and relevant interactions when possible.
   State inspection gaps; do not claim an iOS pass from a terminal transcript.

Stay within changed behaviour. Minor polish and stylistic preferences are not
findings. A whole-game editorial pass has its own rubric in
`docs/game_mechanics/prose-review-manifest.md`.

## Evidence and verdict

Use `PASS`, `CONCERN`, `BLOCKER`, or `N/A`. A fictional fourth-wall leak or clear
violation of the affected surface's contract is a BLOCKER; a concrete likely
issue is a CONCERN. N/A needs a scope reason.

Applicable verdicts cite the input, starting state and transcript, test or
rendered result inspected, including relevant aftermath. Findings need a
path/line, expected and observed behaviour, and the smallest useful fix.
A missing required inspection stays visible; do not invent a PASS.

Record the full current SHA and use the PR format in
`docs/architecture/review-gate.md`: verdict plus evidence (or N/A reason).
CONCERN also needs a concrete resolution or explicit reasoned override before
readiness; BLOCKER must be fixed and re-reviewed. PASS still records what was
checked. Field validation cannot certify editorial judgement.
