import { useEffect, useMemo, useState } from "react";
import { Box, Button, Flex, Input, Stack, Text } from "@chakra-ui/react";
import { api, type ReportDefinition, type ReportSchedule } from "../lib/api";
import { toaster } from "./ui/toaster";
import { SelectField } from "./ui/SelectField";

type Cadence = "daily" | "weekly" | "monthly" | "quarterly" | "yearly";

const CADENCE_COPY: Record<Cadence, { label: string; detail: string }> = {
  daily: { label: "Daily", detail: "Previous day, every morning at 07:00" },
  weekly: { label: "Weekly", detail: "Previous 7 days, every Monday at 07:00" },
  monthly: { label: "Monthly", detail: "Previous calendar month, on the 1st at 07:00" },
  quarterly: { label: "Quarterly", detail: "Previous quarter, on the 1st at 07:00" },
  yearly: { label: "Yearly", detail: "Previous calendar year, on 1 January at 07:00" },
};

function cadenceChoices(report: ReportDefinition): Cadence[] {
  if (report.monthRangeFilter) return ["quarterly", "yearly"];
  if (report.forecastWindow) return ["daily", "weekly", "monthly"];
  if (report.periodChoice) return ["daily", "weekly", "monthly"];
  if (report.monthFilter) return ["monthly"];
  if (report.yearFilter) return ["yearly"];
  if (report.dateFilter) return ["daily", "weekly", "monthly"];
  return ["weekly", "monthly"];
}

function cadenceDetail(report: ReportDefinition, cadence: Cadence): string {
  if (report.forecastWindow && cadence === "daily") {
    return "Today, every morning at 07:00";
  }
  if (report.forecastWindow && cadence === "weekly") {
    return "Today through 7 days ahead, every Monday at 07:00";
  }
  if (report.forecastWindow && cadence === "monthly") {
    return "Today through 30 days ahead, on the 1st at 07:00";
  }
  const snapshot =
    !report.dateFilter &&
    !report.forecastWindow &&
    !report.monthFilter &&
    !report.yearFilter &&
    !report.monthRangeFilter &&
    !report.periodChoice;
  if (snapshot && cadence === "weekly") return "Current snapshot, every Monday at 07:00";
  if (snapshot && cadence === "monthly") return "Current snapshot, on the 1st at 07:00";
  return CADENCE_COPY[cadence].detail;
}

function cadenceOf(schedule: ReportSchedule): string {
  const cadence = String(schedule.params?.cadence || "");
  if (cadence in CADENCE_COPY) return CADENCE_COPY[cadence as Cadence].label;
  return schedule.cronExpr;
}

