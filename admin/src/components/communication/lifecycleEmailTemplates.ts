/** Automatic customer emails, edited under Communication → Email templates. */
export const LIFECYCLE_EMAIL_TEMPLATES: Array<{
  key: string;
  label: string;
  description: string;
}> = [
  {
    key: "welcome",
    label: "Welcome email",
    description: "Sent when a customer is registered.",
  },
  {
    key: "trial_started",
    label: "Trial started",
    description: "Sent when a customer signs up with a free trial.",
  },
  {
    key: "referral_recorded",
    label: "Referral recorded",
    description:
      "Sent to a referrer when a new customer is onboarded using their apartment as the referral.",
  },
  {
    key: "referral_reward",
    label: "Referral reward",
    description:
      "Sent to a referrer when their referral discount is applied to the next subscription cycle.",
  },
  {
    key: "upgrade",
    label: "Upgrade plan",
    description: "Sent after a package upgrade is completed.",
  },
  {
    key: "downgrade",
    label: "Downgrade plan",
    description: "Sent after a package downgrade is completed.",
  },
  {
    key: "apartment_move",
    label: "Apartment movement",
    description:
      "Sent when a customer moves to a different apartment (account number may change).",
  },
  {
    key: "cancellation",
    label: "Subscription cancellation",
    description: "Sent when a subscription is cancelled.",
  },
  {
    key: "pause",
    label: "Service pause",
    description:
      "Sent when service is paused. States the pause policy and when internet is switched off and switched back on.",
  },
  {
    key: "disconnect",
    label: "Service disconnect",
    description: "Sent when service is disconnected / suspended on the network.",
  },
  {
    key: "action_opened",
    label: "Reminder opened",
    description:
      "Sent when staff create a customer-linked reminder (move-out, fault, collections, etc.).",
  },
  {
    key: "action_completed",
    label: "Reminder completed",
    description: "Sent when a customer-linked reminder is marked complete.",
  },
  {
    key: "installation_completed",
    label: "Installation completed",
    description:
      "Always sent to the customer when a field installation visit is marked complete.",
  },
  {
    key: "installation_cancelled",
    label: "Installation cancelled",
    description: "Sent when a scheduled installation visit is cancelled.",
  },
];

/** Sent even if the automatic-email switch is off. */
export const ALWAYS_SENT_LIFECYCLE_EMAILS = new Set(["installation_completed"]);

/** Keys must match LIFECYCLE_EMAIL_PLACEHOLDERS in api/utils/emailPlaceholders.js. */
export const LIFECYCLE_EMAIL_PLACEHOLDER_OPTIONS: Array<{ key: string; label: string }> = [
  { key: "firstName", label: "First name" },
  { key: "lastName", label: "Last name" },
  { key: "fullName", label: "Full name" },
  { key: "customerNumber", label: "Account number" },
  { key: "email", label: "Email address" },
  { key: "phone", label: "Phone number" },
  { key: "buildingName", label: "Building" },
  { key: "apartmentNumber", label: "Apartment" },
  { key: "productName", label: "Package" },
  { key: "productMbps", label: "Package speed" },
  { key: "paymentFrequency", label: "Billing frequency" },
  { key: "packagePrice", label: "Package price" },
  { key: "previousProductName", label: "Previous package" },
  { key: "previousMbps", label: "Previous speed" },
  { key: "previousApartment", label: "Previous apartment" },
  { key: "previousCustomerNumber", label: "Previous account number" },
  { key: "cancellationReason", label: "Cancellation reason" },
  { key: "pauseStartDate", label: "Pause start" },
  { key: "pauseEndDate", label: "Pause end" },
  { key: "pauseReason", label: "Pause reason" },
  { key: "pauseCreditDays", label: "Pause credit days" },
  { key: "pauseCreditedDueDate", label: "Credited due date" },
  { key: "pauseCreditAmount", label: "Pause credit amount" },
  { key: "pauseCreditNote", label: "Pause credit note" },
  { key: "pausePolicy", label: "Pause policy" },
  { key: "pauseAllowanceNote", label: "Pause allowance" },
  { key: "serviceOffDate", label: "Service switched off" },
  { key: "serviceOnDate", label: "Service switched on" },
  { key: "serviceSwitchNote", label: "Service switch note" },
  { key: "trialEndsAt", label: "Trial end date" },
  { key: "installationDate", label: "Installation date" },
  { key: "installationTime", label: "Installation time" },
  { key: "installationDateTime", label: "Installation date and time" },
  { key: "technicianName", label: "Technician" },
  { key: "referralDiscountPercent", label: "Referral discount percent" },
  { key: "referralDiscountedPrice", label: "Referral price" },
  { key: "referredCustomerNumber", label: "Referred account number" },
  { key: "referredCustomerName", label: "Referred customer" },
  { key: "campaignName", label: "Campaign" },
  { key: "actionTitle", label: "Reminder title" },
  { key: "actionTypeName", label: "Reminder type" },
  { key: "dueDate", label: "Due date" },
  { key: "assignedStaff", label: "Assigned staff" },
  { key: "actionNotes", label: "Reminder notes" },
  { key: "checklistSummary", label: "Checklist" },
];

export const LIFECYCLE_EMAIL_PLACEHOLDERS = LIFECYCLE_EMAIL_PLACEHOLDER_OPTIONS.map(
  (option) => option.key
);
