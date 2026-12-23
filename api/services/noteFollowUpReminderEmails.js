/**
 * Emails tagged users the day before a reminder is due.
 * Each reminder is claimed with an atomic UPDATE so several API processes
 * never send the same email twice. The due day itself is the in-app header.
 */
const { query } = require("../config/db");
const { sendZohoMail, isZohoMailConfigured } = require("../utils/zohoMail");
const { wrapEmailDocument } = require("../utils/emailLayout");
const { logActivity } = require("./activityLogStore");

const TZ = "Africa/Nairobi";
const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const SEND_FROM_HOUR = Number(process.env.NOTE_REMINDER_EMAIL_HOUR || 8);

let timer = null;
let running = false;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function adminUrl(pathAndQuery) {
  const origin = String(process.env.ADMIN_ORIGIN || "").replace(/\/$/, "");
  return `${origin}/admin${pathAndQuery}`;
}

/** Local calendar date and hour in the business time zone. */
function localClock(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value])
  );
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const [y, m, d] = today.split("-").map(Number);
  const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return { today, tomorrow, hour: Number(parts.hour) };
}

/** Calendar date the day-before email is for. Never the due date itself. */
function dueReminderEmailDate(now = new Date()) {
  return localClock(now).tomorrow;
}

function buildNoteReminderEmail({ assignee, item }) {
  const customerLabel = [item.customerNumber, item.customerName].filter(Boolean).join(" · ");
  const place = [item.buildingName, item.apartmentNumber].filter(Boolean).join(" · ");
  const customerLink = adminUrl(
    `/customers?q=${encodeURIComponent(item.customerNumber || "")}&customer=${item.customerId}`
  );
  const reminderLink = adminUrl(`/reminders?id=${item.id}`);
  const note = escapeHtml(item.description || item.title).replace(/\n/g, "<br/>");
  const what = item.typeName || "Reminder";

  return {
    toAddress: String(assignee.email || "").trim(),
    subject: `Reminder: ${item.customerNumber || item.title || "customer"} is due tomorrow (${item.dueDisplay})`,
    content: wrapEmailDocument({
      eyebrow: "SUL Bix",
      title: "Due tomorrow",
      tone: "warning",
      preheader: `${item.customerNumber || item.title || "Reminder"} is due tomorrow.`,
      bodyHtml: `<p>Hello ${escapeHtml(assignee.name || "there")},</p>
<p>You were tagged on a reminder that is due <strong>tomorrow</strong> (${escapeHtml(item.dueDisplay)}). It stays at the top of the app from that day until you mark it done.</p>
<p style="margin:16px 0 4px;font-weight:700;color:#0e4858;">${escapeHtml(customerLabel || item.title)}</p>
<p style="margin:0 0 8px;color:#5c6b73;">${escapeHtml(what)}</p>
${place ? `<p style="margin:0 0 12px;color:#5c6b73;">${escapeHtml(place)}</p>` : ""}
<p style="margin:12px 0;padding:12px 14px;border-left:3px solid #0e4858;background:#f4f7f8;">${note}</p>
<p style="margin:4px 0 12px;color:#5c6b73;">Priority: ${escapeHtml(item.priority)}</p>
<p><a href="${escapeHtml(customerLink)}" style="color:#0e4858;">Open customer</a> · <a href="${escapeHtml(reminderLink)}" style="color:#0e4858;">Open reminder</a></p>`,
    }),
  };
}

async function claim(itemId) {
  const result = await query(
    `UPDATE action_items SET due_reminder_emailed_at = NOW()
     WHERE id = ? AND due_reminder_emailed_at IS NULL`,
    [itemId]
  );
  return Number(result?.affectedRows || 0) > 0;
}

async function release(itemId) {
  await query(`UPDATE action_items SET due_reminder_emailed_at = NULL WHERE id = ?`, [itemId]);
}

async function sendDueNoteFollowUpReminders({ now = new Date(), force = false } = {}) {
  if (!isZohoMailConfigured()) return { skipped: true, reason: "mail_not_configured" };
  const { hour } = localClock(now);
  if (!force && hour < SEND_FROM_HOUR) return { skipped: true, reason: "too_early" };

  const emailDate = dueReminderEmailDate(now);
  const rows = await query(
    `SELECT ai.id
     FROM action_items ai
     WHERE ai.status IN ('open', 'in_progress')
       AND ai.due_reminder_emailed_at IS NULL
       AND ai.due_date = ?
     ORDER BY ai.id ASC
     LIMIT 200`,
    [emailDate]
  );

  const actionItems = require("./actionItemStore");
  let sent = 0;
  for (const row of rows) {
    const itemId = Number(row.id);
    if (!(await claim(itemId))) continue;
    try {
      const item = await actionItems.getById(itemId);
      const recipients = (item?.assignees || []).filter((a) =>
        String(a.email || "").includes("@")
      );
      let delivered = 0;
      for (const assignee of recipients) {
        const email = buildNoteReminderEmail({ assignee, item });
        try {
          await sendZohoMail({ ...email, mailFormat: "html" });
          delivered += 1;
        } catch (err) {
          console.warn(
            `note reminder email to ${email.toAddress} failed (item ${itemId}):`,
            err?.message || err
          );
        }
      }
      if (recipients.length && !delivered) {
        await release(itemId);
        continue;
      }
      sent += delivered;
      if (delivered) {
        await logActivity({
          eventType: "note_followup_reminder_email",
          title: "Note reminder emailed",
          message: `${item.customerNumber || item.title} due ${item.dueDisplay} · ${recipients
            .map((a) => a.name)
            .join(", ")}`,
          source: "system",
          status: "success",
          customerRef: item.customerNumber || null,
          metadata: { actionItemId: itemId, recipients: recipients.map((a) => a.email) },
        }).catch(() => {});
      }
    } catch (err) {
      console.warn(`note reminder ${itemId} failed:`, err?.message || err);
      await release(itemId).catch(() => {});
    }
  }
  return { ok: true, checked: rows.length, sent };
}

