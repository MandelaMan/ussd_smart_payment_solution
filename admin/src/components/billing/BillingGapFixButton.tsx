import { useState, type MouseEvent } from "react";
import { Box, Button, Dialog, Stack, Text } from "@chakra-ui/react";
import { useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import type { GapFix } from "../../lib/billingGapGuidance";
import { AppDialog } from "../ui/AppDialog";
import { toaster } from "../ui/toaster";

type Props = {
  fix: GapFix;
  customerId: number;
  customerNumber: string;
  canAct: boolean;
  size?: "xs" | "sm";
  variant?: "solid" | "outline";
  onComplete?: () => void;
  onOpenPayments?: () => void;
};

export function BillingGapFixButton({
  fix,
  customerId,
  customerNumber,
  canAct,
  size = "xs",
  variant = "solid",
  onComplete,
  onOpenPayments,
}: Props) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [acting, setActing] = useState(false);

  if (!canAct) {
    return (
      <Text fontSize="xs" color="fg.muted" fontWeight="medium">
        {fix.label}
      </Text>
    );
  }

  function openCustomer() {
    navigate(
      `/customers?q=${encodeURIComponent(customerNumber)}&customer=${customerId}`
    );
  }

  async function run() {
    if (fix.kind === "navigate") {
      openCustomer();
      return;
    }
    if (fix.kind === "payments") {
      setOpen(false);
      onOpenPayments?.();
      return;
    }

    setActing(true);
    try {
      const result = await api.executeReconciliationAction(customerId, fix.action);
      toaster.success({ title: result.message || `${fix.label} completed` });
      setOpen(false);
      onComplete?.();
    } catch (e) {
      toaster.error({
        title: "Could not fix this gap",
        description: e instanceof Error ? e.message : "Unknown error",
      });
    } finally {
      setActing(false);
    }
  }

  function start(event: MouseEvent) {
    event.stopPropagation();
    if (fix.kind === "payments") {
      onOpenPayments?.();
      return;
    }
    setOpen(true);
  }

  return (
    <Box display="inline-flex" onClick={(event) => event.stopPropagation()}>
      <Button
        size={size}
        variant={variant}
        colorPalette={fix.danger ? "red" : "brand"}
        onClick={start}
      >
        {fix.label}
      </Button>
      <AppDialog open={open} onOpenChange={(details) => setOpen(details.open)} maxW="md">
        <Box px={5} py={3.5} pr={12} borderBottomWidth="1px" borderColor="border.muted">
          <Text fontSize="lg" fontWeight="semibold" lineHeight="1.25">
            {fix.label}
          </Text>
        </Box>
        <Dialog.Body px={5} pt={3} pb={2}>
          <Stack gap={2}>
            <Text fontSize="sm">{fix.summary}</Text>
            <Text fontSize="sm" color="fg.muted">
              {fix.effect}
            </Text>
          </Stack>
        </Dialog.Body>
        <Dialog.Footer px={5} py={3} gap={2}>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={acting}>
            Cancel
          </Button>
          <Button
            colorPalette={fix.danger ? "red" : "brand"}
            loading={acting}
            onClick={() => void run()}
          >
            {fix.label}
          </Button>
        </Dialog.Footer>
      </AppDialog>
    </Box>
  );
}
