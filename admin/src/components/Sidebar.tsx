import {
  Box,
  Button,
  Flex,
  Image,
  Text,
  VStack,
} from "@chakra-ui/react";
import { NavLink } from "react-router-dom";

import {
  FiGrid,
  FiCreditCard,
  FiLogOut,
  FiUser,
  FiPackage,
  FiBriefcase,
  FiHome,
  FiBarChart2,
  FiLayers,
  FiPieChart,
  FiSettings,
  FiMessageSquare,
  FiSend,
  FiActivity,
  FiGift,
  FiTool,
  FiCheckSquare,
  FiMonitor,
  FiFileText,
  FiPause,
} from "react-icons/fi";
import { BillingNavGroup } from "./billing/BillingNavGroup";
import { NotificationBell } from "./notifications/NotificationBell";
import { useAuth } from "../lib/authContext";
import { routePrefetchHandlers } from "../lib/routePrefetch";
import {
  canAccessActivityAudit,
  canAccessAnalytics,
  canAccessBilling,
  canAccessIptvConsole,
  canAccessReports,
  canAccessSettings,
  canAccessTransactions,
  canUseCommunication,
  canViewCampaigns,
  hasPermission,
  isInvestorPartner,
  isPartner,
  roleLabel,
} from "../lib/rbac";

type NavLinkDef = {
  to: string;
  label: string;
  icon: typeof FiGrid;
  end?: boolean;
  visible?: boolean;
  kind?: "link" | "billing";
};

type Props = { open: boolean; onClose: () => void };

