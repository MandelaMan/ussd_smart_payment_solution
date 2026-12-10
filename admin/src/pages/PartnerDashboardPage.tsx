import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Box,
  Flex,
  Grid,
  Heading,
  Stack,
  Text,
} from "@chakra-ui/react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, formatCurrency, formatMetricCurrency, type PartnerDashboard } from "../lib/api";
import { MetricCard } from "../components/MetricCard";
import { PackageSubscriptionChart } from "../components/PackageSubscriptionChart";
import { PartnerDashboardSkeleton } from "../components/PageSkeletons";
import { BRAND } from "../theme";
import { SelectField } from "../components/ui/SelectField";
import { PageHeader } from "../components/ui/pageLayout";
import { useAuth } from "../lib/authContext";
import { getPartnerType } from "../lib/rbac";
import { Link } from "react-router-dom";
import {
  LIVE_REFRESH_INTERVAL_MS,
  useVisibilityRefresh,
} from "../hooks/useVisibilityRefresh";

const CHANGE_COLORS = [BRAND.cerulean, BRAND.sandyBrown, BRAND.paleAzure, "#805ad5", "#e53e3e"];

const EVENT_LABELS: Record<string, string> = {
  upgrade: "Upgrades",
  downgrade: "Downgrades",
  switch_apartment: "Apartment switches",
  type_change: "Type changes",
  cancel: "Cancellations",
  created: "New accounts",
  disconnect: "Disconnects",
};

function PartnerChartCard({
  title,
  subtitle,
  children,
  height = 280,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  height?: number;
}) {
  return (
    <Box
      bg="bg.panel"
      border="1px solid"
      borderColor="brand.100"
      borderRadius={{ base: "lg", md: "xl" }}
      p={{ base: 3, md: 4 }}
      minH={{ base: "auto", md: `${height + 72}px` }}
      w="full"
      minW={0}
      maxW="100%"
      overflow="visible"
    >
      <Heading size="sm" mb={subtitle ? 1 : { base: 2, md: 3 }}>
        {title}
      </Heading>
      {subtitle ? (
        <Text fontSize="xs" color="fg.muted" mb={{ base: 2, md: 3 }}>
          {subtitle}
        </Text>
      ) : null}
      <Box w="full" minW={0} overflow="visible">
        {children}
      </Box>
    </Box>
  );
}

