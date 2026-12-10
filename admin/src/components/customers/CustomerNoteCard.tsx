import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Badge, Box, Button, Flex, IconButton, Stack, Text } from "@chakra-ui/react";
import { FiX } from "react-icons/fi";
import { Link as RouterLink } from "react-router-dom";
import {
  api,
  formatDate,
  type ActionType,
  type Customer,
  type CustomerNoteItem,
  type CustomerNoteStatus,
} from "../../lib/api";
import { NOTE_ACTION_ORDER, suggestNoteAction } from "../../lib/noteActions";
import { DateField } from "../ui/DateField";
import { RowCheckbox } from "../ui/RowCheckbox";
import { SelectField } from "../ui/SelectField";
import { toaster } from "../ui/toaster";

export type NoteActionDraft = {
  typeKey: string;
  dueDate: string;
  priority: string;
  taggedUserIds: number[];
  notifyCustomer: boolean;
};

export const EMPTY_NOTE_ACTION: NoteActionDraft = {
  typeKey: "",
  dueDate: "",
  priority: "normal",
  taggedUserIds: [],
  notifyCustomer: false,
};

type TaggableUser = { id: number; name: string; jobTitle: string | null };

export function noteActionError(draft: NoteActionDraft) {
  if (!draft.taggedUserIds.length) return "";
  if (!draft.typeKey) return "Choose what the tagged people should do";
  return "";
}

function statusPalette(status: CustomerNoteStatus) {
  if (status === "resolved") return "green";
  if (status === "actioned") return "blue";
  return "orange";
}

function statusLabel(status: CustomerNoteStatus) {
  if (status === "actioned") return "Actioned";
  if (status === "resolved") return "Resolved";
  return "Open";
}

export function reminderSavedMessage(
  staffEmailed: number | undefined,
  notifyCustomer: boolean,
  typeName?: string | null
) {
  const what = typeName ? `${typeName} stays on their reminders.` : "It stays on their reminders.";
  const mail =
    staffEmailed && staffEmailed > 0
      ? " They were emailed what to do."
      : " The reminder is saved. The email could not be sent.";
  const customer = notifyCustomer
    ? " The customer was emailed as well."
    : " The customer was not emailed.";
  return `${what}${mail}${customer}`;
}

function actionIsOpen(note: CustomerNoteItem) {
  if (!note.actionItemId || !note.actionStatus) return false;
  return note.actionStatus !== "completed" && note.actionStatus !== "cancelled";
}

