import { useCallback, useEffect, useState } from "react";
import {
  Badge,
  Box,
  Button,
  Flex,
  IconButton,
  Input,
  Spinner,
  Text,
} from "@chakra-ui/react";
import { FiArrowLeft, FiEye, FiPlus, FiSend, FiTrash2, FiUsers } from "react-icons/fi";
import { DeferredSearchInput } from "../ui/DeferredSearchInput";
import { useMobileViewport } from "../../hooks/useMobileViewport";
import {
  api,
  type EmailRecipient,
  type EmailTemplate,
  type PackageCategory,
  type Pop,
} from "../../lib/api";
import { canUseCommunication } from "../../lib/rbac";
import { useAuth } from "../../lib/authContext";
import { toaster } from "../ui/toaster";
import { ModalShell } from "../ui/ModalShell";
import { SelectField } from "../ui/SelectField";
import { RowCheckbox } from "../ui/RowCheckbox";
import { fieldControlStyles } from "../../theme";
import {
  RichTextEditor,
  isRichTextEmpty,
  sanitizeEmailHtml,
} from "../ui/RichTextEditor";
import { PlaceholderInput } from "../ui/PlaceholderInput";
import { CcEmailInput } from "./CcEmailInput";
import { LockedEmailFooter } from "./LockedEmailFooter";
import { EmailPreviewDialog } from "./EmailPreviewDialog";
import { stripEmailFooter } from "../../lib/emailFooter";
import {
  REUSABLE_EMAIL_PLACEHOLDER_OPTIONS,
  REUSABLE_EMAIL_PLACEHOLDERS,
  placeholderFieldError,
} from "../../lib/emailPlaceholders";
import {
  ALWAYS_SENT_LIFECYCLE_EMAILS,
  LIFECYCLE_EMAIL_PLACEHOLDER_OPTIONS,
  LIFECYCLE_EMAIL_PLACEHOLDERS,
  LIFECYCLE_EMAIL_TEMPLATES,
} from "./lifecycleEmailTemplates";

