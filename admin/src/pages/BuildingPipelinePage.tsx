import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, Button, Flex, Text } from "@chakra-ui/react";
import { FiArrowLeft, FiChevronRight, FiPlus } from "react-icons/fi";
import { Link as RouterLink } from "react-router-dom";
import { api, type BuildingLead, type BuildingLeadStage } from "../lib/api";
import { useAuth } from "../lib/authContext";
import { hasPermission } from "../lib/rbac";
import { DeferredSearchInput } from "../components/ui/DeferredSearchInput";
import {
  BUILDING_LEAD_STAGES,
  DEFAULT_VISIBLE_STAGES,
  PIPELINE_COLUMN,
  PIPELINE_NAVY,
  PIPELINE_SCORE,
  ageAgo,
  cardPlace,
  priorityColor,
  priorityLabel,
  stageMeta,
} from "../lib/buildingPipeline";
import { BuildingLeadDialog } from "../components/buildingPipeline/BuildingLeadDialog";
import {
  StageMoveDialog,
  stageMoveIsDirect,
} from "../components/buildingPipeline/StageMoveDialog";
import { toaster } from "../components/ui/toaster";
import { SelectField } from "../components/ui/SelectField";
import { ListPageStack, PageErrorBanner, PageHeader } from "../components/ui/pageLayout";
import { SettingsPanelSkeleton } from "../components/PageSkeletons";
import { ModuleReportsButton } from "../components/module/ModuleReportsButton";

