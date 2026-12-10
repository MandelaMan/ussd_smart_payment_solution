/**
 * Ensures a normal customer disconnect also stops IPTV on the media server.
 * Exercises one Apartonet customer end-to-end against a mocked Startlyx client.
 */
const { describe, it, beforeEach, afterEach } = require("node:test");
const path = require("node:path");
const fs = require("node:fs");
const { assert } = require("../helpers");

const startlyxPath = require.resolve("../../api/services/startlyx/startlyxClient");
const controllerPath = require.resolve("../../api/controllers/customers.controller");

function installStartlyxMock(mock) {
  require.cache[startlyxPath] = {
    id: startlyxPath,
    filename: startlyxPath,
    loaded: true,
    exports: mock,
  };
}

function restoreStartlyx() {
  delete require.cache[startlyxPath];
  // Force controller to re-require startlyx on next dynamic require inside stopIptvForCustomer.
  // Controller itself stays cached; it only dynamic-requires startlyx inside the helper.
}

describe("disconnect also stops media server (one Apartonet customer)", () => {
  const customer = {
    id: 9001,
    status: "active",
    customer_number: "ET-H101",
    email: "apartonet.customer@example.com",
    phone: "254700000101",
    customer_type: "C2B",
    category_code: "internet_apartonet",
    building_name: "Hyde Test Tower",
    apartment_number: "H101",
    payment_frequency: "monthly",
    iptv_user_id: "startlyx-user-9001",
  };

  let disconnectCalls;
  let findUserCalls;
  let previousStartlyxCache;

  beforeEach(() => {
    disconnectCalls = [];
    findUserCalls = [];
    previousStartlyxCache = require.cache[startlyxPath];
    installStartlyxMock({
      isConfigured: () => true,
      findUser: async (query) => {
        findUserCalls.push(query);
        return {
          id: "startlyx-user-9001",
          email: customer.email,
          username: customer.customer_number,
        };
      },
      disconnectUser: async (userId) => {
        disconnectCalls.push(String(userId));
        return {
          userId: String(userId),
          disconnected: true,
          alreadyDisconnected: false,
          cancelledSubscriptions: 1,
          sessionsEnded: 1,
        };
      },
    });
  });

  afterEach(() => {
    if (previousStartlyxCache) {
      require.cache[startlyxPath] = previousStartlyxCache;
    } else {
      restoreStartlyx();
    }
  });

  it("wires disconnectCustomer and cancel sync to stopIptvForCustomer", () => {
    const source = fs.readFileSync(controllerPath, "utf8");

    const disconnectFn = source.slice(
      source.indexOf("async function disconnectCustomer"),
      source.indexOf("/** Dates and pause-policy lines for the customer pause email.")
    );
    assert.match(
      disconnectFn,
      /const iptv = await stopIptvForCustomer\(ctx\)/,
      "disconnectCustomer must call stopIptvForCustomer"
    );
    assert.match(
      disconnectFn,
      /iptv,/,
      "disconnectCustomer response must include iptv result"
    );

    const cancelSync = source.slice(
      source.indexOf("async function syncCancellationIntegrations"),
      source.indexOf("async function stopTispServiceToday") > 0
        ? source.indexOf("async function stopIptvForCustomer")
        : source.length
    );
    // Narrower slice: from syncCancellationIntegrations through stopIptv helper.
    const cancelBlock = source.slice(
      source.indexOf("async function syncCancellationIntegrations"),
      source.indexOf("const APARTONET_CATEGORY_CODES")
    );
    assert.match(
      cancelBlock,
      /result\.iptv = await stopIptvForCustomer\(integrationCtx\)/,
      "syncCancellationIntegrations must disconnect IPTV on cancel"
    );
  });

  it("disconnects the stored media-server user for one Apartonet customer", async () => {
    const { stopIptvForCustomer, isApartonetCustomer } = require(
      "../../api/controllers/customers.controller"
    );

    assert.equal(isApartonetCustomer(customer), true);

    const result = await stopIptvForCustomer(customer);

    assert.deepEqual(result, {
      ok: true,
      skipped: false,
      userId: "startlyx-user-9001",
    });
    assert.deepEqual(disconnectCalls, ["startlyx-user-9001"]);
    assert.equal(
      findUserCalls.length,
      0,
      "stored iptv_user_id should skip email/username lookup"
    );

    console.log(
      JSON.stringify(
        {
          scenario: "disconnect_one_apartonet_customer",
          customerNumber: customer.customer_number,
          category: customer.category_code,
          iptvUserId: customer.iptv_user_id,
          mediaServer: result,
          disconnectUserCalledWith: disconnectCalls,
        },
        null,
        2
      )
    );
  });

  it("looks up by customer number when iptv_user_id is missing, then disconnects", async () => {
    const { stopIptvForCustomer } = require(
      "../../api/controllers/customers.controller"
    );

    const withoutStoredId = {
      ...customer,
      iptv_user_id: null,
      indefinite_pause_iptv_user_id: null,
    };

    const result = await stopIptvForCustomer(withoutStoredId);

    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
    assert.equal(result.userId, "startlyx-user-9001");
    assert.equal(findUserCalls.length, 1);
    assert.equal(findUserCalls[0].email, customer.email);
    assert.equal(findUserCalls[0].username, customer.customer_number);
    assert.deepEqual(disconnectCalls, ["startlyx-user-9001"]);

    console.log(
      JSON.stringify(
        {
          scenario: "disconnect_via_lookup_one_customer",
          customerNumber: customer.customer_number,
          lookup: findUserCalls[0],
          mediaServer: result,
          disconnectUserCalledWith: disconnectCalls,
        },
        null,
        2
      )
    );
  });

  it("skips cleanly when the customer has no media-server account", async () => {
    installStartlyxMock({
      isConfigured: () => true,
      findUser: async () => null,
      disconnectUser: async (userId) => {
        disconnectCalls.push(String(userId));
        return { userId: String(userId), disconnected: true };
      },
    });

    const { stopIptvForCustomer } = require(
      "../../api/controllers/customers.controller"
    );

    const result = await stopIptvForCustomer({
      ...customer,
      iptv_user_id: null,
      indefinite_pause_iptv_user_id: null,
    });

    assert.deepEqual(result, {
      ok: true,
      skipped: true,
      reason: "no_iptv_user",
    });
    assert.deepEqual(disconnectCalls, []);
  });
});

