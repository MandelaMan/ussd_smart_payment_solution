import { useEffect, useState } from "react";
import { FiChevronDown, FiChevronRight } from "react-icons/fi";
import { Badge, Box, Button, Checkbox, Field, Flex, Input, Stack, Text } from "@chakra-ui/react";
import { api, type JobBoardEntry, type JobRunDetail, type OverdueTispJobSettings } from "../../lib/api";
import { OverdueJobResults } from "./OverdueJobResults";
import { useAuth } from "../../lib/authContext";
import { canEditJobs } from "../../lib/rbac";
import { toaster } from "../ui/toaster";
import { PageErrorBanner } from "../ui/pageLayout";

function formatWhen(value: string | null | undefined) {
  if (!value) return "Not yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not yet";
  return date.toLocaleString("en-KE", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(ms: number | null | undefined) {
  if (ms == null) return null;
  if (ms < 1000) return `${ms}ms`;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

function statusColor(status: string | undefined) {
  if (status === "completed" || status === "sent" || status === "checked") return "green";
  if (status === "failed") return "red";
  if (status === "running" || status === "queued" || status === "retrying") return "blue";
  return "gray";
}

function todayBadge(job: JobBoardEntry) {
  if (job.enabled === false) return { color: "gray" as const, label: "Off" };
  if (!job.onceDaily || !job.todayState) return null;
  if (job.todayState === "done") return { color: "green" as const, label: "Ran today" };
  if (job.todayState === "running") return { color: "blue" as const, label: "Running today" };
  if (job.todayState === "failed") return { color: "red" as const, label: "Failed today" };
  return { color: "orange" as const, label: "Not run today" };
}

function RunLines({ run }: { run: JobRunDetail }) {
  return (
    <Stack gap={1}>
      {run.lines.map((line, index) => (
        <Text key={`${index}-${line}`} fontSize="sm" color="fg.muted">
          {line}
        </Text>
      ))}
      {run.linesOmitted > 0 ? (
        <Text fontSize="xs" color="fg.muted">
          {run.linesOmitted} more not shown.
        </Text>
      ) : null}
      {run.lastError && !run.lines.some((line) => line.includes(run.lastError || "")) ? (
        <Text fontSize="sm" color="red.600">
          {run.lastError}
        </Text>
      ) : null}
    </Stack>
  );
}

function JobCard({ job }: { job: JobBoardEntry }) {
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState(job.runs);
  const [detailLoaded, setDetailLoaded] = useState(job.kind === "report");
  const [detailError, setDetailError] = useState("");
  const badge = todayBadge(job);
  const latest = runs[0] || job.latest;
  const duration = formatDuration(latest?.durationMs);

  useEffect(() => {
    setRuns(job.runs);
    setDetailLoaded(job.kind === "report");
    setDetailError("");
  }, [job]);

  useEffect(() => {
    if (!open || detailLoaded || job.kind === "report") return;
    let alive = true;
    setDetailError("");
    void api
      .getJobIntegrationRuns(job.integration)
      .then((res) => {
        if (!alive) return;
        setRuns(res.runs);
        setDetailLoaded(true);
      })
      .catch((err) => {
        if (!alive) return;
        setDetailError(err instanceof Error ? err.message : "Could not load this job");
      });
    return () => {
      alive = false;
    };
  }, [open, detailLoaded, job]);

  return (
    <Box
      border="1px solid"
      borderColor={open ? "brand.300" : "brand.100"}
      borderRadius="md"
      bg="bg.panel"
      overflow="hidden"
    >
      <Flex
        align="center"
        gap={2}
        px={3}
        py={2.5}
        cursor="pointer"
        _hover={{ bg: "brand.50" }}
        onClick={() => setOpen((value) => !value)}
        role="button"
        aria-expanded={open}
      >
        {open ? <FiChevronDown size={14} /> : <FiChevronRight size={14} />}
        <Box flex={1} minW={0}>
          <Text fontSize="sm" fontWeight="semibold" color="brand.800">
            {job.label}
          </Text>
          <Text fontSize="xs" color="fg.muted">
            {job.scheduleLabel}
          </Text>
        </Box>
        <Flex gap={1.5} flexShrink={0} flexWrap="wrap" justify="flex-end">
          {badge ? (
            <Badge colorPalette={badge.color} variant="subtle" size="sm">
              {badge.label}
            </Badge>
          ) : null}
          {latest ? (
            <Badge colorPalette={statusColor(latest.status)} variant="subtle" size="sm">
              {latest.status}
            </Badge>
          ) : (
            <Badge colorPalette="gray" variant="subtle" size="sm">
              No runs
            </Badge>
          )}
        </Flex>
      </Flex>
      {open ? (
        <Stack gap={3} px={3} py={3} borderTop="1px solid" borderColor="border.muted">
          {job.error ? (
            <Text fontSize="sm" color="red.600">
              {job.error}
            </Text>
          ) : null}
          <Text fontSize="sm">
            Last run {formatWhen(latest?.completedAt || latest?.startedAt)}
            {duration ? ` · ${duration}` : ""}
            {latest?.catchUp ? " · started because the daily run had not happened yet" : ""}
            {latest?.triggeredBy ? ` · ${latest.triggeredBy}` : ""}
          </Text>
          {detailError ? (
            <Text fontSize="sm" color="red.600">
              {detailError}
            </Text>
          ) : null}
          {job.kind !== "report" && !detailLoaded && !detailError ? (
            <Text fontSize="sm" color="fg.muted">
              Loading details…
            </Text>
          ) : null}
          {detailLoaded && job.integration === "overdue-tisp" && runs.length ? (
            <OverdueJobResults runs={runs} />
          ) : detailLoaded && latest?.lines.length ? (
            <RunLines run={latest} />
          ) : (job.kind === "report" || detailLoaded) && !latest ? (
            <Text fontSize="sm" color="fg.muted">This job has not run yet.</Text>
          ) : null}
          {(job.kind === "report" || detailLoaded) && job.integration !== "overdue-tisp" && runs.length > 1 ? (
            <Stack gap={2}>
              <Text fontSize="xs" fontWeight="semibold" color="fg.muted">
                Earlier runs
              </Text>
              {runs.slice(1).map((run) => (
                <Box key={run.id} border="1px solid" borderColor="border.muted" borderRadius="md" p={2}>
                  <Flex gap={2} align="center" mb={1} flexWrap="wrap">
                    <Text fontSize="xs" fontWeight="medium">
                      {formatWhen(run.completedAt || run.startedAt)}
                    </Text>
                    <Badge colorPalette={statusColor(run.status)} variant="subtle" size="sm">
                      {run.status}
                    </Badge>
                  </Flex>
                  <RunLines run={run} />
                </Box>
              ))}
            </Stack>
          ) : null}
        </Stack>
      ) : null}
    </Box>
  );
}

function OverdueJobSettingsForm({
  settings,
  canEdit,
  onSaved,
}: {
  settings: OverdueTispJobSettings;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [time, setTime] = useState(settings.timeLabel);
  const [timezone, setTimezone] = useState(settings.timezone);
  const [concurrency, setConcurrency] = useState(String(settings.concurrency));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEnabled(settings.enabled);
    setTime(settings.timeLabel);
    setTimezone(settings.timezone);
    setConcurrency(String(settings.concurrency));
  }, [settings]);

  async function save() {
    setSaving(true);
    try {
      const res = await api.saveOverdueTispJobSettings({
        enabled,
        time,
        timezone,
        concurrency: Number(concurrency),
      });
      toaster.success({
        title: "Job settings saved",
        description: res.applied
          ? `Runs once a day at ${res.settings.timeLabel} (${res.settings.timezone}).`
          : "Saved. The worker will pick this up on its next check.",
      });
      onSaved();
    } catch (err) {
      toaster.error({
        title: "Could not save job settings",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Box border="1px solid" borderColor="border.muted" borderRadius="lg" p={4}>
      <Stack gap={3}>
        <Box>
          <Text fontWeight="semibold" fontSize="sm">
            Paid and overdue invoices on TISP
          </Text>
          <Text fontSize="sm" color="fg.muted">
            An overdue unpaid invoice is disconnected. A payment on the current
            invoice that matches the package, including a yearly amount, extends
            the due date so the customer stays connected. A suspended customer
            with no overdue invoice and a paid current invoice is turned back
            on for their billing period, even when that payment differs from
            the package price on file. A separate check every 5 minutes
            looks at every suspended customer, refreshes Zoho when the local
            billing copy is stale, and turns paid-up accounts back on. The
            daily findings go to
            it@sulsolutions.biz and digitalmarketing@sulsolutions.biz. The
            customer is not emailed.
          </Text>
        </Box>
        <Checkbox.Root
          checked={enabled}
          disabled={!canEdit}
          onCheckedChange={(details) => setEnabled(details.checked === true)}
        >
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label>Run this job</Checkbox.Label>
        </Checkbox.Root>
        <Flex gap={3} flexWrap="wrap">
          <Field.Root maxW="160px">
            <Field.Label>Time</Field.Label>
            <Input
              type="time"
              value={time}
              disabled={!canEdit}
              onChange={(event) => setTime(event.target.value)}
            />
          </Field.Root>
          <Field.Root maxW="240px">
            <Field.Label>Timezone</Field.Label>
            <Input
              value={timezone}
              disabled={!canEdit}
              onChange={(event) => setTimezone(event.target.value)}
            />
          </Field.Root>
          <Field.Root maxW="180px">
            <Field.Label>Customers at once</Field.Label>
            <Input
              type="number"
              min={1}
              max={10}
              value={concurrency}
              disabled={!canEdit}
              onChange={(event) => setConcurrency(event.target.value)}
            />
          </Field.Root>
        </Flex>
        {canEdit ? (
          <Button size="sm" alignSelf="flex-start" onClick={save} loading={saving}>
            Save
          </Button>
        ) : (
          <Text fontSize="xs" color="fg.muted">
            You can view these settings. Editing needs settings access.
          </Text>
        )}
      </Stack>
    </Box>
  );
}

export function JobsPanel() {
  const { user } = useAuth();
  const canEdit = canEditJobs(user);
  const [jobs, setJobs] = useState<JobBoardEntry[]>([]);
  const [settings, setSettings] = useState<OverdueTispJobSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  function load() {
    setLoading(true);
    setError("");
    void api
      .getJobBoard()
      .then((board) => {
        setJobs(board.jobs);
        setSettings(board.overdueTisp);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not load jobs");
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <Stack gap={3}>
      <Flex justify="flex-end" align={{ base: "start", sm: "center" }} gap={3} flexWrap="wrap">
        <Button size="sm" variant="outline" onClick={load} loading={loading}>
          Refresh
        </Button>
      </Flex>
      {error ? <PageErrorBanner>{error}</PageErrorBanner> : null}
      {settings ? (
        <OverdueJobSettingsForm settings={settings} canEdit={canEdit} onSaved={load} />
      ) : null}
      {loading && !jobs.length ? (
        <Text fontSize="sm" color="fg.muted">
          Loading jobs…
        </Text>
      ) : null}
      {!loading && !jobs.length && !error ? (
        <Text fontSize="sm" color="fg.muted">
          No jobs are registered.
        </Text>
      ) : null}
      {jobs.map((job) => (
        <JobCard key={job.id} job={job} />
      ))}
    </Stack>
  );
}
