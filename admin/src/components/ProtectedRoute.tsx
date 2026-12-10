import { Navigate, Outlet, useLocation } from "react-router-dom";
import { AppShellSkeleton } from "./PageSkeletons";
import { useAuth } from "../lib/authContext";
import { getSessionCache } from "../lib/authSessionCache";
import {
  canAccessSettings,
  hasAnyPermission,
  hasPermission,
  isAdministrator,
  isPartner,
} from "../lib/rbac";
import type { User } from "../lib/api";

function useStableAuth() {
  const { user, loading } = useAuth();
  const cached = getSessionCache()?.user as User | undefined;
  const stableUser = user ?? cached ?? null;
  const stableLoading = loading && !stableUser;
  return { user: stableUser, loading: stableLoading };
}

export function ProtectedRoute() {
  const { user, loading } = useStableAuth();
  const location = useLocation();

  if (loading) {
    return <AppShellSkeleton />;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (user.mustChangePassword && !user.impersonating && location.pathname !== "/change-password") {
    return <Navigate to="/change-password" replace />;
  }

  return <Outlet />;
}

export function PermissionRoute({
  permissions,
  requireAll = false,
  redirectTo = "/",
}: {
  permissions: string[];
  requireAll?: boolean;
  redirectTo?: string;
}) {
  const { user, loading } = useStableAuth();
  if (loading) return <AppShellSkeleton />;
  const ok = requireAll
    ? permissions.every((p) => hasPermission(user, p))
    : hasAnyPermission(user, permissions);
  if (!user || !ok) {
    return <Navigate to={redirectTo} replace />;
  }
  return <Outlet />;
}

export function AdminRoute() {
  const { user, loading } = useStableAuth();
  if (loading) return <AppShellSkeleton />;
  if (!user || !isAdministrator(user)) {
    return <Navigate to="/" replace />;
  }
  return <Outlet />;
}

/** Settings hub: users, logs, sync — any settings-related permission. */
export function SettingsRoute() {
  const { user, loading } = useStableAuth();
  if (loading) return <AppShellSkeleton />;
  if (!user || !canAccessSettings(user)) {
    return <Navigate to="/" replace />;
  }
  return <Outlet />;
}

export function FinanceRoute() {
  return (
    <PermissionRoute
      permissions={[
        "dashboard.finance",
        "transactions.view",
        "billing.view",
        "analytics.view",
      ]}
    />
  );
}

export function TransactionsRoute() {
  return <PermissionRoute permissions={["transactions.view"]} />;
}

export function BillingRoute() {
  return <PermissionRoute permissions={["billing.view"]} />;
}

export function AnalyticsRoute() {
  return <PermissionRoute permissions={["analytics.view"]} />;
}

export function ReportsRoute() {
  return <PermissionRoute permissions={["reports.view"]} />;
}

export function ActivityRoute() {
  return <PermissionRoute permissions={["dashboard.activity"]} />;
}

export function CustomerReadRoute() {
  return <PermissionRoute permissions={["customers.view"]} />;
}

/** Staff notes — partners see metrics only and must not open note content. */
export function CustomerNotesRoute() {
  const { user, loading } = useStableAuth();
  if (loading) return <AppShellSkeleton />;
  if (!user || !hasPermission(user, "customers.view") || isPartner(user)) {
    return <Navigate to="/" replace />;
  }
  return <Outlet />;
}

/** Service pauses — same staff gate as notes (not for partner accounts). */
export function CustomerPausesRoute() {
  const { user, loading } = useStableAuth();
  if (loading) return <AppShellSkeleton />;
  if (!user || !hasPermission(user, "customers.view") || isPartner(user)) {
    return <Navigate to="/" replace />;
  }
  return <Outlet />;
}

export function ApartmentsRoute() {
  return <PermissionRoute permissions={["apartments.view"]} />;
}

export function BuildingsRoute() {
  return <PermissionRoute permissions={["buildings.view"]} />;
}

export function PackagesRoute() {
  return <PermissionRoute permissions={["packages.view"]} />;
}

export function AgenciesRoute() {
  return <PermissionRoute permissions={["agencies.view"]} />;
}

export function CampaignsRoute() {
  return <PermissionRoute permissions={["campaigns.view"]} />;
}

export function InstallationsRoute() {
  return <PermissionRoute permissions={["installations.view"]} />;
}

export function RemindersRoute() {
  return <PermissionRoute permissions={["action_items.view"]} />;
}

export function ActivityAuditRoute() {
  return <PermissionRoute permissions={["activity_audit.view"]} />;
}

export function IptvRoute() {
  return <PermissionRoute permissions={["iptv.view"]} />;
}

export function LeadsRoute() {
  return <PermissionRoute permissions={["leads.view"]} />;
}

export function BuildingPipelineRoute() {
  return <PermissionRoute permissions={["buildings.pipeline_view"]} />;
}

export function CommunicationRoute() {
  return (
    <PermissionRoute
      permissions={[
        "communication.view",
        "communication.send",
        "communication.settings",
      ]}
    />
  );
}

export function CustomerWriteRoute() {
  return (
    <PermissionRoute
      permissions={["customers.create", "customers.edit"]}
      redirectTo="/customers"
    />
  );
}
