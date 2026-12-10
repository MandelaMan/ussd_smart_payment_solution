import { useEffect, useMemo, useState } from "react";
import { Box, Button, Dialog, Field, Flex, Grid, Input, Stack, Text, Textarea } from "@chakra-ui/react";
import { FiArrowRight } from "react-icons/fi";
import {
  api,
  type Building,
  type BuildingLead,
  type BuildingLeadInput,
  type BuildingLeadPriority,
  type BuildingLeadStage,
  type Pop,
} from "../../lib/api";
import {
  STAGE_FIELD_LABELS,
  STAGE_INTRODUCED_FIELDS,
  missingForStage,
  requirementsThroughStage,
  stageMeta,
  stageNeedsBuilding,
  todayIso,
  type StageField,
} from "../../lib/buildingPipeline";
import { toaster } from "../ui/toaster";
import { AppDialog, NESTED_APP_DIALOG_Z_INDEX } from "../ui/AppDialog";
import { DateField } from "../ui/DateField";
import { SearchableSelect } from "../ui/SearchableSelect";
import { SelectField } from "../ui/SelectField";

type Values = Record<StageField, string>;

function initialValues(lead: BuildingLead): Values {
  return {
    contactName: lead.contactName || "",
    contactPhone: lead.contactPhone || "",
    estimatedUnits: lead.estimatedUnits != null ? String(lead.estimatedUnits) : "",
    priority: lead.priority || "",
    score: lead.score != null ? String(lead.score) : "",
    address: lead.address || "",
    nextAction: lead.nextAction || "",
    nextActionOn: lead.nextActionOn || "",
    lostReason: lead.lostReason || "",
  };
}

function fieldProblem(field: StageField, raw: string) {
  const value = raw.trim();
  if (!value) return `${STAGE_FIELD_LABELS[field].replace(/\?$/, "")} is required`;
  if (field === "estimatedUnits" && (!/^\d+$/.test(value) || Number(value) < 1)) {
    return "Estimated units must be a whole number";
  }
  if (field === "score" && (!/^\d+$/.test(value) || Number(value) > 100)) {
    return "Score must be a whole number from 0 to 100";
  }
  if (field === "nextActionOn" && value < todayIso()) {
    return "Next step date cannot be in the past";
  }
  return "";
}

function toPayload(fields: StageField[], values: Values): BuildingLeadInput {
  const out: BuildingLeadInput = {};
  for (const field of fields) {
    const value = values[field].trim();
    if (field === "estimatedUnits" || field === "score") out[field] = Number(value);
    else if (field === "priority") out.priority = value as BuildingLeadPriority;
    else out[field] = value;
  }
  return out;
}

/** True when moving needs no input from the user. */
export function stageMoveIsDirect(lead: BuildingLead, to: BuildingLeadStage) {
  if (stageNeedsBuilding(to) && !lead.buildingId) return false;
  return missingForStage(to, lead).length === 0;
}

/** Fields to collect: gaps from earlier stages + fields this stage introduces. */
function fieldsForMove(lead: BuildingLead, to: BuildingLeadStage): StageField[] {
  const missing = missingForStage(to, lead);
  const introduced = STAGE_INTRODUCED_FIELDS[to];
  const seen = new Set<StageField>();
  const out: StageField[] = [];
  for (const field of [...missing, ...introduced]) {
    if (seen.has(field)) continue;
    seen.add(field);
    out.push(field);
  }
  // If everything is filled but we still opened the dialog (e.g. building link),
  // fall back to the full cumulative list so the user can confirm.
  return out.length ? out : requirementsThroughStage(to);
}

type Props = {
  lead: BuildingLead | null;
  toStage: BuildingLeadStage | null;
  canCreateBuilding: boolean;
  canViewBuildings: boolean;
  onClose: () => void;
  onMoved: (lead: BuildingLead) => void;
};

