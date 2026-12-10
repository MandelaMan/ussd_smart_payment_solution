const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  suggestNextIpAddresses,
  inspectIpAssignment,
} = require("../../api/config/buildingIpRules");

function hosts(plan) {
  return plan.suggestions.map((item) => item.lastOctet);
}

function ips(plan) {
  return plan.suggestions.map((item) => item.ip);
}

describe("next static IP suggestion", () => {
  const prefix = "10.10.10.";

  it("suggests the lowest unused host and skips network and broadcast", () => {
    const plan = suggestNextIpAddresses({
      prefixes: [prefix],
      occupiedIps: ["10.10.10.1", "10.10.10.2", "10.10.10.4"],
    });

    assert.deepEqual(hosts(plan).slice(0, 5), [3, 5, 6, 7, 8]);
    assert.equal(plan.suggestions.length, 20);
    assert.equal(plan.suggestions[0].ip, "10.10.10.3");
    assert.equal(plan.suggestions.every((item) => item.reusedFromCancelled), false);
    assert.ok(!ips(plan).some((ip) => ip.endsWith(".0") || ip.endsWith(".255")));
    assert.equal(plan.preferredFreeCount, 251);
    assert.ok(plan.reservedLastOctets.includes(1));
  });

  it("does not suggest the gateway when .1 is free", () => {
    const plan = suggestNextIpAddresses({ prefixes: [prefix] });
    assert.equal(plan.suggestions[0].ip, "10.10.10.2");
    assert.equal(plan.preferredFreeCount, 253);
    assert.equal(ips(plan).includes("10.10.10.1"), false);
  });

  it("treats non-canonical occupied text as the same address", () => {
    const plan = suggestNextIpAddresses({
      prefixes: [prefix],
      occupiedIps: ["  010.010.010.005  "],
    });

    assert.deepEqual(hosts(plan).slice(0, 5), [2, 3, 4, 6, 7]);
    assert.equal(plan.suggestions.length, 20);
    assert.ok(plan.unavailableLastOctets.includes(5));
    assert.equal(ips(plan).includes("10.10.10.5"), false);
  });

  it("does not let a neighbouring subnet occupy this one", () => {
    const plan = suggestNextIpAddresses({
      prefixes: [prefix],
      occupiedIps: ["10.10.100.5", "10.10.1.5", "10.10.10.5.1"],
    });

    assert.equal(plan.suggestions[0].ip, "10.10.10.2");
    assert.equal(plan.unavailableLastOctets.includes(5), false);
  });

  it("suggests from host 2 on prefixes this network actually uses", () => {
    const plan = suggestNextIpAddresses({ prefixes: ["172.168.1."] });
    assert.equal(plan.suggestions[0].ip, "172.168.1.2");
    assert.equal(plan.preferredFreeCount, 253);
  });

  it("never offers the shared PPOE placeholder", () => {
    const plan = suggestNextIpAddresses({ prefixes: ["10.2.2."] });
    assert.deepEqual(hosts(plan).slice(0, 5), [3, 4, 5, 6, 7]);
    assert.equal(plan.suggestions.length, 20);
    assert.ok(plan.reservedLastOctets.includes(1));
    assert.ok(plan.reservedLastOctets.includes(2));
    assert.equal(ips(plan).includes("10.2.2.2"), false);
  });

  it("skips non-unicast prefixes and stays inside the building pool", () => {
    const plan = suggestNextIpAddresses({
      prefixes: ["127.0.0.", "169.254.1.", "224.0.0.", "0.0.0.", "10.1.1."],
      preferredPrefix: "127.0.0.",
    });

    assert.equal(plan.preferredPrefix, "10.1.1.");
    assert.ok(plan.suggestions.every((item) => item.ip.startsWith("10.1.1.")));
  });

  it("moves to the next prefix when the selected /24 has no unused host", () => {
    const occupied = [];
    for (let host = 1; host <= 254; host += 1) occupied.push(`10.0.0.${host}`);

    const plan = suggestNextIpAddresses({
      prefixes: ["10.0.0.", "10.0.1.", "10.0.2."],
      occupiedIps: occupied,
      preferredPrefix: "10.0.0",
    });

    assert.equal(plan.preferredExhausted, true);
    assert.equal(plan.suggestions[0].ip, "10.0.1.2");
    assert.ok(plan.suggestions.every((item) => item.prefix === "10.0.1."));
    assert.match(plan.message, /This range is full/);
  });

  it("prefers an unused host over a cancelled customer's address", () => {
    const plan = suggestNextIpAddresses({
      prefixes: [prefix],
      occupiedIps: ["10.10.10.1"],
      releasableIps: ["10.10.10.2"],
    });

    assert.equal(plan.suggestions[0].ip, "10.10.10.3");
    assert.equal(plan.releasableLastOctets.includes(2), true);
    assert.equal(plan.suggestions.some((item) => item.reusedFromCancelled), false);
  });

  it("reuses a cancelled address only when no unused host remains", () => {
    const occupied = [];
    for (let host = 1; host <= 254; host += 1) {
      if (host !== 7) occupied.push(`10.0.0.${host}`);
    }

    const plan = suggestNextIpAddresses({
      prefixes: ["10.0.0."],
      occupiedIps: occupied,
      releasableIps: ["10.0.0.7"],
    });

    assert.deepEqual(ips(plan), ["10.0.0.7"]);
    assert.equal(plan.suggestions[0].reusedFromCancelled, true);
    assert.match(plan.message, /cancelled customer/);
  });

  it("uses a free host on the next prefix before recycling a cancelled address", () => {
    const occupied = [];
    for (let host = 1; host <= 253; host += 1) occupied.push(`10.0.0.${host}`);

    const plan = suggestNextIpAddresses({
      prefixes: ["10.0.0.", "10.0.1."],
      occupiedIps: occupied,
      releasableIps: ["10.0.0.254"],
      preferredPrefix: "10.0.0.",
    });

    assert.equal(plan.suggestions[0].ip, "10.0.1.2");
    assert.equal(plan.suggestions[0].reusedFromCancelled, false);
  });

  it("does not suggest an address held by an active customer on another prefix copy", () => {
    const plan = suggestNextIpAddresses({
      prefixes: ["10.8.8.", "10.8.9."],
      occupiedIps: ["10.8.8.1", "10.8.9.4"],
      preferredPrefix: "10.8.9.",
      limit: 3,
    });

    assert.deepEqual(ips(plan).slice(0, 5), [
      "10.8.9.2",
      "10.8.9.3",
      "10.8.9.5",
      "10.8.9.6",
      "10.8.9.7",
    ]);
    assert.equal(plan.suggestions.length, 5);
    assert.equal(new Set(ips(plan)).size, plan.suggestions.length);
  });

  it("fills at least 5 suggestions from the next range and never returns more than 20", () => {
    const occupied = [];
    for (let host = 4; host <= 254; host += 1) occupied.push(`10.0.0.${host}`);
    const plan = suggestNextIpAddresses({
      prefixes: ["10.0.0.", "10.0.1."],
      occupiedIps: occupied,
      preferredPrefix: "10.0.0.",
    });

    assert.ok(plan.suggestions.length >= 5);
    assert.ok(plan.suggestions.length <= 20);
    assert.deepEqual(ips(plan).slice(0, 2), ["10.0.0.2", "10.0.0.3"]);
    assert.ok(plan.suggestions.slice(2).every((item) => item.ip.startsWith("10.0.1.")));
    assert.equal(
      plan.suggestions.some((item) => occupied.includes(item.ip)),
      false
    );
  });

  it("classifies a typed address against current holders", () => {
    assert.equal(
      inspectIpAssignment("10.10.10.9", [{ ip: "010.010.010.009", status: "active" }]).status,
      "taken"
    );
    assert.equal(
      inspectIpAssignment("10.10.10.9", [{ ip: "10.10.10.9", status: "cancelled" }]).status,
      "releasable"
    );
    assert.equal(inspectIpAssignment("10.10.10.9", []).status, "available");
    assert.equal(inspectIpAssignment("10.10.10.1", []).status, "reserved");
    assert.equal(inspectIpAssignment("10.2.2.2", []).status, "reserved");
  });

  it("reports a full building when every host is already assigned", () => {
    const occupied = [];
    for (let host = 1; host <= 254; host += 1) occupied.push(`192.168.88.${host}`);

    const plan = suggestNextIpAddresses({
      prefixes: ["192.168.88."],
      occupiedIps: occupied,
    });

    assert.deepEqual(plan.suggestions, []);
    assert.equal(plan.buildingExhausted, true);
  });
});
