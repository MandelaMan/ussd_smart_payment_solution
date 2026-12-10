import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Box,
  Button,
  Dialog,
  Field,
  Flex,
  Grid,
  Input,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { FiCheck } from "react-icons/fi";
import {
  api,
  type ActionAssignee,
  type BuildingLead,
  type BuildingLeadEvent,
  type BuildingLeadInput,
  type BuildingLeadPriority,
  type BuildingLeadSource,
  type BuildingLeadStage,
  type Pop,
} from "../../lib/api";
import {
  BUILDING_LEAD_SOURCES,
  CONTACT_ROLES,
  OPEN_PIPELINE_STAGES,
  nextOpenStage,
  priorityLabel,
  sourceLabel,
  stageIndex,
  stageMeta,
} from "../../lib/buildingPipeline";
import { StageMoveDialog, stageMoveIsDirect } from "./StageMoveDialog";
import { toaster } from "../ui/toaster";
import { AppDialog } from "../ui/AppDialog";
import { DateField } from "../ui/DateField";
import { SearchableSelect } from "../ui/SearchableSelect";
import { SelectField } from "../ui/SelectField";
import { TabStrip } from "../ui/TabStrip";

type FormState = {
  name: string;
  area: string;
  city: string;
  address: string;
  estimatedUnits: string;
  contactName: string;
  contactRole: string;
  contactPhone: string;
  contactEmail: string;
  source: BuildingLeadSource;
  sourceDetail: string;
  priority: BuildingLeadPriority | "";
  score: string;
  nextAction: string;
  nextActionOn: string;
  notes: string;
  assignedTo: string;
  popId: string;
  lostReason: string;
};

const EMPTY: FormState = {
  name: "",
  area: "",
  city: "",
  address: "",
  estimatedUnits: "",
  contactName: "",
  contactRole: "",
  contactPhone: "",
  contactEmail: "",
  source: "referral",
  sourceDetail: "",
  priority: "",
  score: "",
  nextAction: "",
  nextActionOn: "",
  notes: "",
  assignedTo: "",
  popId: "",
  lostReason: "",
};

type DetailTab = "overview" | "details" | "activity";

const DETAIL_TABS = [
  { id: "overview", label: "Overview" },
  { id: "details", label: "Details" },
  { id: "activity", label: "Activity" },
] as const;

function toForm(lead: BuildingLead): FormState {
  return {
    name: lead.name || "",
    area: lead.area || "",
    city: lead.city || "",
    address: lead.address || "",
    estimatedUnits: lead.estimatedUnits != null ? String(lead.estimatedUnits) : "",
    contactName: lead.contactName || "",
    contactRole: lead.contactRole || "",
    contactPhone: lead.contactPhone || "",
    contactEmail: lead.contactEmail || "",
    source: lead.source || "other",
    sourceDetail: lead.sourceDetail || "",
    priority: lead.priority || "",
    score: lead.score != null ? String(lead.score) : "",
    nextAction: lead.nextAction || "",
    nextActionOn: lead.nextActionOn || "",
    notes: lead.notes || "",
    assignedTo: lead.assignedTo != null ? String(lead.assignedTo) : "",
    popId: lead.popId != null ? String(lead.popId) : "",
    lostReason: lead.lostReason || "",
  };
}

function toPayload(form: FormState): BuildingLeadInput {
  const units = form.estimatedUnits.trim();
  return {
    name: form.name.trim(),
    area: form.area.trim() || null,
    city: form.city.trim() || null,
    address: form.address.trim() || null,
    estimatedUnits: units ? Number(units) : null,
    contactName: form.contactName.trim() || null,
    contactRole: form.contactRole.trim() || null,
    contactPhone: form.contactPhone.trim() || null,
    contactEmail: form.contactEmail.trim() || null,
    source: form.source,
    sourceDetail: form.sourceDetail.trim() || null,
    priority: form.priority || null,
    score: form.score.trim() ? Number(form.score) : null,
    nextAction: form.nextAction.trim() || null,
    nextActionOn: form.nextActionOn || null,
    notes: form.notes.trim() || null,
    assignedTo: form.assignedTo ? Number(form.assignedTo) : null,
    popId: form.popId ? Number(form.popId) : null,
    lostReason: form.lostReason.trim() || null,
  };
}

