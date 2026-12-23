import { useEffect, useState } from "react";
import { Button, Dialog, Stack, Text } from "@chakra-ui/react";
import { AppDialog } from "../ui/AppDialog";
import { api, formatCurrency, type ZohoInvoice } from "../../lib/api";
import { toaster } from "../ui/toaster";

type Target =
  | { kind: "customer"; customerId: number; invoice: ZohoInvoice }
  | { kind: "agency"; agencyId: number; invoice: ZohoInvoice };

type Props = {
  target: Target | null;
  onClose: () => void;
  onSent?: () => void;
};

export function InvoiceStkPromptDialog({ target, onClose, onSent }: Props) {
  const [sending, setSending] = useState(false);
  const [config, setConfig] = useState<{
    testPhone: string | null;
    testOverride: boolean;
    liveAmount: boolean;
  } | null>(null);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    void api
      .getInvoiceStkConfig()
      .then((res) => {
        if (!cancelled) setConfig(res);
      })
      .catch(() => {
        if (!cancelled) {
          setConfig({ testPhone: null, testOverride: false, liveAmount: true });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [target]);

  const invoice = target?.invoice;
  const promptAmount = invoice?.balanceDue != null ? invoice.balanceDue : null;

  async function sendPrompt() {
    if (!target) return;
    setSending(true);
    try {
      const res =
        target.kind === "customer"
          ? await api.promptCustomerInvoiceStk(target.customerId, target.invoice.id)
          : await api.promptAgencyInvoiceStk(target.agencyId, target.invoice.id);
      toaster.create({
        title: "M-Pesa prompt sent",
        description: `STK push sent to ${res.payment.phone} for ${formatCurrency(res.payment.amount)}.`,
        type: "success",
      });
      onSent?.();
      onClose();
    } catch (e) {
      toaster.create({
        title: e instanceof Error ? e.message : "Failed to send M-Pesa prompt",
        type: "error",
      });
    } finally {
      setSending(false);
    }
  }

  return (
    <AppDialog
      open={Boolean(target)}
      onOpenChange={(details) => {
        if (!details.open && !sending) onClose();
      }}
      maxW="sm"
      showCloseButton
    >
      <Dialog.Header borderBottomWidth="1px" borderColor="border.muted" px={5} py={3.5} pr={12}>
        <Dialog.Title fontSize="lg">Send Mpesa prompt</Dialog.Title>
      </Dialog.Header>
      <Dialog.Body px={5} py={4}>
        <Stack gap={2}>
          <Text fontSize="sm">
            Send an M-Pesa STK prompt for unpaid invoice{" "}
            <Text as="span" fontFamily="mono" fontWeight="semibold">
              {invoice?.invoiceNumber || invoice?.id || "—"}
            </Text>
            .
          </Text>
          <Text fontSize="sm" color="fg.muted">
            Balance due {invoice?.balanceDue != null ? formatCurrency(invoice.balanceDue) : "—"}.
            {promptAmount != null
              ? ` The prompt will request ${formatCurrency(promptAmount)}. The customer only enters the M-Pesa PIN.`
              : " The prompt will request the invoice balance. The customer only enters the M-Pesa PIN."}
          </Text>
          <Text fontSize="sm">
            {!config
              ? "Checking which phone will receive the prompt…"
              : config.testOverride
                ? (
                  <>
                    Prompt phone:{" "}
                    <Text as="span" fontWeight="semibold">
                      {config.testPhone || "0701057515"}
                    </Text>
                    {" "}
                    (test number — not the customer’s phone on file).
                  </>
                )
                : "The prompt will be sent to the customer or agency phone on file."}
          </Text>
        </Stack>
      </Dialog.Body>
      <Dialog.Footer px={5} py={4} borderTopWidth="1px" borderColor="border.muted" gap={2}>
        <Button variant="ghost" onClick={onClose} disabled={sending}>
          Cancel
        </Button>
        <Button colorPalette="brand" loading={sending} onClick={() => void sendPrompt()}>
          Send prompt
        </Button>
      </Dialog.Footer>
    </AppDialog>
  );
}