export function BuildingPipelinePage() {
  const { user } = useAuth();
  const canCreate = hasPermission(user, "buildings.pipeline_create");
  const canEdit = hasPermission(user, "buildings.pipeline_edit");
  const canCreateBuilding = hasPermission(user, "buildings.create");
  const canViewBuildings = hasPermission(user, "buildings.view");

  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"everyone" | "mine">("everyone");
  const [visible, setVisible] = useState<Set<BuildingLeadStage>>(
    () => new Set(DEFAULT_VISIBLE_STAGES)
  );
  const [focused, setFocused] = useState<BuildingLeadStage>("proposal_sent");
  const [leads, setLeads] = useState<BuildingLead[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [activeId, setActiveId] = useState<number | null>(null);
  const columnRefs = useRef<Partial<Record<BuildingLeadStage, HTMLDivElement | null>>>({});
  const [dragId, setDragId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<BuildingLeadStage | null>(null);
  const [pendingMove, setPendingMove] = useState<{
    lead: BuildingLead;
    to: BuildingLeadStage;
  } | null>(null);

  const showLost = visible.has("lost");

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await api.listBuildingPipeline({
        search: query || undefined,
        includeLost: showLost ? "1" : undefined,
        assignedTo: scope === "mine" && user?.id ? String(user.id) : undefined,
      });
      setLeads(res.leads || []);
      setTruncated(Boolean(res.truncated));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the pipeline");
    }
  }, [query, showLost, scope, user?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const tally = Object.fromEntries(BUILDING_LEAD_STAGES.map((stage) => [stage.id, 0])) as Record<
      BuildingLeadStage,
      number
    >;
    for (const lead of leads || []) tally[lead.stage] += 1;
    return tally;
  }, [leads]);

  const columns = useMemo(
    () =>
      BUILDING_LEAD_STAGES.filter((stage) => visible.has(stage.id)).map((stage) => ({
        ...stage,
        leads: (leads || []).filter((lead) => lead.stage === stage.id),
      })),
    [leads, visible]
  );

  function focusStage(id: BuildingLeadStage) {
    setFocused(id);
    requestAnimationFrame(() => {
      columnRefs.current[id]?.scrollIntoView({
        behavior: "smooth",
        inline: "nearest",
        block: "nearest",
      });
    });
  }

  function toggleStage(id: BuildingLeadStage) {
    setVisible((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        if (next.size === 1) return current;
        next.delete(id);
        return next;
      }
      next.add(id);
      return next;
    });
    focusStage(id);
  }

  function openCreate() {
    setActiveId(null);
    setDialogOpen(true);
  }

  function openLead(id: number, stage: BuildingLeadStage) {
    setFocused(stage);
    setActiveId(id);
    setDialogOpen(true);
  }

  function dropProps(stage: BuildingLeadStage) {
    if (!canEdit) return {};
    return {
      onDragOver: (event: DragEvent) => {
        if (dragId == null) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (dropTarget !== stage) setDropTarget(stage);
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropTarget((current) => (current === stage ? null : current));
        }
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        const id = dragId ?? Number(event.dataTransfer.getData("text/plain"));
        setDragId(null);
        setDropTarget(null);
        void requestMove(id, stage);
      },
    };
  }

  async function requestMove(id: number, to: BuildingLeadStage) {
    const lead = leads?.find((item) => item.id === id);
    if (!lead || lead.stage === to) return;
    if (!stageMoveIsDirect(lead, to)) {
      setPendingMove({ lead, to });
      return;
    }
    setLeads((current) =>
      current ? current.map((item) => (item.id === id ? { ...item, stage: to } : item)) : current
    );
    try {
      await api.updateBuildingLead(id, { stage: to });
      toaster.create({ type: "success", title: `Moved to ${stageMeta(to).label}` });
    } catch (err) {
      toaster.create({
        type: "error",
        title: err instanceof Error ? err.message : "Could not move this building",
      });
    }
    void load();
  }

  function finishMove(moved: BuildingLead) {
    setPendingMove(null);
    setLeads((current) =>
      current ? current.map((item) => (item.id === moved.id ? moved : item)) : current
    );
    if (!visible.has(moved.stage)) {
      setVisible((current) => new Set(current).add(moved.stage));
    }
    focusStage(moved.stage);
    void load();
  }

  return (
    <ListPageStack>
      {canViewBuildings ? (
        <Box display={{ base: "none", md: "block" }} mb={-2}>
          <RouterLink to="/buildings">
            <Flex
              as="span"
              display="inline-flex"
              align="center"
              gap={1.5}
              fontSize="sm"
              color="fg.muted"
              _hover={{ color: "fg" }}
            >
              <FiArrowLeft />
              Buildings
            </Flex>
          </RouterLink>
        </Box>
      ) : null}
      <PageHeader
        title="Building pipeline"
        actions={
          <Flex
            gap={2}
            align="center"
            wrap={{ base: "wrap", md: "nowrap" }}
            w={{ base: "full", md: "auto" }}
          >
            <Box flex={{ base: "1 1 100%", sm: "1 1 auto" }} w={{ md: "240px" }}>
              <DeferredSearchInput
                size="sm"
                placeholder="Search buildings"
                value={query}
                onChange={setQuery}
                aria-label="Search buildings"
                borderRadius="md"
                bg="bg.panel"
              />
            </Box>
            <Box flex={{ base: "1 1 auto", md: "0 0 auto" }} w={{ md: "190px" }}>
              <SelectField
                size="sm"
                fieldProps={{
                  value: scope,
                  "aria-label": "Whose buildings to show",
                  onChange: (event) => setScope(event.target.value as "everyone" | "mine"),
                }}
              >
                <option value="everyone">Everyone I can see</option>
                <option value="mine">Assigned to me</option>
              </SelectField>
            </Box>
            <ModuleReportsButton moduleKey="buildings" />
            {canCreate ? (
              <Button size="sm" colorPalette="brand" flexShrink={0} onClick={openCreate}>
                <FiPlus />
                Add building
              </Button>
            ) : null}
          </Flex>
        }
      />

      {error ? <PageErrorBanner>{error}</PageErrorBanner> : null}
      {truncated ? (
        <PageErrorBanner>Showing the first 500 buildings. Narrow the search.</PageErrorBanner>
      ) : null}

      <Flex gap={2} overflowX="auto" pb={1} css={{ "&::-webkit-scrollbar": { display: "none" } }}>
        {BUILDING_LEAD_STAGES.map((stage) => {
          const on = visible.has(stage.id);
          const target = dropTarget === stage.id;
          return (
            <Box
              key={stage.id}
              as="button"
              flexShrink={0}
              borderRadius="full"
              px={3}
              py={1.5}
              bg={on ? PIPELINE_NAVY : "bg.panel"}
              color={on ? "white" : PIPELINE_NAVY}
              borderWidth="1px"
              borderColor={target ? PIPELINE_SCORE : on ? PIPELINE_NAVY : "border.muted"}
              outline={target ? `2px solid ${PIPELINE_SCORE}` : undefined}
              outlineOffset="1px"
              {...dropProps(stage.id)}
              fontSize="sm"
              fontWeight="medium"
              lineHeight="1.2"
              onClick={() => toggleStage(stage.id)}
              aria-pressed={on}
            >
              {stage.label}
              <Text as="span" ml={2} color={on ? "whiteAlpha.800" : "fg.muted"} fontWeight="semibold">
                {counts[stage.id] || 0}
              </Text>
            </Box>
          );
        })}
      </Flex>

      {leads == null && !error ? (
        <SettingsPanelSkeleton />
      ) : (
        <Flex
          gap={3}
          overflowX="auto"
          overflowY="hidden"
          pb={2}
          flex={{ lg: 1 }}
          minH={{ base: "auto", lg: 0 }}
          align="stretch"
        >
          {columns.map((column) => {
            const active = focused === column.id;
            const target = dropTarget === column.id;
            return (
              <Flex
                key={column.id}
                ref={(node) => {
                  columnRefs.current[column.id] = node;
                }}
                direction="column"
                flex="0 0 280px"
                maxH={{ base: "70vh", lg: "100%" }}
                minH={{ base: "280px", lg: 0 }}
                bg={target ? "#fdf3e4" : PIPELINE_COLUMN}
                borderRadius="xl"
                borderTopWidth={active || target ? "3px" : "0px"}
                borderTopColor={PIPELINE_SCORE}
                outline={target ? `2px dashed ${PIPELINE_SCORE}` : undefined}
                outlineOffset="-2px"
                transition="background-color 0.12s ease"
                px={2.5}
                pt={3}
                pb={2}
                overflow="hidden"
                {...dropProps(column.id)}
              >
                <Flex align="center" justify="space-between" px={1.5} pb={2}>
                  <Text fontSize="sm" fontWeight="semibold" color={PIPELINE_NAVY}>
                    {column.label}
                  </Text>
                  <Text fontSize="sm" color="fg.muted">
                    {column.leads.length}
                  </Text>
                </Flex>
                <Flex direction="column" gap={2} overflowY="auto" flex="1" minH={0} px={0.5}>
                  {column.leads.map((lead) => {
                    const place = cardPlace(lead);
                    const age = ageAgo(lead.createdAt);
                    return (
                      <Box
                        key={lead.id}
                        role="button"
                        tabIndex={0}
                        draggable={canEdit}
                        onDragStart={(event: DragEvent) => {
                          event.dataTransfer.setData("text/plain", String(lead.id));
                          event.dataTransfer.effectAllowed = "move";
                          setDragId(lead.id);
                        }}
                        onDragEnd={() => {
                          setDragId(null);
                          setDropTarget(null);
                        }}
                        textAlign="left"
                        w="full"
                        flexShrink={0}
                        position="relative"
                        bg="bg.panel"
                        borderWidth="1px"
                        borderColor="#e7e9ef"
                        borderRadius="lg"
                        px={3}
                        py={2.5}
                        boxShadow="0 1px 2px rgba(15, 23, 42, 0.04)"
                        cursor={canEdit ? "grab" : "pointer"}
                        opacity={dragId === lead.id ? 0.45 : 1}
                        css={{
                          "& .pipeline-chevron": { opacity: 0 },
                          "&:hover .pipeline-chevron": { opacity: 1 },
                        }}
                        _hover={{ borderColor: "#d7dbe3" }}
                        _active={{ cursor: canEdit ? "grabbing" : "pointer" }}
                        onClick={() => openLead(lead.id, lead.stage)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            openLead(lead.id, lead.stage);
                          }
                        }}
                      >
                        <Text
                          fontSize="sm"
                          fontWeight="semibold"
                          color={PIPELINE_NAVY}
                          lineClamp={2}
                          pr={active ? 7 : 0}
                          lineHeight="1.35"
                        >
                          {lead.name}
                        </Text>
                        {place ? (
                          <Text fontSize="xs" color="fg.muted" mt={1}>
                            {place}
                          </Text>
                        ) : null}
                        <Flex align="center" gap={2} mt={2}>
                          <Text
                            fontSize="xs"
                            fontWeight="semibold"
                            color={priorityColor(lead.priority)}
                          >
                            {priorityLabel(lead.priority)}
                          </Text>
                          {age ? (
                            <Text fontSize="xs" color="fg.muted">
                              {age}
                            </Text>
                          ) : null}
                          <Box flex="1" />
                          {lead.score != null ? (
                            <Text fontSize="sm" fontWeight="bold" color={PIPELINE_SCORE}>
                              {lead.score}
                            </Text>
                          ) : null}
                        </Flex>
                        <Flex
                          className="pipeline-chevron"
                          position="absolute"
                          right={2}
                          top="50%"
                          transform="translateY(-50%)"
                          w="22px"
                          h="22px"
                          borderRadius="full"
                          borderWidth="1px"
                          borderColor="border.muted"
                          bg="bg.panel"
                          align="center"
                          justify="center"
                          color="fg.muted"
                          aria-hidden
                        >
                          <FiChevronRight size={14} />
                        </Flex>
                      </Box>
                    );
                  })}
                </Flex>
              </Flex>
            );
          })}
        </Flex>
      )}

      <BuildingLeadDialog
        open={dialogOpen}
        leadId={activeId}
        canEdit={canEdit || (activeId == null && canCreate)}
        canCreateBuilding={canCreateBuilding}
        canViewBuildings={canViewBuildings}
        onOpenChange={setDialogOpen}
        onSaved={() => void load()}
      />
      <StageMoveDialog
        lead={pendingMove?.lead ?? null}
        toStage={pendingMove?.to ?? null}
        canCreateBuilding={canCreateBuilding}
        canViewBuildings={canViewBuildings}
        onClose={() => setPendingMove(null)}
        onMoved={finishMove}
      />
    </ListPageStack>
  );
}