export function StageMoveDialog({
  lead,
  toStage,
  canCreateBuilding,
  canViewBuildings,
  onClose,
  onMoved,
}: Props) {
  const open = Boolean(lead && toStage);
  const fields = lead && toStage ? fieldsForMove(lead, toStage) : [];
  const needsBuilding = Boolean(toStage && stageNeedsBuilding(toStage) && !lead?.buildingId);
  const priorGaps =
    lead && toStage
      ? missingForStage(toStage, lead).filter((field) => !STAGE_INTRODUCED_FIELDS[toStage].includes(field))
      : [];

  const [values, setValues] = useState<Values>(() => initialValues({} as BuildingLead));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<"create" | "link">(canCreateBuilding ? "create" : "link");
  const [popId, setPopId] = useState("");
  const [buildingCode, setBuildingCode] = useState("");
  const [linkBuildingId, setLinkBuildingId] = useState("");
  const [pops, setPops] = useState<Pop[]>([]);
  const [buildings, setBuildings] = useState<Building[]>([]);

  useEffect(() => {
    if (!open || !lead) return;
    setValues(initialValues(lead));
    setNote("");
    setMode(canCreateBuilding ? "create" : "link");
    setPopId(lead.popId != null ? String(lead.popId) : "");
    setBuildingCode("");
    setLinkBuildingId("");
  }, [open, lead, canCreateBuilding]);

  useEffect(() => {
    if (!open || !needsBuilding || !canCreateBuilding) return;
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
  }, [open, needsBuilding, canCreateBuilding]);

  useEffect(() => {
    if (!open || !needsBuilding || !canViewBuildings) return;
    let cancelled = false;
    const load = async () => {
      const all: Building[] = [];
      for (let page = 1; page <= 20; page += 1) {
        const res = await api.listBuildings({
          limit: "100",
          page: String(page),
          sortBy: "name",
          sortDir: "asc",
        });
        const batch = res.buildings || res.data || [];
        all.push(...batch);
        if (batch.length < 100) break;
      }
      return all;
    };
    load()
      .then((rows) => {
        if (!cancelled) setBuildings(rows);
      })
      .catch(() => {
        if (!cancelled) setBuildings([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, needsBuilding, canViewBuildings]);

  const popOptions = useMemo(
    () =>
      pops.map((pop) => ({
        value: String(pop.id),
        label: pop.name,
        description: pop.ipSetup === "STATIC" ? "Static IP" : "PPPoE",
      })),
    [pops]
  );
  const buildingOptions = useMemo(
    () =>
      buildings.map((building) => ({
        value: String(building.id),
        label: building.name,
        description: building.popName || undefined,
      })),
    [buildings]
  );

  if (!lead || !toStage) return null;
  const from = stageMeta(lead.stage);
  const to = stageMeta(toStage);
  const missingCount = fields.filter((field) => fieldProblem(field, values[field])).length;
  const cannotOnboard = needsBuilding && !canCreateBuilding && !canViewBuildings;

  function set(field: StageField, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  async function submit() {
    if (!lead || !toStage) return;
    for (const field of fields) {
      const problem = fieldProblem(field, values[field]);
      if (problem) {
        toaster.create({ type: "error", title: problem });
        return;
      }
    }
    if (needsBuilding) {
      if (mode === "create" && !popId) {
        toaster.create({ type: "error", title: "Choose a POP for the new building" });
        return;
      }
      if (mode === "link" && !linkBuildingId) {
        toaster.create({ type: "error", title: "Choose the building to link" });
        return;
      }
    }

    setSaving(true);
    try {
      let moved: BuildingLead;
      if (needsBuilding) {
        // Create/link the building and convert to Active Client in one step.
        const res = await api.onboardBuildingLead(lead.id, {
          popId: mode === "create" ? Number(popId) : undefined,
          buildingCode: mode === "create" ? buildingCode.trim() || null : null,
          linkBuildingId: mode === "link" ? Number(linkBuildingId) : undefined,
          markLive: true,
        });
        moved = res.lead;
      } else {
        const res = await api.updateBuildingLead(lead.id, {
          ...toPayload(fields, values),
          stage: toStage,
        });
        moved = res.lead;
      }
      const body = note.trim();
      if (body) {
        const res = await api.addBuildingLeadNote(lead.id, body);
        moved = res.lead;
      }
      toaster.create({
        type: "success",
        title: needsBuilding
          ? `Building ${mode === "link" ? "linked" : "created"} · Active Client`
          : `Moved to ${stageMeta(moved.stage).label}`,
      });
      onMoved(moved);
    } catch (err) {
      toaster.create({
        type: "error",
        title: err instanceof Error ? err.message : "Could not move this building",
      });
    } finally {
      setSaving(false);
    }
  }

  function renderField(field: StageField) {
    const label = STAGE_FIELD_LABELS[field];
    const wide = field === "address" || field === "nextAction" || field === "lostReason";
    let control;
    if (field === "priority") {
      control = (
        <SelectField
          fieldProps={{
            value: values.priority,
            onChange: (event) => set("priority", event.target.value),
          }}
        >
          <option value="">Choose priority</option>
          <option value="high">High</option>
          <option value="normal">Medium</option>
          <option value="low">Low</option>
        </SelectField>
      );
    } else if (field === "nextActionOn") {
      control = (
        <DateField
          value={values.nextActionOn}
          onChange={(value) => set("nextActionOn", value)}
          onClear={() => set("nextActionOn", "")}
        />
      );
    } else if (field === "lostReason") {
      control = (
        <Textarea
          rows={2}
          value={values.lostReason}
          placeholder="For example: signed with another provider"
          onChange={(event) => set("lostReason", event.target.value)}
        />
      );
    } else {
      const numeric = field === "estimatedUnits" || field === "score";
      control = (
        <Input
          value={values[field]}
          inputMode={numeric ? "numeric" : field === "contactPhone" ? "tel" : undefined}
          placeholder={field === "nextAction" ? "For example: site survey with caretaker" : undefined}
          onChange={(event) => set(field, event.target.value)}
        />
      );
    }
    return (
      <Field.Root key={field} required gridColumn={wide ? "1 / -1" : undefined}>
        <Field.Label>{label}</Field.Label>
        {control}
      </Field.Root>
    );
  }

  return (
    <AppDialog
      open={open}
      onOpenChange={(details) => {
        if (!details.open && !saving) onClose();
      }}
      maxW="md"
      zIndex={NESTED_APP_DIALOG_Z_INDEX}
    >
      <Dialog.Header borderBottomWidth="1px" borderColor="border.muted" px={5} py={4} pr={12}>
        <Box minW={0}>
          <Dialog.Title fontSize="lg">Move to {to.label}</Dialog.Title>
          <Dialog.Description fontSize="sm" color="fg.muted" mt={1}>
            <Flex as="span" align="center" gap={1.5} wrap="wrap">
              <Text as="span" fontWeight="medium" color="fg">
                {lead.name}
              </Text>
              <Text as="span">·</Text>
              <Text as="span">{from.label}</Text>
              <FiArrowRight />
              <Text as="span">{to.label}</Text>
            </Flex>
          </Dialog.Description>
        </Box>
      </Dialog.Header>
      <Dialog.Body px={5} py={4}>
        <Stack gap={4}>
          {priorGaps.length || missingCount || needsBuilding ? (
            <Text fontSize="sm" color="fg.muted">
              {priorGaps.length
                ? `Complete earlier stage details first (${priorGaps
                    .map((field) => STAGE_FIELD_LABELS[field])
                    .join(", ")}).`
                : missingCount
                  ? `Fill in ${missingCount === 1 ? "the missing detail" : `the ${missingCount} missing details`} to continue.`
                  : "Create or link the building to go live."}
            </Text>
          ) : null}

          {fields.length ? (
            <Grid templateColumns={{ base: "1fr", sm: "1fr 1fr" }} gap={3}>
              {fields.map(renderField)}
            </Grid>
          ) : null}

          {needsBuilding ? (
            <Stack gap={3}>
              {canCreateBuilding && canViewBuildings ? (
                <Flex gap={2}>
                  <Button
                    size="xs"
                    variant={mode === "create" ? "solid" : "outline"}
                    onClick={() => setMode("create")}
                  >
                    New building
                  </Button>
                  <Button
                    size="xs"
                    variant={mode === "link" ? "solid" : "outline"}
                    onClick={() => setMode("link")}
                  >
                    Link existing
                  </Button>
                </Flex>
              ) : null}
              {mode === "create" && canCreateBuilding ? (
                <Grid templateColumns={{ base: "1fr", sm: "2fr 1fr" }} gap={3}>
                  <Field.Root required>
                    <Field.Label>POP</Field.Label>
                    <SearchableSelect
                      value={popId}
                      onChange={setPopId}
                      options={popOptions}
                      placeholder="Select POP"
                      searchPlaceholder="Search POPs…"
                      emptyLabel="No POPs match"
                    />
                  </Field.Root>
                  <Field.Root>
                    <Field.Label>Building code</Field.Label>
                    <Input
                      value={buildingCode}
                      maxLength={10}
                      placeholder="Optional"
                      onChange={(event) => setBuildingCode(event.target.value.toUpperCase())}
                    />
                  </Field.Root>
                </Grid>
              ) : null}
              {mode === "link" && canViewBuildings ? (
                <Field.Root required>
                  <Field.Label>Building</Field.Label>
                  <SearchableSelect
                    value={linkBuildingId}
                    onChange={setLinkBuildingId}
                    options={buildingOptions}
                    placeholder="Select building"
                    searchPlaceholder="Search buildings…"
                    emptyLabel="No buildings match"
                  />
                </Field.Root>
              ) : null}
              {cannotOnboard ? (
                <Text fontSize="sm" color="red.700">
                  Creating or linking the building record needs buildings permission.
                </Text>
              ) : null}
            </Stack>
          ) : null}

          <Field.Root>
            <Field.Label>Note</Field.Label>
            <Textarea
              rows={2}
              value={note}
              placeholder="Optional. Added to the activity log."
              onChange={(event) => setNote(event.target.value)}
            />
          </Field.Root>
        </Stack>
      </Dialog.Body>
      <Dialog.Footer px={5} py={4} borderTopWidth="1px" borderColor="border.muted" gap={2}>
        <Button variant="outline" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          colorPalette={toStage === "lost" ? "red" : "brand"}
          loading={saving}
          disabled={cannotOnboard}
          onClick={() => void submit()}
        >
          Move to {to.label}
        </Button>
      </Dialog.Footer>
    </AppDialog>
  );
}
