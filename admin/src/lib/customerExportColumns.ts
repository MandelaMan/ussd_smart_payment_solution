import type { ExportColumnOption, ExportSortOption } from "./tableExport";

/** Matches api/controllers/customers.controller.js CUSTOMER_EXPORT_COLUMNS keys. */
export const CUSTOMER_EXPORT_COLUMN_OPTIONS: ExportColumnOption[] = [
  { key: "customerNumber", label: "Customer #", required: true },
  { key: "fullName", label: "Name", required: true },
  { key: "customerType", label: "Type", required: true },
  { key: "apartmentNumber", label: "Apartment", required: true },
  { key: "block", label: "Block" },
  { key: "subscriptionStatus", label: "Status", required: true },
  { key: "dstvDecoderSerial", label: "DSTV IUC/Serial" },
  { key: "buildingName", label: "Building" },
  { key: "productName", label: "Package" },
  { key: "paymentFrequency", label: "Billing" },
  { key: "packagePrice", label: "Price" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email" },
  { key: "status", label: "Account" },
  { key: "createdAt", label: "Created" },
  { key: "lastInvoiceDate", label: "Last invoice date" },
  { key: "dueDate", label: "Due date" },
  { key: "nextRecurringDate", label: "Next recurring invoice date" },
];

/** Keys match listCustomers allowed sorts in customerModuleStore. */
export const CUSTOMER_EXPORT_SORT_OPTIONS: ExportSortOption[] = [
  { key: "customerName", label: "Name" },
  { key: "customerNumber", label: "Customer #" },
  { key: "customerType", label: "Type" },
  { key: "buildingName", label: "Building" },
  { key: "apartmentNumber", label: "Apartment" },
  { key: "productName", label: "Package" },
  { key: "paymentFrequency", label: "Billing" },
  { key: "subscriptionStatus", label: "Status" },
  { key: "packagePrice", label: "Price" },
  { key: "tispDueDate", label: "Due date" },
  { key: "ipAddress", label: "IP" },
];
