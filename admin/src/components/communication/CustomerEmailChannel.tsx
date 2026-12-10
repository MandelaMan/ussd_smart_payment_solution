import { useCallback, useEffect, useRef, useState } from "react";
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
import {
  FiArrowLeft,
  FiExternalLink,
  FiFileText,
  FiPaperclip,
  FiRefreshCw,
  FiSend,
  FiUsers,
  FiX,
} from "react-icons/fi";
import { DeferredSearchInput } from "../ui/DeferredSearchInput";
import { useMobileViewport } from "../../hooks/useMobileViewport";
import {
  api,
  type Customer,
  type CustomerEmailMessage,
  type EmailTemplate,
  type PackageCategory,
  type Pop,
} from "../../lib/api";
import { SelectField } from "../ui/SelectField";
import { RowCheckbox } from "../ui/RowCheckbox";
import { canUseCommunication } from "../../lib/rbac";
import { useAuth } from "../../lib/authContext";
import { toaster } from "../ui/toaster";
import { InboxListSkeleton } from "../PageSkeletons";
import { ModalShell } from "../ui/ModalShell";
import { fieldControlStyles } from "../../theme";
import {
  RichTextEditor,
  isRichTextEmpty,
  sanitizeEmailHtml,
} from "../ui/RichTextEditor";
import { EmailMessageBubble } from "./EmailMessageBubble";
import { CcEmailInput } from "./CcEmailInput";
import { TemplatePickerDialog } from "./TemplatePickerDialog";
import { LockedEmailFooter } from "./LockedEmailFooter";
import { ensureEmailFooter, stripEmailFooter } from "../../lib/emailFooter";

type PendingAttachment = {
  fileName: string;
  contentType: string;
  contentBase64: string;
  size: number;
};

