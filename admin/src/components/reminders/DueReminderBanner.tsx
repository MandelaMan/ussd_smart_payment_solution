import { useEffect, useState } from "react";
import { Box, Button, Flex, IconButton, Text } from "@chakra-ui/react";
import { FiArrowRight, FiBell, FiChevronLeft, FiChevronRight } from "react-icons/fi";
import { useNavigate } from "react-router-dom";
import { useNotifications } from "../notifications/NotificationProvider";

/**
 * Stays on screen for every open reminder tagged to the signed-in user
 * once the due date has arrived. It leaves only when the reminder is finished.
 */
export function DueReminderBanner() {
  const { dueReminders, dueAsOf } = useNotifications();
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const count = dueReminders.length;

  useEffect(() => {
    setIndex((current) => Math.min(current, Math.max(0, count - 1)));
  }, [count, dueReminders]);

  if (!count) return null;

  const item = dueReminders[Math.min(index, count - 1)];
  if (!item) return null;
  const overdue = Boolean(item.dueDate && dueAsOf && item.dueDate < dueAsOf);
  const place = [item.customerNumber, item.customerName, item.buildingName, item.apartmentNumber]
    .filter(Boolean)
    .join(" · ");

  return (
    <Box
      flexShrink={0}
      bg={overdue ? "red.700" : "brand.700"}
      color="white"
      px={{ base: 3, md: 4 }}
      py={2.5}
      borderBottomWidth="2px"
      borderBottomColor={overdue ? "red.900" : "brand.900"}
      role="status"
      aria-live="polite"
      aria-label="Due reminders"
    >
      <Flex align="center" justify="space-between" gap={3} wrap="wrap">
        <Flex align="center" gap={2.5} minW={0} flex="1">
          <Box flexShrink={0} aria-hidden>
            <FiBell size={18} />
          </Box>
          <Box minW={0}>
            <Text fontSize="sm" fontWeight="bold" lineHeight="short">
              {overdue ? "Overdue reminder" : "Reminder due today"}
              {item.dueDisplay ? ` · ${item.dueDisplay}` : ""}
            </Text>
            <Text fontSize="xs" lineClamp={2}>
              {item.title}
              {place ? ` — ${place}` : ""}
            </Text>
          </Box>
        </Flex>
        <Flex align="center" gap={2} flexShrink={0}>
          {count > 1 ? (
            <Flex align="center" gap={1}>
              <IconButton
                aria-label="Previous due reminder"
                size="xs"
                variant="ghost"
                color="white"
                _hover={{ bg: "whiteAlpha.200" }}
                onClick={() => setIndex((current) => (current - 1 + count) % count)}
              >
                <FiChevronLeft />
              </IconButton>
              <Text fontSize="xs" minW="3.5rem" textAlign="center">
                {Math.min(index, count - 1) + 1} of {count}
              </Text>
              <IconButton
                aria-label="Next due reminder"
                size="xs"
                variant="ghost"
                color="white"
                _hover={{ bg: "whiteAlpha.200" }}
                onClick={() => setIndex((current) => (current + 1) % count)}
              >
                <FiChevronRight />
              </IconButton>
            </Flex>
          ) : null}
          <Button
            size="sm"
            bg="white"
            color={overdue ? "red.800" : "brand.800"}
            _hover={{ bg: "whiteAlpha.900" }}
            onClick={() => navigate(`/reminders?id=${item.id}`)}
          >
            Open
            <FiArrowRight />
          </Button>
        </Flex>
      </Flex>
    </Box>
  );
}