const FREQUENCY_OPTIONS = [
  { value: "", label: "All frequencies" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
  { value: "custom", label: "Custom" },
];

const ACCOUNT_STATUS_OPTIONS = [
  { value: "active", label: "Active accounts" },
  { value: "all", label: "All accounts" },
];

type Draft = { name: string; subject: string; bodyHtml: string };

const EMPTY_DRAFT: Draft = { name: "", subject: "", bodyHtml: "" };

type LifecycleDraft = {
  enabled: boolean;
  subject: string;
  bodyHtml: string;
  ccEmails: string[];
};

function emptyLifecycleDraft(): LifecycleDraft {
  return { enabled: true, subject: "", bodyHtml: "", ccEmails: [] };
}

function lifecycleDraftsFromSettings(
  templates: Record<
    string,
    {
      enabled?: boolean;
      subject?: string;
      bodyHtml?: string;
      ccEmails?: string[];
    }
  > | undefined
): Record<string, LifecycleDraft> {
  const out: Record<string, LifecycleDraft> = {};
  for (const meta of LIFECYCLE_EMAIL_TEMPLATES) {
    const t = templates?.[meta.key];
    out[meta.key] = t
      ? {
          enabled: t.enabled !== false,
          subject: t.subject || "",
          bodyHtml: stripEmailFooter(t.bodyHtml || ""),
          ccEmails: Array.isArray(t.ccEmails) ? [...t.ccEmails] : [],
        }
      : emptyLifecycleDraft();
  }
  return out;
}

function sameCc(a: string[], b: string[]) {
  return a.join("\n") === b.join("\n");
}

function frequencyLabel(value: string): string {
  return FREQUENCY_OPTIONS.find((o) => o.value === value)?.label || value || "—";
}

type EmailTemplatesPanelProps = {
  /** False while another Communication tab is showing. Hides the send dialog without clearing recipients. */
  active?: boolean;
};

export function EmailTemplatesPanel({ active = true }: EmailTemplatesPanelProps) {
  const { user } = useAuth();
  const canEdit = canUseCommunication(user);
  const canEditAutomatic = canEdit;
  const isMobile = useMobileViewport();

  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [lifecycle, setLifecycle] = useState<Record<string, LifecycleDraft>>({});
  const [lifecycleBaseline, setLifecycleBaseline] = useState<
    Record<string, LifecycleDraft>
  >({});
  const [lifecycleLabels, setLifecycleLabels] = useState<
    Record<string, { label?: string; description?: string }>
  >({});
  const [lifecycleLoading, setLifecycleLoading] = useState(true);
  const [lifecycleKey, setLifecycleKey] = useState<string | null>(null);
  const [savingLifecycle, setSavingLifecycle] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewSubject, setPreviewSubject] = useState("");
  const [previewHtml, setPreviewHtml] = useState("");
  const [suggestedCc, setSuggestedCc] = useState<string[]>([]);

  const selectedTemplate =
    typeof selectedId === "number"
      ? templates.find((t) => t.id === selectedId) || null
      : null;

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listEmailTemplates();
      setTemplates(res.templates);
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Failed to load templates",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLifecycle = useCallback(async () => {
    setLifecycleLoading(true);
    try {
      const res = await api.getCustomerEmailSettings();
      const next = lifecycleDraftsFromSettings(res.customerEmail.templates);
      setLifecycle(next);
      setLifecycleBaseline(next);
      const labels: Record<string, { label?: string; description?: string }> = {};
      for (const meta of LIFECYCLE_EMAIL_TEMPLATES) {
        const t = res.customerEmail.templates?.[meta.key];
        if (t) labels[meta.key] = { label: t.label, description: t.description };
      }
      setLifecycleLabels(labels);
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Failed to load automatic emails",
      });
    } finally {
      setLifecycleLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
    void loadLifecycle();
    void api
      .getCommunicationStatus()
      .then((s) => setSuggestedCc(s.email.suggestedCcEmails || []))
      .catch(() => setSuggestedCc([]));
  }, [loadTemplates, loadLifecycle]);

  function pickTemplate(template: EmailTemplate) {
    setLifecycleKey(null);
    setSelectedId(template.id);
    setDraft({
      name: template.name,
      subject: template.subject,
      bodyHtml: stripEmailFooter(template.bodyHtml),
    });
  }

  function startNew() {
    setLifecycleKey(null);
    setSelectedId("new");
    setDraft(EMPTY_DRAFT);
  }

  function pickLifecycle(key: string) {
    setSelectedId(null);
    setLifecycleKey(key);
  }

  function patchLifecycle(key: string, patch: Partial<LifecycleDraft>) {
    setLifecycle((prev) => ({
      ...prev,
      [key]: { ...(prev[key] || emptyLifecycleDraft()), ...patch },
    }));
  }

  const dirty = selectedTemplate
    ? draft.name !== selectedTemplate.name ||
      draft.subject !== selectedTemplate.subject ||
      draft.bodyHtml !== stripEmailFooter(selectedTemplate.bodyHtml)
    : selectedId === "new";

  const reusableSubjectError = placeholderFieldError(
    "Subject",
    draft.subject,
    REUSABLE_EMAIL_PLACEHOLDERS
  );
  const reusableMessageError = placeholderFieldError(
    "Message",
    draft.bodyHtml,
    REUSABLE_EMAIL_PLACEHOLDERS
  );

  const canSave =
    canEdit &&
    Boolean(draft.name.trim()) &&
    Boolean(draft.subject.trim()) &&
    !isRichTextEmpty(draft.bodyHtml) &&
    !reusableSubjectError &&
    !reusableMessageError;

  async function saveTemplate() {
    if (!canSave) return;
    setSaving(true);
    try {
      const payload = {
        name: draft.name.trim(),
        subject: draft.subject.trim(),
        bodyHtml: sanitizeEmailHtml(draft.bodyHtml),
      };
      const res =
        typeof selectedId === "number"
          ? await api.updateEmailTemplate(selectedId, payload)
          : await api.createEmailTemplate(payload);
      setTemplates((prev) => {
        const rest = prev.filter((t) => t.id !== res.template.id);
        return [...rest, res.template].sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
        );
      });
      pickTemplate(res.template);
      toaster.create({ type: "success", title: "Template saved" });
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Failed to save template",
      });
    } finally {
      setSaving(false);
    }
  }

  const lifecycleMeta = lifecycleKey
    ? LIFECYCLE_EMAIL_TEMPLATES.find((meta) => meta.key === lifecycleKey) || null
    : null;
  const lifecycleDraft = lifecycleKey
    ? lifecycle[lifecycleKey] || emptyLifecycleDraft()
    : null;
  const lifecycleSaved = lifecycleKey ? lifecycleBaseline[lifecycleKey] : null;
  const lifecycleDirty = Boolean(
    lifecycleDraft &&
      lifecycleSaved &&
      (lifecycleDraft.enabled !== lifecycleSaved.enabled ||
        lifecycleDraft.subject !== lifecycleSaved.subject ||
        lifecycleDraft.bodyHtml !== lifecycleSaved.bodyHtml ||
        !sameCc(lifecycleDraft.ccEmails, lifecycleSaved.ccEmails))
  );
  const lifecycleSubjectError = lifecycleDraft
    ? placeholderFieldError(
        "Subject",
        lifecycleDraft.subject,
        LIFECYCLE_EMAIL_PLACEHOLDERS
      )
    : null;
  const lifecycleMessageError = lifecycleDraft
    ? placeholderFieldError(
        "Message",
        lifecycleDraft.bodyHtml,
        LIFECYCLE_EMAIL_PLACEHOLDERS
      )
    : null;
  const canSaveLifecycle =
    canEditAutomatic &&
    Boolean(lifecycleDraft?.subject.trim()) &&
    !isRichTextEmpty(lifecycleDraft?.bodyHtml || "") &&
    !lifecycleSubjectError &&
    !lifecycleMessageError;

  async function previewLayout(kind: "reusable" | "lifecycle") {
    const subject = kind === "lifecycle" ? lifecycleDraft?.subject : draft.subject;
    const bodyHtml = kind === "lifecycle" ? lifecycleDraft?.bodyHtml : draft.bodyHtml;
    if (!subject?.trim() || isRichTextEmpty(bodyHtml || "")) return;
    setPreviewing(true);
    try {
      const preview = await api.previewEmailTemplate({
        kind,
        templateKey: kind === "lifecycle" ? lifecycleKey || undefined : undefined,
        subject: subject.trim(),
        bodyHtml: sanitizeEmailHtml(bodyHtml || ""),
      });
      setPreviewSubject(preview.subject);
      setPreviewHtml(preview.html);
      setPreviewOpen(true);
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Failed to preview email",
      });
    } finally {
      setPreviewing(false);
    }
  }

  async function sendLayoutTest(kind: "reusable" | "lifecycle") {
    const subject = kind === "lifecycle" ? lifecycleDraft?.subject : draft.subject;
    const bodyHtml = kind === "lifecycle" ? lifecycleDraft?.bodyHtml : draft.bodyHtml;
    if (!subject?.trim() || isRichTextEmpty(bodyHtml || "")) return;
    const ok = window.confirm(
      "Send a test of this email to it@sulsolutions.biz and digitalmarketing@sulsolutions.biz so you can check the layout in Outlook?"
    );
    if (!ok) return;
    setSendingTest(true);
    try {
      await api.sendEmailTemplateTest({
        kind,
        templateKey: kind === "lifecycle" ? lifecycleKey || undefined : undefined,
        subject: subject.trim(),
        bodyHtml: sanitizeEmailHtml(bodyHtml || ""),
      });
      toaster.create({
        type: "success",
        title:
          "Test sent to it@sulsolutions.biz and digitalmarketing@sulsolutions.biz",
      });
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Failed to send test email",
      });
    } finally {
      setSendingTest(false);
    }
  }

  async function saveLifecycle() {
    if (!lifecycleKey || !lifecycleDraft || !canSaveLifecycle) return;
    setSavingLifecycle(true);
    try {
      const payload = {
        enabled: lifecycleDraft.enabled,
        subject: lifecycleDraft.subject.trim(),
        bodyHtml: sanitizeEmailHtml(lifecycleDraft.bodyHtml),
        ccEmails: lifecycleDraft.ccEmails,
      };
      const res = await api.updateCustomerEmailSettings({
        templates: { [lifecycleKey]: payload },
      });
      const next = lifecycleDraftsFromSettings(res.customerEmail.templates);
      setLifecycle(next);
      setLifecycleBaseline(next);
      toaster.create({ type: "success", title: "Automatic email saved" });
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Failed to save automatic email",
      });
    } finally {
      setSavingLifecycle(false);
    }
  }

  async function deleteTemplate() {
    if (!selectedTemplate || !canEdit) return;
    if (!window.confirm(`Delete template "${selectedTemplate.name}"?`)) return;
    setDeleting(true);
    try {
      await api.deleteEmailTemplate(selectedTemplate.id);
      setTemplates((prev) => prev.filter((t) => t.id !== selectedTemplate.id));
      setSelectedId(null);
      setLifecycleKey(null);
      setDraft(EMPTY_DRAFT);
      toaster.create({ type: "success", title: "Template deleted" });
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Failed to delete template",
      });
    } finally {
      setDeleting(false);
    }
  }

  const nothingSelected = selectedId === null && lifecycleKey === null;
  const showList = !isMobile || nothingSelected;
  const showEditor = !isMobile || !nothingSelected;
  const canOpenSend =
    canEdit &&
    Boolean(draft.subject.trim()) &&
    !isRichTextEmpty(draft.bodyHtml) &&
    !reusableSubjectError &&
    !reusableMessageError;

  return (
    <Flex
      borderWidth="1px"
      borderColor="border"
      borderRadius={{ base: "md", lg: "lg" }}
      bg="bg.panel"
      overflow="hidden"
      flex="1"
      w="full"
      h="100%"
      minH={0}
      direction={{ base: "column", lg: "row" }}
    >
      {showList ? (
        <Flex
          direction="column"
          w={{ base: "full", lg: "300px", xl: "340px" }}
          borderRightWidth={{ base: 0, lg: "1px" }}
          borderColor="border"
          minW={0}
          minH={0}
          flex={{ base: 1, lg: "0 0 auto" }}
        >
          <Flex
            px={3}
            py={3}
            borderBottomWidth="1px"
            borderColor="border"
            justify="space-between"
            align="center"
            flexShrink={0}
          >
            <Text fontWeight="700" fontSize="md" color="brand.800">
              Email templates
            </Text>
            {canEdit ? (
              <Button size="xs" colorPalette="brand" onClick={startNew}>
                <FiPlus />
                New
              </Button>
            ) : null}
          </Flex>
          <Box flex="1" overflowY="auto" minH={0}>
            <Text
              px={3}
              pt={3}
              pb={1}
              fontSize="xs"
              fontWeight="700"
              color="fg.muted"
              letterSpacing="0.04em"
            >
              AUTOMATIC
            </Text>
            {lifecycleLoading ? (
              <Flex justify="center" py={4}>
                <Spinner size="sm" color="brand.600" />
              </Flex>
            ) : (
              LIFECYCLE_EMAIL_TEMPLATES.map((meta) => {
                const active = lifecycleKey === meta.key;
                const row = lifecycle[meta.key];
                const label = lifecycleLabels[meta.key]?.label || meta.label;
                const description =
                  lifecycleLabels[meta.key]?.description || meta.description;
                const enabled = ALWAYS_SENT_LIFECYCLE_EMAILS.has(meta.key)
                  ? true
                  : row
                    ? row.enabled
                    : true;
                return (
                  <Box
                    key={meta.key}
                    as="button"
                    w="full"
                    textAlign="left"
                    px={3}
                    py={2.5}
                    borderBottomWidth="1px"
                    borderColor="border.muted"
                    bg={active ? "brand.50" : "transparent"}
                    borderLeftWidth="3px"
                    borderLeftColor={active ? "brand.600" : "transparent"}
                    _hover={{ bg: active ? "brand.50" : "bg.muted" }}
                    onClick={() => pickLifecycle(meta.key)}
                  >
                    <Flex align="center" gap={2}>
                      <Box flex="1" minW={0}>
                        <Text fontWeight="600" fontSize="sm" lineClamp={1}>
                          {label}
                        </Text>
                        <Text fontSize="xs" color="fg.muted" lineClamp={1}>
                          {description}
                        </Text>
                      </Box>
                      <Badge
                        colorPalette={enabled ? "green" : "gray"}
                        variant="subtle"
                        size="sm"
                        flexShrink={0}
                      >
                        {enabled ? "On" : "Off"}
                      </Badge>
                    </Flex>
                  </Box>
                );
              })
            )}

            <Text
              px={3}
              pt={4}
              pb={1}
              fontSize="xs"
              fontWeight="700"
              color="fg.muted"
              letterSpacing="0.04em"
            >
              REUSABLE
            </Text>
            {loading ? (
              <Flex justify="center" py={6}>
                <Spinner size="sm" color="brand.600" />
              </Flex>
            ) : templates.length === 0 ? (
              <Text px={4} py={4} fontSize="sm" color="fg.muted">
                No reusable templates yet.
              </Text>
            ) : (
              templates.map((template) => {
                const active = template.id === selectedId;
                return (
                  <Box
                    key={template.id}
                    as="button"
                    w="full"
                    textAlign="left"
                    px={3}
                    py={2.5}
                    borderBottomWidth="1px"
                    borderColor="border.muted"
                    bg={active ? "brand.50" : "transparent"}
                    borderLeftWidth="3px"
                    borderLeftColor={active ? "brand.600" : "transparent"}
                    _hover={{ bg: active ? "brand.50" : "bg.muted" }}
                    onClick={() => pickTemplate(template)}
                  >
                    <Text fontWeight="600" fontSize="sm" lineClamp={1}>
                      {template.name}
                    </Text>
                    <Text fontSize="xs" color="fg.muted" lineClamp={1}>
                      {template.subject}
                    </Text>
                  </Box>
                );
              })
            )}
          </Box>
        </Flex>
      ) : null}

      {showEditor ? (
        <Flex direction="column" flex="1" minW={0} minH={0}>
          {lifecycleKey && lifecycleMeta && lifecycleDraft ? (
            <>
              <Flex
                px={3}
                py={2.5}
                borderBottomWidth="1px"
                borderColor="border"
                align="center"
                gap={2}
                minH="56px"
                flexShrink={0}
              >
                {isMobile ? (
                  <IconButton
                    aria-label="Back to templates"
                    size="sm"
                    variant="ghost"
                    onClick={() => setLifecycleKey(null)}
                  >
                    <FiArrowLeft />
                  </IconButton>
                ) : null}
                <Text fontWeight="700" fontSize="sm" flex="1" lineClamp={1}>
                  {lifecycleLabels[lifecycleKey]?.label || lifecycleMeta.label}
                </Text>
                {lifecycleDirty ? (
                  <Badge colorPalette="orange" variant="subtle" size="sm">
                    Unsaved changes
                  </Badge>
                ) : null}
              </Flex>
              <Box flex="1" overflowY="auto" px={3} py={3} minH={0}>
                <Flex direction="column" gap={3}>
                  <Text fontSize="sm" color="fg.muted">
                    {lifecycleLabels[lifecycleKey]?.description ||
                      lifecycleMeta.description}
                  </Text>
                  <Flex align="center" gap={2}>
                    <RowCheckbox
                      checked={
                        ALWAYS_SENT_LIFECYCLE_EMAILS.has(lifecycleKey) ||
                        lifecycleDraft.enabled
                      }
                      disabled={
                        !canEditAutomatic ||
                        ALWAYS_SENT_LIFECYCLE_EMAILS.has(lifecycleKey)
                      }
                      onChange={() =>
                        patchLifecycle(lifecycleKey, {
                          enabled: !lifecycleDraft.enabled,
                        })
                      }
                      aria-label={`Enable ${lifecycleMeta.label}`}
                    />
                    <Text fontSize="sm">
                      {ALWAYS_SENT_LIFECYCLE_EMAILS.has(lifecycleKey)
                        ? "Always sent to the customer"
                        : "Send this email automatically"}
                    </Text>
                  </Flex>
                  <Box>
                    <Text fontSize="sm" fontWeight="600" color="fg.muted" mb={1}>
                      Subject
                    </Text>
                    <PlaceholderInput
                      value={lifecycleDraft.subject}
                      onChange={(subject) => patchLifecycle(lifecycleKey, { subject })}
                      options={LIFECYCLE_EMAIL_PLACEHOLDER_OPTIONS}
                      disabled={!canEditAutomatic}
                      placeholder={`${lifecycleMeta.label} — {{customerNumber}}`}
                      invalid={Boolean(lifecycleSubjectError)}
                    />
                    {lifecycleSubjectError ? (
                      <Text mt={1} fontSize="xs" color="red.600">
                        {lifecycleSubjectError}
                      </Text>
                    ) : null}
                  </Box>
                  <Box>
                    <Text fontSize="sm" fontWeight="600" color="fg.muted" mb={1}>
                      Message
                    </Text>
                    <RichTextEditor
                      value={lifecycleDraft.bodyHtml}
                      onChange={(bodyHtml) =>
                        patchLifecycle(lifecycleKey, {
                          bodyHtml: stripEmailFooter(bodyHtml),
                        })
                      }
                      disabled={!canEditAutomatic}
                      placeholder={`${lifecycleMeta.label} message…`}
                      minH="220px"
                      placeholders={LIFECYCLE_EMAIL_PLACEHOLDER_OPTIONS}
                      invalid={Boolean(lifecycleMessageError)}
                    />
                    <LockedEmailFooter />
                    {lifecycleMessageError ? (
                      <Text mt={1} fontSize="xs" color="red.600">
                        {lifecycleMessageError}
                      </Text>
                    ) : null}
                  </Box>
                  <Box>
                    <Text fontSize="sm" fontWeight="600" color="fg.muted" mb={1}>
                      CC emails
                    </Text>
                    <CcEmailInput
                      value={lifecycleDraft.ccEmails}
                      onChange={(ccEmails) =>
                        patchLifecycle(lifecycleKey, { ccEmails })
                      }
                      suggestions={suggestedCc}
                      disabled={!canEditAutomatic}
                    />
                  </Box>
                  <Box fontSize="xs" color="fg.muted">
                    <Text mb={1}>
                      Type {"{{"} in the subject or message to insert a variable. This email
                      can use:
                    </Text>
                    <Flex gap={1} flexWrap="wrap">
                      {LIFECYCLE_EMAIL_PLACEHOLDER_OPTIONS.map((option) => (
                        <Badge
                          key={option.key}
                          title={option.label}
                          variant="outline"
                          size="sm"
                          fontFamily="mono"
                          textTransform="none"
                        >
                          {`{{${option.key}}}`}
                        </Badge>
                      ))}
                    </Flex>
                  </Box>
                </Flex>
              </Box>
              {canEditAutomatic ? (
                <Flex
                  px={3}
                  py={2.5}
                  borderTopWidth="1px"
                  borderColor="border"
                  gap={2}
                  justify="space-between"
                  flexWrap="wrap"
                  flexShrink={0}
                >
                  <Flex gap={2}>
                    <Button
                      size="sm"
                      colorPalette="brand"
                      loading={savingLifecycle}
                      disabled={!canSaveLifecycle || !lifecycleDirty}
                      title={lifecycleSubjectError || lifecycleMessageError || undefined}
                      onClick={() => void saveLifecycle()}
                    >
                      Save template
                    </Button>
                    {lifecycleSubjectError || lifecycleMessageError ? (
                      <Text fontSize="xs" color="red.600" alignSelf="center">
                        Fix placeholders before saving.
                      </Text>
                    ) : null}
                  </Flex>
                  <Flex gap={2}>
                    <Button
                      size="sm"
                      variant="outline"
                      colorPalette="brand"
                      loading={previewing}
                      disabled={!canSaveLifecycle}
                      title="Preview this email with sample customer details"
                      onClick={() => void previewLayout("lifecycle")}
                    >
                      <FiEye />
                      Preview
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      colorPalette="brand"
                      loading={sendingTest}
                      disabled={!canSaveLifecycle}
                      title="Send this layout to it@sulsolutions.biz and digitalmarketing@sulsolutions.biz"
                      onClick={() => void sendLayoutTest("lifecycle")}
                    >
                      <FiSend />
                      Send test
                    </Button>
                  </Flex>
                </Flex>
              ) : (
                <Text px={3} py={2.5} fontSize="xs" color="fg.muted">
                  You have read-only access.
                </Text>
              )}
            </>
          ) : selectedId === null ? (
            <Flex flex="1" align="center" justify="center" p={6} direction="column" gap={2}>
              <Text fontWeight="600" color="fg.muted">
                Select or create a template
              </Text>
              <Text fontSize="sm" color="fg.muted" textAlign="center" maxW="420px">
                Automatic emails go out when something happens on an account, such as
                registration, a plan change, or a referral. Reusable templates can be
                sent to many customers at once.
              </Text>
            </Flex>
          ) : (
            <>
              <Flex
                px={3}
                py={2.5}
                borderBottomWidth="1px"
                borderColor="border"
                align="center"
                gap={2}
                minH="56px"
                flexShrink={0}
              >
                {isMobile ? (
                  <IconButton
                    aria-label="Back to templates"
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedId(null)}
                  >
                    <FiArrowLeft />
                  </IconButton>
                ) : null}
                <Text fontWeight="700" fontSize="sm" flex="1" lineClamp={1}>
                  {selectedTemplate ? selectedTemplate.name : "New template"}
                </Text>
                {dirty && selectedTemplate ? (
                  <Badge colorPalette="orange" variant="subtle" size="sm">
                    Unsaved changes
                  </Badge>
                ) : null}
              </Flex>

              <Box flex="1" overflowY="auto" px={3} py={3} minH={0}>
                <Flex direction="column" gap={3}>
                  <Box>
                    <Text fontSize="sm" fontWeight="600" color="fg.muted" mb={1}>
                      Template name
                    </Text>
                    <Input
                      size="sm"
                      value={draft.name}
                      onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                      placeholder="e.g. Planned maintenance notice"
                      disabled={!canEdit}
                      borderRadius="md"
                      px={3}
                      h="40px"
                      bg={fieldControlStyles.bg}
                      boxShadow={fieldControlStyles.boxShadow}
                    />
                  </Box>
                  <Box>
                    <Text fontSize="sm" fontWeight="600" color="fg.muted" mb={1}>
                      Subject
                    </Text>
                    <PlaceholderInput
                      value={draft.subject}
                      onChange={(subject) => setDraft((d) => ({ ...d, subject }))}
                      options={REUSABLE_EMAIL_PLACEHOLDER_OPTIONS}
                      disabled={!canEdit}
                      placeholder="Email subject"
                      invalid={Boolean(reusableSubjectError)}
                    />
                    {reusableSubjectError ? (
                      <Text mt={1} fontSize="xs" color="red.600">
                        {reusableSubjectError}
                      </Text>
                    ) : null}
                  </Box>
                  <Box>
                    <Text fontSize="sm" fontWeight="600" color="fg.muted" mb={1}>
                      Message
                    </Text>
                    <RichTextEditor
                      value={draft.bodyHtml}
                      onChange={(value) =>
                        setDraft((d) => ({ ...d, bodyHtml: stripEmailFooter(value) }))
                      }
                      disabled={!canEdit}
                      placeholder="Write the email message…"
                      minH="220px"
                      placeholders={REUSABLE_EMAIL_PLACEHOLDER_OPTIONS}
                      invalid={Boolean(reusableMessageError)}
                    />
                    <LockedEmailFooter />
                    {reusableMessageError ? (
                      <Text mt={1} fontSize="xs" color="red.600">
                        {reusableMessageError}
                      </Text>
                    ) : null}
                  </Box>
                  <Box fontSize="xs" color="fg.muted">
                    <Text mb={1}>
                      Type {"{{"} in the subject or message to insert a variable. This email
                      can use:
                    </Text>
                    <Flex gap={1} flexWrap="wrap">
                      {REUSABLE_EMAIL_PLACEHOLDER_OPTIONS.map((option) => (
                        <Badge
                          key={option.key}
                          title={option.label}
                          variant="outline"
                          size="sm"
                          fontFamily="mono"
                          textTransform="none"
                        >
                          {`{{${option.key}}}`}
                        </Badge>
                      ))}
                    </Flex>
                  </Box>
                </Flex>
              </Box>

              {canEdit ? (
                <Flex
                  px={3}
                  py={2.5}
                  borderTopWidth="1px"
                  borderColor="border"
                  gap={2}
                  justify="space-between"
                  flexWrap="wrap"
                  flexShrink={0}
                >
                  <Flex gap={2}>
                    <Button
                      size="sm"
                      colorPalette="brand"
                      loading={saving}
                      disabled={!canSave || !dirty}
                      title={reusableSubjectError || reusableMessageError || undefined}
                      onClick={() => void saveTemplate()}
                    >
                      Save template
                    </Button>
                    {reusableSubjectError || reusableMessageError ? (
                      <Text fontSize="xs" color="red.600" alignSelf="center">
                        Fix placeholders before saving.
                      </Text>
                    ) : null}
                    {selectedTemplate ? (
                      <Button
                        size="sm"
                        variant="outline"
                        colorPalette="red"
                        loading={deleting}
                        onClick={() => void deleteTemplate()}
                      >
                        <FiTrash2 />
                        Delete
                      </Button>
                    ) : null}
                  </Flex>
                  <Flex gap={2}>
                    <Button
                      size="sm"
                      variant="outline"
                      colorPalette="brand"
                      loading={previewing}
                      disabled={!canOpenSend}
                      title="Preview this email with sample customer details"
                      onClick={() => void previewLayout("reusable")}
                    >
                      <FiEye />
                      Preview
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      colorPalette="brand"
                      loading={sendingTest}
                      disabled={!canOpenSend}
                      title="Send this layout to it@sulsolutions.biz and digitalmarketing@sulsolutions.biz"
                      onClick={() => void sendLayoutTest("reusable")}
                    >
                      <FiSend />
                      Send test
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      colorPalette="brand"
                      disabled={!canOpenSend}
                      onClick={() => setSendOpen(true)}
                    >
                      <FiUsers />
                      Send to customers
                    </Button>
                  </Flex>
                </Flex>
              ) : (
                <Text px={3} py={2.5} fontSize="xs" color="fg.muted">
                  You have read-only access.
                </Text>
              )}
            </>
          )}
        </Flex>
      ) : null}

      <SendTemplateDialog
        open={sendOpen}
        active={active}
        onClose={() => setSendOpen(false)}
        templateId={selectedTemplate?.id}
        templateName={selectedTemplate?.name || draft.name || "Untitled template"}
        subject={draft.subject}
        bodyHtml={draft.bodyHtml}
      />
      <EmailPreviewDialog
        open={previewOpen && active}
        subject={previewSubject}
        html={previewHtml}
        onClose={() => setPreviewOpen(false)}
      />
    </Flex>
  );
}

