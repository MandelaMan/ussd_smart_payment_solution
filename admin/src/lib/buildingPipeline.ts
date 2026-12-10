import type {
  BuildingLead,
  BuildingLeadPriority,
  BuildingLeadSource,
  BuildingLeadStage,
} from "./api";

/** Keep ids aligned with api/services/buildingPipelineRules.js */
export const BUILDING_LEAD_STAGES: Array<{
  id: BuildingLeadStage;
  label: string;
}> = [
  { id: "new", label: "New" },
  { id: "contacted", label: "Contacted" },
  { id: "qualified", label: "Qualified" },
  { id: "proposal_sent", label: "Proposal Sent" },
  { id: "needs_assessment", label: "Technical survey" },
  { id: "negotiation", label: "Negotiation" },
  { id: "won", label: "Won" },
  { id: "installing", label: "Installing" },
  { id: "active_client", label: "Active Client" },
  { id: "lost", label: "Lost" },
];

/** Columns shown when the board first opens. The rest stay one click away. */
export const DEFAULT_VISIBLE_STAGES: BuildingLeadStage[] = [
  "new",
  "contacted",
  "qualified",
  "proposal_sent",
  "needs_assessment",
];

export const BUILDING_PIPELINE_COLUMNS = BUILDING_LEAD_STAGES.filter(
  (stage) => stage.id !== "lost"
);

export const OPEN_PIPELINE_STAGES = BUILDING_LEAD_STAGES.filter(
  (stage) => stage.id !== "lost"
);

export const BUILDING_LEAD_SOURCES: Array<{ id: BuildingLeadSource; label: string }> = [
  { id: "referral", label: "Referral" },
  { id: "walk_by", label: "Walk-by" },
  { id: "cold_outreach", label: "Cold outreach" },
  { id: "partner", label: "Partner" },
  { id: "website", label: "Website" },
  { id: "existing_customer", label: "Existing customer" },
  { id: "other", label: "Other" },
];

export const CONTACT_ROLES = [
  "Property manager",
  "Landlord",
  "Building committee",
  "Caretaker",
  "Developer",
  "Agency",
  "Other",
];

export const PIPELINE_NAVY = "#1c2434";
export const PIPELINE_SCORE = "#e39b3a";
export const PIPELINE_COLUMN = "#f4f6fb";

export type StageField =
  | "contactName"
  | "contactPhone"
  | "estimatedUnits"
  | "priority"
  | "score"
  | "address"
  | "nextAction"
  | "nextActionOn"
  | "lostReason";

/** Fields introduced when entering each stage — mirrors api/services/buildingPipelineRules.js */
export const STAGE_INTRODUCED_FIELDS: Record<BuildingLeadStage, StageField[]> = {
  new: [],
  contacted: ["contactName", "contactPhone"],
  qualified: ["estimatedUnits", "priority"],
  proposal_sent: ["score"],
  needs_assessment: ["address", "nextAction", "nextActionOn"],
  negotiation: ["nextAction", "nextActionOn"],
  won: [],
  installing: [],
  active_client: [],
  lost: ["lostReason"],
};

export const STAGE_FIELD_LABELS: Record<StageField, string> = {
  contactName: "Contact name",
  contactPhone: "Contact phone",
  estimatedUnits: "Estimated units",
  priority: "Priority",
  score: "Score",
  address: "Address",
  nextAction: "Next step",
  nextActionOn: "Next step date",
  lostReason: "Lost reason",
};

function isBlank(value: unknown) {
  return value == null || String(value).trim() === "";
}

/** All fields that must be filled to sit in `stage` (includes prior stage gates). */
export function requirementsThroughStage(stage: BuildingLeadStage): StageField[] {
  if (stage === "lost") return [...STAGE_INTRODUCED_FIELDS.lost];
  const idx = OPEN_PIPELINE_STAGES.findIndex((s) => s.id === stage);
  if (idx < 0) return [];
  const seen = new Set<StageField>();
  const out: StageField[] = [];
  for (let i = 0; i <= idx; i += 1) {
    for (const field of STAGE_INTRODUCED_FIELDS[OPEN_PIPELINE_STAGES[i].id]) {
      if (seen.has(field)) continue;
      seen.add(field);
      out.push(field);
    }
  }
  return out;
}

export function missingForStage(
  stage: BuildingLeadStage,
  lead: Partial<BuildingLead> = {}
): StageField[] {
  return requirementsThroughStage(stage).filter((field) => isBlank(lead[field]));
}

export function stageNeedsBuilding(stage: BuildingLeadStage) {
  return stage === "active_client";
}

export function stageMeta(stage: BuildingLeadStage) {
  return (
    BUILDING_LEAD_STAGES.find((s) => s.id === stage) || {
      id: stage,
      label: stage,
    }
  );
}

export function stageIndex(stage: BuildingLeadStage) {
  return OPEN_PIPELINE_STAGES.findIndex((s) => s.id === stage);
}

export function nextOpenStage(stage: BuildingLeadStage): BuildingLeadStage | null {
  const idx = stageIndex(stage);
  if (idx < 0 || idx >= OPEN_PIPELINE_STAGES.length - 1) return null;
  return OPEN_PIPELINE_STAGES[idx + 1].id;
}

export function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function sourceLabel(source: BuildingLeadSource) {
  return BUILDING_LEAD_SOURCES.find((s) => s.id === source)?.label || source;
}

export function priorityLabel(priority: BuildingLeadPriority | null | undefined) {
  if (priority === "high") return "High";
  if (priority === "normal") return "Medium";
  if (priority === "low") return "Low";
  return "—";
}

export function priorityColor(priority: BuildingLeadPriority | null | undefined) {
  if (priority === "high") return "red.600";
  if (priority === "normal") return "orange.600";
  if (priority === "low") return "fg.muted";
  return "fg.muted";
}

export function cardPlace(lead: Pick<BuildingLead, "area" | "city" | "address">) {
  const place = [lead.area, lead.city].filter(Boolean).join(", ");
  return place || lead.address || "";
}

export function ageAgo(iso: string) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const days = Math.floor((Date.now() - then) / 86_400_000);
  if (days < 1) return "Today";
  if (days === 1) return "1d";
  if (days < 60) return `${days}d`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.floor(months / 12)}y`;
}
