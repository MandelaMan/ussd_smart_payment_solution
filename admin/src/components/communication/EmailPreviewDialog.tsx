import { Box, Button, Flex, Text } from "@chakra-ui/react";
import { ModalShell } from "../ui/ModalShell";

type Props = {
  open: boolean;
  subject: string;
  html: string;
  onClose: () => void;
};

export function EmailPreviewDialog({ open, subject, html, onClose }: Props) {
  return (
    <ModalShell open={open} onClose={onClose} maxW="44rem" fill>
      <Flex direction="column" h="100%" minH={0}>
        <Box px={4} py={3} borderBottomWidth="1px" borderColor="border" flexShrink={0}>
          <Text fontWeight="700" fontSize="md">
            Email preview
          </Text>
          <Text fontSize="sm" color="fg.muted" mt={1}>
            {subject || "Untitled email"}
          </Text>
        </Box>
        <Box flex="1" minH={0} bg="bg.muted">
          <iframe
            title="Email preview"
            srcDoc={html}
            style={{
              width: "100%",
              height: "100%",
              border: 0,
              background: "#f6f7f8",
            }}
          />
        </Box>
        <Flex px={4} py={3} borderTopWidth="1px" borderColor="border" justify="flex-end">
          <Button size="sm" variant="outline" onClick={onClose}>
            Close
          </Button>
        </Flex>
      </Flex>
    </ModalShell>
  );
}
