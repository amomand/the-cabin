## Summary

<!-- Say what changes and why. -->

## Review provenance

- Authoring agent(s): <!-- Claude, Codex, Copilot, or Human; list every service that authored the change; these are gate categories, not model providers. -->
- Models/providers: <!-- Actual author and reviewer model IDs, providers and execution routes, where known. -->
- Review depth: <!-- Routine (also needs the review:routine label) or Reviewed; note if adversarial review ran. -->
- Outside read: <!-- Reviewer + reviewed SHA, or N/A for Routine and human-only changes. -->

## Validation

- Tests: <!-- command + result, or N/A with the reason. -->
- Tests added: <!-- count, and one line on why existing tests did not cover it; "0" is fine for refactors. -->
- Review head: <!-- Full current 40-character commit SHA. Reconfirm after each push. -->
- Diegesis review: <!-- PASS | evidence: input, state, transcript/test/rendered result; or N/A | reason: scope reason -->
- Continuity review: <!-- PASS | evidence: concrete state/contract checked; or N/A | reason: scope reason -->

<!-- Keep each declaration on one line. CONCERN needs evidence plus
| resolution: concrete fix and verification
or | override: explicit decision and reason.
BLOCKER must be fixed and re-reviewed. Do not use literal pipes within evidence.
See docs/architecture/review-gate.md. The gate checks the record, not judgement. -->

<!-- Stacked PR? Read docs/architecture/stacked-prs.md before merging any child. -->
