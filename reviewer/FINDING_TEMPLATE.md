# Finding template

Copy one block per finding into your private report. Synthetic inputs only. Do not publish.

```text
ID:                 REV-<initials>-<nn>
Title:
Area:               core | sdk | cli | api | reference-server | web-verifier | build | docs | examples | spec
Severity:           critical | high | medium | low | informational
Evidence class:     reproduced | source-inspection only | suspected
Affected revision:  <commit SHA> and file(s):line
Description:
Preconditions:      configuration, privileges and network position required
Reproduction:       exact commands and synthetic inputs (must run from a clean checkout)
Observed result:
Expected result:
Impact:             what an attacker or user gains
Related requirement: SPEC-xxx / threat-model item, if any
Suggested fix:      (optional)
Evidence NOT collected: (be explicit about limits of the work)
Disclosure:         private until the founder agrees a plan
```

Severity guide: critical = forged acceptance or key disclosure; high = bypass of a documented control; medium =
fail-open under an unusual configuration; low = hardening or documentation gap; informational = observation.
