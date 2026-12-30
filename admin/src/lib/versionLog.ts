export type VersionEntry = {
  version: string;
  date: string;
  title: string;
  features: string[];
};

/** Product versioning log — feature releases only (newest first). */
export const VERSION_LOG: VersionEntry[] = [
  {
    version: "1.35.0",
    date: "2026-12-30",
    title: "Disconnect and reconnect logs",
    features: [
      "Customer records have a Logs tab that shows when service was disconnected and when it was restored.",
      "Each cycle records the unpaid invoice, any payment that followed, and whether the customer was cut for non-payment and reconnected after paying.",
      "The Disconnect and Reconnect Logs report looks up a customer by apartment or number and lists the same history.",
    ],
  },
  {
    version: "1.34.0",
    date: "2026-12-23",
    title: "Media library and email preview",
    features: [
      "Communication has a Media tab where admins upload images and PDFs for reuse.",
      "Email templates can insert a stored image. Customer mail loads that image from the public site.",
      "Email templates have Preview and Send test, so the layout can be checked before it goes to customers.",
    ],
  },
  {
    version: "1.33.0",
    date: "2026-12-21",
    title: "Invoice M-Pesa link and full amount prompt",
    features: [
      "The Zoho invoice PDF prints the M-Pesa pay link in Payment Option 3.",
      "Opening the link sends an STK prompt for the invoice balance, so the customer only enters the M-Pesa PIN.",
    ],
  },
  {
    version: "1.32.0",
    date: "2026-12-21",
    title: "M-Pesa pay link on Zoho invoices",
    features: [
      "Unpaid Zoho invoices include an M-Pesa payment link in the invoice terms.",
      "Customers open the link and tap Send Mpesa prompt to receive the STK request.",
      "Customer invoice links use https://app.sulsolutions.biz. Staging invoice STK prompts go to the test number 0701057515. Production prompts the customer phone.",
    ],
  },
  {
    version: "1.31.0",
    date: "2026-12-21",
    title: "M-Pesa prompt for unpaid invoices",
    features: [
      "Staff can request an M-Pesa STK prompt from an unpaid customer or agency invoice.",
      "A successful prompt is applied to that invoice through the existing M-Pesa callback.",
      "Staging invoice STK prompts go to the test number 0701057515. Production prompts the customer phone.",
    ],
  },
  {
    version: "1.30.0",
    date: "2026-11-25",
    title: "DSTV partner reports stay DSTV-only",
    features: [
      "DSTV partners only see DSTV operational reports: IUC roster, DSTV by POP/building, CAM cards, active/disconnected, and package mix.",
      "Internal finance, churn, occupancy, and internet collection reports are hidden from the DSTV partner catalog.",
      "DSTV accounts can be filtered by POP and building. C2B/B2B type is not shown to DSTV partners.",
      "DSTV partner filter bar keeps Search, POP, Building, DSTV package category, and Status only.",
      "Partner reports never expose contact columns (name, phone, email, unit, and similar).",
      "DSTV partner reports show each building's DSTV partner amount (default KES 3,370) — not retail package prices — and totals use those rates.",
      "DSTV partner overview Expected (30/90 days) uses each building's DSTV partner amount, not retail invoice prices.",
      "Admins revise per-building DSTV partner amounts and CAM cards when creating or editing a building in Buildings.",
    ],
  },
  {
    version: "1.29.0",
    date: "2026-11-25",
    title: "Apartonet IPTV on the customer list",
    features: [
      "Bulk selection can create real Startlyx media-server accounts for Apartonet and Apartonet + DSTV customers.",
      "Creating a new Apartonet or Apartonet + DSTV customer also provisions a real media-server account (default package from IPTV settings).",
      "Upgrade, downgrade, and package edits re-check Apartonet vs Apartonet + DSTV and create, update, or disconnect the media-server account to match.",
      "A normal disconnect or subscription cancel also disconnects that customer on the media server when an IPTV account exists.",
      "The overdue TISP job and billing-gap suspend also disconnect Apartonet customers on the media server when service is suspended.",
      "IPTV Users marks only customer-number usernames as Real, and hides Use in test on those rows.",
    ],
  },
  {
    version: "1.28.0",
    date: "2026-11-10",
    title: "Reminders stay up when they are due",
    features: [
      "A tagged reminder stays at the top of the app from the due date until it is marked done.",
      "The tagged person gets one email the day before that date.",
    ],
  },
  {
    version: "1.27.0",
    date: "2026-11-10",
    title: "Reinstate a cancelled customer",
    features: [
      "A cancelled customer can be put back in service from the customer menu.",
      "Zoho is checked first. An open invoice keeps its due date. When none is found, you can create an invoice and send it to reinstate service.",
      "Zoho Books is marked active again and the recurring invoice is recreated. TISP service runs until the due date you choose.",
      "The collection reminder is closed and the ONU or decoders stay in the unit.",
    ],
  },
  {
    version: "1.26.0",
    date: "2026-11-10",
    title: "Cancel now, collect equipment a month later",
    features: [
      "Cancelling a customer marks them inactive in Zoho Books, deletes the recurring invoice, and stops TISP service immediately.",
      "The ONU and any DSTV decoders stay in the unit for one month. A reminder due that day lists exactly what that package leaves behind.",
      "If a new tenant takes the unit before then, the collection reminder is closed and the equipment stays.",
    ],
  },
  {
    version: "1.25.0",
    date: "2026-11-03",
    title: "API keys for outside tools and agents",
    features: [
      "Settings → API keys issues a bearer key for /api/v1. The secret is shown once and stored only as a hash.",
      "A key can read customers, payments, packages, buildings, and leads, and can create a lead. Refunds, disconnects, passwords, and settings stay on the admin session.",
      "Each key is limited to scopes the owner already has, plus an optional expiry, IP allowlist, and per-minute rate limit.",
    ],
  },
  {
    version: "1.24.0",
    date: "2026-10-09",
    title: "Building sales pipeline",
    features: [
      "Building pipeline tracks sites from first find through contact, proposal, agreement, and onboarding",
      "A won lead can be turned into a building on a POP, or linked to a building that already exists",
    ],
  },
  {
    version: "1.23.0",
    date: "2026-09-24",
    title: "Customer cancellation report",
    features: [
      "Customer Cancellation Report lists cancelled customers with contact, premise, package, equipment collection dates, and move-out reason",
    ],
  },
  {
    version: "1.22.0",
    date: "2026-09-18",
    title: "IPTV disconnect and reconnect call Startlyx",
    features: [
      "Disconnect cancels the user's active Startlyx subscription and ends live sessions; reconnect re-subscribes the same Startlyx user to their last package",
      "The status shown after disconnect or reconnect is read back from Startlyx instead of assumed",
    ],
  },
  {
    version: "1.21.0",
    date: "2026-09-16",
    title: "Activity and IPTV permissions",
    features: [
      "Activity and IPTV appear in Users & permissions so access can be granted like other modules, instead of being administrator-only",
      "IPTV view, operate, and connection settings can be allocated separately",
    ],
  },
  {
    version: "1.20.0",
    date: "2026-09-16",
    title: "IPTV connection settings",
    features: [
      "Startlyx URL, admin email, and password are saved under Settings → IPTV and used by the IPTV console — no server .env restart required",
    ],
  },
  {
    version: "1.19.0",
    date: "2026-09-16",
    title: "Apartment and shop packages",
    features: [
      "Building prices are created as apartment or shop packages, and customers only see matching prices",
    ],
  },
  {
    version: "1.18.0",
    date: "2026-09-15",
    title: "IPTV test user disconnect and reconnect",
    features: [
      "Disconnect a Startlyx test subscriber by cancelling the active package, then reconnect by assigning it again",
      "Pause days can be used in shorter stays, with the remaining balance shown until the allowance is exhausted",
    ],
  },
  {
    version: "1.17.0",
    date: "2026-09-14",
    title: "Admin IPTV console",
    features: [
      "Administrator-only IPTV module to test Startlyx: create a remote user, assign a package, and inspect live channel status",
    ],
  },
  {
    version: "1.16.0",
    date: "2026-09-11",
    title: "Partner types: Investor, DSTV, Internet",
    features: [
      "Partner access splits into Investor, DSTV Partner, and Internet Partner groups — all view-only",
      "DSTV partners only see DSTV subscribers on customers, dashboards, and reports",
      "Investors keep all customers with reports and analytics as the primary workspace",
    ],
  },
  {
    version: "1.15.0",
    date: "2026-08-26",
    title: "Self-serve staff password reset",
    features: [
      "Staff request a time-limited reset link from the login page instead of waiting on IT",
      "Completing a reset unlocks a lockout from failed sign-in attempts",
      "Admins can send a reset link or unlock an account from Users, with temporary passwords as a fallback",
    ],
  },
  {
    version: "1.14.0",
    date: "2026-08-21",
    title: "Public signup & admin hardening",
    features: [
      "Public signup form lands in Leads as Interested — pending conversion until staff verify",
      "Customer numbers reused for a new tenant after cancel (TISP update, new Zoho contact)",
      "Paused accounts credit unused away days onto the next subscription, shown on the customer record",
      "Concurrent admin session limits per account with oldest-device revocation",
      "Staff account-recovery requests logged and emailed to the recovery inbox",
    ],
  },
  {
    version: "1.13.0",
    date: "2026-08-18",
    title: "Installations, reminders & push",
    features: [
      "Installation jobs created at customer onboard and apartment switch",
      "Reminders workspace with assignees, due dates, and an activity trail",
      "In-app notification bell and optional PWA web-push alerts",
    ],
  },
  {
    version: "1.12.0",
    date: "2026-08-14",
    title: "Campaigns & referrals",
    features: [
      "Acquisition campaigns with first-month package discount at onboard",
      "Referral rewards tracked against campaigns",
      "Concurrent campaigns with priority and pause without ending the date window",
    ],
  },
  {
    version: "1.11.0",
    date: "2026-08-08",
    title: "Permission-driven access",
    features: [
      "Administrator and User system roles with group-based permissions",
      "Preset groups for Sales, Finance, Billing, Support, Technician, and more",
      "Individual grant/deny overrides and a permission audit trail",
    ],
  },
  {
    version: "1.10.0",
    date: "2026-08-06",
    title: "POPs, shops & DSTV-only",
    features: [
      "POPs as the parent of buildings, with optional per-building customer-number codes",
      "Shops as units under the same building and POP as apartments",
      "DSTV-only plans billed in Zoho without TISP or bandwidth provisioning",
    ],
  },
  {
    version: "1.9.0",
    date: "2026-08-05",
    title: "Settings, activity & billing address",
    features: [
      "App settings stored in the database and editable from the admin workspace",
      "Customer and building billing addresses synced to Zoho Books contacts",
      "Activity feed entries attributed to the admin who performed the action",
    ],
  },
  {
    version: "1.8.0",
    date: "2026-07-29",
    title: "Customer communication",
    features: [
      "Communication module for outbound and inbound customer messaging",
      "WhatsApp channel for active customers alongside lead prospecting",
      "Conversation history surfaced from the admin workspace",
    ],
  },
  {
    version: "1.7.0",
    date: "2026-07-23",
    title: "Network credentials on customers",
    features: [
      "PPPoE username and password stored and editable on customer records",
      "Credentials visible in customer detail for support and field ops",
      "Synced with TISP account updates when network identity changes",
    ],
  },
  {
    version: "1.6.0",
    date: "2026-07-23",
    title: "Expanded package catalog",
    features: [
      "Additional package categories for clearer plan grouping",
      "New product plans available for signup, upgrade, and downgrade",
      "Catalog-driven pricing for USSD and admin package changes",
    ],
  },
  {
    version: "1.5.0",
    date: "2026-07-17",
    title: "Customer lifecycle operations",
    features: [
      "Upgrade and downgrade flows with prorated Zoho invoicing and credits",
      "Pause, suspend, cancel, and apartment-move actions from the customer menu",
      "C2B ↔ B2B conversion with account migration across TISP and Zoho",
      "Billing frequency changes mapped to matching Mbps products",
    ],
  },
  {
    version: "1.4.0",
    date: "2026-07-15",
    title: "Property, partners & leads",
    features: [
      "Buildings, apartments, and apartment history ledgers",
      "Agency (B2B partner) management with agency-level invoicing",
      "Public lead intake form, embeddable widget, and WhatsApp prospect webhook",
      "Leads inbox for prospect follow-up in the admin panel",
    ],
  },
  {
    version: "1.3.0",
    date: "2026-07-10",
    title: "Role dashboards & analytics",
    features: [
      "Role-home dashboards for Admin, CFO, CEO, Partner, and Support",
      "Business intelligence charts and KPI views for finance roles",
      "Reports workspace for operational and partner reporting",
      "Mobile-friendly admin navigation and login experience",
    ],
  },
  {
    version: "1.2.0",
    date: "2026-07-02",
    title: "Paybill simulation & live process guides",
    features: [
      "Paybill-to-Zoho simulation for end-to-end payment rehearsals",
      "Operator instructions and live-process guidance in the admin panel",
      "Safer dry-run paths before applying payments in production",
    ],
  },
  {
    version: "1.1.0",
    date: "2026-06-24",
    title: "Billing reconciliation workspace",
    features: [
      "Billing module with overview, gap detection, and manual-review queues",
      "Unallocated M-Pesa matching against customer invoices",
      "Recurring-invoice and missing-invoice discovery tools",
      "Billing communications for customer payment outreach",
    ],
  },
  {
    version: "1.0.0",
    date: "2026-06-22",
    title: "Admin utility panel",
    features: [
      "Full React admin console for customers, packages, transactions, and settings",
      "Role-based access for Administrator, CFO, CEO, Support, and Partner",
      "Users & permissions, webhook configuration, and synchronization controls",
      "Activity feed and searchable server logs for operations",
    ],
  },
  {
    version: "0.9.0",
    date: "2026-06-19",
    title: "Xtream IPTV sync",
    features: [
      "Xtream Codes integration for IPTV bouquet provisioning",
      "Optional sync toggle from admin settings and environment flags",
      "Smoke-test coverage for Xtream API connectivity",
    ],
  },
  {
    version: "0.8.0",
    date: "2026-06-17",
    title: "Background sync platform",
    features: [
      "BullMQ workers and Redis-backed job queues for Zoho and TISP sync",
      "Incremental Zoho sync with rate-limit-aware scheduling",
      "Live sync progress in the admin synchronization tab",
    ],
  },
  {
    version: "0.6.0",
    date: "2026-04-08",
    title: "Invoice automation & package fetch",
    features: [
      "Zoho package catalog fetched for USSD and payment flows",
      "Automatic invoice creation with duplicate-invoice guards",
      "Invoice marked paid when M-Pesa confirmation completes",
      "Customer due-date handling on TISP after successful payment",
    ],
  },
  {
    version: "0.5.0",
    date: "2026-02-05",
    title: "Dual-system customer resolution",
    features: [
      "USSD customers resolved against both Zoho Books and TISP",
      "Dedicated handlers when a subscriber is missing in either system",
      "Account-detail screens for support during USSD sessions",
    ],
  },
  {
    version: "0.3.0",
    date: "2025-10-30",
    title: "Zoho Books & TISP bridge",
    features: [
      "Zoho Books controller for contacts, invoices, and recurring billing",
      "Combined Zoho and TISP customer lookups in a single payment path",
      "TISP billing URL integration for ISP account updates",
    ],
  },
  {
    version: "0.2.0",
    date: "2025-10-27",
    title: "M-Pesa payment rails",
    features: [
      "M-Pesa STK Push initiation from USSD",
      "C2B confirmation and validation callbacks",
      "B2C result and timeout webhook endpoints",
      "Transaction writer and persistent payment logging",
    ],
  },
  {
    version: "0.1.0",
    date: "2025-10-24",
    title: "USSD smart payment foundation",
    features: [
      "USSD menu for self-service payments and account actions",
      "Session handling for dial-in subscribers",
      "Upgrade and downgrade entry points from the USSD tree",
      "Environment and process setup for hosted deployments",
    ],
  },
];

export const CURRENT_APP_VERSION = VERSION_LOG[0]?.version ?? "0.0.0";