function startNoteFollowUpReminderScheduler() {
  if (timer) return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await sendDueNoteFollowUpReminders();
    } catch (err) {
      console.warn("[note-reminders] run failed:", err?.message || err);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 30 * 1000).unref?.();
  timer = setInterval(tick, CHECK_INTERVAL_MS);
  timer.unref?.();
}

function buildNoteAssignedEmail({ assignee, item }) {
  const customerLabel = [item.customerNumber, item.customerName].filter(Boolean).join(" · ");
  const place = [item.buildingName, item.apartmentNumber].filter(Boolean).join(" · ");
  const customerLink = adminUrl(
    `/customers?q=${encodeURIComponent(item.customerNumber || "")}&customer=${item.customerId}`
  );
  const reminderLink = adminUrl(`/reminders?id=${item.id}`);
  const note = escapeHtml(item.description || item.title).replace(/\n/g, "<br/>");
  const steps = (item.steps || [])
    .map((step) => {
      const detail = step.description
        ? ` — ${escapeHtml(step.description)}`
        : "";
      return `<li><strong>${escapeHtml(step.label)}</strong>${detail}</li>`;
    })
    .join("");
  const due = item.dueDisplay ? ` Due ${escapeHtml(item.dueDisplay)}.` : "";

  return {
    toAddress: String(assignee.email || "").trim(),
    subject: `Action needed: ${item.typeName || "Customer note"} · ${item.customerNumber || "customer"}`,
    content: wrapEmailDocument({
      eyebrow: "SUL Bix",
      title: "Action needed",
      tone: "brand",
      preheader: "You were tagged on a customer note.",
      bodyHtml: `<p>Hello ${escapeHtml(assignee.name || "there")},</p>
<p>You were tagged on a customer note. It stays on your reminders until you mark it done.${due}</p>
<p style="margin:16px 0 4px;font-weight:700;color:#0e4858;">${escapeHtml(customerLabel || item.title)}</p>
${place ? `<p style="margin:0 0 12px;color:#5c6b73;">${escapeHtml(place)}</p>` : ""}
<p style="margin:12px 0 4px;font-weight:700;">What to do</p>
${steps ? `<ol style="margin:0 0 12px;padding-left:18px;">${steps}</ol>` : `<p>${escapeHtml(item.typeName || "Follow up on the note")}</p>`}
<p style="margin:12px 0 4px;font-weight:700;">The note</p>
<p style="margin:0 0 12px;padding:12px 14px;border-left:3px solid #0e4858;background:#f4f7f8;">${note}</p>
<p style="color:#5c6b73;">This is internal. The customer is not copied on this email.</p>
<p><a href="${escapeHtml(reminderLink)}" style="color:#0e4858;">Open reminder</a> · <a href="${escapeHtml(customerLink)}" style="color:#0e4858;">Open customer</a></p>`,
    }),
  };
}

/** Emails tagged staff as soon as a note action is created. Does not email the customer. */
async function emailTaggedNoteAssignees(item) {
  if (!item) return { sent: 0, skipped: true, reason: "no_item" };
  if (!isZohoMailConfigured()) return { sent: 0, skipped: true, reason: "mail_not_configured" };
  const recipients = (item.assignees || []).filter((assignee) =>
    String(assignee.email || "").includes("@")
  );
  let sent = 0;
  for (const assignee of recipients) {
    const email = buildNoteAssignedEmail({ assignee, item });
    try {
      await sendZohoMail({ ...email, mailFormat: "html" });
      sent += 1;
    } catch (err) {
      console.warn(
        `note action email to ${email.toAddress} failed (item ${item.id}):`,
        err?.message || err
      );
    }
  }
  if (sent) {
    await logActivity({
      eventType: "note_followup_assigned_email",
      title: "Note action emailed",
      message: `${item.customerNumber || item.title}: ${item.typeName || "Note"} · ${recipients
        .map((assignee) => assignee.name)
        .filter(Boolean)
        .join(", ")}`,
      source: "admin",
      status: "success",
      customerRef: item.customerNumber || null,
      metadata: { actionItemId: item.id, recipients: recipients.map((assignee) => assignee.email) },
    }).catch(() => {});
  }
  return { sent, skipped: false };
}

module.exports = {
  sendDueNoteFollowUpReminders,
  startNoteFollowUpReminderScheduler,
  buildNoteReminderEmail,
  buildNoteAssignedEmail,
  emailTaggedNoteAssignees,
  localClock,
  dueReminderEmailDate,
};
