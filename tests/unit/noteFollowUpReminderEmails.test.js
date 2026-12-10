const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  buildNoteAssignedEmail,
  buildNoteReminderEmail,
  dueReminderEmailDate,
  localClock,
} = require("../../api/services/noteFollowUpReminderEmails");

describe("note follow-up reminder emails", () => {
  it("uses the Nairobi calendar day for today and tomorrow", () => {
    const clock = localClock(new Date("2026-10-15T22:30:00Z"));
    assert.equal(clock.today, "2026-10-16");
    assert.equal(clock.tomorrow, "2026-10-17");
    assert.equal(clock.hour, 1);
  });

  it("rolls tomorrow over month ends", () => {
    const clock = localClock(new Date("2026-10-31T09:00:00Z"));
    assert.equal(clock.today, "2026-10-31");
    assert.equal(clock.tomorrow, "2026-11-01");
  });

  it("emails the day before the due date, not on the due date", () => {
    const now = new Date("2026-11-09T06:00:00Z");
    assert.equal(localClock(now).today, "2026-11-09");
    assert.equal(dueReminderEmailDate(now), "2026-11-10");
  });

  it("addresses the tagged user and escapes the note", () => {
    const email = buildNoteReminderEmail({
      assignee: { name: "Jane", email: "jane@example.com" },
      item: {
        id: 7,
        customerId: 42,
        customerNumber: "ET-C201",
        customerName: "Susan Ayebare",
        buildingName: "Eden Towers",
        apartmentNumber: "C201",
        title: "Note follow-up — ET-C201",
        description: "Collect router <b>today</b>",
        dueDisplay: "16 Oct 2026",
        priority: "high",
      },
      dueTomorrow: true,
    });
    assert.equal(email.toAddress, "jane@example.com");
    assert.match(email.subject, /ET-C201 is due tomorrow \(16 Oct 2026\)/);
    assert.match(email.content, /due <strong>tomorrow<\/strong>/);
    assert.match(email.content, /top of the app/);
    assert.equal(email.content.includes("due today"), false);
    assert.match(email.content, /Collect router &lt;b&gt;today&lt;\/b&gt;/);
    assert.match(email.content, /\/admin\/reminders\?id=7/);
    assert.match(email.content, /customer=42/);
  });

  it("emails tagged staff the checklist and does not copy the customer", () => {
    const email = buildNoteAssignedEmail({
      assignee: { name: "Jane", email: "jane@example.com" },
      item: {
        id: 9,
        customerId: 42,
        customerNumber: "ET-A201",
        customerName: "Richard Ng'ethe Mbugua",
        buildingName: "Enaki",
        apartmentNumber: "A201",
        typeName: "Fix or confirm due date",
        title: "Fix or confirm due date — ET-A201",
        description: "Customer email not found ......fix due date",
        dueDisplay: "",
        steps: [
          { label: "Check the last payment", description: "Find the latest payment date and amount." },
        ],
      },
    });
    assert.equal(email.toAddress, "jane@example.com");
    assert.match(email.subject, /Fix or confirm due date/);
    assert.match(email.subject, /ET-A201/);
    assert.match(email.content, /Check the last payment/);
    assert.match(email.content, /fix due date/);
    assert.match(email.content, /The customer is not copied/);
    assert.equal(email.content.includes("cc:"), false);
  });
});
