# Demo

Walkthrough of the sample advisory `DEMO-2026-001` in local mock mode. The screenshots use the built-in sample replies, so the brief and chat text match `src/shared/prompts.ts`.

Start the app with the steps in [README.md](README.md).

## First inventory

Click **Load synthetic demo**, then **Analyze**.

Five services are in the inventory. Two have a fresh install inside `>=2.0.0 <2.4.3`. APAC reports `2.4.3`, the fixed version, which sits outside the range. The legacy bridge has no installed version, and the audit exporter was last observed more than seven days before `as_of`, so both stay unknown.

![First analysis: two potentially affected, one outside the range, two unknown](docs/demo/initial-triage.png)

The follow-up asks why the internal Slack worker still needs attention. Its reported transitive version is inside the range. Being internal does not clear that finding.

Select `amer-scim-sync` and click **Draft ticket**. The draft names the owner, the advisory, the evidence path, and the reported version `2.4.1`, and lists the checks still open.

![Ticket draft for the AMER SCIM provisioning bridge](docs/demo/ticket.png)

## Updated inventory

Click **Load updated demo snapshot**, then **Analyze** again.

The AMER service is the only one that changes. The new inventory reports `2.4.3`, so that service moves from potentially affected to outside the range. The first run stays available for comparison.

| Snapshot | Potentially affected | Outside range | Unknown |
|---|---|---|---|
| inventory-v1 | 2 | 1 | 2 |
| inventory-v2 | 1 | 2 | 2 |

The EMEA worker is still in range, and two services still lack usable evidence. The brief describes a change in the reported inventory. It does not treat the case as closed.

![Second analysis and the comparison of both runs](docs/demo/updated-inventory.png)
