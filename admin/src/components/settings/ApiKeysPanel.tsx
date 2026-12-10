import { useEffect, useMemo, useState } from "react";
import { FiCopy } from "react-icons/fi";
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Field,
  Flex,
  IconButton,
  Input,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { api, type ApiKeyRecord, type ApiKeyScope } from "../../lib/api";
import { useAuth } from "../../lib/authContext";
import { toaster } from "../ui/toaster";
import { PageErrorBanner } from "../ui/pageLayout";

type CreatedSecret = {
  secret: string;
  prefix: string;
  warning: string;
};

const EXPIRY_OPTIONS = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
  { value: "never", label: "No expiry" },
];

function statusColor(status: ApiKeyRecord["status"]) {
  if (status === "active") return "green";
  if (status === "expired") return "orange";
  return "red";
}

export function ApiKeysPanel() {
  const { user } = useAuth();
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [scopes, setScopes] = useState<ApiKeyScope[]>([]);
  const [owners, setOwners] = useState<Array<{ id: number; name: string; email: string }>>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [ownerUserId, setOwnerUserId] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<string[]>([]);
  const [expiresInDays, setExpiresInDays] = useState("90");
  const [rateLimit, setRateLimit] = useState("60");
  const [allowedIps, setAllowedIps] = useState("");
  const [created, setCreated] = useState<CreatedSecret | null>(null);

  const groupedScopes = useMemo(() => {
    const groups = new Map<string, ApiKeyScope[]>();
    for (const scope of scopes) {
      const list = groups.get(scope.group) || [];
      list.push(scope);
      groups.set(scope.group, list);
    }
    return [...groups.entries()];
  }, [scopes]);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await api.listApiKeys();
      setKeys(res.keys);
      setScopes(res.scopes);
      setOwners(res.owners);
      setCanManage(res.canManage);
      setOwnerUserId((current) => {
        if (current) return current;
        if (user && res.owners.some((owner) => owner.id === user.id)) return String(user.id);
        return res.owners[0] ? String(res.owners[0].id) : "";
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load API keys");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function toggleScope(key: string, checked: boolean) {
    setSelectedScopes((current) =>
      checked ? [...new Set([...current, key])] : current.filter((item) => item !== key)
    );
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toaster.create({ title: "Copied", type: "success" });
    } catch {
      toaster.create({ title: "Could not copy", type: "error" });
    }
  }

  async function onCreate() {
    setSaving(true);
    setError("");
    try {
      const ips = allowedIps
        .split(/[\s,]+/)
        .map((ip) => ip.trim())
        .filter(Boolean);
      const res = await api.createApiKey({
        name: name.trim(),
        description: description.trim() || undefined,
        ownerUserId: ownerUserId ? Number(ownerUserId) : undefined,
        scopes: selectedScopes,
        allowedIps: ips,
        rateLimitPerMinute: Number(rateLimit) || 60,
        expiresInDays: expiresInDays === "never" ? null : Number(expiresInDays),
      });
      setCreated({ secret: res.secret, prefix: res.key.prefix, warning: res.warning });
      setName("");
      setDescription("");
      setSelectedScopes([]);
      setAllowedIps("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the API key");
    } finally {
      setSaving(false);
    }
  }

  async function onRevoke(key: ApiKeyRecord) {
    if (!window.confirm(`Revoke ${key.name}? Calls using this key will stop immediately.`)) return;
    try {
      await api.revokeApiKey(key.id);
      toaster.create({ title: "API key revoked", type: "success" });
      await load();
    } catch (err) {
      toaster.create({
        title: err instanceof Error ? err.message : "Could not revoke the key",
        type: "error",
      });
    }
  }

  async function onRotate(key: ApiKeyRecord) {
    if (!window.confirm(`Rotate ${key.name}? The current secret stops working as soon as the new one is created.`)) {
      return;
    }
    try {
      const res = await api.rotateApiKey(key.id);
      setCreated({ secret: res.secret, prefix: res.key.prefix, warning: res.warning });
      toaster.create({ title: "API key rotated", type: "success" });
      await load();
    } catch (err) {
      toaster.create({
        title: err instanceof Error ? err.message : "Could not rotate the key",
        type: "error",
      });
    }
  }

  const baseUrl = `${window.location.origin}/api/v1`;

  return (
    <Stack gap={5}>
      {error ? <PageErrorBanner>{error}</PageErrorBanner> : null}

      {created ? (
        <Box border="1px solid" borderColor="orange.300" borderRadius="lg" p={3} bg="orange.50">
          <Stack gap={2}>
            <Text fontSize="sm" fontWeight="semibold">
              {created.warning}
            </Text>
            <Flex gap={2} align="center">
              <Text fontSize="sm" fontFamily="mono" wordBreak="break-all" flex="1">
                {created.secret}
              </Text>
              <IconButton
                aria-label="Copy API key"
                size="xs"
                variant="ghost"
                onClick={() => copy(created.secret)}
              >
                <FiCopy size={14} />
              </IconButton>
            </Flex>
            <Text fontSize="xs" color="fg.muted" fontFamily="mono">
              {`curl -H "Authorization: Bearer ${created.prefix}…" ${baseUrl}/me`}
            </Text>
          </Stack>
        </Box>
      ) : null}

      {canManage ? (
        <Box border="1px solid" borderColor="border.muted" borderRadius="lg" p={4}>
          <Stack gap={3}>
            <Text fontWeight="semibold" fontSize="sm">
              New key
            </Text>
            <Field.Root>
              <Field.Label>Name</Field.Label>
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Support agent"
                maxLength={80}
              />
            </Field.Root>
            <Field.Root>
              <Field.Label>What it is for</Field.Label>
              <Input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Read-only customer lookup for the desk bot"
                maxLength={400}
              />
            </Field.Root>
            {owners.length ? (
              <Field.Root>
                <Field.Label>Owner</Field.Label>
                <select
                  value={ownerUserId}
                  onChange={(event) => setOwnerUserId(event.target.value)}
                  style={{
                    width: "100%",
                    padding: "8px 10px",
                    borderRadius: "8px",
                    border: "1px solid var(--chakra-colors-border-muted)",
                    background: "transparent",
                  }}
                >
                  {owners.map((owner) => (
                    <option key={owner.id} value={owner.id}>
                      {owner.name} ({owner.email})
                    </option>
                  ))}
                </select>
              </Field.Root>
            ) : null}
            <Stack gap={3}>
              {groupedScopes.map(([group, items]) => (
                <Stack key={group} gap={2}>
                  <Text fontSize="xs" fontWeight="semibold" color="fg.muted">
                    {group}
                  </Text>
                  {items.map((scope) => (
                    <Checkbox.Root
                      key={scope.key}
                      checked={selectedScopes.includes(scope.key)}
                      onCheckedChange={(details) => toggleScope(scope.key, details.checked === true)}
                      alignItems="flex-start"
                      gap={2}
                    >
                      <Checkbox.HiddenInput />
                      <Checkbox.Control mt={0.5} />
                      <Box>
                        <Text fontSize="sm">{scope.label}</Text>
                        <Text fontSize="xs" color="fg.muted">
                          {scope.description}
                        </Text>
                      </Box>
                    </Checkbox.Root>
                  ))}
                </Stack>
              ))}
            </Stack>
            <Flex gap={3} wrap="wrap">
              <Field.Root maxW="180px">
                <Field.Label>Expires</Field.Label>
                <select
                  value={expiresInDays}
                  onChange={(event) => setExpiresInDays(event.target.value)}
                  style={{
                    width: "100%",
                    padding: "8px 10px",
                    borderRadius: "8px",
                    border: "1px solid var(--chakra-colors-border-muted)",
                    background: "transparent",
                  }}
                >
                  {EXPIRY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </Field.Root>
              <Field.Root maxW="180px">
                <Field.Label>Requests / minute</Field.Label>
                <Input
                  value={rateLimit}
                  onChange={(event) => setRateLimit(event.target.value)}
                  inputMode="numeric"
                />
              </Field.Root>
            </Flex>
            <Field.Root>
              <Field.Label>Allowed IPs</Field.Label>
              <Textarea
                value={allowedIps}
                onChange={(event) => setAllowedIps(event.target.value)}
                placeholder="Leave empty to allow any address"
                rows={2}
              />
            </Field.Root>
            <Button
              alignSelf="flex-start"
              onClick={() => void onCreate()}
              loading={saving}
              disabled={name.trim().length < 2 || selectedScopes.length === 0}
            >
              Create key
            </Button>
          </Stack>
        </Box>
      ) : null}

      <Stack gap={2}>
        {loading ? <Text fontSize="sm">Loading keys…</Text> : null}
        {!loading && keys.length === 0 ? (
          <Text fontSize="sm" color="fg.muted">
            No API keys yet.
          </Text>
        ) : null}
        {keys.map((key) => (
          <Flex
            key={key.id}
            border="1px solid"
            borderColor="border.muted"
            borderRadius="lg"
            p={3}
            gap={3}
            justify="space-between"
            align={{ base: "stretch", md: "center" }}
            direction={{ base: "column", md: "row" }}
          >
            <Box minW={0}>
              <Flex gap={2} align="center" wrap="wrap">
                <Text fontWeight="medium" fontSize="sm">
                  {key.name}
                </Text>
                <Badge colorPalette={statusColor(key.status)}>{key.status}</Badge>
                <Text fontSize="xs" fontFamily="mono" color="fg.muted">
                  {key.prefix}
                </Text>
              </Flex>
              <Text fontSize="xs" color="fg.muted" mt={1}>
                {key.ownerName ? `Owner ${key.ownerName}` : "Owner removed"}
                {" · "}
                {key.scopes.length} scope{key.scopes.length === 1 ? "" : "s"}
                {" · "}
                {key.rateLimitPerMinute}/min
                {key.expiresAt
                  ? ` · expires ${new Date(key.expiresAt).toLocaleDateString("en-KE")}`
                  : " · no expiry"}
                {key.lastUsedAt
                  ? ` · last used ${new Date(key.lastUsedAt).toLocaleString("en-KE")}`
                  : " · never used"}
              </Text>
              {key.allowedIps.length ? (
                <Text fontSize="xs" color="fg.muted">
                  IPs: {key.allowedIps.join(", ")}
                </Text>
              ) : null}
            </Box>
            {canManage && key.status === "active" ? (
              <Flex gap={2}>
                <Button size="xs" variant="outline" onClick={() => void onRotate(key)}>
                  Rotate
                </Button>
                <Button size="xs" variant="outline" colorPalette="red" onClick={() => void onRevoke(key)}>
                  Revoke
                </Button>
              </Flex>
            ) : null}
          </Flex>
        ))}
      </Stack>
    </Stack>
  );
}