function validate(form: FormState) {
  if (!form.name.trim()) return "Building name is required";
  const units = form.estimatedUnits.trim();
  if (units && !/^\d+$/.test(units)) return "Estimated units must be a whole number";
  const score = form.score.trim();
  if (score && (!/^\d+$/.test(score) || Number(score) > 100)) {
    return "Score must be a whole number from 0 to 100";
  }
  return "";
}

function formatWhen(value: string) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function placeLine(form: FormState) {
  return [form.area.trim(), form.city.trim()].filter(Boolean).join(", ");
}

function contactLine(form: FormState) {
  return [form.contactName.trim(), form.contactRole.trim()].filter(Boolean).join(" · ");
}

function sourceLine(form: FormState) {
  const detail = form.sourceDetail.trim();
  return detail ? `${sourceLabel(form.source)} · ${detail}` : sourceLabel(form.source);
}

/** Quiet label-above-value cell — readable without icon clutter. */
function SummaryFact({ label, value }: { label: string; value: string }) {
  return (
    <Box minW={0}>
      <Text fontSize="xs" fontWeight="semibold" color="fg.muted" mb={0.5}>
        {label}
      </Text>
      <Text fontSize="sm" fontWeight="medium" lineClamp={2}>
        {value || "—"}
      </Text>
    </Box>
  );
}

function Section({
  title,
  children,
  tone = "default",
}: {
  title: string;
  children: ReactNode;
  tone?: "default" | "brand";
}) {
  return (
    <Box
      borderWidth="1px"
      borderColor={tone === "brand" ? "brand.100" : "border.muted"}
      borderRadius="md"
      bg={tone === "brand" ? "brand.50" : "bg.panel"}
      overflow="hidden"
    >
      <Box
        px={4}
        py={2.5}
        borderBottomWidth="1px"
        borderColor={tone === "brand" ? "brand.100" : "border.muted"}
        bg={tone === "brand" ? "brand.50" : "bg.muted"}
      >
        <Text fontSize="xs" fontWeight="semibold" color="fg.muted" letterSpacing="0.02em" textTransform="uppercase">
          {title}
        </Text>
      </Box>
      <Box px={4} py={3}>
        {children}
      </Box>
    </Box>
  );
}

function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <Box h="6px" borderRadius="full" bg="brand.100" overflow="hidden">
      <Box h="full" w={`${pct}%`} bg="brand.600" borderRadius="full" />
    </Box>
  );
}

type Props = {
  open: boolean;
  leadId: number | null;
  canEdit: boolean;
  canCreateBuilding: boolean;
  canViewBuildings: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
};

