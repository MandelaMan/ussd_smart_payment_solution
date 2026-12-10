import { useEffect, useMemo, useState } from "react";
import { Box, Button, Field, Flex, Stack, Text } from "@chakra-ui/react";
import { ModalShell } from "../ui/ModalShell";
import { SelectField } from "../ui/SelectField";
import { formatTitleCase } from "../../lib/formatText";
import { api, type Customer, type IptvPackage } from "../../lib/api";

type Props = {
  customers: Customer[];
  packageId: string;
  loading: boolean;
  onPackageIdChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
};

function packageLabel(pkg: IptvPackage) {
  const name = pkg.name || pkg.id || "Package";
  if (pkg.price == null) return name;
  return `${name} · ${pkg.currency} ${pkg.price}`;
}

export function CreateOnMediaServerDialog({
  customers,
  packageId,
  loading,
  onPackageIdChange,
  onClose,
  onSubmit,
}: Props) {
  const [packages, setPackages] = useState<IptvPackage[]>([]);
  const [packagesLoading, setPackagesLoading] = useState(false);
  const [packagesError, setPackagesError] = useState<string | null>(null);

  useEffect(() => {
    if (!customers.length) return;
    let cancelled = false;
    setPackagesLoading(true);
    setPackagesError(null);
    void api
      .getIptvPackages()
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res.packages) ? res.packages : [];
        const active = list.filter((pkg) => pkg.active !== false && pkg.id);
        setPackages(active.length ? active : list.filter((pkg) => pkg.id));
      })
      .catch((err) => {
        if (cancelled) return;
        setPackages([]);
        setPackagesError(
          err instanceof Error ? err.message : "Could not load media-server packages"
        );
      })
      .finally(() => {
        if (!cancelled) setPackagesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [customers.length]);

  const single = customers.length === 1 ? customers[0] : null;
  const alreadyOnServer = useMemo(
    () => customers.filter((c) => Boolean(c.iptvUserId)).length,
    [customers]
  );

  if (!customers.length) return null;

  return (
    <ModalShell open onClose={loading ? () => undefined : onClose} maxW="28rem">
      <Box px={5} pt={5} pb={4} pr={12} borderBottomWidth="1px" borderColor="border.muted">
        <Text fontSize="lg" fontWeight="semibold" color="fg">
          Create on media server
        </Text>
        <Text fontSize="sm" color="fg.muted" mt={1}>
          {single
            ? `${formatTitleCase(single.fullName)} · ${single.customerNumber}`
            : `${customers.length} Apartonet customers`}
        </Text>
      </Box>

      <Stack gap={4} px={5} py={4}>
        <Box
          bg="teal.50"
          border="1px solid"
          borderColor="teal.100"
          borderRadius="md"
          px={3}
          py={3}
          fontSize="sm"
          color="teal.900"
        >
          Provisions real Startlyx IPTV accounts (not test users). Username is the
          customer number. Only Apartonet / Apartonet + DSTV customers are included.
          {alreadyOnServer > 0
            ? ` ${alreadyOnServer} already linked will be re-subscribed if needed.`
            : ""}
        </Box>

        <Field.Root required>
          <Field.Label>Startlyx package</Field.Label>
          <SelectField
            disabled={loading || packagesLoading}
            isLoading={packagesLoading}
            fieldProps={{
              value: packageId,
              onChange: (e) => onPackageIdChange(String(e.target.value)),
              "aria-label": "Startlyx package",
            }}
          >
            <option value="">
              {packagesLoading ? "Loading packages…" : "Select a package"}
            </option>
            {packages.map((pkg) => (
              <option key={String(pkg.id)} value={String(pkg.id)}>
                {packageLabel(pkg)}
              </option>
            ))}
          </SelectField>
          {packagesError ? (
            <Text fontSize="xs" color="red.600" mt={1}>
              {packagesError}
            </Text>
          ) : (
            <Text fontSize="xs" color="fg.muted" mt={1}>
              Duration follows each customer&apos;s billing frequency.
            </Text>
          )}
        </Field.Root>

        <Flex justify="flex-end" gap={2}>
          <Button variant="ghost" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button
            colorPalette="teal"
            loading={loading}
            disabled={!packageId.trim() || packagesLoading}
            onClick={onSubmit}
          >
            {single
              ? "Create on media server"
              : `Create ${customers.length} on media server`}
          </Button>
        </Flex>
      </Stack>
    </ModalShell>
  );
}