function customerName(customer: Customer): string {
  return (
    customer.fullName ||
    [customer.firstName, customer.middleName, customer.lastName]
      .filter(Boolean)
      .join(" ")
      .trim() ||
    customer.customerNumber ||
    `Customer #${customer.id}`
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function fileToBase64(file: File): Promise<PendingAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      resolve({
        fileName: file.name,
        contentType: file.type || "application/octet-stream",
        contentBase64: base64,
        size: file.size,
      });
    };
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

const FREQUENCY_OPTIONS = [
  { value: "", label: "All frequencies" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
  { value: "custom", label: "Custom" },
];

function hasReachableEmail(customer: Customer): boolean {
  if (String(customer.email || "").includes("@")) return true;
  return customer.customerType === "B2B" && String(customer.agencyEmail || "").includes("@");
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function CustomerEmailChannel() {
  const { user } = useAuth();
  const canMutate = canUseCommunication(user);
  const isMobile = useMobileViewport();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Customer | null>(null);
  const [to, setTo] = useState("");
  const [cc, setCc] = useState<string[]>([]);
  const [suggestedCc, setSuggestedCc] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [mailConfigured, setMailConfigured] = useState<boolean | null>(null);
  const [mailboxLabel, setMailboxLabel] = useState(
    "customersupport@sulsolutions.biz"
  );
  const [mailboxName, setMailboxName] = useState("Customer Support");
  const [messages, setMessages] = useState<CustomerEmailMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [emailOnly, setEmailOnly] = useState(false);
  const [poppedOut, setPoppedOut] = useState(false);
  const [popId, setPopId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [paymentFrequency, setPaymentFrequency] = useState("");
  const [pops, setPops] = useState<Pop[]>([]);
  const [categories, setCategories] = useState<PackageCategory[]>([]);
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [totalMatches, setTotalMatches] = useState(0);
  const [bulkSelected, setBulkSelected] = useState<Map<number, Customer>>(new Map());
  const [bulkComposing, setBulkComposing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void api
      .listPops({})
      .then((res) => setPops(res.pops || res.data || []))
      .catch(() => setPops([]));
    void api
      .getPackageCatalog()
      .then((res) => setCategories(res.categories || []))
      .catch(() => setCategories([]));
    void api
      .listEmailTemplates()
      .then((res) => setTemplates(res.templates))
      .catch(() => setTemplates([]));
  }, []);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string> = {
        page: "1",
        limit: "100",
        sortBy: "customerName",
        sortDir: "asc",
        status: "active",
      };
      if (search.trim()) params.search = search.trim();
      if (popId) params.popId = popId;
      if (categoryId) params.categoryId = categoryId;
      if (paymentFrequency) params.paymentFrequency = paymentFrequency;
      const res = await api.listCustomers(params);
      setTotalMatches(res.pagination?.total ?? 0);
      const rows = Array.isArray(res.data) ? res.data : [];
      let sorted = [...rows].sort((a, b) =>
        customerName(a).localeCompare(customerName(b), undefined, {
          sensitivity: "base",
        })
      );
      if (emailOnly) {
        sorted = sorted.filter((c) => String(c.email || "").trim());
      }
      setCustomers(sorted);
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Failed to load customers",
      });
    } finally {
      setLoading(false);
    }
  }, [search, emailOnly, popId, categoryId, paymentFrequency]);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  useEffect(() => {
    void api
      .getCommunicationStatus()
      .then((s) => {
        setMailConfigured(s.email.configured);
        if (s.email.fromAddress) setMailboxLabel(s.email.fromAddress);
        if (s.email.fromName) setMailboxName(s.email.fromName);
        setSuggestedCc(s.email.suggestedCcEmails || []);
      })
      .catch(() => setMailConfigured(false));
  }, []);

  const loadConversation = useCallback(
    async (customer: Customer, emailOverride?: string) => {
      setThreadLoading(true);
      try {
        const res = await api.listCustomerEmailConversation(
          customer.id,
          emailOverride || customer.email || undefined
        );
        setMessages(res.messages);
        if (res.mailbox?.fromAddress) setMailboxLabel(res.mailbox.fromAddress);
        if (res.mailbox?.fromName) setMailboxName(res.mailbox.fromName);
      } catch (e) {
        toaster.create({
          type: "error",
          title: e instanceof Error ? e.message : "Failed to load conversation",
        });
        setMessages([]);
      } finally {
        setThreadLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, selected?.id]);

  function pickCustomer(customer: Customer) {
    setBulkSelected(new Map());
    setBulkComposing(false);
    setSelected(customer);
    setTo(customer.email || "");
    setCc([]);
    setAttachments([]);
    setBody("");
    setSubject("");
    setTemplateId("");
    void loadConversation(customer);
  }

  function applyTemplate(template: EmailTemplate) {
    setTemplateId(String(template.id));
    setSubject(template.subject);
    setBody(stripEmailFooter(template.bodyHtml));
  }

  function openTemplatePicker() {
    setTemplatePickerOpen(true);
    setTemplatesLoading(true);
    void api
      .listEmailTemplates()
      .then((res) => setTemplates(res.templates))
      .catch(() => undefined)
      .finally(() => setTemplatesLoading(false));
  }

  const templateButton = canMutate ? (
    <Button
      size="xs"
      variant="ghost"
      colorPalette="brand"
      px={1}
      onClick={openTemplatePicker}
      disabled={sending}
    >
      <FiFileText />
      Use a template
    </Button>
  ) : null;

  function leaveConversationForBulk() {
    if (!selected) return;
    setSelected(null);
    setMessages([]);
    setPoppedOut(false);
  }

  function toggleBulk(customer: Customer) {
    leaveConversationForBulk();
    setBulkSelected((prev) => {
      const next = new Map(prev);
      if (next.has(customer.id)) next.delete(customer.id);
      else next.set(customer.id, customer);
      return next;
    });
  }

  const selectableCustomers = customers.filter(hasReachableEmail);
  const bulkVisibleCount = selectableCustomers.filter((c) => bulkSelected.has(c.id)).length;
  const allVisibleBulkSelected =
    selectableCustomers.length > 0 && bulkVisibleCount === selectableCustomers.length;

  function toggleBulkAll() {
    leaveConversationForBulk();
    setBulkSelected((prev) => {
      const next = new Map(prev);
      for (const c of selectableCustomers) {
        if (allVisibleBulkSelected) next.delete(c.id);
        else next.set(c.id, c);
      }
      return next;
    });
  }

  function clearBulk() {
    setBulkSelected(new Map());
    setBulkComposing(false);
  }

  async function sendBulkEmail() {
    if (!canMutate || !bulkSelected.size) return;
    const count = bulkSelected.size;
    if (!window.confirm(`Send this email to ${count} customer${count === 1 ? "" : "s"}?`)) {
      return;
    }
    setSending(true);
    try {
      const html = isRichTextEmpty(body)
        ? "<p>Please see the attached document(s).</p>"
        : sanitizeEmailHtml(body);
      const res = await api.sendBulkTemplateEmail({
        customerIds: [...bulkSelected.keys()],
        templateId: templateId ? Number(templateId) : undefined,
        subject: subject.trim(),
        body: templateId ? ensureEmailFooter(html) : html,
        cc: cc.length ? cc : undefined,
        attachments: attachments.map(({ fileName, contentType, contentBase64 }) => ({
          fileName,
          contentType,
          contentBase64,
        })),
      });
      if (res.failed === 0) {
        toaster.create({
          type: "success",
          title: `Email sent to ${res.sent} customer${res.sent === 1 ? "" : "s"}`,
        });
        clearBulk();
        setBody("");
        setSubject("");
        setAttachments([]);
        setTemplateId("");
      } else {
        toaster.create({
          type: res.sent > 0 ? "warning" : "error",
          title: `Sent ${res.sent}, failed ${res.failed}`,
          description: res.results.find((r) => !r.ok)?.error,
        });
        setBulkSelected((prev) => {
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

  function clearSelection() {
    setSelected(null);
    setMessages([]);
    setBody("");
    setAttachments([]);
    setPoppedOut(false);
  }

  async function onPickFiles(files: FileList | null) {
    if (!files?.length) return;
    const next: PendingAttachment[] = [...attachments];
    for (const file of Array.from(files)) {
      if (next.length >= 5) {
        toaster.create({ type: "error", title: "Maximum 5 attachments" });
        break;
      }
      if (file.size > 8 * 1024 * 1024) {
        toaster.create({
          type: "error",
          title: `${file.name} exceeds 8MB limit`,
        });
        continue;
      }
      try {
        next.push(await fileToBase64(file));
      } catch (e) {
        toaster.create({
          type: "error",
          title: e instanceof Error ? e.message : "Failed to read file",
        });
      }
    }
    setAttachments(next);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function sendEmail() {
    if (!canMutate || !selected) return;
    if (isRichTextEmpty(body) && attachments.length === 0) {
      toaster.create({
        type: "error",
        title: "Add a message or attach a document",
      });
      return;
    }
    setSending(true);
    try {
      const html = isRichTextEmpty(body)
        ? "<p>Please see the attached document(s).</p>"
        : sanitizeEmailHtml(body);
      const res = await api.sendCustomerEmail({
        customerId: selected.id,
        subject: subject.trim(),
        body: templateId ? ensureEmailFooter(html) : html,
        templateId: templateId ? Number(templateId) : undefined,
        to: to.trim() || undefined,
        cc: cc.length ? cc : undefined,
        attachments: attachments.map(
          ({ fileName, contentType, contentBase64 }) => ({
            fileName,
            contentType,
            contentBase64,
          })
        ),
      });
      toaster.create({ type: "success", title: "Email sent" });
      setBody("");
      setTemplateId("");
      setAttachments([]);
      if (res.message) {
        setMessages((prev) => [...prev, res.message as CustomerEmailMessage]);
      } else {
        await loadConversation(selected, to.trim() || undefined);
      }
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Failed to send email",
      });
    } finally {
      setSending(false);
    }
  }

  const canSend =
    Boolean(subject.trim()) &&
    Boolean(to.trim()) &&
    (!isRichTextEmpty(body) || attachments.length > 0);

  const bulkMode = bulkSelected.size > 0;
  const canSendBulk =
    Boolean(subject.trim()) && (!isRichTextEmpty(body) || attachments.length > 0);
  const showList = !isMobile || (!selected && !bulkComposing);
  const showThread = !isMobile || Boolean(selected) || bulkComposing;
  const selectedName = selected ? customerName(selected) : "";

  useEffect(() => {
    if (isMobile) setPoppedOut(false);
  }, [isMobile]);

  useEffect(() => {
    if (!bulkSelected.size) setBulkComposing(false);
  }, [bulkSelected]);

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
      position="relative"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.gif,.txt,.csv,.zip"
        onChange={(e) => void onPickFiles(e.target.files)}
      />
      {showList ? (
        <Flex
          direction="column"
          w={{ base: "full", lg: "300px", xl: "340px" }}
          borderRightWidth={{ base: 0, lg: "1px" }}
          borderBottomWidth={{ base: selected ? "1px" : 0, lg: 0 }}
          borderColor="border"
          minW={0}
          minH={0}
          flex={{ base: 1, lg: "0 0 auto" }}
          h={{ base: "100%", lg: "100%" }}
        >
          <Box px={3} py={3} borderBottomWidth="1px" borderColor="border" flexShrink={0}>
            <Flex justify="space-between" align="center" mb={2} gap={2}>
              <Text fontWeight="700" fontSize="md" color="brand.800">
                Inbox
              </Text>
              <Badge colorPalette="brand" variant="subtle" size="sm" maxW="50%" lineClamp={1}>
                {mailboxName}
              </Badge>
            </Flex>
            <DeferredSearchInput
              size="sm"
              placeholder="Search customers…"
              value={search}
              onChange={setSearch}
              borderRadius="md"
              bg={fieldControlStyles.bg}
              boxShadow={fieldControlStyles.boxShadow}
              mb={2}
            />
            <Flex gap={2} align="center" flexWrap="wrap">
              <Button
                size="xs"
                variant={emailOnly ? "solid" : "outline"}
                colorPalette="brand"
                onClick={() => setEmailOnly((v) => !v)}
              >
                With email
              </Button>
              <Text fontSize="2xs" color="fg.muted" lineClamp={1} minW={0}>
                {mailboxLabel}
              </Text>
            </Flex>
            <Flex direction="column" gap={2} mt={2}>
              <SelectField
                size="sm"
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
              <Flex gap={2}>
                <SelectField
                  size="sm"
                  flex="1"
                  minW={0}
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
                  size="sm"
                  flex="1"
                  minW={0}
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
              </Flex>
            </Flex>
            {canMutate ? (
              <Flex align="center" justify="space-between" gap={2} mt={2}>
                <Flex align="center" gap={2} minW={0}>
                  <RowCheckbox
                    checked={allVisibleBulkSelected}
                    indeterminate={bulkVisibleCount > 0 && !allVisibleBulkSelected}
                    disabled={selectableCustomers.length === 0}
                    onChange={toggleBulkAll}
                    aria-label="Select all customers with email"
                  />
                  <Text fontSize="xs" color="fg.muted" lineClamp={1}>
                    {bulkMode
                      ? `${bulkSelected.size} selected`
                      : `Select all · ${totalMatches > customers.length ? `${customers.length} of ${totalMatches}` : customers.length} shown`}
                  </Text>
                </Flex>
                {bulkMode ? (
                  <Flex gap={1} flexShrink={0}>
                    {isMobile ? (
                      <Button
                        size="xs"
                        colorPalette="brand"
                        onClick={() => setBulkComposing(true)}
                      >
                        <FiUsers />
                        Compose
                      </Button>
                    ) : null}
                    <Button size="xs" variant="ghost" onClick={clearBulk}>
                      Clear
                    </Button>
                  </Flex>
                ) : null}
              </Flex>
            ) : null}
          </Box>
          <Box flex="1" overflowY="auto" minH={0} WebkitOverflowScrolling="touch">
            {loading ? (
              <InboxListSkeleton />
            ) : customers.length === 0 ? (
              <Text px={4} py={8} fontSize="sm" color="fg.muted" textAlign="center">
                No customers found.
              </Text>
            ) : (
              customers.map((customer) => {
                const checked = bulkSelected.has(customer.id);
                const active = customer.id === selected?.id || checked;
                const name = customerName(customer);
                const missingEmail = !String(customer.email || "").trim();
                return (
                  <Flex
                    key={customer.id}
                    role="button"
                    tabIndex={0}
                    cursor="pointer"
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      if (bulkMode) toggleBulk(customer);
                      else pickCustomer(customer);
                    }}
                    w="full"
                    textAlign="left"
                    px={3}
                    py={2.5}
                    gap={3}
                    align="center"
                    borderBottomWidth="1px"
                    borderColor="border.muted"
                    bg={active ? "brand.50" : "transparent"}
                    borderLeftWidth="3px"
                    borderLeftColor={active ? "brand.600" : "transparent"}
                    _hover={{ bg: active ? "brand.50" : "bg.muted" }}
                    onClick={() => (bulkMode ? toggleBulk(customer) : pickCustomer(customer))}
                  >
                    {canMutate ? (
                      <RowCheckbox
                        checked={checked}
                        disabled={!hasReachableEmail(customer)}
                        onChange={() => toggleBulk(customer)}
                        aria-label={`Select ${name}`}
                      />
                    ) : null}
                    <Flex
                      w="36px"
                      h="36px"
                      borderRadius="full"
                      bg={active ? "brand.600" : "brand.100"}
                      color={active ? "white" : "brand.800"}
                      align="center"
                      justify="center"
                      fontSize="xs"
                      fontWeight="700"
                      flexShrink={0}
                    >
                      {initials(name)}
                    </Flex>
                    <Box flex="1" minW={0}>
                      <Text fontWeight="600" fontSize="sm" lineClamp={1}>
                        {name}
                      </Text>
                      {missingEmail ? (
                        <Text fontSize="xs" color="orange.600" lineClamp={1}>
                          Add customer email
                        </Text>
                      ) : (
                        <Text fontSize="xs" color="fg.muted" lineClamp={1}>
                          {customer.email}
                        </Text>
                      )}
                    </Box>
                  </Flex>
                );
              })
            )}
          </Box>
        </Flex>
      ) : null}

      {showThread ? (
        <Flex direction="column" flex="1" minW={0} minH={0}>
          {bulkMode && (!isMobile || bulkComposing) ? (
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
                    aria-label="Back to list"
                    size="sm"
                    variant="ghost"
                    onClick={() => setBulkComposing(false)}
                  >
                    <FiArrowLeft />
                  </IconButton>
                ) : null}
                <Box flex="1" minW={0}>
                  <Text fontWeight="700" fontSize="sm" lineClamp={1}>
                    Email {bulkSelected.size} customer{bulkSelected.size === 1 ? "" : "s"}
                  </Text>
                  <Text fontSize="xs" color="fg.muted" lineClamp={1}>
                    Each customer receives their own copy · via {mailboxLabel}
                  </Text>
                </Box>
                <Button size="xs" variant="ghost" onClick={clearBulk}>
                  Cancel
                </Button>
              </Flex>
              <Box flex="1" overflowY="auto" px={3} py={3} minH={0}>
                <Flex gap={1.5} flexWrap="wrap" mb={3}>
                  {[...bulkSelected.values()].map((c) => (
                    <Flex
                      key={c.id}
                      align="center"
                      gap={1}
                      bg="brand.50"
                      borderRadius="md"
                      px={2}
                      py={0.5}
                      fontSize="xs"
                    >
                      <Text lineClamp={1} maxW="180px">
                        {customerName(c)}
                      </Text>
                      <IconButton
                        aria-label={`Remove ${customerName(c)}`}
                        size="2xs"
                        variant="ghost"
                        onClick={() => toggleBulk(c)}
                      >
                        <FiX />
                      </IconButton>
                    </Flex>
                  ))}
                </Flex>
                <Flex direction="column" gap={2}>
                  <CcEmailInput
                    value={cc}
                    onChange={setCc}
                    suggestions={suggestedCc}
                    disabled={!canMutate}
                    placeholder="Cc (optional)"
                  />
                  <Input
                    size="sm"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Subject"
                    borderRadius="md"
                    px={3}
                    h="40px"
                    bg={fieldControlStyles.bg}
                    boxShadow={fieldControlStyles.boxShadow}
                  />
                  <Box>{templateButton}</Box>
                  <RichTextEditor
                    value={body}
                    onChange={(value) =>
                      setBody(templateId ? stripEmailFooter(value) : value)
                    }
                    disabled={!canMutate}
                    placeholder="Write a message or use a template"
                    minH="200px"
                  />
                  {templateId ? <LockedEmailFooter /> : null}
                  <Text fontSize="2xs" color="fg.muted">
                    Personalise with {"{{firstName}}"}, {"{{customerNumber}}"},{" "}
                    {"{{packageName}}"}, {"{{popName}}"}
                  </Text>
                  {attachments.length > 0 ? (
                    <Flex gap={1.5} flexWrap="wrap">
                      {attachments.map((file) => (
                        <Flex
                          key={`${file.fileName}-${file.size}`}
                          align="center"
                          gap={1}
                          bg="bg.muted"
                          borderRadius="md"
                          px={2}
                          py={1}
                          fontSize="xs"
                        >
                          <FiPaperclip />
                          <Text lineClamp={1} maxW="140px">
                            {file.fileName}
                          </Text>
                          <Text color="fg.muted">{formatBytes(file.size)}</Text>
                          <IconButton
                            aria-label="Remove attachment"
                            size="2xs"
                            variant="ghost"
                            onClick={() =>
                              setAttachments((prev) => prev.filter((a) => a !== file))
                            }
                          >
                            <FiX />
                          </IconButton>
                        </Flex>
                      ))}
                    </Flex>
                  ) : null}
                </Flex>
              </Box>
              <Flex
                px={3}
                py={2.5}
                borderTopWidth="1px"
                borderColor="border"
                gap={2}
                align="center"
                flexShrink={0}
              >
                <IconButton
                  aria-label="Attach file"
                  size="sm"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={sending}
                >
                  <FiPaperclip />
                </IconButton>
                <Button
                  size="sm"
                  colorPalette="brand"
                  loading={sending}
                  disabled={!canSendBulk || bulkSelected.size > 500}
                  onClick={() => void sendBulkEmail()}
                >
                  <FiSend />
                  Send to {bulkSelected.size}
                </Button>
                {bulkSelected.size > 500 ? (
                  <Text fontSize="xs" color="red.600">
                    Max 500 per send
                  </Text>
                ) : null}
              </Flex>
            </>
          ) : !selected ? (
            <Flex flex="1" align="center" justify="center" p={6} direction="column" gap={2}>
              <Text fontWeight="600" color="fg.muted">
                Select a customer
              </Text>
              <Text fontSize="sm" color="fg.muted" textAlign="center" maxW="320px">
                Choose someone from the list to view past emails and send a reply
                from {mailboxLabel}.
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
              >
                {isMobile ? (
                  <IconButton
                    aria-label="Back to list"
                    size="sm"
                    variant="ghost"
                    onClick={clearSelection}
                  >
                    <FiArrowLeft />
                  </IconButton>
                ) : null}
                <Flex
                  w={{ base: "36px", sm: "40px" }}
                  h={{ base: "36px", sm: "40px" }}
                  borderRadius="full"
                  bg="brand.100"
                  color="brand.800"
                  align="center"
                  justify="center"
                  fontSize="sm"
                  fontWeight="700"
                  flexShrink={0}
                >
                  {initials(selectedName)}
                </Flex>
                <Box flex="1" minW={0}>
                  <Text fontWeight="700" fontSize="sm" lineClamp={1}>
                    {selectedName}
                  </Text>
                  <Text fontSize="xs" color="fg.muted" lineClamp={1}>
                    {to || "Add customer email"}
                    <Text as="span" display={{ base: "none", sm: "inline" }}>
                      {" "}
                      · via {mailboxLabel}
                    </Text>
                  </Text>
                </Box>
                <Flex align="center" gap={1} flexShrink={0}>
                  {messages.length > 0 && !poppedOut && !isMobile ? (
                    <IconButton
                      aria-label="Pop out conversation"
                      title="Pop out conversation"
                      size="sm"
                      variant="ghost"
                      onClick={() => setPoppedOut(true)}
                    >
                      <FiExternalLink />
                    </IconButton>
                  ) : null}
                  <IconButton
                    aria-label="Refresh conversation"
                    size="sm"
                    variant="ghost"
                    loading={threadLoading}
                    onClick={() => void loadConversation(selected, to || undefined)}
                  >
                    <FiRefreshCw />
                  </IconButton>
                </Flex>
              </Flex>

              {mailConfigured === false ? (
                <Box
                  mx={3}
                  mt={2}
                  bg="orange.50"
                  color="orange.800"
                  px={3}
                  py={2}
                  borderRadius="md"
                  fontSize="sm"
                  flexShrink={0}
                >
                  Zoho Mail is not configured. Set ZOHO_MAIL_REFRESH_TOKEN with
                  Mail scopes.
                </Box>
              ) : null}

              {poppedOut ? (
                <Flex
                  flex="1"
                  direction="column"
                  align="center"
                  justify="center"
                  gap={3}
                  bg="bg.muted"
                  minH={0}
                  px={4}
                >
                  <Text fontSize="sm" color="fg.muted" textAlign="center">
                    Conversation with {selectedName} is open in a pop-out window.
                  </Text>
                  <Button size="sm" variant="outline" onClick={() => setPoppedOut(false)}>
                    Return conversation here
                  </Button>
                </Flex>
              ) : (
                <>
              <Box
                flex="1"
                overflowY="auto"
                px={3}
                py={3}
                bg="bg.muted"
                minH={0}
                WebkitOverflowScrolling="touch"
              >
                {threadLoading && messages.length === 0 ? (
                  <Flex justify="center" py={8}>
                    <Spinner color="brand.600" />
                  </Flex>
                ) : messages.length === 0 ? (
                  <Flex
                    direction="column"
                    align="center"
                    justify="center"
                    py={10}
                    gap={1}
                  >
                    <Text fontSize="sm" fontWeight="600" color="fg.muted">
                      No messages yet
                    </Text>
                    <Text fontSize="xs" color="fg.muted">
                      Write below to start this conversation.
                    </Text>
                  </Flex>
                ) : (
                  <Flex direction="column" gap={2.5}>
                    {messages.map((msg) => (
                      <EmailMessageBubble
                        key={msg.id}
                        message={msg}
                        outboundLabel={mailboxName}
                      />
                    ))}
                    <div ref={threadEndRef} />
                  </Flex>
                )}
              </Box>

              <Box
                borderTopWidth="1px"
                borderColor="border"
                bg="bg.panel"
                px={3}
                py={2.5}
                flexShrink={1}
                minH={0}
                maxH="68%"
                overflowY="auto"
              >
                <Flex direction="column" gap={2} mb={2}>
                  <Flex
                    align={{ base: "stretch", sm: "center" }}
                    gap={{ base: 1, sm: 3 }}
                    direction={{ base: "column", sm: "row" }}
                  >
                    <Text
                      fontSize="sm"
                      fontWeight="600"
                      color="fg.muted"
                      w={{ base: "auto", sm: "72px" }}
                      flexShrink={0}
                      whiteSpace="nowrap"
                    >
                      To
                    </Text>
                    <Input
                      size="sm"
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                      placeholder="Add customer email"
                      borderRadius="md"
                      px={3}
                      h="40px"
                      bg={fieldControlStyles.bg}
                      boxShadow={fieldControlStyles.boxShadow}
                    />
                  </Flex>
                  <Flex
                    align={{ base: "stretch", sm: "center" }}
                    gap={{ base: 1, sm: 3 }}
                    direction={{ base: "column", sm: "row" }}
                  >
                    <Text
                      fontSize="sm"
                      fontWeight="600"
                      color="fg.muted"
                      w={{ base: "auto", sm: "72px" }}
                      flexShrink={0}
                      whiteSpace="nowrap"
                    >
                      Cc
                    </Text>
                    <CcEmailInput
                      value={cc}
                      onChange={setCc}
                      suggestions={suggestedCc}
                      exclude={[to]}
                      disabled={!canMutate}
                    />
                  </Flex>
                  <Flex
                    align={{ base: "stretch", sm: "center" }}
                    gap={{ base: 1, sm: 3 }}
                    direction={{ base: "column", sm: "row" }}
                  >
                    <Text
                      fontSize="sm"
                      fontWeight="600"
                      color="fg.muted"
                      w={{ base: "auto", sm: "72px" }}
                      flexShrink={0}
                      whiteSpace="nowrap"
                    >
                      Subject
                    </Text>
                    <Input
                      size="sm"
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="Subject"
                      borderRadius="md"
                      px={3}
                      h="40px"
                      bg={fieldControlStyles.bg}
                      boxShadow={fieldControlStyles.boxShadow}
                    />
                  </Flex>
                </Flex>

                <Box
                  w="full"
                  mb={2}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && canSend) {
                      e.preventDefault();
                      void sendEmail();
                    }
                  }}
                >
                  <Box mb={1}>{templateButton}</Box>
                  <RichTextEditor
                    value={body}
                    onChange={(value) =>
                      setBody(templateId ? stripEmailFooter(value) : value)
                    }
                    disabled={!canMutate}
                    placeholder="Write a message or use a template"
                    minH={isMobile ? "88px" : "110px"}
                  />
                  {templateId ? <LockedEmailFooter /> : null}
                </Box>

                {attachments.length > 0 ? (
                  <Flex gap={1.5} flexWrap="wrap" mb={2}>
                    {attachments.map((file) => (
                      <Flex
                        key={`${file.fileName}-${file.size}`}
                        align="center"
                        gap={1}
                        bg="bg.muted"
                        borderRadius="md"
                        px={2}
                        py={1}
                        fontSize="xs"
                      >
                        <FiPaperclip />
                        <Text lineClamp={1} maxW="140px">
                          {file.fileName}
                        </Text>
                        <Text color="fg.muted">{formatBytes(file.size)}</Text>
                        <IconButton
                          aria-label="Remove attachment"
                          size="2xs"
                          variant="ghost"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((a) => a !== file))
                          }
                        >
                          <FiX />
                        </IconButton>
                      </Flex>
                    ))}
                  </Flex>
                ) : null}

                {canMutate ? (
                  <Flex gap={2} align="center" justify="space-between">
                    <Flex gap={2} align="center">
                      <IconButton
                        aria-label="Attach file"
                        size="sm"
                        variant="outline"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={sending}
                      >
                        <FiPaperclip />
                      </IconButton>
                      <Button
                        size="sm"
                        colorPalette="brand"
                        loading={sending}
                        disabled={!canSend}
                        onClick={() => void sendEmail()}
                      >
                        <FiSend />
                        Send
                      </Button>
                    </Flex>
                    <Text fontSize="2xs" color="fg.muted" display={{ base: "none", md: "block" }}>
                      Ctrl+Enter to send · from {mailboxLabel}
                    </Text>
                  </Flex>
                ) : (
                  <Text fontSize="xs" color="fg.muted">
                    You have read-only access.
                  </Text>
                )}
              </Box>
                </>
              )}
            </>
          )}
        </Flex>
      ) : null}

      <ModalShell
        open={Boolean(poppedOut && selected)}
        onClose={() => setPoppedOut(false)}
        maxW="76rem"
        closeOnBackdropClick={false}
        showCloseButton={false}
        fill
      >
        <Flex direction="column" flex="1" minH={0} h="100%" overflow="hidden">
          <Flex
            px={4}
            py={2.5}
            borderBottomWidth="1px"
            borderColor="border"
            align="center"
            gap={2}
            flexShrink={0}
            minH="56px"
          >
            <Flex
              w="40px"
              h="40px"
              borderRadius="full"
              bg="brand.100"
              color="brand.800"
              align="center"
              justify="center"
              fontSize="sm"
              fontWeight="700"
              flexShrink={0}
            >
              {initials(selectedName)}
            </Flex>
            <Box flex="1" minW={0}>
              <Text fontWeight="700" fontSize="md" lineClamp={1}>
                {selectedName}
              </Text>
              <Text fontSize="xs" color="fg.muted" lineClamp={1}>
                {to || "Add customer email"} · via {mailboxLabel}
              </Text>
            </Box>
            <Flex align="center" gap={2} flexShrink={0}>
              <IconButton
                aria-label="Refresh conversation"
                size="sm"
                variant="ghost"
                loading={threadLoading}
                onClick={() =>
                  selected && void loadConversation(selected, to || undefined)
                }
              >
                <FiRefreshCw />
              </IconButton>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPoppedOut(false)}
              >
                Dock back
              </Button>
              <IconButton
                aria-label="Close"
                size="sm"
                variant="ghost"
                onClick={() => setPoppedOut(false)}
              >
                <FiX />
              </IconButton>
            </Flex>
          </Flex>

          <Box flex="1" overflowY="auto" px={4} py={3} bg="bg.muted" minH={0}>
            {messages.length === 0 ? (
              <Text fontSize="sm" color="fg.muted" textAlign="center" py={8}>
                No messages yet.
              </Text>
            ) : (
              <Flex direction="column" gap={2.5}>
                {messages.map((msg) => (
                  <EmailMessageBubble
                    key={`pop-${msg.id}`}
                    message={msg}
                    outboundLabel={mailboxName}
                    fullWidth
                  />
                ))}
              </Flex>
            )}
          </Box>

          <Box
            borderTopWidth="1px"
            borderColor="border"
            bg="bg.panel"
            px={4}
            py={2.5}
            flexShrink={1}
            minH={0}
            maxH="68%"
            overflowY="auto"
          >
            <Flex direction="column" gap={2} mb={2}>
              <Flex align="center" gap={3}>
                <Text fontSize="sm" fontWeight="600" color="fg.muted" w="72px" flexShrink={0}>
                  To
                </Text>
                <Input
                  size="sm"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="Add customer email"
                  borderRadius="md"
                  px={3}
                  h="40px"
                  bg={fieldControlStyles.bg}
                  boxShadow={fieldControlStyles.boxShadow}
                />
              </Flex>
              <Flex align="center" gap={3}>
                <Text fontSize="sm" fontWeight="600" color="fg.muted" w="72px" flexShrink={0}>
                  Cc
                </Text>
                <CcEmailInput
                  value={cc}
                  onChange={setCc}
                  suggestions={suggestedCc}
                  exclude={[to]}
                  disabled={!canMutate}
                />
              </Flex>
              <Flex align="center" gap={3}>
                <Text fontSize="sm" fontWeight="600" color="fg.muted" w="72px" flexShrink={0}>
                  Subject
                </Text>
                <Input
                  size="sm"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Subject"
                  borderRadius="md"
                  px={3}
                  h="40px"
                  bg={fieldControlStyles.bg}
                  boxShadow={fieldControlStyles.boxShadow}
                />
              </Flex>
            </Flex>
            <Box w="full" mb={2}>
              <Box mb={1}>{templateButton}</Box>
              <RichTextEditor
                value={body}
                onChange={(value) =>
                  setBody(templateId ? stripEmailFooter(value) : value)
                }
                disabled={!canMutate}
                placeholder="Write a message or use a template"
                minH="88px"
              />
              {templateId ? <LockedEmailFooter /> : null}
            </Box>
            {canMutate ? (
              <Flex gap={2} align="center">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={sending}
                >
                  <FiPaperclip />
                  Attach
                </Button>
                <Button
                  size="sm"
                  colorPalette="brand"
                  loading={sending}
                  disabled={!canSend}
                  onClick={() => void sendEmail()}
                >
                  <FiSend />
                  Send
                </Button>
              </Flex>
            ) : null}
          </Box>
        </Flex>
      </ModalShell>

      <TemplatePickerDialog
        open={templatePickerOpen}
        onClose={() => setTemplatePickerOpen(false)}
        templates={templates}
        loading={templatesLoading && templates.length === 0}
        onSelect={applyTemplate}
      />
    </Flex>
  );
}
