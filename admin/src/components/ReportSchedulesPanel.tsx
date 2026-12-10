import { useEffect, useState } from "react";
import { Box, Button, Flex, Stack, Text } from "@chakra-ui/react";
import { api, type ReportDefinition, type ReportSchedule } from "../lib/api";
import { toaster } from "./ui/toaster";

type Props = {
  reports: ReportDefinition[];
};

function cadenceLabel(schedule: ReportSchedule) {
  const cadence = String(schedule.params?.cadence || "");
  if (cadence === "daily") return "Daily";
  if (cadence === "weekly") return "Weekly";
  if (cadence === "monthly") return "Monthly";
  if (cadence === "quarterly") return "Quarterly";
  if (cadence === "yearly") return "Yearly";
  return schedule.cronExpr;
}

export function ReportSchedulesPanel({ reports }: Props) {
  const [schedules, setSchedules] = useState<ReportSchedule[]>([]);
  const [loading, setLoading] = useState(true);

  const titles = new Map(reports.map((report) => [report.id, report.title]));

  async function reload() {
    setLoading(true);
    try {
      const res = await api.listReportSchedules();
      setSchedules(res.schedules);
    } catch (e) {
      toaster.create({
        title: e instanceof Error ? e.message : "Failed to load schedules",
        type: "error",
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function handleRun(id: number) {
    try {
      const res = await api.runReportSchedule(id);
      toaster.create({
        title: "Schedule run queued",
        description: res.message,
        type: "success",
      });
      await reload();
    } catch (e) {
      toaster.create({
        title: e instanceof Error ? e.message : "Run failed",
        type: "error",
      });
    }
  }

  return (
    <Box borderWidth="1px" borderColor="border" borderRadius="lg" p={4}>
      <Text fontWeight="semibold" mb={3}>
        Automatic sends
      </Text>

      {loading ? (
        <Text fontSize="sm" color="fg.muted">
          Loading schedules…
        </Text>
      ) : schedules.length === 0 ? (
        <Text fontSize="sm" color="fg.muted">
          No schedules yet.
        </Text>
      ) : (
        <Stack gap={2}>
          {schedules.map((s) => (
            <Flex
              key={s.id}
              justify="space-between"
              gap={3}
              align="center"
              borderWidth="1px"
              borderColor="border"
              borderRadius="md"
              p={2}
              flexWrap="wrap"
            >
              <Stack gap={0} minW={0}>
                <Text fontSize="sm" fontWeight="medium">
                  {titles.get(s.reportId) || s.title}
                </Text>
                <Text fontSize="xs" color="fg.muted">
                  {cadenceLabel(s)} · {s.format.toUpperCase()} · {s.recipients.join(", ")}
                  {s.nextRunAt ? ` · next ${new Date(s.nextRunAt).toLocaleString()}` : ""}
                  {s.active ? "" : " · paused"}
                </Text>
              </Stack>
              <Flex gap={2}>
                <Button size="xs" variant="outline" onClick={() => void handleRun(s.id)}>
                  Run now
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    void api.setReportScheduleActive(s.id, !s.active).then(reload)
                  }
                >
                  {s.active ? "Pause" : "Resume"}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  colorPalette="red"
                  onClick={() => void api.deleteReportSchedule(s.id).then(reload)}
                >
                  Delete
                </Button>
              </Flex>
            </Flex>
          ))}
        </Stack>
      )}
    </Box>
  );
}
