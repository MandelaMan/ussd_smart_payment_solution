const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  NOTE_STATUSES,
  splitNoteText,
  joinNoteText,
  diffNoteBodies,
  suggestNoteAction,
} = require("../../api/services/customerNoteText");
const { groupNotesIntoTrails } = require("../../api/services/customerNoteStore");

describe("customer note items", () => {
  it("accepts open, actioned, and resolved", () => {
    assert.ok(NOTE_STATUSES.has("open"));
    assert.ok(NOTE_STATUSES.has("actioned"));
    assert.ok(NOTE_STATUSES.has("resolved"));
    assert.equal(NOTE_STATUSES.has("closed"), false);
  });

  it("splits and rejoins notes on the dash separator", () => {
    const blob = "Decoder is offline\n\n---\n\nCustomer asked to pause in June";
    assert.deepEqual(splitNoteText(blob), [
      "Decoder is offline",
      "Customer asked to pause in June",
    ]);
    assert.equal(joinNoteText(splitNoteText(blob)), blob);
  });

  it("treats an unchanged blob as the same notes", () => {
    const existing = ["First", "Second"];
    assert.deepEqual(diffNoteBodies(existing, joinNoteText(existing)), { type: "same" });
  });

  it("detects one note appended at the end", () => {
    assert.deepEqual(diffNoteBodies(["First"], joinNoteText(["First", "Second"])), {
      type: "append",
      body: "Second",
    });
  });

  it("detects one note removed without reordering the rest", () => {
    assert.deepEqual(diffNoteBodies(["First", "Second", "Third"], joinNoteText(["First", "Third"])), {
      type: "remove",
      index: 1,
    });
  });

  it("treats a rewrite as a full replace", () => {
    assert.deepEqual(diffNoteBodies(["First", "Second"], "Completely different"), {
      type: "replace",
    });
  });

  it("picks an action from the way staff write notes", () => {
    assert.equal(suggestNoteAction("Customer email not found ......fix due date"), "confirm_due_date");
    assert.equal(
      suggestNoteAction("Confirm the invoices and when payment was made for a proper due date"),
      "confirm_payment"
    );
    assert.equal(suggestNoteAction("No payments and invoices"), "missing_billing");
    assert.equal(
      suggestNoteAction("Not paid for a while but still active [confirm]"),
      "collections_followup"
    );
    assert.equal(suggestNoteAction("Confirm payment date and due date"), "confirm_payment");
    assert.equal(suggestNoteAction("Confirm right package"), "confirm_package");
    assert.equal(suggestNoteAction("Confirm when last payment was made"), "confirm_payment");
    assert.equal(
      suggestNoteAction("Wanted a 3weeks pause from 18th september --- Confirm if the customer is back"),
      "confirm_return"
    );
    assert.equal(suggestNoteAction("Confirm last payment and invoice"), "confirm_payment");
    assert.equal(suggestNoteAction("Cancel customer on 10th October"), "cancel_customer");
    assert.equal(suggestNoteAction(""), "");
    assert.equal(suggestNoteAction("Called, no answer"), "note_followup");
  });

  it("keeps one trail per customer, newest note first", () => {
    const trails = groupNotesIntoTrails([
      {
        id: 2,
        customerId: 9,
        body: "Confirm if the customer is back",
        status: "open",
        customerNumber: "ET-NG04",
        fullName: "Julia Bunting Thring",
        buildingName: "Ensaki",
      },
      {
        id: 1,
        customerId: 9,
        body: "Wanted a 3 weeks pause from 18th september",
        status: "open",
        customerNumber: "ET-NG04",
        fullName: "Julia Bunting Thring",
        buildingName: "Ensaki",
      },
      {
        id: 3,
        customerId: 4,
        body: "Decoder is offline",
        status: "open",
        customerNumber: "ET-A1",
        fullName: "Someone Else",
        buildingName: "Azalea",
      },
    ]);
    assert.equal(trails.length, 2);
    assert.equal(trails[0].customerId, 9);
    assert.equal(trails[0].customerNumber, "ET-NG04");
    assert.deepEqual(
      trails[0].notes.map((note) => note.body),
      ["Confirm if the customer is back", "Wanted a 3 weeks pause from 18th september"]
    );
    assert.equal(trails[0].notes[0].customerNumber, undefined);
    assert.equal(trails[1].notes[0].body, "Decoder is offline");
  });
});
