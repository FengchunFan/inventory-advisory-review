import semver from "semver";
import type {
  Advisory,
  Assessment,
  Coverage,
  EvidenceResult,
  Inventory,
  OccurrenceEvidence,
  Service,
  ServiceEvidence,
  VersionMatch,
} from "./schemas";
import { STALE_AFTER_MS } from "./config";

export class AdvisoryRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdvisoryRangeError";
  }
}

/** Validate advisory affected_range is a usable npm semver range. */
export function assertValidAdvisoryRange(range: string): void {
  const coerced = semver.validRange(range, { includePrerelease: false });
  if (!coerced) {
    throw new AdvisoryRangeError(`Invalid advisory affected_range: ${range}`);
  }
}

function isExactStableSemver(version: string): boolean {
  // Accept only exact stable installed versions (no ranges, no prereleases, no tags).
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;
  return semver.valid(version) === version;
}

function parseAsOf(asOf: string): number {
  const t = Date.parse(asOf);
  if (Number.isNaN(t)) {
    throw new Error(`Invalid as_of timestamp: ${asOf}`);
  }
  return t;
}

function coverageForObservation(
  observedAt: string,
  asOfMs: number,
  versionUsable: boolean,
): Coverage {
  if (!versionUsable) return "missing";
  const obs = Date.parse(observedAt);
  if (Number.isNaN(obs)) return "missing";
  if (obs > asOfMs) return "missing"; // future/invalid relative to as_of → not clean
  const age = asOfMs - obs;
  if (age > STALE_AFTER_MS) return "stale";
  return "fresh";
}

function matchVersion(
  version: string | null,
  affectedRange: string,
): { version_match: VersionMatch; note: string } {
  if (version == null || version === "") {
    return { version_match: "unknown", note: "installed version missing" };
  }
  if (!isExactStableSemver(version)) {
    return {
      version_match: "unknown",
      note: `unsupported or non-exact version evidence: ${version}`,
    };
  }
  const inRange = semver.satisfies(version, affectedRange, {
    includePrerelease: false,
  });
  if (inRange) {
    return {
      version_match: "affected_range",
      note: `${version} is in affected range ${affectedRange}`,
    };
  }
  return {
    version_match: "outside_range",
    note: `${version} is outside affected range ${affectedRange}`,
  };
}

function worstCoverage(a: Coverage, b: Coverage): Coverage {
  const rank: Record<Coverage, number> = { missing: 0, stale: 1, fresh: 2 };
  return rank[a] <= rank[b] ? a : b;
}

