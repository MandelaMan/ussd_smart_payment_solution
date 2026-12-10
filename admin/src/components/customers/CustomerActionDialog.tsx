import { useEffect, useState } from "react";
import { useCustomerIpSuggestions } from "../../hooks/useCustomerIpSuggestions";
import { FreeIpSelect } from "./FreeIpSelect";
import {
  Box,
  Button,
  Field,
  Flex,
  Input,
  Stack,
  Text,
} from "@chakra-ui/react";
import { formatTitleCase } from "../../lib/formatText";
import { isShopPremise } from "../../lib/premise";
import {
  api,
  formatDateOnly,
  type ApartmentHistoryEntry,
  type ApartmentOccupancy,
  type Building,
  type Customer,
  type CustomerIpSuggestion,
  type ReinstateBillingPreview,
} from "../../lib/api";
import {
  getBuildingIpRules,
  isValidLastOctet,
  validateIpForBuilding,
} from "../../lib/buildingIpRules";
import { embeddedFieldInputStyles } from "../../theme";
import { ModalShell } from "../ui/ModalShell";
import { SelectField } from "../ui/SelectField";
import { toaster } from "../ui/toaster";
import {
  ApartmentHistoryTimeline,
  ApartmentHistoryTimelineSkeleton,
} from "../apartments/ApartmentHistoryTimeline";
import { PackageChangeForm } from "./PackageChangeForm";
import { PaymentFrequencyForm } from "./PaymentFrequencyForm";
import type { CustomerAction } from "./CustomerActionMenu";
import type { Product, PendingUpgrade, UpgradePaymentMethod, UpgradeQuote } from "../../lib/api";
import { InstallationScheduleFields } from "../installations/InstallationScheduleFields";
import { addCalendarDays, exhaustedPauseDaysMessage, pauseCreditLabel, resolvePauseBalance } from "../../lib/pauseCredit";
import { equipmentCollectLabels, equipmentHoldDueDate } from "../../lib/equipmentHold";

type Props = {
  customer: Customer | null;
  buildings?: Building[];
  actionType: CustomerAction | null;
  actionProductId: string;
  newApartment: string;
  switchIpAddress: string;
  switchInstallationDate: string;
  switchInstallationTime: string;
  switchAssignmentMode: "auto" | "manual";
  switchTechnicianId: number | null;
  cancelNotes: string;
  pauseStartDate: string;
  pauseDays: string;
  pauseReason: string;
  pauseMode: "away" | "indefinite";
  actionPackages: Product[];
  apartmentHistory: ApartmentHistoryEntry[];
  upgradeQuote: UpgradeQuote | null;
  upgradeQuoteLoading: boolean;
  pendingUpgrade?: PendingUpgrade | null;
  cancellingPendingUpgrade?: boolean;
  upgradePaymentMethod: UpgradePaymentMethod | "";
  actionPaymentFrequency: Customer["paymentFrequency"];
  actionCustomPeriodDays: string;
  billingPreviewProduct: Product | null;
  loading: boolean;
  dataLoading: boolean;
  onClose: () => void;
  onSubmit: () => void;
  onProductChange: (id: string) => void;
  onPaymentFrequencyChange: (frequency: Customer["paymentFrequency"]) => void;
  onCustomPeriodDaysChange: (value: string) => void;
  onPaymentMethodChange: (method: UpgradePaymentMethod) => void;
  onCancelPendingUpgrade?: () => void;
  onApartmentChange: (value: string) => void;
  onSwitchIpChange: (value: string) => void;
  onSwitchInstallationDateChange: (value: string) => void;
  onSwitchInstallationTimeChange: (value: string) => void;
  onSwitchAssignmentModeChange: (value: "auto" | "manual") => void;
  onSwitchTechnicianIdChange: (value: number | null) => void;
  onNotesChange: (value: string) => void;
  onPrepareReinstate: (createInvoice: boolean) => void;
  onPauseStartDateChange: (value: string) => void;
  onPauseDaysChange: (value: string) => void;
  onPauseReasonChange: (value: string) => void;
  onPauseModeChange: (value: "away" | "indefinite") => void;
};

function CancelEquipmentNotice({ customer }: { customer: Customer | null }) {
  const due = formatDateOnly(equipmentHoldDueDate());
  const items = equipmentCollectLabels(customer);
  const place = isShopPremise(customer) ? "shop" : "apartment";
  const gear = items.length
    ? `The ${items.join(" and ")} stay in the ${place} until ${due}. A reminder is created for that day to collect them if the new tenant does not take the service.`
    : "This package does not leave an ONU or decoder in the unit.";
  return (
    <Text fontSize="sm" color="fg.muted">
      Zoho Books is marked inactive and the recurring invoice is deleted. TISP service stops now. {gear}
    </Text>
  );
}

