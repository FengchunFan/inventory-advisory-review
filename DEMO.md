# Demo

Walkthrough of the sample advisory `DEMO-2026-001` on the live site, https://inventory-advisory-review.fengchun-fan.workers.dev. The badge is **AI_MODE=live**. The sentences in the brief and the chat come from Workers AI, so another run will not use the same wording. The counts in the evidence table are computed by the Worker and stay the same.

## First inventory

Click **Load synthetic demos**. Three cases appear. This walkthrough uses `DEMO-2026-001`. `DEMO-2026-002` is a webhook verifier, and `DEMO-2026-003` is a JWT guard. Select the first case, then **Analyze**.

Five services are in the inventory. Two have a fresh install inside `>=2.0.0 <2.4.3`. APAC reports `2.4.3`, the fixed version, which sits outside the range. The legacy bridge has no installed version, and the audit exporter was last observed more than seven days before `as_of`, so both stay unknown.

In the run shown here, the brief marks `amer-scim-sync` and `emea-slack-worker` as potentially affected and names `identity-amer@example.com` and `collaboration-emea@example.com`. The table shows those installs at `2.4.1` and `2.3.9`: 2 potentially affected, 1 outside the range, and 2 unknown.

![First analysis on the live site: two potentially affected, one outside the range, two unknown](docs/demo/initial-triage.png)

The follow-up asks why the internal Slack worker still needs attention. The reply stays on the reported dependency: version `2.3.9` is inside the range through `@demo/lifecycle-sdk@1.8.0`, and the assessment stays potentially affected.

Select `amer-scim-sync` and click **Draft ticket**. The draft is filled from the evidence row, not from the model. It names the owner, the advisory, the evidence path, and the reported version `2.4.1`, and lists the checks still open.

![Ticket draft for the AMER SCIM provisioning bridge](docs/demo/ticket.png)

## Updated inventory

Click **Load updated demo snapshot**, ask whether the case can be closed, then **Analyze** again.

The AMER service is the only one that changes. The new inventory reports `2.4.3`, so that row moves to outside the range. The first run stays in the comparison.

| Snapshot | Potentially affected | Outside range | Unknown |
|---|---|---|---|
| inventory-v1 | 2 | 1 | 2 |
| inventory-v2 | 1 | 2 | 2 |

In this run the brief says the AMER assessment is `not_in_affected_range`, that the EMEA worker is still potentially affected, and that the legacy bridge and the audit exporter are still unknown. Follow-up names `collaboration-emea@example.com`, `legacy-platform@example.com`, and `security-ops-emea@example.com`.

![Second analysis: AMER is outside the range, and both runs stay in the comparison](docs/demo/updated-inventory.png)
