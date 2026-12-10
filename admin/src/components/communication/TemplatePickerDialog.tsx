import { useEffect, useState } from "react";
import { Box, Button, Flex, Spinner, Text } from "@chakra-ui/react";
import { FiFileText } from "react-icons/fi";
import { type EmailTemplate } from "../../lib/api";
import { ModalShell } from "../ui/ModalShell";
import { sanitizeEmailHtml } from "../ui/RichTextEditor";

type Props = {
  open: boolean;
  onClose: () => void;
  templates: EmailTemplate[];
  loading?: boolean;
  onSelect: (template: EmailTemplate) => void;
};

export function TemplatePickerDialog({
  open,
  onClose,
  templates,
  loading = false,
  onSelect,
}: Props) {
  const [previewId, setPreviewId] = useState<number | null>(null);

  useEffect(() => {
    if (open) setPreviewId(templates[0]?.id ?? null);
  }, [open, templates]);

  const preview = templates.find((t) => t.id === previewId) || null;

  return (
    <ModalShell open={open} onClose={onClose} maxW="60rem">
      <Flex
        direction="column"
        h={{ base: "100%", sm: "min(640px, calc(100dvh - 4rem))" }}
        minH={0}
        overflow="hidden"
      >
        <Box px={4} py={3} borderBottomWidth="1px" borderColor="border" flexShrink={0}>
          <Text fontWeight="700" fontSize="md">
            Use a template
          </Text>
          <Text fontSize="xs" color="fg.muted">
            Pick a template to fill in the subject and message. You can still edit it
            before sending.
          </Text>
        </Box>

        {loading ? (
          <Flex flex="1" align="center" justify="center">
            <Spinner color="brand.600" />
          </Flex>
        ) : templates.length === 0 ? (
          <Flex flex="1" align="center" justify="center" direction="column" gap={2} p={6}>
            <FiFileText size={28} color="var(--chakra-colors-fg-muted)" />
            <Text fontWeight="600" color="fg.muted">
              No templates yet
            </Text>
            <Text fontSize="sm" color="fg.muted" textAlign="center" maxW="340px">
              Create one under Communication → Email templates.
            </Text>
          </Flex>
        ) : (
          <Flex flex="1" minH={0} direction={{ base: "column", md: "row" }}>
            <Box
              w={{ base: "full", md: "260px" }}
              maxH={{ base: "200px", md: "none" }}
              borderRightWidth={{ base: 0, md: "1px" }}
              borderBottomWidth={{ base: "1px", md: 0 }}
              borderColor="border"
              overflowY="auto"
              flexShrink={0}
            >
              {templates.map((t) => {
                const active = t.id === previewId;
                return (
                  <Box
                    key={t.id}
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
                    onClick={() => setPreviewId(t.id)}
                    onDoubleClick={() => {
                      onSelect(t);
                      onClose();
                    }}
                  >
                    <Text fontWeight="600" fontSize="sm" lineClamp={1}>
                      {t.name}
                    </Text>
                    <Text fontSize="xs" color="fg.muted" lineClamp={1}>
                      {t.subject}
                    </Text>
                  </Box>
                );
              })}
            </Box>
            <Flex direction="column" flex="1" minW={0} minH={0}>
              {preview ? (
                <>
                  <Box px={4} py={3} borderBottomWidth="1px" borderColor="border" flexShrink={0}>
                    <Text fontSize="xs" color="fg.muted">
                      Subject
                    </Text>
                    <Text fontWeight="600" fontSize="sm">
                      {preview.subject}
                    </Text>
                  </Box>
                  <Box
                    flex="1"
                    overflowY="auto"
                    px={4}
                    py={3}
                    minH={0}
                    fontSize="sm"
                    css={{
                      "& p": { marginBottom: "0.5em" },
                      "& ul, & ol": { paddingLeft: "1.25em", marginBottom: "0.5em" },
                      "& a": { color: "var(--chakra-colors-brand-600)", textDecoration: "underline" },
                    }}
                    dangerouslySetInnerHTML={{ __html: sanitizeEmailHtml(preview.bodyHtml) }}
                  />
                </>
              ) : null}
            </Flex>
          </Flex>
        )}

        <Flex
          px={4}
          py={3}
          gap={2}
          justify="flex-end"
          borderTopWidth="1px"
          borderColor="border"
          flexShrink={0}
        >
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            colorPalette="brand"
            disabled={!preview}
            onClick={() => {
              if (!preview) return;
              onSelect(preview);
              onClose();
            }}
          >
            Use this template
          </Button>
        </Flex>
      </Flex>
    </ModalShell>
  );
}