function ModalHeader({
  title,
  subtitle,
  compact,
}: {
  title: string;
  subtitle?: string;
  compact?: boolean;
}) {
  return (
    <Box
      px={compact ? 4 : 5}
      pt={compact ? 3.5 : 5}
      pb={compact ? 2.5 : 4}
      pr={compact ? 12 : 14}
      borderBottomWidth="1px"
      borderColor="border.muted"
    >
      <Text fontSize={compact ? "md" : "lg"} fontWeight="semibold" color="fg">
        {title}
      </Text>
      {subtitle ? (
        <Text fontSize="xs" color="fg.muted" mt={0.5} truncate title={subtitle}>
          {subtitle}
        </Text>
      ) : null}
    </Box>
  );
}

function currentIpSuggestion(
  ipAddress: string | null | undefined,
  prefixes: string[]
): CustomerIpSuggestion | null {
  const ip = String(ipAddress || "").trim();
  if (!ip) return null;
  for (const prefix of prefixes) {
    if (!ip.startsWith(prefix)) continue;
    const host = ip.slice(prefix.length);
    if (!isValidLastOctet(host) || String(Number(host)) !== host) continue;
    return {
      ip,
      prefix,
      lastOctet: Number(host),
      reusedFromCancelled: false,
    };
  }
  return null;
}