export function BuildingLeadDialog({
  open,
  leadId,
  canEdit,
  canCreateBuilding,
  canViewBuildings,
  onOpenChange,
  onSaved,
}: Props) {
  const creating = leadId == null;
  const [lead, setLead] = useState<BuildingLead | null>(null);
  const [events, setEvents] = useState<BuildingLeadEvent[]>([]);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const [moveTo, setMoveTo] = useState<BuildingLeadStage | null>(null);
  const [tab, setTab] = useState<DetailTab>("overview");
  const [assignees, setAssignees] = useState<ActionAssignee[]>([]);
  const [pops, setPops] = useState<Pop[]>([]);

  useEffect(() => {
    if (!open) return;
    setNote("");
    setMoveTo(null);
    setTab("overview");
    if (creating) {
      setLead(null);
      setEvents([]);
      setForm(EMPTY);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .getBuildingLead(leadId)
      .then((res) => {
        if (cancelled) return;
        setLead(res.lead);
        setEvents(res.events || []);
        setForm(toForm(res.lead));
      })
      .catch((err) => {
        if (cancelled) return;
        toaster.create({
          type: "error",
          title: err instanceof Error ? err.message : "Could not open this building",
        });
        onOpenChange(false);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, leadId, creating, onOpenChange]);

  useEffect(() => {
    if (!open || !canEdit) return;
    let cancelled = false;
    api
      .listBuildingPipelineAssignees()
      .then((res) => {
        if (!cancelled) setAssignees(res.users || []);
      })
      .catch(() => {
        if (!cancelled) setAssignees([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, canEdit]);

  useEffect(() => {
    if (!open || !canCreateBuilding) return;
    let cancelled = false;
    api
      .listPops()
      .then((res) => {
        if (!cancelled) setPops(res.pops || res.data || []);
      })
      .catch(() => {
        if (!cancelled) setPops([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, canCreateBuilding]);

  const assigneeOptions = useMemo(
    () => [
      { value: "", label: "Unassigned" },
      ...assignees.map((user) => ({
        value: String(user.id),
        label: user.name,
        description: user.jobTitle || user.email,
      })),
    ],
    [assignees]
  );
  const popOptions = useMemo(
    () => [
      { value: "", label: "Choose later" },
      ...pops.map((pop) => ({
        value: String(pop.id),
        label: pop.name,
        description: pop.ipSetup === "STATIC" ? "Static IP" : "PPPoE",
      })),
    ],
    [pops]
  );

  const roleOptions = useMemo(() => {
    const roles = [...CONTACT_ROLES];
    if (form.contactRole && !roles.includes(form.contactRole)) roles.unshift(form.contactRole);
    return roles;
  }, [form.contactRole]);

  const currentStage = lead?.stage ?? "new";
  const currentIndex = stageIndex(currentStage);
  const nextStage = lead && lead.stage !== "lost" ? nextOpenStage(lead.stage) : null;
  const pipelineStep =
    currentStage === "lost" ? OPEN_PIPELINE_STAGES.length : Math.max(currentIndex + 1, 1);

  function patch(partial: Partial<FormState>) {
    setForm((current) => ({ ...current, ...partial }));
  }

  async function persist(extra?: { stage?: BuildingLeadStage; silent?: boolean }) {
    const problem = validate(form);
    if (problem) {
      toaster.create({ type: "error", title: problem });
      return null;
    }
    const payload = toPayload(form);
    if (extra?.stage) payload.stage = extra.stage;
    setSaving(true);
    try {
      if (!lead) {
        const res = await api.createBuildingLead(payload);
        toaster.create({ type: "success", title: "Building added to the pipeline" });
        onSaved();
        onOpenChange(false);
        return res.lead;
      }
      const res = await api.updateBuildingLead(lead.id, payload);
      setLead(res.lead);
      setEvents(res.events || []);
      setForm(toForm(res.lead));
      onSaved();
      if (!extra?.silent) {
        toaster.create({
          type: "success",
          title: extra?.stage ? `Moved to ${stageMeta(res.lead.stage).label}` : "Building saved",
        });
      }
      return res.lead;
    } catch (err) {
      toaster.create({
        type: "error",
        title: err instanceof Error ? err.message : "Could not save this building",
      });
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function startMove(stage: BuildingLeadStage) {
    if (!lead || saving) return;
    if (stage === lead.stage) return;
    const saved = await persist({ silent: true });
    if (!saved) return;
    if (stageMoveIsDirect(saved, stage)) {
      await persist({ stage });
      return;
    }
    // Use the saved lead so the move dialog opens with up-to-date required fields.
    setLead(saved);
    setMoveTo(stage);
  }

  async function finishMove(moved: BuildingLead) {
    setMoveTo(null);
    setForm(toForm(moved));
    onSaved();
    try {
      const res = await api.getBuildingLead(moved.id);
      setLead(res.lead);
      setEvents(res.events || []);
      setForm(toForm(res.lead));
    } catch {
      setLead(moved);
    }
  }

  async function addNote() {
    if (!lead) return;
    const body = note.trim();
    if (!body) return;
    setNoting(true);
    try {
      const res = await api.addBuildingLeadNote(lead.id, body);
      setLead(res.lead);
      setEvents(res.events || []);
      setNote("");
      onSaved();
    } catch (err) {
      toaster.create({
        type: "error",
        title: err instanceof Error ? err.message : "Could not add the note",
      });
    } finally {
      setNoting(false);
    }
  }

  const readOnly = !canEdit && !creating;

  function renderFormFields() {
    return (
      <Stack gap={3}>
        <Field.Root required>
          <Field.Label>Building name</Field.Label>
          <Input
            value={form.name}
            disabled={readOnly}
            onChange={(event) => patch({ name: event.target.value })}
          />
        </Field.Root>
        <Flex gap={3} direction={{ base: "column", sm: "row" }}>
          <Field.Root flex="1">
            <Field.Label>Area</Field.Label>
            <Input
              value={form.area}
              disabled={readOnly}
              placeholder="Kilimani"
              onChange={(event) => patch({ area: event.target.value })}
            />
          </Field.Root>
          <Field.Root flex="1">
            <Field.Label>City</Field.Label>
            <Input
              value={form.city}
              disabled={readOnly}
              placeholder="Nairobi"
              onChange={(event) => patch({ city: event.target.value })}
            />
          </Field.Root>
        </Flex>
        <Field.Root>
          <Field.Label>Address</Field.Label>
          <Input
            value={form.address}
            disabled={readOnly}
            onChange={(event) => patch({ address: event.target.value })}
          />
        </Field.Root>
        <Flex gap={3} direction={{ base: "column", sm: "row" }}>
          <Field.Root flex="1">
            <Field.Label>Estimated units</Field.Label>
            <Input
              value={form.estimatedUnits}
              disabled={readOnly}
              inputMode="numeric"
              onChange={(event) => patch({ estimatedUnits: event.target.value })}
            />
          </Field.Root>
          <Field.Root flex="1">
            <Field.Label>Score</Field.Label>
            <Input
              value={form.score}
              disabled={readOnly}
              inputMode="numeric"
              placeholder="0–100"
              onChange={(event) => patch({ score: event.target.value })}
            />
          </Field.Root>
          <Field.Root flex="1">
            <Field.Label>Priority</Field.Label>
            <SelectField
              disabled={readOnly}
              fieldProps={{
                value: form.priority,
                onChange: (event) =>
                  patch({
                    priority: event.target.value as BuildingLeadPriority | "",
                  }),
              }}
            >
              <option value="">Not set</option>
              <option value="high">High</option>
              <option value="normal">Medium</option>
              <option value="low">Low</option>
            </SelectField>
          </Field.Root>
        </Flex>
        <Flex gap={3} direction={{ base: "column", sm: "row" }}>
          <Field.Root flex="1">
            <Field.Label>Contact name</Field.Label>
            <Input
              value={form.contactName}
              disabled={readOnly}
              onChange={(event) => patch({ contactName: event.target.value })}
            />
          </Field.Root>
          <Field.Root flex="1">
            <Field.Label>Role</Field.Label>
            <SelectField
              disabled={readOnly}
              fieldProps={{
                value: form.contactRole,
                onChange: (event) => patch({ contactRole: event.target.value }),
              }}
            >
              <option value="">Not set</option>
              {roleOptions.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </SelectField>
          </Field.Root>
        </Flex>
        <Flex gap={3} direction={{ base: "column", sm: "row" }}>
          <Field.Root flex="1">
            <Field.Label>Phone</Field.Label>
            <Input
              value={form.contactPhone}
              disabled={readOnly}
              inputMode="tel"
              onChange={(event) => patch({ contactPhone: event.target.value })}
            />
          </Field.Root>
          <Field.Root flex="1">
            <Field.Label>Email</Field.Label>
            <Input
              type="email"
              value={form.contactEmail}
              disabled={readOnly}
              onChange={(event) => patch({ contactEmail: event.target.value })}
            />
          </Field.Root>
        </Flex>
        <Flex gap={3} direction={{ base: "column", sm: "row" }}>
          <Field.Root flex="1">
            <Field.Label>How we found it</Field.Label>
            <SelectField
              disabled={readOnly}
              fieldProps={{
                value: form.source,
                onChange: (event) =>
                  patch({ source: event.target.value as BuildingLeadSource }),
              }}
            >
              {BUILDING_LEAD_SOURCES.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.label}
                </option>
              ))}
            </SelectField>
          </Field.Root>
          <Field.Root flex="1">
            <Field.Label>Source detail</Field.Label>
            <Input
              value={form.sourceDetail}
              disabled={readOnly}
              placeholder="Who referred it"
              onChange={(event) => patch({ sourceDetail: event.target.value })}
            />
          </Field.Root>
        </Flex>
        {canEdit || creating ? (
          <Field.Root>
            <Field.Label>Owner</Field.Label>
            <SearchableSelect
              value={form.assignedTo}
              onChange={(value) => patch({ assignedTo: value })}
              options={assigneeOptions}
              placeholder="Unassigned"
              searchPlaceholder="Search people…"
              emptyLabel="No people match"
            />
          </Field.Root>
        ) : lead?.assignedToName ? (
          <Text fontSize="sm">Owner: {lead.assignedToName}</Text>
        ) : null}
        {canCreateBuilding && (canEdit || creating) ? (
          <Field.Root>
            <Field.Label>Preferred POP</Field.Label>
            <SearchableSelect
              value={form.popId}
              onChange={(value) => patch({ popId: value })}
              options={popOptions}
              placeholder="Choose later"
              searchPlaceholder="Search POPs…"
              emptyLabel="No POPs match"
            />
          </Field.Root>
        ) : lead?.popName ? (
          <Text fontSize="sm">Preferred POP: {lead.popName}</Text>
        ) : null}
        <Field.Root>
          <Field.Label>Next step</Field.Label>
          <Input
            value={form.nextAction}
            disabled={readOnly}
            placeholder="Call the property manager"
            onChange={(event) => patch({ nextAction: event.target.value })}
          />
        </Field.Root>
        <Field.Root>
          <Field.Label>Next step date</Field.Label>
          <DateField
            value={form.nextActionOn}
            disabled={readOnly}
            onChange={(value) => patch({ nextActionOn: value })}
            onClear={() => patch({ nextActionOn: "" })}
          />
        </Field.Root>
        <Field.Root>
          <Field.Label>Notes</Field.Label>
          <Textarea
            value={form.notes}
            disabled={readOnly}
            rows={3}
            onChange={(event) => patch({ notes: event.target.value })}
          />
        </Field.Root>
        {lead?.stage === "lost" && lead.lostReason ? (
          <Text fontSize="sm" color="red.700">
            Lost: {lead.lostReason}
          </Text>
        ) : null}
      </Stack>
    );
  }

  function renderStageStepper() {
    if (!lead) return null;
    return (
      <Flex w="full" align="flex-start" gap={0}>
        {OPEN_PIPELINE_STAGES.map((stage, index) => {
          const done = currentStage !== "lost" && index < currentIndex;
          const current = lead.stage === stage.id;
          const pathToHere = currentStage !== "lost" && index <= currentIndex;
          const pathBeyond = currentStage !== "lost" && index < currentIndex;
          return (
            <Box
              key={stage.id}
              as="button"
              flex="1 1 0"
              minW={0}
              bg="transparent"
              border="none"
              p={0}
              cursor={canEdit && !current ? "pointer" : "default"}
              opacity={saving ? 0.6 : 1}
              pointerEvents={!canEdit || current || saving ? "none" : "auto"}
              aria-disabled={!canEdit || current || saving}
              title={stage.label}
              onClick={() => {
                if (!canEdit || current || saving) return;
                void startMove(stage.id);
              }}
            >
              <Flex align="center" w="full" mb={2}>
                <Box
                  flex="1"
                  h="2px"
                  bg={index === 0 ? "transparent" : pathToHere ? "brand.400" : "brand.100"}
                />
                <Flex
                  w="28px"
                  h="28px"
                  borderRadius="full"
                  align="center"
                  justify="center"
                  fontSize="xs"
                  fontWeight="bold"
                  borderWidth={current || done ? "0px" : "1px"}
                  borderColor="brand.200"
                  bg={done ? "brand.500" : current ? "brand.600" : "bg.panel"}
                  color={done || current ? "white" : "brand.700"}
                  flexShrink={0}
                  mx={0.5}
                >
                  {done ? <FiCheck size={13} /> : index + 1}
                </Flex>
                <Box
                  flex="1"
                  h="2px"
                  bg={
                    index === OPEN_PIPELINE_STAGES.length - 1
                      ? "transparent"
                      : pathBeyond
                        ? "brand.400"
                        : "brand.100"
                  }
                />
              </Flex>
              <Text
                fontSize="2xs"
                textAlign="center"
                fontWeight={current ? "semibold" : "medium"}
                color={current ? "brand.800" : "fg.muted"}
                lineHeight="1.3"
                px={1}
                whiteSpace="normal"
                wordBreak="break-word"
              >
                {stage.label}
              </Text>
            </Box>
          );
        })}
      </Flex>
    );
  }

  function renderDealProgress() {
    if (!lead) return null;
    const next = nextStage ? stageMeta(nextStage) : null;
    const nextAction = form.nextAction.trim();
    return (
      <Stack gap={4} h="full">
        <Stack gap={2}>
          <Flex justify="space-between" fontSize="xs" color="fg.muted">
            <Text>
              {pipelineStep} of {OPEN_PIPELINE_STAGES.length}
            </Text>
            <Text fontWeight="medium" color="brand.800">
              {stageMeta(lead.stage).label}
            </Text>
          </Flex>
          <ProgressBar value={pipelineStep} max={OPEN_PIPELINE_STAGES.length} />
        </Stack>

        {lead.stage === "lost" ? (
          <Box>
            <Text fontSize="sm" color="red.700" fontWeight="semibold">
              Lost
            </Text>
            {lead.lostReason ? (
              <Text fontSize="sm" color="fg.muted" mt={1}>
                {lead.lostReason}
              </Text>
            ) : null}
          </Box>
        ) : next ? (
          <Stack gap={3}>
            <Box>
              <Text fontSize="xs" color="fg.muted" fontWeight="semibold" mb={0.5}>
                Next stage
              </Text>
              <Text fontSize="sm" fontWeight="semibold" color="brand.800">
                {next.label}
              </Text>
              {nextAction ? (
                <Text fontSize="sm" color="fg.muted" mt={1}>
                  {nextAction}
                </Text>
              ) : null}
            </Box>
            {canEdit ? (
              <Button
                w="full"
                colorPalette="brand"
                loading={saving}
                onClick={() => void startMove(nextStage!)}
              >
                Move to {next.label}
              </Button>
            ) : null}
          </Stack>
        ) : null}

        {canEdit && lead.stage !== "lost" && lead.stage !== "active_client" ? (
          <Button
            variant="ghost"
            size="sm"
            color="fg.muted"
            justifyContent="flex-start"
            px={0}
            onClick={() => void startMove("lost")}
          >
            Mark as lost
          </Button>
        ) : null}
      </Stack>
    );
  }

  function renderLogActivity() {
    if (!lead || !canEdit) return null;
    return (
      <Stack gap={3}>
        <Textarea
          value={note}
          rows={3}
          placeholder="Add a note…"
          onChange={(event) => setNote(event.target.value)}
        />
        <Flex justify="flex-end">
          <Button
            size="sm"
            colorPalette="brand"
            variant="outline"
            disabled={!note.trim()}
            loading={noting}
            onClick={() => void addNote()}
          >
            Add note
          </Button>
        </Flex>
      </Stack>
    );
  }

  function renderActivityList(maxH?: string) {
    return (
      <Stack gap={2} maxH={maxH} overflowY={maxH ? "auto" : undefined}>
        {events.length ? (
          events.map((event) => (
            <Box key={event.id}>
              <Text fontSize="xs" color="fg.muted">
                {formatWhen(event.createdAt)}
                {event.actorName ? ` · ${event.actorName}` : ""}
              </Text>
              <Text fontSize="sm">{event.body}</Text>
            </Box>
          ))
        ) : (
          <Text fontSize="sm" color="fg.muted">
            No activity yet.
          </Text>
        )}
      </Stack>
    );
  }

  function renderOverview() {
    if (!lead) return null;
    return (
      <Stack gap={4}>
        <Section title="Building details">
          <Grid templateColumns={{ base: "1fr", sm: "1fr 1fr", lg: "repeat(3, 1fr)" }} gap={4}>
            <SummaryFact label="Location" value={placeLine(form)} />
            <SummaryFact
              label="Estimated units"
              value={
                form.estimatedUnits.trim()
                  ? `${form.estimatedUnits.trim()} unit${form.estimatedUnits.trim() === "1" ? "" : "s"}`
                  : ""
              }
            />
            <SummaryFact label="Primary contact" value={contactLine(form)} />
            <SummaryFact label="Priority" value={priorityLabel(form.priority || null)} />
            <SummaryFact
              label="Score"
              value={form.score.trim() ? `${form.score.trim()} / 100` : ""}
            />
            <SummaryFact label="Lead source" value={sourceLine(form)} />
          </Grid>
        </Section>

        <Section title="Pipeline">
          {renderStageStepper()}
        </Section>

        <Grid templateColumns={{ base: "1fr", lg: "260px 1fr" }} gap={4} alignItems="stretch">
          <Section title="Next action" tone="brand">
            {renderDealProgress()}
          </Section>
          <Stack gap={4}>
            {canEdit ? <Section title="Add note">{renderLogActivity()}</Section> : null}
            {lead.buildingName ? (
              <Section title="Linked building">
                <Flex align="center" justify="space-between" gap={3} wrap="wrap">
                  <Text fontSize="sm" fontWeight="medium">
                    {lead.buildingName}
                  </Text>
                  {canEdit && lead.stage !== "active_client" ? (
                    <Button
                      size="sm"
                      colorPalette="brand"
                      loading={saving}
                      onClick={() => void startMove("active_client")}
                    >
                      Mark active client
                    </Button>
                  ) : null}
                </Flex>
              </Section>
            ) : canEdit && (lead.stage === "won" || lead.stage === "installing") ? (
              <Section title="Go live">
                <Button
                  size="sm"
                  colorPalette="brand"
                  loading={saving}
                  onClick={() => void startMove("active_client")}
                >
                  Create building & mark active
                </Button>
              </Section>
            ) : null}
          </Stack>
        </Grid>
      </Stack>
    );
  }

  const ownerLabel =
    lead?.assignedToName ||
    assigneeOptions.find((option) => option.value === form.assignedTo)?.label ||
    "Unassigned";

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={(details) => onOpenChange(details.open)}
        maxW={creating ? "lg" : "5xl"}
        draftScope={creating ? "new-building-lead" : `building-lead:${leadId}`}
      >
        <Dialog.Header borderBottomWidth="1px" borderColor="border.muted" px={5} py={4} pr={12}>
          <Box minW={0}>
            <Dialog.Title fontSize="lg">
              {creating ? "Add building" : lead?.name || form.name || "Building"}
            </Dialog.Title>
            {!creating && lead ? (
              <Dialog.Description fontSize="sm" color="fg.muted" mt={1}>
                {stageMeta(lead.stage).label} · {ownerLabel}
              </Dialog.Description>
            ) : null}
          </Box>
        </Dialog.Header>
        <Dialog.Body px={0} py={0}>
          {loading ? (
            <Box px={5} py={4}>
              <Text fontSize="sm" color="fg.muted">
                Loading building…
              </Text>
            </Box>
          ) : creating ? (
            <Box px={5} py={4}>
              {renderFormFields()}
            </Box>
          ) : lead ? (
            <Stack gap={0}>
              <Box px={{ base: 0, md: 2 }}>
                <TabStrip
                  tabs={[...DETAIL_TABS]}
                  active={tab}
                  onChange={(id) => setTab(id as DetailTab)}
                  fitContent
                />
              </Box>
              <Box px={5} py={4}>
                {tab === "overview" ? renderOverview() : null}
                {tab === "details" ? renderFormFields() : null}
                {tab === "activity" ? (
                  <Stack gap={4}>
                    {canEdit ? <Section title="Add note">{renderLogActivity()}</Section> : null}
                    <Section title="History">{renderActivityList("360px")}</Section>
                  </Stack>
                ) : null}
              </Box>
            </Stack>
          ) : null}
        </Dialog.Body>
        <Dialog.Footer px={5} py={4} borderTopWidth="1px" borderColor="border.muted" gap={2}>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {canEdit || creating ? "Cancel" : "Close"}
          </Button>
          {canEdit || creating ? (
            <Button
              colorPalette="brand"
              loading={saving}
              disabled={loading}
              onClick={() => void persist()}
            >
              {creating ? "Add building" : "Save"}
            </Button>
          ) : null}
        </Dialog.Footer>
      </AppDialog>
      <StageMoveDialog
        lead={open && moveTo ? lead : null}
        toStage={moveTo}
        canCreateBuilding={canCreateBuilding}
        canViewBuildings={canViewBuildings}
        onClose={() => setMoveTo(null)}
        onMoved={(moved) => void finishMove(moved)}
      />
    </>
  );
}
