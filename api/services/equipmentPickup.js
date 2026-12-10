const { query } = require("../config/db");
const { liveCustomerNumber } = require("../utils/customerNumber");
const {
  PICKUP_TYPE_KEY,
  buildEquipmentCollectionPlan,
  nairobiDateOnly,
} = require("../utils/equipmentHold");

const PICKUP_TYPE_NAME = "Collect equipment after cancel";
const PICKUP_TYPE_DESCRIPTION =
  "One month after cancellation, collect the ONU and any decoders left in the unit if the new tenant did not take the service.";

async function ensurePickupType() {
  await query(
    `INSERT INTO action_types
       (type_key, name, description, requires_customer, notify_customer, sort_order)
     SELECT ?, ?, ?, 1, 0, 75
     WHERE NOT EXISTS (SELECT 1 FROM action_types WHERE type_key = ?)`,
    [PICKUP_TYPE_KEY, PICKUP_TYPE_NAME, PICKUP_TYPE_DESCRIPTION, PICKUP_TYPE_KEY]
  );

  const steps = [
    [
      "collect_onu",
      "Collect ONU",
      "Retrieve the ONU left in the unit after cancellation.",
      10,
    ],
    [
      "collect_dstv",
      "Collect DSTV decoder",
      "Retrieve the DSTV decoder if this package uses one.",
      20,
    ],
    [
      "restock",
      "Inspect and restock",
      "Check the gear and return it to stock.",
      30,
    ],
  ];
  for (const [key, label, description, sortOrder] of steps) {
    await query(
      `INSERT INTO action_type_steps
         (action_type_id, step_key, label, description, sort_order)
       SELECT t.id, ?, ?, ?, ?
       FROM action_types t
       WHERE t.type_key = ?
         AND NOT EXISTS (
           SELECT 1 FROM action_type_steps s
           WHERE s.action_type_id = t.id AND s.step_key = ?
         )`,
      [key, label, description, sortOrder, PICKUP_TYPE_KEY, key]
    );
  }
}

