import { z } from "zod";
import { LIMITS } from "./config";

export const DependencySchema = z.object({
  ecosystem: z.string().min(1),
  name: z.string().min(1),
  version: z.string().nullable(),
  relationship: z.enum(["direct", "transitive"]).optional(),
  via: z.array(z.string()).optional(),
});

export const ServiceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  region: z.string().min(1),
  owner: z.string().min(1),
  internet_exposed: z.boolean(),
  business_criticality: z.enum(["low", "medium", "high"]),
  observed_at: z.string().min(1),
  inventory_complete: z.boolean(),
  dependencies: z.array(DependencySchema),
});

export const InventorySchema = z
  .object({
    snapshot_id: z.string().min(1),
    as_of: z.string().min(1),
    services: z.array(ServiceSchema).max(LIMITS.maxServices),
  })
  .superRefine((inv, ctx) => {
    const totalDeps = inv.services.reduce(
      (n, s) => n + s.dependencies.length,
      0,
    );
    if (totalDeps > LIMITS.maxDependenciesTotal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Total dependencies ${totalDeps} exceeds limit ${LIMITS.maxDependenciesTotal}`,
      });
    }
  });

export const AdvisorySchema = z.object({
  id: z.string().min(1),
  synthetic: z.boolean(),
  title: z.string().min(1),
  ecosystem: z.literal("npm"),
  package: z.string().min(1),
  affected_range: z.string().min(1),
  fixed_version: z.string().min(1),
  description: z.string(),
  source_url: z.string().url(),
});

export const ChatMessageInputSchema = z.object({
  content: z.string().min(1).max(LIMITS.maxChatChars),
  run_id: z.string().min(1).optional(),
});

export type Dependency = z.infer<typeof DependencySchema>;
export type Service = z.infer<typeof ServiceSchema>;
export type Inventory = z.infer<typeof InventorySchema>;
export type Advisory = z.infer<typeof AdvisorySchema>;

export type VersionMatch = "affected_range" | "outside_range" | "unknown";
export type Coverage = "fresh" | "stale" | "missing";
export type Assessment =
  | "potentially_affected"
  | "not_in_affected_range"
  | "unknown";

export interface OccurrenceEvidence {
  version: string | null;
  relationship?: "direct" | "transitive";
  via?: string[];
  version_match: VersionMatch;
  note: string;
}

export interface ServiceEvidence {
  service_id: string;
  name: string;
  owner: string;
  region: string;
  internet_exposed: boolean;
  business_criticality: "low" | "medium" | "high";
  observed_at: string;
  inventory_complete: boolean;
  evidence_refs: string[];
  version_match: VersionMatch;
  coverage: Coverage;
  assessment: Assessment;
  reason: string;
  occurrences: OccurrenceEvidence[];
}

export interface EvidenceSummary {
  total_services: number;
  potentially_affected: number;
  not_in_affected_range: number;
  unknown: number;
}

export interface EvidenceResult {
  run_id: string;
  as_of: string;
  snapshot_id: string;
  advisory_id: string;
  summary: EvidenceSummary;
  services: ServiceEvidence[];
}