type SendDialogProps = {
  open: boolean;
  /** When false, the dialog is hidden but the current recipient selection is kept. */
  active?: boolean;
  onClose: () => void;
  templateId?: number;
  templateName: string;
  subject: string;
  bodyHtml: string;
};

function SendTemplateDialog({
  open,
  active = true,
  onClose,
  templateId,
  templateName,
  subject,
  bodyHtml,
}: SendDialogProps) {
  const [pops, setPops] = useState<Pop[]>([]);
  const [categories, setCategories] = useState<PackageCategory[]>([]);
  const [popId, setPopId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [paymentFrequency, setPaymentFrequency] = useState("");
  const [accountStatus, setAccountStatus] = useState("active");
  const [search, setSearch] = useState("");
  const [recipients, setRecipients] = useState<EmailRecipient[]>([]);
  const [total, setTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [maxBulk, setMaxBulk] = useState(500);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Map<number, EmailRecipient>>(new Map());
  const [cc, setCc] = useState<string[]>([]);
  const [suggestedCc, setSuggestedCc] = useState<string[]>([]);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    void api
      .listPops({})
      .then((res) => setPops(res.pops || res.data || []))
      .catch(() => setPops([]));
    void api
      .getPackageCatalog()
      .then((res) => setCategories(res.categories || []))
      .catch(() => setCategories([]));
    void api
      .getCommunicationStatus()
      .then((s) => setSuggestedCc(s.email.suggestedCcEmails || []))
      .catch(() => setSuggestedCc([]));
  }, [open]);

  // Cancel, Escape, and the close button set `open` to false and drop the selection.
  // Switching Communication tabs only sets `active` to false, so the selection stays.
  useEffect(() => {
    if (!open) {
      setSelected(new Map());
      setCc([]);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    api
      .listEmailRecipients({
        popId: popId || undefined,
        categoryId: categoryId || undefined,
        paymentFrequency: paymentFrequency || undefined,
        accountStatus,
        search: search.trim() || undefined,
      })
      .then((res) => {
        if (cancelled) return;
        setRecipients(res.recipients);
        setTotal(res.total);
        setTruncated(res.truncated);
        setMaxBulk(res.maxBulkRecipients);
      })
      .catch((e) => {
        if (cancelled) return;
        toaster.create({
          type: "error",
          title: e instanceof Error ? e.message : "Failed to load customers",
        });
        setRecipients([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, popId, categoryId, paymentFrequency, accountStatus, search]);

  const selectable = recipients.filter((r) => r.email);
  const selectedVisible = selectable.filter((r) => selected.has(r.id)).length;
  const allVisibleSelected = selectable.length > 0 && selectedVisible === selectable.length;

  function toggleOne(recipient: EmailRecipient) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(recipient.id)) next.delete(recipient.id);
      else next.set(recipient.id, recipient);
      return next;
    });
  }

  function toggleAllVisible() {
    setSelected((prev) => {
      const next = new Map(prev);
      if (allVisibleSelected) {
        for (const r of selectable) next.delete(r.id);
      } else {
        for (const r of selectable) next.set(r.id, r);
      }
      return next;
    });
  }

  function clearFilters() {
    setPopId("");
    setCategoryId("");
    setPaymentFrequency("");
    setAccountStatus("active");
    setSearch("");
  }

  const overLimit = selected.size > maxBulk;

  async function send() {
    if (!selected.size || overLimit) return;
    const count = selected.size;
    if (
      !window.confirm(
        `Send "${templateName}" to ${count} customer${count === 1 ? "" : "s"}?`
      )
    ) {
      return;
    }
    setSending(true);
    try {
      const res = await api.sendBulkTemplateEmail({
        customerIds: [...selected.keys()],
        templateId,
        subject: subject.trim(),
        body: sanitizeEmailHtml(bodyHtml),
        cc: cc.length ? cc : undefined,
      });
      if (res.failed === 0) {
        toaster.create({
          type: "success",
          title: `Email sent to ${res.sent} customer${res.sent === 1 ? "" : "s"}`,
        });
        onClose();
      } else {
        const firstError = res.results.find((r) => !r.ok)?.error;
        toaster.create({
          type: res.sent > 0 ? "warning" : "error",
          title: `Sent ${res.sent}, failed ${res.failed}`,
          description: firstError,
        });
        setSelected((prev) => {
          const next = new Map(prev);
          for (const r of res.results) if (r.ok) next.delete(r.customerId);
          return next;
        });
      }
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Failed to send emails",
      });
    } finally {
      setSending(false);
    }
  }

  return (
    <ModalShell
      open={open && active}
      onClose={onClose}
      maxW="72rem"
      closeOnBackdropClick={false}
    >
      <Flex
        direction="column"
        h={{ base: "100%", sm: "min(860px, calc(100dvh - 4rem))" }}
        minH={0}
        overflow="hidden"
      >
        <Box px={4} py={3} borderBottomWidth="1px" borderColor="border" flexShrink={0}>
          <Text fontWeight="700" fontSize="md" lineClamp={1}>
            Send “{templateName}”
          </Text>
          <Text fontSize="xs" color="fg.muted" lineClamp={1}>
            Subject: {subject}
          </Text>
        </Box>

        <Flex
          px={4}
          py={3}
          gap={2}
          flexWrap="wrap"
          borderBottomWidth="1px"
          borderColor="border"
          flexShrink={0}
        >
          <DeferredSearchInput
            size="sm"
            placeholder="Search customers…"
            value={search}
            onChange={setSearch}
            borderRadius="md"
            h="40px"
            px={3}
            bg={fieldControlStyles.bg}
            boxShadow={fieldControlStyles.boxShadow}
            w={{ base: "full", md: "220px" }}
          />
          <SelectField
            w={{ base: "full", md: "180px" }}
            fieldProps={{
              value: popId,
              onChange: (e) => setPopId(e.target.value),
              "aria-label": "Filter by POP",
            }}
          >
            <option value="">All POPs</option>
            {pops.map((pop) => (
              <option key={pop.id} value={String(pop.id)}>
                {pop.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            w={{ base: "full", md: "240px" }}
            fieldProps={{
              value: categoryId,
              onChange: (e) => setCategoryId(e.target.value),
              "aria-label": "Filter by package category",
            }}
          >
            <option value="">All categories</option>
            {categories.map((cat) => (
              <option key={cat.id} value={String(cat.id)}>
                {cat.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            w={{ base: "full", md: "160px" }}
            fieldProps={{
              value: paymentFrequency,
              onChange: (e) => setPaymentFrequency(e.target.value),
              "aria-label": "Filter by billing frequency",
            }}
          >
            {FREQUENCY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            w={{ base: "full", md: "160px" }}
            fieldProps={{
              value: accountStatus,
              onChange: (e) => setAccountStatus(e.target.value),
              "aria-label": "Filter by account status",
            }}
          >
            {ACCOUNT_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </SelectField>
          <Button size="sm" variant="ghost" h="40px" onClick={clearFilters}>
            Reset
          </Button>
        </Flex>

        <Flex
          px={4}
          py={2}
          align="center"
          justify="space-between"
          gap={2}
          flexWrap="wrap"
          bg="bg.muted"
          flexShrink={0}
          fontSize="sm"
        >
          <Flex align="center" gap={2}>
            <RowCheckbox
              checked={allVisibleSelected}
              indeterminate={selectedVisible > 0 && !allVisibleSelected}
              disabled={selectable.length === 0}
              onChange={toggleAllVisible}
              aria-label="Select all customers with email"
            />
            <Text color="fg.muted">
              {loading
                ? "Loading…"
                : `${total} match${total === 1 ? "" : "es"} · ${selectable.length} with email`}
              {truncated ? ` (showing first ${recipients.length})` : ""}
            </Text>
          </Flex>
          <Flex align="center" gap={2}>
            <Text fontWeight="600" color={overLimit ? "red.600" : "fg"}>
              {selected.size} selected
              {overLimit ? ` — max ${maxBulk} per send` : ""}
            </Text>
            {selected.size > 0 ? (
              <Button size="xs" variant="ghost" onClick={() => setSelected(new Map())}>
                Clear
              </Button>
            ) : null}
          </Flex>
        </Flex>

        <Box flex="1" overflowY="auto" minH={0}>
          {loading && recipients.length === 0 ? (
            <Flex justify="center" py={10}>
              <Spinner color="brand.600" />
            </Flex>
          ) : recipients.length === 0 ? (
            <Text px={4} py={10} fontSize="sm" color="fg.muted" textAlign="center">
              No customers match these filters.
            </Text>
          ) : (
            recipients.map((r) => {
              const isSelected = selected.has(r.id);
              const disabled = !r.email;
              return (
                <Flex
                  key={r.id}
                  px={4}
                  py={2}
                  gap={3}
                  align="center"
                  borderBottomWidth="1px"
                  borderColor="border.muted"
                  bg={isSelected ? "brand.50" : "transparent"}
                  cursor={disabled ? "default" : "pointer"}
                  opacity={disabled ? 0.6 : 1}
                  onClick={() => {
                    if (!disabled) toggleOne(r);
                  }}
                >
                  <RowCheckbox
                    checked={isSelected}
                    disabled={disabled}
                    onChange={() => toggleOne(r)}
                    aria-label={`Select ${r.fullName}`}
                  />
                  <Box flex="2" minW={0}>
                    <Text fontSize="sm" fontWeight="600" lineClamp={1}>
                      {r.fullName}
                      {r.customerNumber ? (
                        <Text as="span" color="fg.muted" fontWeight="400">
                          {" "}
                          · {r.customerNumber}
                        </Text>
                      ) : null}
                    </Text>
                    <Text
                      fontSize="xs"
                      color={r.email ? "fg.muted" : "orange.600"}
                      lineClamp={1}
                    >
                      {r.email || "No email on file"}
                    </Text>
                  </Box>
                  <Box flex="1.5" minW={0} display={{ base: "none", md: "block" }}>
                    <Text fontSize="xs" lineClamp={1}>
                      {r.popName || "—"}
                    </Text>
                    <Text fontSize="xs" color="fg.muted" lineClamp={1}>
                      {[r.buildingName, r.apartmentNumber].filter(Boolean).join(" · ")}
                    </Text>
                  </Box>
                  <Box flex="1.5" minW={0} display={{ base: "none", md: "block" }}>
                    <Text fontSize="xs" lineClamp={1}>
                      {r.packageName || "—"}
                    </Text>
                    <Text fontSize="xs" color="fg.muted" lineClamp={1}>
                      {r.categoryName || ""}
                    </Text>
                  </Box>
                  <Text
                    fontSize="xs"
                    flex="0 0 80px"
                    display={{ base: "none", sm: "block" }}
                  >
                    {frequencyLabel(r.paymentFrequency)}
                  </Text>
                </Flex>
              );
            })
          )}
        </Box>

        <Box px={4} py={3} borderTopWidth="1px" borderColor="border" flexShrink={0}>
          <Flex align="center" gap={3} mb={3}>
            <Text fontSize="sm" fontWeight="600" color="fg.muted" w="40px" flexShrink={0}>
              Cc
            </Text>
            <CcEmailInput value={cc} onChange={setCc} suggestions={suggestedCc} />
          </Flex>
          <Flex gap={2} justify="flex-end">
            <Button size="sm" variant="ghost" onClick={onClose} disabled={sending}>
              Cancel
            </Button>
            <Button
              size="sm"
              colorPalette="brand"
              loading={sending}
              disabled={!selected.size || overLimit}
              onClick={() => void send()}
            >
              <FiSend />
              Send to {selected.size} customer{selected.size === 1 ? "" : "s"}
            </Button>
          </Flex>
        </Box>
      </Flex>
    </ModalShell>
  );
}
