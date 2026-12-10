import { useEffect, useRef } from "react";
import { Box, Button, Flex, Text } from "@chakra-ui/react";
import { FiWifiOff } from "react-icons/fi";
import { confirmOnline } from "../lib/connectivity";
import { useConnectivity } from "../hooks/useConnectivity";
import { toaster } from "./ui/toaster";
import { BRAND } from "../theme";

export function ConnectivityBanner() {
  const { status, checking } = useConnectivity();
  const wasOfflineRef = useRef(status === "offline");

  useEffect(() => {
    if (wasOfflineRef.current && status === "ok") {
      toaster.create({
        id: "connectivity-restored",
        title: "You're back online",
        description: "Connection restored.",
        type: "success",
      });
    }
    wasOfflineRef.current = status === "offline";
  }, [status]);

  if (status !== "offline") return null;

  return (
    <Box
      role="status"
      aria-live="polite"
      position="fixed"
      top="var(--app-top, 0px)"
      left={0}
      right={0}
      zIndex={9999}
      bg={BRAND.sandyBrown}
      color="gray.900"
      px={4}
      py={2.5}
      pt="max(0.65rem, calc(var(--app-safe-top, 0px) + 0.35rem))"
      boxShadow="md"
      borderBottomWidth="2px"
      borderBottomColor="orange.500"
    >
      <Flex
        maxW="960px"
        mx="auto"
        align="center"
        justify="space-between"
        gap={3}
        wrap="wrap"
      >
        <Flex align="center" gap={2.5} minW={0}>
          <Box flexShrink={0} aria-hidden>
            <FiWifiOff size={18} />
          </Box>
          <Box minW={0}>
            <Text fontSize="sm" fontWeight="bold" lineHeight="short">
              No internet connection
            </Text>
            <Text fontSize="xs" lineHeight="short">
              Check your Wi‑Fi or mobile data — we&apos;ll notify you when you&apos;re back online.
            </Text>
          </Box>
        </Flex>
        <Button
          size="sm"
          bg="gray.900"
          color="white"
          flexShrink={0}
          _hover={{ bg: "gray.800" }}
          _active={{ bg: "black" }}
          loading={checking}
          onClick={() => void confirmOnline({ userInitiated: true })}
        >
          Try again
        </Button>
      </Flex>
    </Box>
  );
}
