# Remediation record template

One record per finding, completed by the project and re-checked by the reviewer.

```text
Finding ID:           REV-<initials>-<nn>
Disposition:          fixed | mitigated | accepted risk | not a defect | deferred (needs founder decision)
Rationale:
Fix revision:         <commit SHA> and files changed
Regression test:      file and test name (must fail before the fix and pass after)
Normative change?:    yes | no   (a yes requires an approved decision in FOUNDER_DECISION_REGISTER.md; none is adopted today)
Verification command: exact command and expected output
CI evidence:          run URL after the fix
Reviewer retest:      pass | fail | not retested   (date, initials)
Residual risk:
```
