import { Box, Text } from "@chakra-ui/react";
import { NO_REPLY_LINE } from "../../lib/emailFooter";

/** Closing added to every template. Shown outside the editor so it cannot be changed. */
export function LockedEmailFooter() {
  return (
    <Box
      mt={2}
      px={3}
      py={2.5}
      borderWidth="1px"
      borderColor="border"
      borderRadius="md"
      bg="bg.muted"
      aria-readonly="true"
    >
      <Text fontSize="sm" color="fg" whiteSpace="pre-wrap">
        {NO_REPLY_LINE}
        {"\n\n"}
        Thank you,{"\n"}
        Starlynx Customer Support
      </Text>
      <Text fontSize="xs" color="fg.muted" mt={2}>
        Added to every template. This closing cannot be edited.
      </Text>
    </Box>
  );
}
