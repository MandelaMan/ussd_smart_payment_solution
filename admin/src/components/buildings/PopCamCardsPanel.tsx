import { useEffect, useState, type FormEvent } from "react";
import {
  Box,
  Button,
  Field,
  Flex,
  IconButton,
  Input,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { FiPlus, FiTrash2 } from "react-icons/fi";
import { api, type CamCard } from "../../lib/api";
import { toaster } from "../ui/toaster";
import { useAuth } from "../../lib/authContext";
import { hasPermission } from "../../lib/rbac";

type Props = {
  popId: number;
  popName: string;
  /** When true, skip the outer title/border (parent already labels the POP). */
  embedded?: boolean;
};

export function PopCamCardsPanel({ popId, popName, embedded = false }: Props) {
  const { user } = useAuth();
  const canManage =
    hasPermission(user, "cam_cards.manage") || hasPermission(user, "pops.edit");
  const [cards, setCards] = useState<CamCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [serial, setSerial] = useState("");
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await api.listPopCamCards(popId);
      setCards(res.cards || []);
    } catch (err) {
      toaster.create({
        title: err instanceof Error ? err.message : "Failed to load CAM cards",
        type: "error",
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [popId]);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (!canManage) return;
    setSubmitting(true);
    try {
      await api.createPopCamCard(popId, {
        serialNumber: serial.trim(),
        label: label.trim() || null,
        notes: notes.trim() || null,
      });
      setSerial("");
      setLabel("");
      setNotes("");
      toaster.create({ title: "CAM card added", type: "success" });
      await load();
    } catch (err) {
      toaster.create({
        title: err instanceof Error ? err.message : "Failed to add CAM card",
        type: "error",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: number) {
    if (!canManage) return;
    try {
      await api.deleteCamCard(id);
      toaster.create({ title: "CAM card removed", type: "success" });
      await load();
    } catch (err) {
      toaster.create({
        title: err instanceof Error ? err.message : "Failed to remove CAM card",
        type: "error",
      });
    }
  }

  return (
    <Box mt={embedded ? 2 : 4} pt={embedded ? 0 : 4} borderTopWidth={embedded ? 0 : "1px"}>
      {embedded ? null : (
        <Text fontWeight="semibold" fontSize="sm" mb={3}>
          CAM cards — {popName}
        </Text>
      )}

      {loading ? (
        <Text fontSize="sm" color="fg.muted">Loading…</Text>
      ) : cards.length === 0 ? (
        <Text fontSize="sm" color="fg.muted" mb={3}>No CAM cards yet.</Text>
      ) : (
        <Stack gap={1.5} mb={3}>
          {cards.map((card) => (
            <Flex
              key={card.id}
              align="center"
              justify="space-between"
              gap={2}
              bg="bg.subtle"
              px={3}
              py={1.5}
              borderRadius="md"
              fontSize="sm"
            >
              <Box minW={0}>
                <Text fontFamily="mono" fontWeight="medium">{card.serialNumber}</Text>
                {card.label ? (
                  <Text fontSize="xs" color="fg.muted">{card.label}</Text>
                ) : null}
              </Box>
              {canManage ? (
                <IconButton
                  aria-label="Remove CAM card"
                  size="xs"
                  variant="ghost"
                  colorPalette="red"
                  onClick={() => void handleDelete(card.id)}
                >
                  <FiTrash2 />
                </IconButton>
              ) : null}
            </Flex>
          ))}
        </Stack>
      )}

      {canManage ? (
        <Box as="form" onSubmit={handleAdd}>
          <Stack gap={2}>
            <Field.Root required>
              <Field.Label>Serial number</Field.Label>
              <Input
                value={serial}
                onChange={(e) => setSerial(e.target.value)}
                placeholder="CAM serial"
                required
                fontFamily="mono"
              />
            </Field.Root>
            <Field.Root>
              <Field.Label>Label (optional)</Field.Label>
              <Input value={label} onChange={(e) => setLabel(e.target.value)} />
            </Field.Root>
            <Field.Root>
              <Field.Label>Notes (optional)</Field.Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
              />
            </Field.Root>
            <Button
              type="submit"
              size="sm"
              colorPalette="brand"
              loading={submitting}
              alignSelf="flex-start"
            >
              <FiPlus />
              Add CAM card
            </Button>
          </Stack>
        </Box>
      ) : null}
    </Box>
  );
}
