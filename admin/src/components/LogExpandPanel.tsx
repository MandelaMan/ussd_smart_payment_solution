import { useEffect, useState } from "react";
import { Box, Grid, Text } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { api, formatDateTime, type ApiCallLog } from "../lib/api";

function JsonBlock({ value, compact = false }: { value: unknown; compact?: boolean }) {
  let text = "—";
  if (value != null) {
    if (typeof value === "string") {
      text = compact
        ? value.replace(/":\s+/g, '":').replace(/,\s+/g, ",")
        : value;
    } else {
      text = compact
        ? JSON.stringify(value).replace(/":\s+/g, '":').replace(/,\s+/g, ",")
        : JSON.stringify(value, null, 2);
    }
  }

  return (
    <Box
      as="pre"
      fontSize="xs"
      bg="bg.subtle"
      border="1px solid"
      borderColor="border.muted"
      borderRadius="md"
      p={{ base: 2, md: 3 }}
      overflowX="auto"
      whiteSpace="pre-wrap"
      wordBreak="break-word"
      maxH={{ base: "220px", md: "320px" }}
      overflowY="auto"
    >
      {text}
    </Box>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box>
      <Text fontSize="xs" fontWeight="semibold" color="fg.muted" mb={0.5}>
        {label}
      </Text>
      <Text fontSize="sm">{children}</Text>
    </Box>
  );
}

export function LogExpandPanel({ log }: { log: ApiCallLog }) {
  const payloadsIncluded = log.requestPayload !== undefined || log.responsePayload !== undefined;
  const [payloads, setPayloads] = useState<Pick<ApiCallLog, "requestPayload" | "responsePayload"> | null>(
    payloadsIncluded
      ? { requestPayload: log.requestPayload, responsePayload: log.responsePayload }
      : null
  );
  const [payloadError, setPayloadError] = useState("");

  useEffect(() => {
    if (log.requestPayload !== undefined || log.responsePayload !== undefined) {
      setPayloads({ requestPayload: log.requestPayload, responsePayload: log.responsePayload });
      setPayloadError("");
      return;
    }
    let alive = true;
    setPayloads(null);
    setPayloadError("");
    void api
      .getLog(log.id)
      .then((res) => {
        if (!alive) return;
        setPayloads({
          requestPayload: res.log.requestPayload,
          responsePayload: res.log.responsePayload,
        });
      })
      .catch((err) => {
        if (!alive) return;
        setPayloadError(err instanceof Error ? err.message : "Could not load this log");
      });
    return () => {
      alive = false;
    };
  }, [log]);

  return (
    <Box bg="bg.subtle" borderRadius="md" p={{ base: 2, md: 4 }} w="full">
      <Grid
        templateColumns={{ base: "1fr 1fr", md: "repeat(3, 1fr)" }}
        gap={{ base: 2, md: 4 }}
        mb={{ base: 2.5, md: 4 }}
      >
        <Field label="Service">{log.service.toUpperCase()}</Field>
        <Field label="Operation">{log.operation}</Field>
        <Field label="Called">{formatDateTime(log.createdAt)}</Field>
        <Field label="HTTP status">{log.httpStatus ?? "—"}</Field>
        <Field label="Customer">{log.customerNumber ?? "—"}</Field>
        <Field label="Reference">{log.referenceId ?? "—"}</Field>
        <Field label="Retries">{log.retryCount}</Field>
      </Grid>

      {log.errorMessage ? (
        <Box mb={{ base: 2.5, md: 4 }}>
          <Text fontSize="xs" fontWeight="semibold" color="red.600" mb={1}>
            Error
          </Text>
          <Text fontSize="sm" color="red.700">
            {log.errorMessage}
          </Text>
        </Box>
      ) : null}

      <Grid templateColumns={{ base: "1fr", lg: "1fr 1fr" }} gap={{ base: 2.5, md: 4 }}>
        <Box minW={0}>
          <Text fontSize="xs" fontWeight="semibold" color="fg.muted" mb={1}>
            Request payload
          </Text>
          {payloadError ? (
            <Text fontSize="sm" color="red.600">
              {payloadError}
            </Text>
          ) : payloads ? (
            <JsonBlock
              value={payloads.requestPayload}
              compact={log.service === "tisp"}
            />
          ) : (
            <Text fontSize="sm" color="fg.muted">
              Loading request…
            </Text>
          )}
        </Box>
        <Box minW={0}>
          <Text fontSize="xs" fontWeight="semibold" color="fg.muted" mb={1}>
            Response
          </Text>
          {payloads ? (
            <JsonBlock
              value={payloads.responsePayload}
              compact={log.service === "tisp"}
            />
          ) : payloadError ? null : (
            <Text fontSize="sm" color="fg.muted">
              Loading response…
            </Text>
          )}
        </Box>
      </Grid>
    </Box>
  );
}
