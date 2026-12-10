/**
 * Stage rules for the building sales pipeline.
 * Keep stage ids aligned with db/migrations/091_building_pipeline.sql
 * and admin/src/lib/buildingPipeline.ts.
 */

const STAGES = [
  "new",
  "contacted",
  "qualified",
  "proposal_sent",
  "needs_assessment",
  "negotiation",
  "won",
  "installing",
  "active_client",
  "lost",
];

const STAGE_LABELS = {
  new: "New",
  contacted: "Contacted",
  qualified: "Qualified",
  proposal_sent: "Proposal Sent",
  needs_assessment: "Technical survey",
  negotiation: "Negotiation",
  won: "Won",
  installing: "Installing",
  active_client: "Active Client",
  lost: "Lost",
};

const SOURCES = [
  "referral",
  "walk_by",
  "cold_outreach",
  "partner",
  "website",
  "existing_customer",
  "other",
];

const SOURCE_LABELS = {
  referral: "Referral",
  walk_by: "Walk-by",
  cold_outreach: "Cold outreach",
  partner: "Partner",
  website: "Website",
  existing_customer: "Existing customer",
  other: "Other",
};

const PRIORITIES = ["low", "normal", "high"];

const MILESTONE_STAGES = ["won", "installing", "active_client", "lost"];

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function textOrNull(value, max, label) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > max) {
    throw fail(400, `${label} must be ${max} characters or fewer`);
  }
  return text;
}

function normalizeEmail(value) {
  const email = textOrNull(value, 191, "Email");
  if (!email) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw fail(400, "Enter a valid contact email");
  }
  return email.toLowerCase();
}

function normalizeUnits(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 20000) {
    throw fail(400, "Estimated units must be a whole number");
  }
  return n;
}

function normalizeDate(value) {
  if (value == null || value === "") return null;
  const s = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw fail(400, "Next step date must be a real date");
  }
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    throw fail(400, "Next step date must be a real date");
  }
  return s;
}

function normalizeId(value, label) {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw fail(400, `${label} is not valid`);
  return n;
}

function pickEnum(value, allowed, fallback, label) {
  const raw = value == null || value === "" ? fallback : String(value);
  if (!allowed.includes(raw)) throw fail(400, `Unknown ${label}`);
  return raw;
}

/**
 * @param {object} input
 * @param {{ partial?: boolean }} [options]
 */
function normalizeLeadDraft(input = {}, { partial = false } = {}) {
  const src = input || {};
  const has = (key) => Object.prototype.hasOwnProperty.call(src, key);
  const out = {};

  if (!partial || has("name")) {
    const name = textOrNull(src.name, 200, "Building name");
    if (!name) throw fail(400, "Building name is required");
    out.name = name;
  }
  if (!partial || has("address")) out.address = textOrNull(src.address, 255, "Address");
  if (!partial || has("city")) out.city = textOrNull(src.city, 100, "City");
  if (!partial || has("area")) out.area = textOrNull(src.area, 100, "Area");
  if (!partial || has("estimatedUnits")) {
    out.estimatedUnits = normalizeUnits(src.estimatedUnits);
  }
  if (!partial || has("contactName")) {
    out.contactName = textOrNull(src.contactName, 200, "Contact name");
  }
  if (!partial || has("contactRole")) {
    out.contactRole = textOrNull(src.contactRole, 100, "Contact role");
  }
  if (!partial || has("contactPhone")) {
    out.contactPhone = textOrNull(src.contactPhone, 32, "Phone");
  }
  if (!partial || has("contactEmail")) out.contactEmail = normalizeEmail(src.contactEmail);
  if (!partial || has("source")) {
    out.source = pickEnum(has("source") ? src.source : "other", SOURCES, "other", "lead source");
  }
  if (!partial || has("sourceDetail")) {
    out.sourceDetail = textOrNull(src.sourceDetail, 200, "Source detail");
  }
  if (!partial || has("priority")) {
    const raw = has("priority") ? src.priority : null;
    out.priority =
      raw == null || raw === ""
        ? null
        : pickEnum(raw, PRIORITIES, "normal", "priority");
  }
  if (!partial || has("score")) out.score = normalizeScore(src.score);
  if (!partial || has("nextAction")) {
    out.nextAction = textOrNull(src.nextAction, 255, "Next step");
  }
  if (!partial || has("nextActionOn")) out.nextActionOn = normalizeDate(src.nextActionOn);
  if (!partial || has("lostReason")) {
    out.lostReason = textOrNull(src.lostReason, 255, "Lost reason");
  }
  if (!partial || has("notes")) out.notes = textOrNull(src.notes, 8000, "Notes");
  if (!partial || has("assignedTo")) out.assignedTo = normalizeId(src.assignedTo, "Assignee");
  if (!partial || has("popId")) out.popId = normalizeId(src.popId, "POP");
  return out;
}