function MoveApartmentForm({
  customer,
  building,
  newApartment,
  switchIpAddress,
  installationDate,
  installationTime,
  assignmentMode,
  technicianId,
  loading,
  onApartmentChange,
  onSwitchIpChange,
  onInstallationDateChange,
  onInstallationTimeChange,
  onAssignmentModeChange,
  onTechnicianIdChange,
  onSubmit,
  onClose,
}: {
  customer: Customer;
  building: Building | undefined;
  newApartment: string;
  switchIpAddress: string;
  installationDate: string;
  installationTime: string;
  assignmentMode: "auto" | "manual";
  technicianId: number | null;
  loading: boolean;
  onApartmentChange: (value: string) => void;
  onSwitchIpChange: (value: string) => void;
  onInstallationDateChange: (value: string) => void;
  onInstallationTimeChange: (value: string) => void;
  onAssignmentModeChange: (value: "auto" | "manual") => void;
  onTechnicianIdChange: (value: number | null) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  const [occupancy, setOccupancy] = useState<ApartmentOccupancy | null>(null);
  const [checking, setChecking] = useState(false);
  const [ipPrefix, setIpPrefix] = useState("");
  const [ipLastOctet, setIpLastOctet] = useState("");

  const ipRules = getBuildingIpRules(building);
  const needsIp = occupancy?.needsIpInput === true;

  useEffect(() => {
    const apt = newApartment.trim();
    if (!apt || !customer.buildingId) {
      setOccupancy(null);
      return;
    }
    let cancelled = false;
    setChecking(true);
    const timer = window.setTimeout(() => {
      api
        .checkApartmentOccupancy(customer.buildingId, apt, customer.id)
        .then((res) => {
          if (!cancelled) setOccupancy(res);
        })
        .catch(() => {
          if (!cancelled) setOccupancy(null);
        })
        .finally(() => {
          if (!cancelled) setChecking(false);
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [newApartment, customer.buildingId, customer.id]);

  useEffect(() => {
    const prefixes = ipRules?.prefixes || [];
    if (!prefixes.length) {
      setIpPrefix("");
      return;
    }
    if (!ipPrefix || !prefixes.includes(ipPrefix)) {
      setIpPrefix(prefixes[0]);
    }
  }, [ipRules?.prefixes, ipPrefix]);

  const previewIpResult = needsIp
    ? validateIpForBuilding(building, ipPrefix, ipLastOctet)
    : { ok: true as const, ip: "" };
  const previewIp = previewIpResult.ok ? previewIpResult.ip : "";
  const {
    plan: ipSuggestPlan,
    loading: ipSuggestLoading,
    error: ipSuggestError,
    freeIpChoices,
    typedIpReserved,
    typedIpTaken,
    typedIpReleasable,
  } = useCustomerIpSuggestions({
    enabled: needsIp && Boolean(building?.id) && Boolean(ipPrefix),
    buildingId: building?.id ?? customer.buildingId ?? null,
    prefix: ipPrefix,
    lastOctet: ipLastOctet,
    previewIp: previewIp || null,
    ownIp: customer.ipAddress,
  });
  const currentChoice = currentIpSuggestion(customer.ipAddress, ipRules?.prefixes || []);
  const ipChoices =
    currentChoice && !freeIpChoices.some((item) => item.ip === currentChoice.ip)
      ? [currentChoice, ...freeIpChoices].slice(0, 20)
      : freeIpChoices;

  useEffect(() => {
    if (!needsIp) {
      setIpLastOctet("");
      onSwitchIpChange("");
      return;
    }
    onSwitchIpChange(previewIp);
  }, [needsIp, previewIp, onSwitchIpChange]);

  const apartmentOk =
    Boolean(newApartment.trim()) &&
    occupancy?.available === true &&
    newApartment.trim().toUpperCase() !==
      String(customer.apartmentNumber || "").toUpperCase();

  const ipOk =
    !needsIp || (Boolean(switchIpAddress) && !typedIpTaken && !typedIpReserved);
  const installOk = Boolean(installationDate && installationTime);
  const canSubmit = apartmentOk && ipOk && installOk && !checking && !loading;

  const previewNumber = (() => {
    const apt = newApartment.trim().toUpperCase();
    if (!apt || !building) return "";
    const code =
      customer.customerType === "B2B" ? building.b2bCode : building.c2bCode;
    return code ? `${code}-${apt}` : apt;
  })();

  return (
    <Stack gap={4}>
      <Field.Root required w="full">
        <Field.Label>
          {isShopPremise(customer) ? "New unit code" : "New apartment number"}
        </Field.Label>
        <Input
          value={newApartment}
          onChange={(e) => onApartmentChange(e.target.value.toUpperCase())}
          placeholder="e.g. S445"
        />
      </Field.Root>

      {checking && newApartment.trim() ? (
        <Text fontSize="xs" color="fg.muted">
          Checking {isShopPremise(customer) ? "unit" : "apartment"}…
        </Text>
      ) : null}

      {occupancy && !occupancy.available && occupancy.tenant ? (
        <Text fontSize="sm" color="red.600">
          Apartment {occupancy.tenant.apartmentNumber} already has an active
          tenant: {occupancy.tenant.customerName} (
          {occupancy.tenant.customerNumber})
        </Text>
      ) : null}

      {occupancy?.available && occupancy.apartmentKnown && occupancy.lastIp ? (
        <Text fontSize="sm" color="green.700">
          Reusing previous IP {occupancy.lastIp}
          {previewNumber ? ` · ${previewNumber}` : ""}.
        </Text>
      ) : null}

      {occupancy?.available && needsIp && ipRules ? (
        <Field.Root required w="full">
          <Field.Label>
            IP address for new {isShopPremise(customer) ? "unit" : "apartment"}
          </Field.Label>
          <Stack gap={2} mb={3}>
            <FreeIpSelect
              choices={ipChoices}
              previewIp={previewIp}
              currentIp={customer.ipAddress}
              loading={ipSuggestLoading}
              disabled={loading}
              onSelect={(suggestion) => {
                setIpPrefix(suggestion.prefix);
                setIpLastOctet(String(suggestion.lastOctet));
              }}
            />
            <Text fontSize="xs" color="fg.muted">
              or enter the address manually
            </Text>
          </Stack>
          <Flex
            direction={{ base: "column", sm: "row" }}
            gap={3}
            align={{ sm: "stretch" }}
          >
            {ipRules.prefixes.length > 1 ? (
              <Box maxW={{ sm: "220px" }} w={{ base: "100%", sm: "auto" }} flexShrink={0}>
                <SelectField
                  fieldProps={{
                    value: ipPrefix,
                    onChange: (e) => setIpPrefix(e.target.value),
                    fontFamily: "mono",
                  }}
                >
                  {ipRules.prefixes.map((p) => (
                    <option key={p} value={p}>
                      {p}x
                    </option>
                  ))}
                </SelectField>
              </Box>
            ) : null}
            <Flex
              align="stretch"
              flex={1}
              minW={0}
              borderWidth="1px"
              borderColor="border"
              borderRadius="md"
              bg="bg.panel"
              boxShadow="sm"
              overflow="hidden"
              _focusWithin={{
                borderColor: "brand.500",
                boxShadow: "0 0 0 1px var(--chakra-colors-brand-500)",
              }}
            >
              <Flex
                align="center"
                px={3}
                fontSize="sm"
                color="fg.muted"
                fontFamily="mono"
                bg="bg.subtle"
                borderRightWidth="1px"
                borderColor="border"
                flexShrink={0}
              >
                {ipPrefix || "—"}
              </Flex>
              <Input
                type="number"
                min={1}
                max={254}
                value={ipLastOctet}
                onChange={(e) => setIpLastOctet(e.target.value)}
                placeholder="1–254"
                aria-label="Host number"
                flex={1}
                minW={0}
                {...embeddedFieldInputStyles}
              />
            </Flex>
          </Flex>
          {ipSuggestError ? (
            <Text mt={2} fontSize="sm" color="fg.muted">
              Free addresses could not be loaded.
            </Text>
          ) : ipSuggestPlan && ipSuggestPlan.suggestions.length === 0 ? (
            <Text mt={2} fontSize="sm" color="red.500">
              {ipSuggestPlan.message || "Every address on this building is already taken."}
              {customer.ipAddress
                ? ` ${customer.ipAddress} is already on this customer and can stay with the move.`
                : ""}
            </Text>
          ) : previewIp && typedIpReserved ? (
            <Text mt={2} fontSize="sm" color="red.500">
              {previewIp} is reserved. Choose another address.
            </Text>
          ) : previewIp && typedIpTaken ? (
            <Text mt={2} fontSize="sm" color="red.500">
              {previewIp} is already used.
            </Text>
          ) : previewIp && typedIpReleasable ? (
            <Text mt={2} fontSize="sm" color="orange.600">
              {previewIp} belonged to a cancelled customer.
            </Text>
          ) : previewIpResult.ok === false && ipLastOctet.trim() ? (
            <Text mt={2} fontSize="sm" color="red.500">
              {previewIpResult.error}
            </Text>
          ) : null}
        </Field.Root>
      ) : null}

      {occupancy?.available && previewNumber && !needsIp ? (
        <Text fontSize="xs" color="fg.muted">
          New customer number: {previewNumber}
        </Text>
      ) : null}

      <InstallationScheduleFields
        date={installationDate}
        time={installationTime}
        assignmentMode={assignmentMode}
        technicianId={technicianId}
        onDateChange={onInstallationDateChange}
        onTimeChange={onInstallationTimeChange}
        onAssignmentModeChange={onAssignmentModeChange}
        onTechnicianIdChange={onTechnicianIdChange}
        disabled={loading}
      />

      <Flex justify="flex-end" gap={2}>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          colorPalette="brand"
          loading={loading}
          disabled={!canSubmit}
          onClick={onSubmit}
        >
          Confirm move
        </Button>
      </Flex>
    </Stack>
  );
}

export function CustomerActionDialog({
  customer,
  buildings = [],
  actionType,
  actionProductId,
  newApartment,
  switchIpAddress,
  switchInstallationDate,
  switchInstallationTime,
  switchAssignmentMode,
  switchTechnicianId,
  cancelNotes,
  pauseStartDate,
  pauseDays,
  pauseReason,
  pauseMode,
  actionPackages,
  apartmentHistory,
  upgradeQuote,
  upgradeQuoteLoading,
  pendingUpgrade,
  cancellingPendingUpgrade,
  upgradePaymentMethod,
  actionPaymentFrequency,
  actionCustomPeriodDays,
  billingPreviewProduct,
  loading,
  dataLoading,
  onClose,
  onSubmit,
  onProductChange,
  onPaymentFrequencyChange,
  onCustomPeriodDaysChange,
  onPaymentMethodChange,
  onCancelPendingUpgrade,
  onApartmentChange,
  onSwitchIpChange,
  onSwitchInstallationDateChange,
  onSwitchInstallationTimeChange,
  onSwitchAssignmentModeChange,
  onSwitchTechnicianIdChange,
  onNotesChange,
  onPrepareReinstate,
  onPauseStartDateChange,
  onPauseDaysChange,
  onPauseReasonChange,
  onPauseModeChange,
}: Props) {
  function validateCancelStep1(): boolean {
    if (!cancelNotes.trim()) {
      toaster.create({
        title: "Reason for cancellation is required",
        type: "error",
      });
      return false;
    }
    return true;
  }

  const pauseBalance = resolvePauseBalance(customer);
  const pauseDayCount = Math.max(0, Math.floor(Number(pauseDays) || 0));
  const pauseEndDate =
    pauseStartDate && pauseDayCount > 0
      ? addCalendarDays(pauseStartDate, pauseDayCount)
      : "";
  const indefinitePause = pauseMode === "indefinite";
  const pauseFormValid = indefinitePause
    ? pauseReason.trim().length > 0
    : !pauseBalance.exhausted &&
      pauseReason.trim().length > 0 &&
      Boolean(pauseStartDate) &&
      pauseDayCount >= 1 &&
      pauseDayCount <= pauseBalance.remaining;
  const pauseRemainingAfter = Math.max(0, pauseBalance.remaining - pauseDayCount);
  const pauseCreditedDue = pauseDayCount
    ? addCalendarDays(customer?.tispDueDate || pauseEndDate || pauseStartDate, pauseDayCount)
    : null;
  const [cancelStep, setCancelStep] = useState<1 | 2>(1);
  const [reinstateStep, setReinstateStep] = useState<1 | 2>(1);
  const [reinstateBilling, setReinstateBilling] = useState<ReinstateBillingPreview | null>(null);
  const [reinstateBillingError, setReinstateBillingError] = useState("");
  const [reinstateBillingLoading, setReinstateBillingLoading] = useState(false);
  const [deleteStep, setDeleteStep] = useState<1 | 2>(1);

  useEffect(() => {
    setCancelStep(1);
    setReinstateStep(1);
    setDeleteStep(1);
  }, [actionType, customer?.id]);

  useEffect(() => {
    if (actionType !== "reinstate" || !customer?.id) return;
    let cancelled = false;
    setReinstateBilling(null);
    setReinstateBillingError("");
    setReinstateBillingLoading(true);
    api
      .previewReinstateCustomer(customer.id)
      .then((res) => {
        if (!cancelled) setReinstateBilling(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setReinstateBillingError(
            err instanceof Error ? err.message : "Could not check Zoho Books"
          );
        }
      })
      .finally(() => {
        if (!cancelled) setReinstateBillingLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [actionType, customer?.id]);

  if (!actionType) return null;

  const subtitle =
    customer && actionType !== "history"
      ? `${formatTitleCase(customer.fullName)} · ${customer.customerNumber}`
      : undefined;

  let title = "";
  if (actionType === "upgrade") title = "Upgrade package";
  if (actionType === "downgrade") title = "Downgrade package";
  if (actionType === "changePaymentFrequency") title = "Update frequency";
  if (actionType === "switch") {
    title = isShopPremise(customer) ? "Move unit" : "Move apartment";
  }
  if (actionType === "disconnect") title = "Suspend on TISP";
  if (actionType === "pause") {
    title = indefinitePause ? "Pause indefinitely" : "Pause service";
  }
  if (actionType === "resume") title = "Resume service";
  if (actionType === "restart") title = "Restart service";
  if (actionType === "cancel") {
    title = isShopPremise(customer)
      ? "Cancel & release shop"
      : "Cancel & release apartment";
  }
  if (actionType === "reinstate") title = "Reinstate customer";
  if (actionType === "deletePermanent") title = "Wipe local records";
  if (actionType === "history") {
    title = isShopPremise(customer)
      ? `Occupancy history — ${customer?.apartmentNumber ?? ""}`
      : `Apartment history — ${customer?.apartmentNumber ?? ""}`;
  }

  const isPackageChange = actionType === "upgrade" || actionType === "downgrade";
  const isBillingChange = actionType === "changePaymentFrequency";

  return (
    <ModalShell
      open
      onClose={onClose}
      draftScope={customer ? `${actionType}:${customer.id}` : actionType}
      maxW={
        actionType === "history"
          ? "56rem"
          : isPackageChange || isBillingChange
            ? "36rem"
            : "32rem"
      }
    >
      <ModalHeader title={title} subtitle={subtitle} compact={isPackageChange || isBillingChange} />

      <Box
        px={isPackageChange || isBillingChange ? 4 : 5}
        py={isPackageChange || isBillingChange ? 3 : 5}
        w="full"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {(actionType === "upgrade" || actionType === "downgrade") && customer ? (
          <PackageChangeForm
            mode={actionType}
            customer={customer}
            packages={actionPackages}
            productId={actionProductId}
            paymentFrequency={actionPaymentFrequency}
            customPeriodDays={actionCustomPeriodDays}
            upgradeQuote={upgradeQuote}
            upgradeQuoteLoading={upgradeQuoteLoading}
            pendingUpgrade={pendingUpgrade}
            cancellingPending={cancellingPendingUpgrade}
            paymentMethod={upgradePaymentMethod}
            loading={loading}
            dataLoading={dataLoading}
            onProductChange={onProductChange}
            onPaymentFrequencyChange={onPaymentFrequencyChange}
            onCustomPeriodDaysChange={onCustomPeriodDaysChange}
            onPaymentMethodChange={onPaymentMethodChange}
            onCancelPendingUpgrade={onCancelPendingUpgrade}
            onSubmit={onSubmit}
            onCancel={onClose}
          />
        ) : null}

        {actionType === "changePaymentFrequency" && customer ? (
          <PaymentFrequencyForm
            customer={customer}
            paymentFrequency={actionPaymentFrequency}
            customPeriodDays={actionCustomPeriodDays}
            previewProduct={billingPreviewProduct}
            loading={loading}
            dataLoading={dataLoading}
            onPaymentFrequencyChange={onPaymentFrequencyChange}
            onCustomPeriodDaysChange={onCustomPeriodDaysChange}
            onSubmit={onSubmit}
            onCancel={onClose}
          />
        ) : null}

        {actionType === "switch" && customer ? (
          <MoveApartmentForm
            customer={customer}
            building={buildings.find((b) => b.id === customer.buildingId)}
            newApartment={newApartment}
            switchIpAddress={switchIpAddress}
            installationDate={switchInstallationDate}
            installationTime={switchInstallationTime}
            assignmentMode={switchAssignmentMode}
            technicianId={switchTechnicianId}
            loading={loading}
            onApartmentChange={onApartmentChange}
            onSwitchIpChange={onSwitchIpChange}
            onInstallationDateChange={onSwitchInstallationDateChange}
            onInstallationTimeChange={onSwitchInstallationTimeChange}
            onAssignmentModeChange={onSwitchAssignmentModeChange}
            onTechnicianIdChange={onSwitchTechnicianIdChange}
            onSubmit={onSubmit}
            onClose={onClose}
          />
        ) : null}

        {actionType === "pause" ? (
          <Stack gap={4}>
            <Flex gap={2}>
              <Button
                size="sm"
                variant={indefinitePause ? "outline" : "solid"}
                colorPalette="blue"
                onClick={() => onPauseModeChange("away")}
                disabled={pauseBalance.exhausted}
              >
                Away for set days
              </Button>
              <Button
                size="sm"
                variant={indefinitePause ? "solid" : "outline"}
                colorPalette="purple"
                onClick={() => onPauseModeChange("indefinite")}
              >
                Pause indefinitely
              </Button>
            </Flex>
            {indefinitePause ? (
              <Text fontSize="sm" color="fg.muted">
                Stops internet, ONU, IPTV when linked, and DSTV billing. The recurring invoice stops until you restart the service. This does not use pause days.
              </Text>
            ) : pauseBalance.exhausted ? (
              <Box
                borderWidth="1px"
                borderColor="red.200"
                bg="red.50"
                borderRadius="md"
                px={3}
                py={2}
              >
                <Text fontSize="sm" color="red.800">
                  Pause days exhausted ({pauseBalance.used} of {pauseBalance.allowance} used). A new allowance starts after the next payment. Use pause indefinitely if the hold has no return date.
                </Text>
              </Box>
            ) : (
              <Text fontSize="sm" color="fg.muted">
                Stops internet now. {pauseBalance.used > 0
                  ? `${pauseBalance.remaining} of ${pauseBalance.allowance} pause days left this period.`
                  : `${pauseBalance.allowance} pause days left this period.`}
              </Text>
            )}
            {indefinitePause ? null : (
              <>
                <Field.Root required>
                  <Field.Label>Pause start date</Field.Label>
                  <Input
                    type="date"
                    value={pauseStartDate}
                    disabled={pauseBalance.exhausted}
                    onChange={(e) => onPauseStartDateChange(e.target.value)}
                  />
                </Field.Root>
                <Field.Root required>
                  <Field.Label>Number of days</Field.Label>
                  <Input
                    type="number"
                    min={1}
                    max={pauseBalance.remaining || undefined}
                    step={1}
                    value={pauseDays}
                    disabled={pauseBalance.exhausted}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === "") {
                        onPauseDaysChange("");
                        return;
                      }
                      const next = Math.floor(Number(raw));
                      if (!Number.isFinite(next) || next < 1) {
                        onPauseDaysChange("");
                        return;
                      }
                      const cap = Math.max(1, pauseBalance.remaining);
                      onPauseDaysChange(String(Math.min(next, cap)));
                    }}
                    placeholder={
                      pauseBalance.remaining > 0
                        ? `1–${pauseBalance.remaining}`
                        : undefined
                    }
                  />
                  {pauseEndDate && !pauseBalance.exhausted ? (
                    <Field.HelperText>
                      Return {formatDateOnly(pauseEndDate)}
                    </Field.HelperText>
                  ) : null}
                </Field.Root>
                {pauseDayCount > 0 && !pauseBalance.exhausted ? (
                  <Box
                    borderWidth="1px"
                    borderColor={pauseDayCount > pauseBalance.remaining ? "red.200" : "blue.200"}
                    bg={pauseDayCount > pauseBalance.remaining ? "red.50" : "blue.50"}
                    borderRadius="md"
                    px={3}
                    py={2}
                  >
                    <Text
                      fontSize="sm"
                      color={pauseDayCount > pauseBalance.remaining ? "red.800" : "blue.800"}
                    >
                      {pauseDayCount > pauseBalance.remaining
                        ? `Only ${pauseBalance.remaining} day${pauseBalance.remaining === 1 ? "" : "s"} remaining.`
                        : pauseRemainingAfter > 0
                          ? `${pauseRemainingAfter} day${pauseRemainingAfter === 1 ? "" : "s"} remaining after this stay. Credited on the next subscription${
                              pauseCreditedDue ? ` (due ${formatDateOnly(pauseCreditedDue)})` : ""
                            }.`
                          : `Last ${pauseCreditLabel(pauseDayCount)} of the allowance. Credited on the next subscription${
                              pauseCreditedDue ? ` (due ${formatDateOnly(pauseCreditedDue)})` : ""
                            }.`}
                    </Text>
                  </Box>
                ) : null}
              </>
            )}
            <Field.Root required>
              <Field.Label>Reason for pause</Field.Label>
              <Input
                value={pauseReason}
                onChange={(e) => onPauseReasonChange(e.target.value)}
                placeholder={
                  indefinitePause
                    ? "e.g. Moving out for now, construction, extended travel…"
                    : "e.g. Travelling abroad, renovation…"
                }
                disabled={!indefinitePause && pauseBalance.exhausted}
              />
            </Field.Root>
            <Flex justify="flex-end" gap={2}>
              <Button variant="ghost" onClick={onClose}>
                Keep active
              </Button>
              <Button
                colorPalette={indefinitePause ? "purple" : "blue"}
                loading={loading}
                disabled={!pauseFormValid}
                onClick={onSubmit}
              >
                {indefinitePause ? "Pause indefinitely" : "Pause service"}
              </Button>
            </Flex>
          </Stack>
        ) : null}

        {actionType === "restart" ? (
          <Stack gap={4}>
            <Text fontSize="sm" color="fg.muted">
              Turns services back on and resumes the recurring invoice.
              {customer?.pauseReason ? ` Paused because: ${customer.pauseReason}.` : ""}
            </Text>
            <Flex justify="flex-end" gap={2}>
              <Button variant="ghost" onClick={onClose}>
                Stay paused
              </Button>
              <Button colorPalette="purple" loading={loading} onClick={onSubmit}>
                Restart service
              </Button>
            </Flex>
          </Stack>
        ) : null}

        {actionType === "resume" ? (
          <Stack gap={4}>
            <Text fontSize="sm" color="fg.muted">
              Restores internet now.
              {pauseBalance.remaining > 0
                ? ` ${pauseBalance.remaining} of ${pauseBalance.allowance} pause days still remaining.`
                : ` ${exhaustedPauseDaysMessage(pauseBalance)}.`}
            </Text>
            <Flex justify="flex-end" gap={2}>
              <Button variant="ghost" onClick={onClose}>
                Stay paused
              </Button>
              <Button colorPalette="blue" loading={loading} onClick={onSubmit}>
                Resume service
              </Button>
            </Flex>
          </Stack>
        ) : null}

        {actionType === "disconnect" ? (
          <Stack gap={4}>
            <Text fontSize="sm" color="fg.muted">
              Stops TISP access today. Zoho billing is unchanged.
            </Text>
            <Flex justify="flex-end" gap={2}>
              <Button variant="ghost" onClick={onClose}>
                Keep connected
              </Button>
              <Button colorPalette="orange" loading={loading} onClick={onSubmit}>
                Suspend on TISP
              </Button>
            </Flex>
          </Stack>
        ) : null}

        {actionType === "cancel" ? (
          cancelStep === 1 ? (
            <Stack gap={4}>
              <Field.Root w="full" required>
                <Field.Label>Reason for cancellation</Field.Label>
                <Input
                  value={cancelNotes}
                  onChange={(e) => onNotesChange(e.target.value)}
                  placeholder="e.g. Moved out, switched provider…"
                />
              </Field.Root>
              <CancelEquipmentNotice customer={customer} />
              <Flex justify="flex-end" gap={2}>
                <Button variant="ghost" onClick={onClose}>
                  Keep subscription
                </Button>
                <Button
                  colorPalette="red"
                  onClick={() => {
                    if (!validateCancelStep1()) return;
                    setCancelStep(2);
                  }}
                >
                  Continue
                </Button>
              </Flex>
            </Stack>
          ) : (
            <Stack gap={4}>
              <Text fontSize="sm" color="fg.muted">
                Cancel <strong>{formatTitleCase(customer?.fullName)}</strong> (
                {customer?.customerNumber})? The{" "}
                {isShopPremise(customer) ? "shop unit" : "apartment number"} is released for
                reuse. Service stops now. Equipment stays for one month. A cancelled customer
                can be reinstated later.
              </Text>
              <Flex justify="flex-end" gap={2}>
                <Button variant="ghost" onClick={() => setCancelStep(1)}>
                  Go back
                </Button>
                <Button colorPalette="red" loading={loading} onClick={onSubmit}>
                  Yes, cancel & release
                </Button>
              </Flex>
            </Stack>
          )
        ) : null}

        {actionType === "reinstate" ? (
          reinstateStep === 1 ? (
            <Stack gap={4}>
              <Text fontSize="sm" color="fg.muted">
                Zoho Books is checked before service is restored. An open invoice keeps its due
                date. The collection reminder is closed and the equipment stays in the{" "}
                {isShopPremise(customer) ? "shop" : "apartment"}.
              </Text>
              {reinstateBillingLoading ? (
                <Text fontSize="sm">Checking Zoho Books…</Text>
              ) : reinstateBillingError ? (
                <Text fontSize="sm" color="fg.error">
                  {reinstateBillingError}
                </Text>
              ) : reinstateBilling?.needsNewInvoice ? (
                <Text fontSize="sm">
                  No invoice was found in Zoho Books. Create an invoice and send it to reinstate
                  service. Service will be due {formatDateOnly(reinstateBilling.dueDate)}.
                </Text>
              ) : (
                <Text fontSize="sm">
                  {reinstateBilling?.note}{" "}
                  {reinstateBilling?.dueDate
                    ? `Service due ${formatDateOnly(reinstateBilling.dueDate)}.`
                    : ""}
                </Text>
              )}
              <Flex justify="flex-end" gap={2}>
                <Button variant="ghost" onClick={onClose}>
                  Keep cancelled
                </Button>
                <Button
                  colorPalette="blue"
                  disabled={
                    reinstateBillingLoading ||
                    Boolean(reinstateBillingError) ||
                    !reinstateBilling?.dueDate
                  }
                  onClick={() => {
                    onPrepareReinstate(reinstateBilling?.needsNewInvoice === true);
                    setReinstateStep(2);
                  }}
                >
                  {reinstateBilling?.needsNewInvoice ? "Create invoice and send" : "Continue"}
                </Button>
              </Flex>
            </Stack>
          ) : (
            <Stack gap={4}>
              <Text fontSize="sm" color="fg.muted">
                {reinstateBilling?.needsNewInvoice ? (
                  <>
                    Create a Zoho invoice for{" "}
                    <strong>{formatTitleCase(customer?.fullName)}</strong> (
                    {customer?.customerNumber}), email it, and reinstate service? Service due{" "}
                    {formatDateOnly(reinstateBilling?.dueDate)}.
                  </>
                ) : (
                  <>
                    Reinstate <strong>{formatTitleCase(customer?.fullName)}</strong> (
                    {customer?.customerNumber})? {reinstateBilling?.note} Service due{" "}
                    {formatDateOnly(reinstateBilling?.dueDate)}.
                  </>
                )}
              </Text>
              <Flex justify="flex-end" gap={2}>
                <Button variant="ghost" onClick={() => setReinstateStep(1)}>
                  Go back
                </Button>
                <Button colorPalette="blue" loading={loading} onClick={onSubmit}>
                  {reinstateBilling?.needsNewInvoice
                    ? "Create, send, and reinstate"
                    : "Yes, reinstate"}
                </Button>
              </Flex>
            </Stack>
          )
        ) : null}

        {actionType === "deletePermanent" ? (
          deleteStep === 1 ? (
            <Stack gap={4}>
              <Text fontSize="sm" color="red.700">
                Danger zone: permanently wipes this cancelled customer&apos;s local
                records (history, invoices cache, events). TISP and Zoho are not
                changed — use only for bad test data or after cancel when you must
                remove the row.
              </Text>
              <Flex justify="flex-end" gap={2}>
                <Button variant="ghost" onClick={onClose}>
                  Keep records
                </Button>
                <Button colorPalette="red" onClick={() => setDeleteStep(2)}>
                  Continue
                </Button>
              </Flex>
            </Stack>
          ) : (
            <Stack gap={4}>
              <Text fontSize="sm" color="red.700">
                Permanently wipe local records for{" "}
                <strong>{formatTitleCase(customer?.fullName)}</strong> (
                {customer?.customerNumber})? This cannot be undone.
              </Text>
              <Flex justify="flex-end" gap={2}>
                <Button variant="ghost" onClick={() => setDeleteStep(1)}>
                  Go back
                </Button>
                <Button colorPalette="red" loading={loading} onClick={onSubmit}>
                  Yes, wipe local records
                </Button>
              </Flex>
            </Stack>
          )
        ) : null}

        {actionType === "history" ? (
          <Stack gap={4}>
            {dataLoading ? (
              <ApartmentHistoryTimelineSkeleton steps={4} />
            ) : (
              <ApartmentHistoryTimeline
                entries={apartmentHistory}
                highlightCustomerId={customer?.id}
                emptyMessage={`No occupancy history for ${isShopPremise(customer) ? "shop" : "apartment"} ${customer?.apartmentNumber ?? ""}`}
              />
            )}

            <Flex justify="flex-end">
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
            </Flex>
          </Stack>
        ) : null}
      </Box>
    </ModalShell>
  );
}