describe("Apartonet targeting for media-server create", () => {
  it("accepts apartonet and apartonet + dstv only", () => {
    const { isApartonetCustomer } = require(
      "../../api/controllers/customers.controller"
    );
    assert.equal(
      isApartonetCustomer({ category_code: "internet_apartonet" }),
      true
    );
    assert.equal(
      isApartonetCustomer({ category_code: "internet_dstv_apartonet" }),
      true
    );
    assert.equal(
      isApartonetCustomer({ category_code: "internet_only" }),
      false
    );
    assert.equal(isApartonetCustomer({ category_code: "dstv_only" }), false);
  });
});

describe("new customer create also provisions media server", () => {
  const store = require("../../api/services/customerModuleStore");
  const appSettingsPath = require.resolve("../../api/services/appSettingsStore");
  let previousStartlyxCache;
  let previousSettingsCache;
  let originalGetCustomerContext;
  let originalGetCustomerById;
  let originalUpdateIptvUserId;
  let originalLiveCustomerNumber;
  let simulateCalls;

  const apartonetCustomer = {
    id: 9002,
    status: "active",
    customer_number: "ET-H202",
    email: "new.apartonet@example.com",
    phone: "254700000202",
    customer_type: "C2B",
    category_code: "internet_apartonet",
    building_name: "Hyde Test Tower",
    apartment_number: "H202",
    payment_frequency: "monthly",
    iptv_user_id: null,
  };

  beforeEach(() => {
    simulateCalls = [];
    previousStartlyxCache = require.cache[startlyxPath];
    previousSettingsCache = require.cache[appSettingsPath];
    originalGetCustomerContext = store.getCustomerContext;
    originalGetCustomerById = store.getCustomerById;
    originalUpdateIptvUserId = store.updateCustomerIptvUserId;
    originalLiveCustomerNumber = store.liveCustomerNumber;

    store.getCustomerContext = async (id) =>
      id === apartonetCustomer.id ? { ...apartonetCustomer } : null;
    store.getCustomerById = async (id) =>
      id === apartonetCustomer.id
        ? {
            id,
            customerNumber: apartonetCustomer.customer_number,
            email: apartonetCustomer.email,
            categoryCode: apartonetCustomer.category_code,
            iptvUserId: "startlyx-user-9002",
            status: "active",
          }
        : null;
    store.updateCustomerIptvUserId = async () => undefined;
    store.liveCustomerNumber = (n) => n;

    require.cache[appSettingsPath] = {
      id: appSettingsPath,
      filename: appSettingsPath,
      loaded: true,
      exports: {
        ...require("../../api/services/appSettingsStore"),
        getStartlyxSettings: async () => ({
          defaultPackageId: "pkg-apartonet-default",
        }),
      },
    };

    installStartlyxMock({
      isConfigured: () => true,
      listPackages: async () => [
        { id: "pkg-apartonet-default", name: "Apartonet", active: true },
      ],
      findUser: async () => null,
      simulateCustomer: async (input) => {
        simulateCalls.push(input);
        return {
          user: {
            id: "startlyx-user-9002",
            email: input.email,
            username: input.username,
          },
          subscription: {
            id: "sub-1",
            packageId: input.package_id,
            status: "active",
          },
          userCreated: true,
          subscriptionCreated: true,
          reusedExistingUser: false,
        };
      },
      disconnectUser: async () => ({ disconnected: true }),
    });
  });

  afterEach(() => {
    store.getCustomerContext = originalGetCustomerContext;
    store.getCustomerById = originalGetCustomerById;
    store.updateCustomerIptvUserId = originalUpdateIptvUserId;
    store.liveCustomerNumber = originalLiveCustomerNumber;
    if (previousStartlyxCache) require.cache[startlyxPath] = previousStartlyxCache;
    else restoreStartlyx();
    if (previousSettingsCache) {
      require.cache[appSettingsPath] = previousSettingsCache;
    } else {
      delete require.cache[appSettingsPath];
    }
  });

  it("wires createCustomer to syncNewCustomerToMediaServer", () => {
    const source = fs.readFileSync(controllerPath, "utf8");
    const createFn = source.slice(
      source.indexOf("async function createCustomer(req, res, next)"),
      source.indexOf("function resolveBillingOptions")
    );
    assert.match(
      createFn,
      /iptv = await syncNewCustomerToMediaServer\(created\.customerId\)/,
      "createCustomer must auto-provision Apartonet on the media server"
    );
    assert.match(createFn, /\biptv,/);
  });

  it("creates a real media-server account for one new Apartonet customer", async () => {
    const { syncNewCustomerToMediaServer } = require(
      "../../api/controllers/customers.controller"
    );

    const result = await syncNewCustomerToMediaServer(apartonetCustomer.id);

    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
    assert.equal(result.created, true);
    assert.equal(result.iptvUserId, "startlyx-user-9002");
    assert.equal(result.packageId, "pkg-apartonet-default");
    assert.equal(simulateCalls.length, 1);
    assert.equal(simulateCalls[0].username, "ET-H202");
    assert.equal(simulateCalls[0].email, "new.apartonet@example.com");
    assert.equal(simulateCalls[0].package_id, "pkg-apartonet-default");
    assert.equal(
      String(simulateCalls[0].username).startsWith("IPTVTEST"),
      false,
      "must not use IPTVTEST username for real customers"
    );

    console.log(
      JSON.stringify(
        {
          scenario: "create_one_apartonet_customer_on_media_server",
          customerNumber: apartonetCustomer.customer_number,
          category: apartonetCustomer.category_code,
          mediaServer: result,
          createPayload: simulateCalls[0],
        },
        null,
        2
      )
    );
  });

  it("skips non-Apartonet customers on create", async () => {
    store.getCustomerContext = async () => ({
      ...apartonetCustomer,
      category_code: "internet_only",
    });
    const { syncNewCustomerToMediaServer } = require(
      "../../api/controllers/customers.controller"
    );
    const result = await syncNewCustomerToMediaServer(apartonetCustomer.id);
    assert.deepEqual(result, {
      ok: true,
      skipped: true,
      reason: "not_apartonet",
    });
    assert.equal(simulateCalls.length, 0);
  });

  it("disconnects media server when package leaves Apartonet", async () => {
    const disconnectCalls = [];
    installStartlyxMock({
      isConfigured: () => true,
      listPackages: async () => [],
      findUser: async () => null,
      simulateCustomer: async () => {
        throw new Error("should not create");
      },
      disconnectUser: async (userId) => {
        disconnectCalls.push(String(userId));
        return { disconnected: true, userId: String(userId) };
      },
    });
    store.getCustomerContext = async () => ({
      ...apartonetCustomer,
      category_code: "internet_only",
      iptv_user_id: "startlyx-user-9002",
    });

    const { syncCustomerMediaServerForPackageChange } = require(
      "../../api/controllers/customers.controller"
    );
    const result = await syncCustomerMediaServerForPackageChange(
      apartonetCustomer.id,
      { beforeCategoryCode: "internet_apartonet" }
    );

    assert.equal(result.ok, true);
    assert.equal(result.action, "disconnect");
    assert.deepEqual(disconnectCalls, ["startlyx-user-9002"]);
  });

  it("updates media server when moving Apartonet → Apartonet + DSTV", async () => {
    const disconnectCalls = [];
    installStartlyxMock({
      isConfigured: () => true,
      listPackages: async () => [],
      findUser: async () => null,
      disconnectUser: async (userId) => {
        disconnectCalls.push(String(userId));
        return { disconnected: true, userId: String(userId) };
      },
      simulateCustomer: async (input) => {
        simulateCalls.push(input);
        return {
          user: { id: "startlyx-user-9002", username: input.username },
          subscription: { id: "sub-2", packageId: input.package_id, status: "active" },
          userCreated: false,
          subscriptionCreated: true,
          reusedExistingUser: true,
        };
      },
    });
    require.cache[appSettingsPath] = {
      id: appSettingsPath,
      filename: appSettingsPath,
      loaded: true,
      exports: {
        ...require("../../api/services/appSettingsStore"),
        getStartlyxSettings: async () => ({
          defaultPackageId: "pkg-apartonet",
          defaultPackageIdDstv: "pkg-apartonet-dstv",
        }),
      },
    };
    store.getCustomerContext = async () => ({
      ...apartonetCustomer,
      category_code: "internet_dstv_apartonet",
      iptv_user_id: "startlyx-user-9002",
    });

    const { syncCustomerMediaServerForPackageChange } = require(
      "../../api/controllers/customers.controller"
    );
    const result = await syncCustomerMediaServerForPackageChange(
      apartonetCustomer.id,
      { beforeCategoryCode: "internet_apartonet" }
    );

    assert.equal(result.ok, true);
    assert.equal(result.action, "update");
    assert.equal(result.packageId, "pkg-apartonet-dstv");
    assert.deepEqual(disconnectCalls, ["startlyx-user-9002"]);
    assert.equal(simulateCalls[0].package_id, "pkg-apartonet-dstv");
    assert.equal(simulateCalls[0].username, "ET-H202");
  });
});