function evaluateService(
  service: Service,
  advisory: Advisory,
  snapshotId: string,
  asOfMs: number,
): ServiceEvidence {
  const evidence_refs = [
    `${snapshotId}/services/${service.id}`,
    advisory.id,
  ];

  const matching = service.dependencies.filter(
    (d) =>
      d.ecosystem === advisory.ecosystem && d.name === advisory.package,
  );

  if (matching.length === 0) {
    const obs = Date.parse(service.observed_at);
    const futureOrInvalid = Number.isNaN(obs) || obs > asOfMs;
    const ageOk =
      !futureOrInvalid && asOfMs - obs <= STALE_AFTER_MS;
    const coverage: Coverage = futureOrInvalid
      ? "missing"
      : asOfMs - obs > STALE_AFTER_MS
        ? "stale"
        : "fresh";

    let assessment: Assessment = "unknown";
    let reason =
      "package absent from reported inventory; cannot confirm completeness of evidence";
    if (
      !futureOrInvalid &&
      ageOk &&
      service.inventory_complete &&
      coverage === "fresh"
    ) {
      assessment = "not_in_affected_range";
      reason =
        "package absent from fresh inventory explicitly marked complete for direct and transitive npm runtime dependencies (still limited to submitted inventory)";
    } else if (!service.inventory_complete) {
      reason =
        "package absent and inventory incomplete; assessment remains unknown";
    } else if (coverage === "stale") {
      reason =
        "package absent but inventory observation is stale; assessment remains unknown";
    } else if (futureOrInvalid) {
      reason =
        "package absent and observation timestamp is future/invalid relative to as_of";
    }

    return {
      service_id: service.id,
      name: service.name,
      owner: service.owner,
      region: service.region,
      internet_exposed: service.internet_exposed,
      business_criticality: service.business_criticality,
      observed_at: service.observed_at,
      inventory_complete: service.inventory_complete,
      evidence_refs,
      version_match: "unknown",
      coverage,
      assessment,
      reason,
      occurrences: [],
    };
  }

  const occurrences: OccurrenceEvidence[] = matching.map((dep) => {
    const m = matchVersion(dep.version, advisory.affected_range);
    return {
      version: dep.version,
      relationship: dep.relationship,
      via: dep.via,
      version_match: m.version_match,
      note: m.note,
    };
  });

  const anyAffected = occurrences.some(
    (o) => o.version_match === "affected_range",
  );
  const anyUnknownVersion = occurrences.some(
    (o) => o.version_match === "unknown",
  );
  const anyOutside = occurrences.some(
    (o) => o.version_match === "outside_range",
  );

  let version_match: VersionMatch;
  if (anyAffected) version_match = "affected_range";
  else if (anyUnknownVersion && !anyOutside) version_match = "unknown";
  else if (anyOutside && !anyUnknownVersion) version_match = "outside_range";
  else if (anyUnknownVersion) version_match = "unknown";
  else version_match = "unknown";

  // Coverage: any unusable version → missing contributes; observation age applies.
  const versionUsable = occurrences.some((o) => o.version_match !== "unknown");
  const allVersionsUnknown = occurrences.every(
    (o) => o.version_match === "unknown",
  );

  let coverage: Coverage;
  if (allVersionsUnknown) {
    coverage = "missing";
  } else {
    coverage = coverageForObservation(
      service.observed_at,
      asOfMs,
      versionUsable,
    );
    // Missing/stale matching evidence prevents a clean assessment path via coverage.
    if (anyUnknownVersion) {
      coverage = worstCoverage(coverage, "missing");
    }
  }

  let assessment: Assessment;
  if (coverage === "missing" && allVersionsUnknown) {
    assessment = "unknown";
  } else if (coverage === "stale") {
    assessment = "unknown";
  } else if (coverage === "missing") {
    assessment = "unknown";
  } else if (version_match === "affected_range") {
    assessment = "potentially_affected";
  } else if (version_match === "outside_range" && !anyUnknownVersion) {
    assessment = "not_in_affected_range";
  } else {
    assessment = "unknown";
  }

  const reasonParts: string[] = [];
  for (const o of occurrences) {
    const rel = o.relationship ? `; ${o.relationship} dependency` : "";
    const via =
      o.via && o.via.length ? `; via ${o.via.join(" → ")}` : "";
    reasonParts.push(`${o.note}${rel}${via}`);
  }
  if (coverage === "stale") {
    reasonParts.push(
      `observation is stale relative to as_of (historical version_match retained: ${version_match})`,
    );
  }
  if (service.internet_exposed && assessment === "potentially_affected") {
    reasonParts.push("reported internet exposure");
  }
  if (!service.inventory_complete && assessment === "unknown") {
    reasonParts.push("inventory incomplete");
  }

  return {
    service_id: service.id,
    name: service.name,
    owner: service.owner,
    region: service.region,
    internet_exposed: service.internet_exposed,
    business_criticality: service.business_criticality,
    observed_at: service.observed_at,
    inventory_complete: service.inventory_complete,
    evidence_refs,
    version_match,
    coverage,
    assessment,
    reason: reasonParts.join(". "),
    occurrences,
  };
}

export function evaluateInventory(
  advisory: Advisory,
  inventory: Inventory,
  runId: string,
): EvidenceResult {
  assertValidAdvisoryRange(advisory.affected_range);
  const asOfMs = parseAsOf(inventory.as_of);

  const services = inventory.services.map((s) =>
    evaluateService(s, advisory, inventory.snapshot_id, asOfMs),
  );

  const summary = {
    total_services: services.length,
    potentially_affected: services.filter(
      (s) => s.assessment === "potentially_affected",
    ).length,
    not_in_affected_range: services.filter(
      (s) => s.assessment === "not_in_affected_range",
    ).length,
    unknown: services.filter((s) => s.assessment === "unknown").length,
  };

  return {
    run_id: runId,
    as_of: inventory.as_of,
    snapshot_id: inventory.snapshot_id,
    advisory_id: advisory.id,
    summary,
    services,
  };
}

/** Compact projection matching fixture expected-*.json service rows. */
export function toExpectedProjection(result: EvidenceResult) {
  return {
    snapshot_id: result.snapshot_id,
    as_of: result.as_of,
    summary: result.summary,
    services: result.services.map((s) => ({
      service_id: s.service_id,
      version_match: s.version_match,
      coverage: s.coverage,
      assessment: s.assessment,
    })),
  };
}
