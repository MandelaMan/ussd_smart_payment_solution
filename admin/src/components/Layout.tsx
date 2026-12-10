import { Box, Flex } from "@chakra-ui/react";
import { useLocation } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { Sidebar } from "./Sidebar";
import { MobileBottomNav } from "./MobileBottomNav";
import { MobilePageTransition } from "./MobilePageTransition";
import { NotificationProvider } from "./notifications/NotificationProvider";
import { ImpersonationBanner } from "./ImpersonationBanner";
import { DueReminderBanner } from "./reminders/DueReminderBanner";
import {
  MOBILE_BOTTOM_NAV_GAP,
  MOBILE_BOTTOM_NAV_H,
  MOBILE_BOTTOM_NAV_OFFSET,
} from "../lib/mobileNav";
import { MobileSearchProvider, useMobileSearchClose, useMobileSearchOpen } from "../lib/mobileSearch";

/** Float the pill 8px above the shell content box. Safe area is padding on the shell. */
const MOBILE_NAV_BOTTOM = MOBILE_BOTTOM_NAV_GAP;

function LayoutShell() {
  const [open, setOpen] = useState(false);
  const searchOpen = useMobileSearchOpen();
  const closeSearch = useMobileSearchClose();
  const closeSearchRef = useRef(closeSearch);
  closeSearchRef.current = closeSearch;
  const hideBottomNav = searchOpen;
  const { pathname } = useLocation();

  useEffect(() => {
    // Reset search chrome when navigating between modules.
    // Depend only on pathname — closeSearch changes identity must not dismiss an open search.
    closeSearchRef.current?.();
  }, [pathname]);

  return (
    <Flex
      position="absolute"
      inset={0}
      overflow="hidden"
      bg={{ base: "bg.panel", lg: "bg" }}
      direction="column"
      pb={{ base: "var(--app-safe-bottom, 0px)", lg: 0 }}
    >
      <ImpersonationBanner />
      <DueReminderBanner />

      <Flex flex="1" minH={0} minW={0} overflow="hidden" position="relative">
        <Sidebar open={open} onClose={() => setOpen(false)} />

        <Flex direction="column" flex="1" minW={0} minH={0} overflow="hidden">
          <Box
            as="main"
            data-app-scroll-root
            flex="1"
            minH={0}
            minW={0}
            // Mobile stays block so sticky list headers work; desktop is a flex
            // column so Home/dashboard can fill height (activity rail + charts).
            display={{ base: "block", lg: "flex" }}
            flexDirection="column"
            overflow="auto"
            overflowX="hidden"
            WebkitOverflowScrolling="touch"
            p={{ base: 0, lg: 3 }}
            pt={{ base: 0, lg: 3 }}
            pb={{
              base: hideBottomNav
                ? "max(1rem, env(safe-area-inset-bottom, 0px))"
                : MOBILE_BOTTOM_NAV_OFFSET,
              lg: 3,
            }}
          >
            <Box
              flex={{ lg: 1 }}
              minW={0}
              w="full"
              minH={{ lg: 0 }}
              display={{ lg: "flex" }}
              flexDirection="column"
              px={{ base: 4, lg: 0 }}
            >
              <MobilePageTransition />
            </Box>
          </Box>
        </Flex>

        {!open && !hideBottomNav ? (
          <Box
            className="sul-mobile-nav-v6"
            display={{ base: "block", lg: "none" }}
            position="absolute"
            left={0}
            right={0}
            bottom={MOBILE_NAV_BOTTOM}
            zIndex={1000}
            bg="transparent"
            pointerEvents="none"
            p={0}
            m={0}
            minH={0}
            h="auto"
            maxH="none"
          >
            <MobileBottomNav onOpenMenu={() => setOpen(true)} />
          </Box>
        ) : null}
      </Flex>
    </Flex>
  );
}

export function Layout() {
  return (
    <MobileSearchProvider>
      <NotificationProvider>
        <LayoutShell />
      </NotificationProvider>
    </MobileSearchProvider>
  );
}

export { MOBILE_BOTTOM_NAV_H };