export function PartnerDashboardPage() {
  const { user } = useAuth();
  const partnerType = getPartnerType(user);
  const [months, setMonths] = useState("12");
  const [data, setData] = useState<PartnerDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const loadInFlightRef = useRef(false);
  const loadGenRef = useRef(0);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (silent && loadInFlightRef.current) return;
    const gen = ++loadGenRef.current;
    loadInFlightRef.current = true;
    if (!silent) setLoading(true);
    try {
      const res = await api.getPartnerDashboard(Number(months));
      if (gen !== loadGenRef.current) return;
      setData(res);
    } catch {
      if (gen !== loadGenRef.current) return;
      if (!silent) setData(null);
    } finally {
      if (gen === loadGenRef.current) loadInFlightRef.current = false;
      if (gen === loadGenRef.current && !silent) setLoading(false);
    }
  }, [months]);

  useEffect(() => {
    void load();
  }, [load]);

  useVisibilityRefresh(() => {
    void load({ silent: true });
  }, LIVE_REFRESH_INTERVAL_MS);

  const packageChangeData = useMemo(() => {
    if (!data) return [];
    return [
      { name: "Upgrades", value: data.packageChanges.upgrades },
      { name: "Downgrades", value: data.packageChanges.downgrades },
      { name: "Apartment switches", value: data.packageChanges.apartmentSwitches },
      { name: "Type changes", value: data.packageChanges.typeChanges },
    ].filter((d) => d.value > 0);
  }, [data]);

  const lifecycleData = useMemo(
    () =>
      (data?.lifecycleBreakdown || []).map((row) => ({
        name: EVENT_LABELS[row.event] || row.event,
        count: row.count,
      })),
    [data]
  );

  if (loading && !data) {
    const skeletonVariant: "internet" | "dstv" | "investor" =
      partnerType === "dstv" || partnerType === "investor" || partnerType === "internet"
        ? partnerType
        : "internet";
    return <PartnerDashboardSkeleton variant={skeletonVariant} />;
  }

  if (!data) {
    return (
      <Box p={6}>
        <Text color="fg.muted">Unable to load partner dashboard.</Text>
      </Box>
    );
  }

  const isDstv = partnerType === "dstv";
  const isInvestor = partnerType === "investor";
  const isInternet = partnerType === "internet" || (!isDstv && !isInvestor);

  const dashboardTitle =
    isInvestor
      ? "Investor overview"
      : isDstv
        ? "DSTV partner overview"
        : "Internet partner overview";
  const expected30 = data.collections?.expectedNext30Days;
  const expected90 = data.collections?.expectedNext90Days;
  const collected = data.collections?.collectedPeriod ?? data.periodMetrics.revenue;

  return (
    <Stack
      gap={{ base: 2.5, md: 4 }}
      p={{ base: 0, md: 4 }}
      w="full"
      minW={0}
      maxW="100%"
      overflowX="hidden"
    >
      <PageHeader
        title={dashboardTitle}
        actions={
          <Box minW={{ base: "full", sm: "160px" }} maxW={{ base: "full", sm: "200px" }}>
            <Text fontSize="xs" color="fg.muted" mb={1}>
              Period
            </Text>
            <SelectField
              size="sm"
              fieldProps={{
                value: months,
                onChange: (e) => setMonths(e.target.value),
              }}
            >
              <option value="6">Last 6 months</option>
              <option value="12">Last 12 months</option>
              <option value="24">Last 24 months</option>
            </SelectField>
          </Box>
        }
      />

      {isInvestor ? (
        <Flex gap={2} flexWrap="wrap">
          <Link to="/reports">
            <Box
              bg="bg.panel"
              border="1px solid"
              borderColor="brand.100"
              borderRadius="lg"
              px={3}
              py={2}
              fontSize="sm"
              fontWeight="medium"
              _hover={{ borderColor: "brand.300" }}
            >
              Open reports
            </Box>
          </Link>
          <Link to="/analytics">
            <Box
              bg="bg.panel"
              border="1px solid"
              borderColor="brand.100"
              borderRadius="lg"
              px={3}
              py={2}
              fontSize="sm"
              fontWeight="medium"
              _hover={{ borderColor: "brand.300" }}
            >
              Open analytics
            </Box>
          </Link>
        </Flex>
      ) : null}

      <Grid
        templateColumns={{ base: "1fr 1fr", md: "repeat(2, 1fr)", xl: "repeat(4, 1fr)" }}
        gap={{ base: 1.5, md: 4 }}
        w="full"
        minW={0}
      >
        <MetricCard
          label={isDstv ? "DSTV accounts" : "Total customers"}
          value={(isDstv
            ? data.customers.accountActive ?? data.customers.total
            : data.customers.total
          ).toLocaleString()}
          sub={`${data.customers.serviceActive ?? data.customers.active} active service`}
          accent="cerulean"
        />
        <MetricCard
          label="Active"
          value={(data.customers.serviceActive ?? data.customers.active).toLocaleString()}
          sub={`${data.customers.disconnected ?? 0} disconnected`}
          accent="mindaro"
        />
        <MetricCard
          label="Collected (period)"
          value={formatMetricCurrency(collected)}
          sub={formatCurrency(collected)}
          accent="teal"
        />
        <MetricCard
          label="Expected (30 days)"
          value={formatMetricCurrency(expected30?.amount || 0)}
          sub={
            expected90
              ? `${formatMetricCurrency(expected90.amount || 0)} next 90 days`
              : `${expected30?.invoiceCount || 0} invoices`
          }
          accent="sandy"
        />
      </Grid>

      {isDstv ? (
        <Grid
          templateColumns={{ base: "1fr 1fr", md: "repeat(4, 1fr)" }}
          gap={{ base: 1.5, md: 4 }}
          w="full"
          minW={0}
        >
          <MetricCard
            label="IUC assigned"
            value={(data.customers.iucAssigned || 0).toLocaleString()}
            sub={`${data.customers.iucMissing || 0} missing`}
            accent="cerulean"
          />
          <MetricCard
            label="Disconnected"
            value={(data.customers.disconnected || 0).toLocaleString()}
            sub={`${data.customers.paused || 0} paused`}
            accent="sandy"
          />
          <MetricCard
            label="CAM cards"
            value={(data.camCards?.totalCards || 0).toLocaleString()}
            sub={`${data.camCards?.pops?.length || 0} POPs`}
            accent="teal"
          />
          <MetricCard
            label="Customers added"
            value={data.periodMetrics.added.toLocaleString()}
            sub={`${data.periodMetrics.lost} lost`}
            accent="mindaro"
          />
        </Grid>
      ) : (
        <Grid
          templateColumns={{ base: "1fr 1fr", md: "repeat(3, 1fr)" }}
          gap={{ base: 1.5, md: 4 }}
          w="full"
          minW={0}
        >
          <MetricCard
            label="Disconnected"
            value={(data.customers.disconnected || 0).toLocaleString()}
            sub={`${data.customers.paused || 0} paused · ${data.customers.cancelled} cancelled`}
            accent="sandy"
          />
          <MetricCard
            label="Customers added"
            value={data.periodMetrics.added.toLocaleString()}
            sub={`${data.periodMetrics.lost} lost in period`}
            accent="mindaro"
          />
          <MetricCard
            label="Expected (90 days)"
            value={formatMetricCurrency(expected90?.amount || 0)}
            sub={expected90?.monthsLabel || "Next quarter"}
            accent="cerulean"
          />
        </Grid>
      )}

      <Grid templateColumns={{ base: "1fr", xl: "1.4fr 1fr" }} gap={{ base: 2.5, xl: 4 }} minW={0}>
        <PartnerChartCard
          title="Collections by month"
          subtitle="Successful M-Pesa · amount collected so far"
        >
          <ResponsiveContainer width="100%" height={300}>
            <BarChart
              data={data.revenueByMonth}
              margin={{ top: 12, right: 12, left: 8, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11 }}
                interval="preserveStartEnd"
                tickMargin={8}
              />
              <YAxis
                tickFormatter={formatMetricCurrency}
                tick={{ fontSize: 11 }}
                width={56}
                tickMargin={6}
              />
              <Tooltip
                formatter={(value) => [formatCurrency(Number(value ?? 0)), "Collected"]}
                labelFormatter={(label) => String(label)}
              />
              <Bar dataKey="revenue" fill={BRAND.cerulean} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </PartnerChartCard>

        <PartnerChartCard
          title="Customer movement"
          subtitle="Added vs lost"
          height={300}
        >
          <ResponsiveContainer width="100%" height={300}>
            <LineChart
              data={data.customerTrend}
              margin={{ top: 12, right: 16, left: 8, bottom: 28 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11 }}
                interval="preserveStartEnd"
                tickMargin={8}
              />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={40} tickMargin={6} />
              <Tooltip />
              <Legend
                verticalAlign="bottom"
                height={28}
                wrapperStyle={{ paddingTop: 4 }}
              />
              <Line type="monotone" dataKey="added" name="Added" stroke={BRAND.cerulean} strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="lost" name="Lost" stroke="#e53e3e" strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="net" name="Net" stroke={BRAND.sandyBrown} strokeWidth={2} strokeDasharray="4 4" dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </PartnerChartCard>
      </Grid>

      <Grid templateColumns={{ base: "1fr", lg: "repeat(3, 1fr)" }} gap={{ base: 2.5, lg: 4 }} minW={0}>
        <PartnerChartCard title="Package switches" subtitle={`Last ${months} months`} height={280}>
          {packageChangeData.length === 0 ? (
            <Text color="fg.muted" fontSize="sm">No package changes in this period</Text>
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <PieChart margin={{ top: 8, right: 8, bottom: 28, left: 8 }}>
                <Pie
                  data={packageChangeData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="46%"
                  innerRadius={48}
                  outerRadius={78}
                  paddingAngle={2}
                >
                  {packageChangeData.map((_, i) => (
                    <Cell key={i} fill={CHANGE_COLORS[i % CHANGE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend
                  verticalAlign="bottom"
                  height={36}
                  wrapperStyle={{ fontSize: 12 }}
                />
              </PieChart>
            </ResponsiveContainer>
          )}
        </PartnerChartCard>

        <PartnerChartCard title="Lifecycle events" subtitle="Last 90 days" height={280}>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart
              data={lifecycleData}
              layout="vertical"
              margin={{ top: 8, right: 16, left: 4, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
              <YAxis
                type="category"
                dataKey="name"
                width={128}
                tick={{ fontSize: 11 }}
                tickMargin={4}
              />
              <Tooltip />
              <Bar dataKey="count" fill={BRAND.paleAzure} radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </PartnerChartCard>

        <PartnerChartCard
          title={isDstv ? "DSTV service mix" : "Service mix"}
          subtitle="Active accounts"
          height={240}
        >
          <Stack gap={3} pt={2}>
            <Flex justify="space-between">
              <Text fontSize="sm" color="fg.muted">Active service</Text>
              <Text fontWeight="semibold">
                {(data.customers.serviceActive ?? data.customers.active).toLocaleString()}
              </Text>
            </Flex>
            <Flex justify="space-between">
              <Text fontSize="sm" color="fg.muted">Disconnected</Text>
              <Text fontWeight="semibold">{(data.customers.disconnected || 0).toLocaleString()}</Text>
            </Flex>
            <Flex justify="space-between">
              <Text fontSize="sm" color="fg.muted">Residential (C2B)</Text>
              <Text fontWeight="semibold">{data.customers.c2b.toLocaleString()}</Text>
            </Flex>
            <Flex justify="space-between">
              <Text fontSize="sm" color="fg.muted">Business (B2B)</Text>
              <Text fontWeight="semibold">{data.customers.b2b.toLocaleString()}</Text>
            </Flex>
            {isInternet && data.customers.dstvAccounts != null ? (
              <Flex justify="space-between">
                <Text fontSize="sm" color="fg.muted">With DSTV package</Text>
                <Text fontWeight="semibold">{data.customers.dstvAccounts.toLocaleString()}</Text>
              </Flex>
            ) : null}
            <Flex justify="space-between">
              <Text fontSize="sm" color="fg.muted">Cancelled (all time)</Text>
              <Text fontWeight="semibold">{data.customers.cancelled.toLocaleString()}</Text>
            </Flex>
          </Stack>
        </PartnerChartCard>
      </Grid>

      {isDstv && data.camCards ? (
        <PartnerChartCard
          title="CAM cards by POP"
          subtitle="Serial inventory · one POP can hold multiple CAM cards"
          height={220}
        >
          {(data.camCards.pops || []).length === 0 ? (
            <Text color="fg.muted" fontSize="sm">No CAM cards registered yet.</Text>
          ) : (
            <Stack gap={3} pt={1}>
              {data.camCards.pops.map((pop) => (
                <Box key={pop.popId}>
                  <Flex justify="space-between" mb={1}>
                    <Text fontSize="sm" fontWeight="semibold">{pop.popName}</Text>
                    <Text fontSize="sm" color="fg.muted">{pop.cardCount} card{pop.cardCount === 1 ? "" : "s"}</Text>
                  </Flex>
                  <Text fontSize="xs" fontFamily="mono" color="fg.muted" wordBreak="break-all">
                    {(pop.serials || []).join(" · ") || "—"}
                  </Text>
                </Box>
              ))}
            </Stack>
          )}
        </PartnerChartCard>
      ) : null}

      <Grid templateColumns={{ base: "1fr", xl: "1fr 1fr" }} gap={{ base: 2.5, xl: 4 }} minW={0}>
        <PartnerChartCard
          title={isDstv ? "Subscribers by DSTV package" : "Subscribers by package"}
          subtitle="Active service"
          height={300}
        >
          <PackageSubscriptionChart
            data={data.packageMix.map((p) => ({
              name: p.hasDstv && !p.mbps
                ? p.packageName
                : `${p.packageName}${p.mbps ? ` (${p.mbps} Mbps)` : ""}`,
              subscribers: p.subscribers,
            }))}
          />
        </PartnerChartCard>

        <PartnerChartCard title="Subscribers by building" subtitle="Active service" height={320}>
          <ResponsiveContainer width="100%" height={320}>
            <BarChart
              data={data.buildingMix}
              margin={{ top: 12, right: 12, left: 8, bottom: 56 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="buildingName"
                tick={{ fontSize: 10 }}
                interval={0}
                angle={-28}
                textAnchor="end"
                height={72}
                tickMargin={6}
              />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={40} tickMargin={6} />
              <Tooltip />
              <Bar dataKey="subscribers" fill={BRAND.cerulean} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </PartnerChartCard>
      </Grid>

      {(isInternet || isDstv) && (
        <Flex gap={2} flexWrap="wrap">
          <Link to="/reports">
            <Box
              bg="bg.panel"
              border="1px solid"
              borderColor="brand.100"
              borderRadius="lg"
              px={3}
              py={2}
              fontSize="sm"
              fontWeight="medium"
              _hover={{ borderColor: "brand.300" }}
            >
              {isDstv ? "Open DSTV reports" : "Open collection reports"}
            </Box>
          </Link>
          <Link to="/customers">
            <Box
              bg="bg.panel"
              border="1px solid"
              borderColor="brand.100"
              borderRadius="lg"
              px={3}
              py={2}
              fontSize="sm"
              fontWeight="medium"
              _hover={{ borderColor: "brand.300" }}
            >
              {isDstv ? "View DSTV accounts" : "View customer metrics"}
            </Box>
          </Link>
        </Flex>
      )}
    </Stack>
  );
}