function normalizeScore(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 100) {
    throw fail(400, "Score must be a whole number from 0 to 100");
  }
  return n;
}

/**
 * Fields introduced when entering each stage. Later stages inherit everything
 * from earlier open stages (e.g. Technical survey requires a sent proposal).
 * Mirrors admin/src/lib/buildingPipeline.ts.
 */
const STAGE_INTRODUCED_FIELDS = {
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

const OPEN_STAGES = STAGES.filter((stage) => stage !== "lost");

const FIELD_LABELS = {
  contactName: "contact name",
  contactPhone: "contact phone",
  estimatedUnits: "estimated units",
  priority: "priority",
  score: "score",
  address: "address",
  nextAction: "next step",
  nextActionOn: "next step date",
  lostReason: "lost reason",
};

function isBlank(value) {
  return value == null || String(value).trim() === "";
}

/** All fields that must be filled to sit in `stage` (includes prior stage gates). */
function requirementsThroughStage(stage) {
  if (stage === "lost") return [...(STAGE_INTRODUCED_FIELDS.lost || [])];
  const idx = OPEN_STAGES.indexOf(stage);
  if (idx < 0) return [];
  const seen = new Set();
  const out = [];
  for (let i = 0; i <= idx; i += 1) {
    for (const field of STAGE_INTRODUCED_FIELDS[OPEN_STAGES[i]] || []) {
      if (seen.has(field)) continue;
      seen.add(field);
      out.push(field);
    }
  }
  return out;
}

/** Cumulative gate per stage — same as requirementsThroughStage(stage). */
const STAGE_REQUIREMENTS = Object.fromEntries(
  STAGES.map((stage) => [stage, requirementsThroughStage(stage)])
);

function missingForStage(stage, lead = {}) {
  return requirementsThroughStage(stage).filter((field) => isBlank(lead[field]));
}

/**
 * @param {{ to: string, lead: object }} input  lead is the state after the move is applied
 */
function assertStageMove({ to, lead = {} }) {
  if (!STAGES.includes(to)) throw fail(400, "Unknown pipeline stage");
  // Building create/link is part of converting to Active Client.
  if (to === "active_client" && !lead.buildingId) {
    throw fail(400, "Link or create a building when converting to Active Client");
  }
  const missing = missingForStage(to, lead);
  if (missing.includes("lostReason")) {
    throw fail(400, "A reason is required when a building lead is lost");
  }
  if (missing.length) {
    const list = missing.map((field) => FIELD_LABELS[field] || field).join(", ");
    throw fail(400, `${STAGE_LABELS[to]} needs: ${list}`);
  }
}

function normalizeNote(value) {
  const text = textOrNull(value, 4000, "Note");
  if (!text) throw fail(400, "Note is required");
  return text;
}

module.exports = {
  STAGES,
  STAGE_LABELS,
  SOURCES,
  SOURCE_LABELS,
  PRIORITIES,
  MILESTONE_STAGES,
  STAGE_INTRODUCED_FIELDS,
  STAGE_REQUIREMENTS,
  requirementsThroughStage,
  missingForStage,
  fail,
  normalizeLeadDraft,
  assertStageMove,
  normalizeNote,
};