async function pickupAssigneeIds(actor) {
  const ids = [];
  try {
    const rows = await query(
      `SELECT DISTINCT u.id
       FROM admin_users u
       JOIN rbac_user_groups ug ON ug.user_id = u.id
       JOIN rbac_groups g ON g.id = ug.group_id
       WHERE u.is_active = 1 AND g.is_active = 1 AND g.slug = 'technician'`
    );
    for (const row of rows) ids.push(Number(row.id));
  } catch (err) {
    console.warn(
      "technician lookup for equipment pickup failed:",
      err?.message || err
    );
  }
  const actorId = Number(actor?.id);
  if (Number.isFinite(actorId) && actorId > 0) ids.push(actorId);
  return [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
}

async function scheduleEquipmentPickup(customerId, { actor, cancelledOn } = {}) {
  const store = require("./customerModuleStore");
  const customer = await store.getCustomerContext(customerId);
  if (!customer) return { ok: false, error: "Customer not found" };

  const plan = buildEquipmentCollectionPlan(customer, cancelledOn || nairobiDateOnly());
  if (!plan.hasEquipment) {
    return { ok: true, skipped: true, reason: "no_equipment" };
  }

  try {
    await ensurePickupType();
  } catch (err) {
    return { ok: false, error: err.message || "Could not prepare the collection reminder" };
  }

  const existing = await query(
    `SELECT ai.id, ai.due_date
     FROM action_items ai
     JOIN action_types at ON at.id = ai.action_type_id
     WHERE ai.customer_id = ?
       AND at.type_key = ?
       AND ai.status IN ('open', 'in_progress')
     ORDER BY ai.id DESC
     LIMIT 1`,
    [Number(customerId), PICKUP_TYPE_KEY]
  );
  if (existing[0]) {
    const due = existing[0].due_date ? String(existing[0].due_date).slice(0, 10) : plan.dueDate;
    return {
      ok: true,
      skipped: true,
      reason: "already_scheduled",
      id: Number(existing[0].id),
      dueDate: due,
      items: plan.collectLabels,
    };
  }

  const actionItems = require("./actionItemStore");
  const liveNumber =
    liveCustomerNumber(customer.customer_number) || customer.customer_number || "";
  const body = {
    typeKey: PICKUP_TYPE_KEY,
    customerId: Number(customerId),
    title: `Collect ${plan.collectLabels.join(" and ")} — ${liveNumber}`.slice(0, 255),
    description: plan.description,
    notes: plan.notes,
    dueDate: plan.dueDate,
    priority: "normal",
    replaceSteps: true,
    extraSteps: plan.steps,
    notifyCustomer: false,
  };

  let assigneeIds = await pickupAssigneeIds(actor);
  let item;
  try {
    item = await actionItems.createActionItem({ ...body, assigneeIds }, { actor });
  } catch (err) {
    const message = err?.message || "Could not create the collection reminder";
    if (!/tagged users/i.test(message)) {
      return { ok: false, error: message };
    }
    try {
      item = await actionItems.createActionItem({ ...body, assigneeIds: [] }, { actor });
    } catch (retryErr) {
      return { ok: false, error: retryErr?.message || message };
    }
  }

  return {
    ok: true,
    id: item.id,
    dueDate: plan.dueDate,
    items: plan.collectLabels,
  };
}

async function recordCollectedEquipment(item) {
  if (!item || item.typeKey !== PICKUP_TYPE_KEY || item.status !== "completed") {
    return { skipped: true };
  }
  const steps = item.steps || [];
  const onuDone = steps.some((step) => step.stepKey === "collect_onu" && step.status === "done");
  const dstvDone = steps.some((step) => step.stepKey === "collect_dstv" && step.status === "done");
  const customerId = Number(item.customerId);
  if (!customerId || (!onuDone && !dstvDone)) return { skipped: true };

  const today = nairobiDateOnly();
  if (onuDone) {
    await query(
      `UPDATE customers SET onu_collected_at = COALESCE(onu_collected_at, ?) WHERE id = ?`,
      [today, customerId]
    );
    await query(
      `UPDATE apartment_history
       SET onu_collected_at = COALESCE(onu_collected_at, ?)
       WHERE customer_id = ? AND reason = 'cancel'`,
      [today, customerId]
    );
  }
  if (dstvDone) {
    await query(
      `UPDATE customers
       SET dstv_decoder_collected_at = COALESCE(dstv_decoder_collected_at, ?)
       WHERE id = ?`,
      [today, customerId]
    );
    await query(
      `UPDATE apartment_history
       SET dstv_decoder_collected_at = COALESCE(dstv_decoder_collected_at, ?)
       WHERE customer_id = ? AND reason = 'cancel'`,
      [today, customerId]
    );
  }
  return {
    ok: true,
    onuCollectedAt: onuDone ? today : null,
    dstvDecoderCollectedAt: dstvDone ? today : null,
  };
}

async function releaseEquipmentHoldForUnit({
  buildingId,
  apartmentNumber,
  exceptCustomerId,
  reason,
} = {}) {
  const unit = String(apartmentNumber || "").trim().toUpperCase();
  const building = Number(buildingId);
  if (!unit || !Number.isFinite(building) || building <= 0) {
    return { ok: true, released: 0 };
  }

  let rows = [];
  try {
    rows = await query(
      `SELECT ai.id
       FROM action_items ai
       JOIN action_types at ON at.id = ai.action_type_id AND at.type_key = ?
       JOIN customers c ON c.id = ai.customer_id
       WHERE ai.status IN ('open', 'in_progress')
         AND c.building_id = ?
         AND UPPER(TRIM(c.apartment_number)) = ?
         AND c.id <> ?`,
      [PICKUP_TYPE_KEY, building, unit, Number(exceptCustomerId) || 0]
    );
  } catch (err) {
    console.warn("equipment hold lookup failed:", err?.message || err);
    return { ok: false, error: err?.message || "lookup failed", released: 0 };
  }

  if (!rows.length) return { ok: true, released: 0 };

  const actionItems = require("./actionItemStore");
  const note =
    reason || "A new tenant took this unit. The equipment stays in place.";
  let released = 0;
  for (const row of rows) {
    try {
      await actionItems.updateActionItem(row.id, {
        status: "cancelled",
        notes: note,
      });
      released += 1;
    } catch (err) {
      console.warn(
        `cancel equipment pickup ${row.id} failed:`,
        err?.message || err
      );
    }
  }
  return { ok: true, released };
}

async function cancelEquipmentPickupsForCustomer(customerId, reason) {
  const id = Number(customerId);
  if (!id) return { ok: true, released: 0 };

  let rows = [];
  try {
    rows = await query(
      `SELECT ai.id
       FROM action_items ai
       JOIN action_types at ON at.id = ai.action_type_id AND at.type_key = ?
       WHERE ai.customer_id = ?
         AND ai.status IN ('open', 'in_progress')`,
      [PICKUP_TYPE_KEY, id]
    );
  } catch (err) {
    console.warn("equipment pickup lookup failed:", err?.message || err);
    return { ok: false, error: err?.message || "lookup failed", released: 0 };
  }

  if (!rows.length) return { ok: true, released: 0 };

  const actionItems = require("./actionItemStore");
  const note = reason || "Customer reinstated. Equipment stays.";
  let released = 0;
  for (const row of rows) {
    try {
      await actionItems.updateActionItem(row.id, {
        status: "cancelled",
        notes: note,
      });
      released += 1;
    } catch (err) {
      console.warn(
        `cancel equipment pickup ${row.id} failed:`,
        err?.message || err
      );
    }
  }
  return { ok: true, released };
}

module.exports = {
  PICKUP_TYPE_KEY,
  ensurePickupType,
  scheduleEquipmentPickup,
  recordCollectedEquipment,
  releaseEquipmentHoldForUnit,
  cancelEquipmentPickupsForCustomer,
};