export function NoteActionFields({
  active,
  value,
  onChange,
}: {
  active: boolean;
  value: NoteActionDraft;
  onChange: (next: NoteActionDraft) => void;
}) {
  const [types, setTypes] = useState<ActionType[] | null>(null);
  const [users, setUsers] = useState<TaggableUser[] | null>(null);
  const actionTypes = useMemo(() => {
    const list = types || [];
    const preferred = NOTE_ACTION_ORDER.map((key) => list.find((type) => type.key === key)).filter(
      (type): type is ActionType => Boolean(type)
    );
    return preferred.length ? preferred : list;
  }, [types]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    if (!types) {
      void api
        .listActionTypes()
        .then((res) => {
          if (cancelled) return;
          setTypes(res.types || []);
        })
        .catch(() => {
          if (!cancelled) setTypes([]);
        });
    }
    if (!users) {
      void api
        .listNoteTaggableUsers()
        .then((res) => {
          if (cancelled) return;
          setUsers(res.users || []);
        })
        .catch(() => {
          if (!cancelled) setUsers([]);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [active, types, users]);

  function toggleUser(userId: number) {
    const current = value.taggedUserIds;
    onChange({
      ...value,
      taggedUserIds: current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId],
    });
  }

  return (
    <Stack gap={2}>
      <SelectField
        size="sm"
        fieldProps={{
          value: value.typeKey,
          "aria-label": "Action for this note",
          onChange: (e) => onChange({ ...value, typeKey: e.target.value }),
        }}
      >
        <option value="">Choose what they should do</option>
        {actionTypes.map((type) => (
          <option key={type.key} value={type.key}>
            {type.name}
          </option>
        ))}
      </SelectField>
      <Flex gap={2} flexWrap="wrap">
        <Box minW="160px" flex="1">
          <DateField
            size="sm"
            value={value.dueDate}
            onChange={(dueDate) => onChange({ ...value, dueDate })}
            onClear={() => onChange({ ...value, dueDate: "" })}
            placeholder="Due date"
          />
        </Box>
        <Box minW="140px" w="160px">
          <SelectField
            size="sm"
            fieldProps={{
              value: value.priority,
              "aria-label": "Action priority",
              onChange: (e) => onChange({ ...value, priority: e.target.value }),
            }}
          >
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </SelectField>
        </Box>
      </Flex>
      <Box>
        <Flex align="center" justify="space-between" gap={2} mb={1.5}>
          <Text fontSize="xs" color="fg.muted">
            Tag who should action this. The reminder stays until they finish it. They get an email the day before, and it stays at the top of the app from the due date.
          </Text>
          {value.taggedUserIds.length ? (
            <Badge colorPalette="brand" variant="subtle" size="sm">
              {value.taggedUserIds.length} tagged
            </Badge>
          ) : null}
        </Flex>
        {users === null ? (
          <Text fontSize="xs" color="fg.muted">
            Loading users…
          </Text>
        ) : (
          <Flex wrap="wrap" gap={1.5}>
            {users.map((person) => {
              const selected = value.taggedUserIds.includes(person.id);
              return (
                <Box
                  key={person.id}
                  as="button"
                  aria-pressed={selected}
                  aria-label={`Tag ${person.name}`}
                  title={person.jobTitle || undefined}
                  onClick={() => toggleUser(person.id)}
                  h="28px"
                  px={2.5}
                  display="inline-flex"
                  alignItems="center"
                  borderRadius="full"
                  borderWidth="1px"
                  borderColor={selected ? "brand.500" : "border"}
                  bg={selected ? "brand.50" : "bg.panel"}
                  color={selected ? "brand.800" : "fg.muted"}
                  fontSize="xs"
                  fontWeight={selected ? "medium" : "normal"}
                  lineHeight="1"
                  cursor="pointer"
                >
                  {person.name}
                </Box>
              );
            })}
          </Flex>
        )}
      </Box>
      <Flex align="center" gap={2}>
        <RowCheckbox
          checked={value.notifyCustomer}
          onChange={() => onChange({ ...value, notifyCustomer: !value.notifyCustomer })}
          aria-label="Email the customer"
        />
        <Text
          fontSize="sm"
          cursor="pointer"
          onClick={() => onChange({ ...value, notifyCustomer: !value.notifyCustomer })}
        >
          Email the customer
        </Text>
      </Flex>
      <Text fontSize="xs" color="fg.muted">
        Leave this off for an internal note. The customer is only emailed if you tick it.
      </Text>
    </Stack>
  );
}

function actionSummary(note: CustomerNoteItem) {
  const name = note.actionTypeName || "Reminder";
  const state = note.actionStatus ? note.actionStatus.replace(/_/g, " ") : "";
  const due = note.actionDueDate ? `due ${formatDate(note.actionDueDate)}` : "";
  const who = note.actionAssigneeNames ? `for ${note.actionAssigneeNames}` : "";
  return [name, state, due, who].filter(Boolean).join(" · ");
}

function trailDotColor(status: CustomerNoteStatus) {
  if (status === "resolved") return "green.500";
  if (status === "actioned") return "blue.500";
  return "orange.400";
}

export function CustomerNoteTrail({
  notes,
  renderNote,
}: {
  notes: CustomerNoteItem[];
  renderNote: (note: CustomerNoteItem) => ReactNode;
}) {
  const showTrail = notes.length > 1;
  return (
    <Stack gap={showTrail ? 0 : 2}>
      {notes.map((note, index) => {
        const last = index === notes.length - 1;
        return (
          <Flex key={note.id} gap={showTrail ? 3 : 0} align="stretch">
            {showTrail ? (
              <Flex direction="column" align="center" w="14px" flexShrink={0} pt="7px">
                <Box
                  w="8px"
                  h="8px"
                  borderRadius="full"
                  bg={trailDotColor(note.status)}
                  flexShrink={0}
                  aria-hidden
                />
                {last ? null : <Box w="1px" flex="1" bg="border" mt="4px" />}
              </Flex>
            ) : null}
            <Box flex="1" minW={0} pb={showTrail && !last ? 3 : 0}>
              {renderNote(note)}
            </Box>
          </Flex>
        );
      })}
    </Stack>
  );
}

export function CustomerNoteCard({
  note,
  customerId,
  readOnly = false,
  canEdit = false,
  canCreateAction = false,
  canViewReminders = false,
  flush = false,
  onChanged,
  onDeleted,
}: {
  note: CustomerNoteItem;
  customerId: number;
  readOnly?: boolean;
  canEdit?: boolean;
  canCreateAction?: boolean;
  canViewReminders?: boolean;
  flush?: boolean;
  onChanged: (note: CustomerNoteItem) => void;
  onDeleted: (customer?: Customer) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [draft, setDraft] = useState<NoteActionDraft>(EMPTY_NOTE_ACTION);
  const editable = canEdit && !readOnly;
  const linked = Boolean(note.actionItemId);
  const openAction = actionIsOpen(note);

  async function setStatus(status: CustomerNoteStatus) {
    setBusy(true);
    try {
      const res = await api.updateCustomerNote(customerId, note.id, status);
      onChanged(res.note);
      toaster.create({
        title:
          status === "resolved"
            ? "Note resolved"
            : status === "actioned"
              ? "Note marked actioned"
              : "Note reopened",
        type: "success",
      });
    } catch (e) {
      toaster.create({
        title: "Could not update the note",
        description: e instanceof Error ? e.message : "Update failed",
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  async function startAction() {
    const error = noteActionError(draft) || (draft.taggedUserIds.length ? "" : "Tag at least one person");
    if (error) {
      toaster.create({ title: error, type: "error" });
      return;
    }
    setBusy(true);
    try {
      const res = await api.actionCustomerNote(customerId, note.id, {
        typeKey: draft.typeKey,
        dueDate: draft.dueDate || null,
        priority: draft.priority,
        taggedUserIds: draft.taggedUserIds,
        notifyCustomer: draft.notifyCustomer,
      });
      setStarting(false);
      setDraft(EMPTY_NOTE_ACTION);
      onChanged(res.note);
      toaster.create({
        title: "Reminder sent",
        description: reminderSavedMessage(res.staffEmailed, draft.notifyCustomer, res.actionItem?.typeName),
        type: "success",
      });
    } catch (e) {
      toaster.create({
        title: "Could not start the action",
        description: e instanceof Error ? e.message : "Action failed",
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const warning = linked
      ? "Delete this note? The action already started stays on reminders."
      : "Delete this note?";
    if (!window.confirm(warning)) return;
    setBusy(true);
    try {
      const res = await api.deleteCustomerNote(customerId, note.id);
      onDeleted(res.customer);
      toaster.create({ title: "Note deleted", type: "success" });
    } catch (e) {
      toaster.create({
        title: "Could not delete note",
        description: e instanceof Error ? e.message : "Delete failed",
        type: "error",
      });
      setBusy(false);
    }
  }

  const added = [
    note.createdAt ? `Added ${formatDate(note.createdAt)}` : "",
    note.createdByName ? `by ${note.createdByName}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <Box
      borderWidth={flush ? "0" : "1px"}
      borderColor="border"
      borderLeftWidth={flush ? "0" : "3px"}
      borderLeftColor={
        note.status === "resolved" ? "green.500" : note.status === "actioned" ? "blue.500" : "brand.500"
      }
      borderRadius={flush ? "0" : "lg"}
      bg="bg.panel"
      px={flush ? 0 : { base: 3, md: 4 }}
      py={flush ? 0 : 2.5}
    >
      <Flex align="flex-start" justify="space-between" gap={3}>
        <Text fontSize="sm" lineHeight="1.65" whiteSpace="pre-wrap" wordBreak="break-word" flex="1" minW={0}>
          {note.body}
        </Text>
        <Flex align="center" gap={1} flexShrink={0}>
          <Badge colorPalette={statusPalette(note.status)} variant="subtle" size="sm">
            {statusLabel(note.status)}
          </Badge>
          {editable ? (
            <IconButton
              aria-label="Delete note"
              size="2xs"
              variant="ghost"
              colorPalette="gray"
              disabled={busy}
              onClick={() => void remove()}
            >
              <FiX />
            </IconButton>
          ) : null}
        </Flex>
      </Flex>
      {added ? (
        <Text fontSize="xs" color="fg.muted" mt={1}>
          {added}
        </Text>
      ) : null}
      {linked ? (
        <Flex mt={1.5} align="center" gap={3} flexWrap="wrap">
          <Text fontSize="xs" color="fg.muted">
            {actionSummary(note)}
          </Text>
          {canViewReminders ? (
            <RouterLink to={`/reminders?id=${note.actionItemId}`}>
              <Text fontSize="xs" color="brand.700" fontWeight="medium">
                Open action
              </Text>
            </RouterLink>
          ) : null}
        </Flex>
      ) : null}
      {editable ? (
        <Stack gap={2} mt={2}>
          <Flex gap={2} flexWrap="wrap">
            {note.status === "open" && canCreateAction && !openAction ? (
              <Button
                size="xs"
                variant={starting ? "solid" : "outline"}
                colorPalette="brand"
                disabled={busy}
                onClick={() => {
                  setStarting((current) => {
                    if (!current) {
                      setDraft({
                        ...EMPTY_NOTE_ACTION,
                        typeKey: suggestNoteAction(note.body),
                      });
                    }
                    return !current;
                  });
                }}
              >
                Start action
              </Button>
            ) : null}
            {note.status === "open" ? (
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void setStatus("actioned")}>
                Mark actioned
              </Button>
            ) : null}
            {note.status !== "resolved" ? (
              <Button
                size="xs"
                variant="outline"
                colorPalette="green"
                disabled={busy}
                onClick={() => void setStatus("resolved")}
              >
                Mark resolved
              </Button>
            ) : null}
            {note.status !== "open" ? (
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => void setStatus("open")}>
                Reopen
              </Button>
            ) : null}
          </Flex>
          {starting ? (
            <Box borderWidth="1px" borderColor="border" borderRadius="md" p={3} bg="bg.subtle">
              <Text fontSize="sm" fontWeight="medium" mb={2}>
                Tag who should action this note
              </Text>
              <NoteActionFields active={starting} value={draft} onChange={setDraft} />
              <Flex justify="flex-end" gap={2} mt={3}>
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => setStarting(false)}>
                  Cancel
                </Button>
                <Button size="xs" colorPalette="brand" loading={busy} onClick={() => void startAction()}>
                  Start action
                </Button>
              </Flex>
            </Box>
          ) : null}
        </Stack>
      ) : null}
    </Box>
  );
}