export function Sidebar({ open, onClose }: Props) {
  const { user, logout } = useAuth();
  const investor = isInvestorPartner(user);
  const partner = isPartner(user);

  const links: NavLinkDef[] = [
    { to: "/", label: "Dashboard", icon: FiGrid, end: true, visible: hasPermission(user, "dashboard.view") },
    {
      to: "/reports",
      label: "Reports",
      icon: FiBarChart2,
      visible: (investor || partner) && canAccessReports(user),
    },
    {
      to: "/analytics",
      label: "Analytics",
      icon: FiPieChart,
      visible: investor && canAccessAnalytics(user),
    },
    {
      to: "/customers",
      label: partner ? "Accounts" : "Customers",
      icon: FiUser,
      visible: hasPermission(user, "customers.view"),
    },
    {
      to: "/notes",
      label: "Notes",
      icon: FiFileText,
      visible: hasPermission(user, "customers.view") && !partner,
    },
    {
      to: "/pauses",
      label: "Pauses",
      icon: FiPause,
      visible: hasPermission(user, "customers.view") && !partner,
    },
    {
      to: "/leads",
      label: "Leads",
      icon: FiMessageSquare,
      visible: hasPermission(user, "leads.view"),
    },
    {
      to: "/communication",
      label: "Communication",
      icon: FiSend,
      visible: canUseCommunication(user),
    },
    {
      to: "/products",
      label: "Packages",
      icon: FiPackage,
      // Partners may hold packages.view for category filters only.
      visible: !partner && hasPermission(user, "packages.view"),
    },
    {
      to: hasPermission(user, "buildings.view") ? "/buildings" : "/buildings/pipeline",
      label: "Buildings",
      icon: FiHome,
      // Partners get buildings.view only for account filters — not a Buildings workspace.
      visible:
        !partner &&
        (hasPermission(user, "buildings.view") ||
          hasPermission(user, "buildings.pipeline_view")),
    },
    {
      to: "/agencies",
      label: "Agencies",
      icon: FiBriefcase,
      visible: hasPermission(user, "agencies.view"),
    },
    {
      to: "/campaigns",
      label: "Campaigns",
      icon: FiGift,
      visible: canViewCampaigns(user),
    },
    {
      to: "/apartments",
      label: "Apartments",
      icon: FiLayers,
      visible: hasPermission(user, "apartments.view"),
    },
    {
      to: "/installations",
      label: "Installations",
      icon: FiTool,
      visible: hasPermission(user, "installations.view"),
    },
    {
      to: "/reminders",
      label: "Reminders",
      icon: FiCheckSquare,
      visible: hasPermission(user, "action_items.view"),
    },
    {
      to: "/activity-audit",
      label: "Activity",
      icon: FiActivity,
      visible: canAccessActivityAudit(user),
    },
    {
      to: "/iptv",
      label: "IPTV",
      icon: FiMonitor,
      visible: canAccessIptvConsole(user),
    },
    {
      to: "/transactions",
      label: "Transactions",
      icon: FiCreditCard,
      visible: canAccessTransactions(user),
    },
    {
      to: "/billing",
      label: "Billing",
      icon: FiCreditCard,
      visible: canAccessBilling(user),
      kind: "billing",
    },
    {
      to: "/analytics",
      label: "Analytics",
      icon: FiPieChart,
      visible: !investor && canAccessAnalytics(user),
    },
    {
      to: "/reports",
      label: "Reports",
      icon: FiBarChart2,
      // Partners/investors already get Reports near the top.
      visible: !partner && !investor && canAccessReports(user),
    },
    {
      to: "/settings",
      label: "Settings",
      icon: FiSettings,
      visible: canAccessSettings(user),
    },
  ];

  return (
    <>
      {open ? (
        <Box
          className="mobile-sidebar-backdrop"
          display={{ base: "block", lg: "none" }}
          position="absolute"
          inset={0}
          bg="blackAlpha.500"
          zIndex={1100}
          onClick={onClose}
        />
      ) : null}

      <Box
        as="aside"
        data-sidebar=""
        w={{ base: "min(280px, 88vw)", lg: "220px" }}
        bg="sidebar.bg"
        borderRight="1px solid"
        borderColor="sidebar.border"
        position={{ base: "absolute", lg: "sticky" }}
        top={0}
        bottom={{ base: 0, lg: "auto" }}
        h={{ base: "auto", lg: "100%" }}
        maxH={{ base: "none", lg: "100%" }}
        zIndex={{ base: 1200, lg: 50 }}
        transform={{
          base: open ? "translateX(0)" : "translateX(-100%)",
          lg: "none",
        }}
        transition="transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)"
        display="flex"
        flexDirection="column"
        flexShrink={0}
        overflow="hidden"
        boxShadow={{
          base: open ? "0 12px 40px rgba(15, 23, 42, 0.28)" : "none",
          lg: "none",
        }}
      >
        <NavLink
          to="/"
          end
          onClick={onClose}
          style={{ textDecoration: "none", flexShrink: 0 }}
          {...routePrefetchHandlers("/")}
        >
          <Flex
            align="center"
            gap={2.5}
            px={3}
            pt={{ base: "calc(0.75rem + var(--app-safe-top, 0px))", lg: 3 }}
            pb={3}
            bg="brand.600"
            borderBottom="3px solid"
            borderColor="azure.500"
            _hover={{ bg: "brand.700" }}
          >
            <Image
              src="/admin/logo.png"
              alt="SUL Bix"
              boxSize="36px"
              borderRadius="md"
              bg="white"
              p={0.5}
              flexShrink={0}
            />
            <Box minW={0}>
              <Text fontWeight="semibold" fontSize="sm" color="white" truncate>
                SUL Bix
              </Text>
              <Text fontSize="xs" color="whiteAlpha.800" truncate>
                Utility Admin
              </Text>
            </Box>
          </Flex>
        </NavLink>

        <Box flex={1} minH={0} overflowY="auto" bg="sidebar.nav" px={2} py={1.5}>
          <VStack align="stretch" gap={0.5}>
          {links
            .filter((l) => l.visible !== false)
            .map((link) => {
              if (link.kind === "billing") {
                return (
                  <BillingNavGroup key="billing-nav" onNavigate={onClose} />
                );
              }
              return (
                <NavLink
                  key={link.to}
                  to={link.to}
                  end={link.end}
                  onClick={onClose}
                  style={{ textDecoration: "none" }}
                  {...routePrefetchHandlers(link.to)}
                >
                  {({ isActive }) => (
                    <Flex
                      data-nav-link=""
                      align="center"
                      gap={2}
                      px={2}
                      py={{ base: 2.5, lg: 2 }}
                      minH={{ base: "42px", lg: "36px" }}
                      borderRadius="md"
                      color={isActive ? "white" : "sidebar.fg"}
                      bg={isActive ? "brand.600" : "transparent"}
                      borderLeft="3px solid"
                      borderLeftColor={isActive ? "azure.500" : "transparent"}
                      _hover={{
                        bg: isActive ? "brand.700" : "sidebar.hover",
                        color: isActive ? "white" : "sidebar.fg",
                      }}
                      _active={{ transform: "scale(0.98)" }}
                      transition="background 0.15s, color 0.15s, transform 0.15s"
                    >
                      <link.icon size={16} />
                      <Text as="span" fontSize="sm" fontFamily="body" fontWeight="medium">
                        {link.label}
                      </Text>
                    </Flex>
                  )}
                </NavLink>
              );
            })}
          </VStack>
        </Box>

        <Box
          flexShrink={0}
          borderTop="1px solid"
          borderColor="sidebar.border"
          px={3}
          pt={3}
          bg="sidebar.bg"
          pb={3}
        >
          <Flex align="center" justify="space-between" gap={2.5}>
            <Box minW={0} flex="1">
              <Text fontSize="xs" color="sidebar.muted" truncate>
                {user?.email}
              </Text>
              <Text
                fontSize="xs"
                color={user?.impersonating ? "orange.300" : "brand.600"}
                fontWeight="medium"
                mt={0.5}
              >
                {user?.impersonating
                  ? `Viewing as ${roleLabel(user?.role)}`
                  : roleLabel(user?.role)}
              </Text>
            </Box>
            <NotificationBell />
          </Flex>
          <Button
            size="sm"
            colorPalette="brand"
            mt={3}
            minH="44px"
            w="full"
            justifyContent="flex-start"
            fontSize="sm"
            onClick={() => logout()}
          >
            <FiLogOut style={{ marginRight: 8 }} />
            Sign out
          </Button>
        </Box>
      </Box>
    </>
  );
}
