import type { Advisory, EvidenceResult, ServiceEvidence } from "./schemas";

export function draftTicketMarkdown(
  service: ServiceEvidence,
  advisory: Advisory,
  result: EvidenceResult,
): string {
  const primary = service.occurrences.find(
    (o) => o.version_match === service.version_match,
  ) ?? service.occurrences[0];

  const versionLine = primary
    ? `Reported installed version: ${advisory.package} ${primary.version ?? "(missing)"}, ${primary.relationship ?? "dependency"}${
        primary.via?.length ? ` (via ${primary.via.join(" → ")})` : ""
      }`
    : `Reported installed version: ${advisory.package} not listed in this service inventory`;

  const assessmentLabel =
    service.assessment === "potentially_affected"
      ? "Potentially affected based on reported dependency inventory."
      : service.assessment === "not_in_affected_range"
        ? "Not in affected range based on reported dependency inventory."
        : "Unknown — evidence gaps prevent a clean assessment.";

  return `Title: Review and update affected parser in ${service.name}
Owner: ${service.owner}
Advisory: ${advisory.id}${advisory.synthetic ? " (synthetic)" : ""}
Evidence: ${service.evidence_refs.join("; ")}
Analysis run: ${result.run_id}
Snapshot: ${result.snapshot_id}

${versionLine}
Advisory range: ${advisory.affected_range}
Advisory-supplied fixed version: ${advisory.fixed_version}
Observation: ${service.observed_at}
Assessment: ${assessmentLabel}

Recommended action: Review compatibility and update to the advisory-supplied
fixed version or a vendor-supported later release outside the affected range.
Outside-range older versions are not automatically recommended upgrades.
Confirm whether untrusted input can reach this parser before prioritizing remediation.

Verification checklist:
- Confirm the current artifact and installed runtime dependency version.
- Validate whether untrusted SCIM filter input reaches this parser.
- Run provisioning and filter-handling regression tests in staging.
- Prepare rollback, deploy through the normal change process, and collect runtime evidence.
- Refresh inventory and compare the new analysis with this run.

Open questions: Exploitability and compromise have not been established.
This draft does not constitute approval to deploy or close the case.
Updating reported inventory alone does not prove deployment or runtime mitigation.
`;
}