export function ReportAutoSend({
  report,
  columnKeys,
  b2b,
}: {
  report: ReportDefinition;
  columnKeys: string[];
  b2b?: "include" | "exclude";
}) {
  const choices = useMemo(() => cadenceChoices(report), [report]);
  const [cadence, setCadence] = useState<Cadence>(choices[0]);
  const [format, setFormat] = useState<"xlsx" | "pdf" | "csv">("xlsx");
  const [people, setPeople] = useState<Array<{ id: number; name: string; email: string }>>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [extraEmail, setExtraEmail] = useState("");
  const [schedules, setSchedules] = useState<ReportSchedule[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setCadence(choices[0]);
    setSelected([]);
    setExtraEmail("");
  }, [report.id, choices]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [recipientRes, scheduleRes] = await Promise.all([
          api.listReportScheduleRecipients(),
          api.listReportSchedules(),
        ]);
        if (cancelled) return;
        setPeople(recipientRes.recipients);
        setSchedules(scheduleRes.schedules.filter((item) => item.reportId === report.id));
      } catch (err) {
        if (!cancelled) {
          toaster.create({
            title: err instanceof Error ? err.message : "Could not load send options",
            type: "error",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [report.id]);

  async function reloadSchedules() {
    const res = await api.listReportSchedules();
    setSchedules(res.schedules.filter((item) => item.reportId === report.id));
  }

  function toggleEmail(email: string) {
    setSelected((current) =>
      current.includes(email) ? current.filter((item) => item !== email) : [...current, email]
    );
  }

  async function handleCreate() {
    const recipients = [...selected];
    const extra = extraEmail.trim();
    if (extra) recipients.push(extra);
    if (!recipients.length) {
      toaster.create({ title: "Select at least one email", type: "warning" });
      return;
    }
    setSaving(true);
    try {
      const res = await api.createReportSchedule({
        reportId: report.id,
        format,
        cadence,
        recipients,
        params: {
          ...(columnKeys.length ? { columns: columnKeys.join(",") } : {}),
          ...(report.b2bChoice
            ? { b2b: b2b === "exclude" ? "exclude" : "include" }
            : {}),
        },
      });
      setExtraEmail("");
      toaster.create({
        title: "Automatic send saved",
        description: res.schedule.nextRunAt
          ? `First send ${new Date(res.schedule.nextRunAt).toLocaleString()}`
          : cadenceDetail(report, cadence),
        type: "success",
      });
      await reloadSchedules();
    } catch (err) {
      toaster.create({
        title: err instanceof Error ? err.message : "Could not save the send",
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  }

  const mine = schedules;

  return (
    <Box mt={4} borderWidth="1px" borderColor="border" borderRadius="lg" p={3}>
      <Text fontSize="sm" fontWeight="semibold" mb={3}>
        Automatic send
      </Text>

      <Flex gap={3} flexWrap="wrap" mb={3}>
        <Box minW="180px" flex="1">
          <Text fontSize="xs" color="fg.muted" mb={1}>
            Frequency
          </Text>
          <SelectField
            size="sm"
            fieldProps={{
              value: cadence,
              onChange: (e) => setCadence(e.target.value as Cadence),
            }}
          >
            {choices.map((key) => (
              <option key={key} value={key}>
                {CADENCE_COPY[key].label}
              </option>
            ))}
          </SelectField>
        </Box>
        <Box minW="140px">
          <Text fontSize="xs" color="fg.muted" mb={1}>
            File
          </Text>
          <SelectField
            size="sm"
            fieldProps={{
              value: format,
              onChange: (e) => setFormat(e.target.value as "xlsx" | "pdf" | "csv"),
            }}
          >
            <option value="xlsx">Excel</option>
            <option value="pdf">PDF</option>
            <option value="csv">CSV</option>
          </SelectField>
        </Box>
      </Flex>

      <Text fontSize="xs" color="fg.muted" mb={2}>
        Emails
      </Text>
      <Stack gap={1} mb={3} maxH="180px" overflowY="auto">
        {people.length === 0 ? (
          <Text fontSize="xs" color="fg.muted">
            No active user emails yet. Add one below.
          </Text>
        ) : (
          people.map((person) => (
            <Flex key={person.id} as="label" align="center" gap={2} fontSize="sm">
              <input
                type="checkbox"
                checked={selected.includes(person.email)}
                onChange={() => toggleEmail(person.email)}
              />
              <Text>
                {person.name}{" "}
                <Text as="span" color="fg.muted">
                  {person.email}
                </Text>
              </Text>
            </Flex>
          ))
        )}
      </Stack>
      <Box mb={3}>
        <Text fontSize="xs" color="fg.muted" mb={1}>
          Another email
        </Text>
        <Input
          size="sm"
          type="email"
          placeholder="finance@company.com"
          value={extraEmail}
          onChange={(e) => setExtraEmail(e.target.value)}
        />
      </Box>
      <Button size="sm" colorPalette="brand" loading={saving} onClick={() => void handleCreate()}>
        Create automatic send
      </Button>

      {mine.length ? (
        <Stack gap={2} mt={4}>
          <Text fontSize="xs" fontWeight="semibold" color="fg.muted">
            Already set up for this report
          </Text>
          {mine.map((item) => (
            <Flex
              key={item.id}
              justify="space-between"
              gap={2}
              align="center"
              flexWrap="wrap"
              borderWidth="1px"
              borderColor="border.muted"
              borderRadius="md"
              p={2}
            >
              <Stack gap={0} minW={0}>
                <Text fontSize="sm">
                  {cadenceOf(item)} · {item.format.toUpperCase()}
                  {item.active ? "" : " · paused"}
                </Text>
                <Text fontSize="xs" color="fg.muted">
                  {item.recipients.join(", ")}
                  {item.nextRunAt
                    ? ` · next ${new Date(item.nextRunAt).toLocaleString()}`
                    : ""}
                </Text>
              </Stack>
              <Flex gap={2}>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    void api
                      .runReportSchedule(item.id)
                      .then((res) => {
                        toaster.create({ title: res.message, type: "success" });
                        return reloadSchedules();
                      })
                      .catch((err) =>
                        toaster.create({
                          title: err instanceof Error ? err.message : "Send failed",
                          type: "error",
                        })
                      )
                  }
                >
                  Send now
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    void api.setReportScheduleActive(item.id, !item.active).then(reloadSchedules)
                  }
                >
                  {item.active ? "Pause" : "Resume"}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  colorPalette="red"
                  onClick={() =>
                    void api
                      .deleteReportSchedule(item.id)
                      .then(reloadSchedules)
                      .catch((err) =>
                        toaster.create({
                          title: err instanceof Error ? err.message : "Could not delete the send",
                          type: "error",
                        })
                      )
                  }
                >
                  Delete
                </Button>
              </Flex>
            </Flex>
          ))}
        </Stack>
      ) : null}
    </Box>
  );
}
