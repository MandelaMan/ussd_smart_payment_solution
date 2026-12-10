const { query } = require("../config/db");
const { isShopSearchTerm, shopIdentityMatchSql } = require("../utils/customerSearch");
const { endpointsForScopes } = require("../rbac/agentScopes");
const {
  listLeads,
  createManualLead,
} = require("./leads.controller");

function pageParams(query) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(query.limit, 10) || 20));
  return { page, limit, offset: (page - 1) * limit };
}

function likeTerm(raw) {
  const text = String(raw || "").trim().slice(0, 80);
  if (!text) return null;
  return `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

function pagination(page, limit, total) {
  return {
    page,
    limit,
    total,
    pages: Math.ceil(total / limit) || 1,
  };
}

function scopeHas(req, key) {
  return Boolean(req.userPermissionSet?.has(key));
}

function toPublicLead(lead) {
  if (!lead) return null;
  return {
    id: lead.id,
    source: lead.source,
    status: lead.status,
    name: lead.name,
    phone: lead.phone,
    email: lead.email || null,
    buildingId: lead.buildingId ?? lead.building_id ?? null,
    buildingName: lead.buildingName ?? lead.building_name ?? null,
    buildingInterest: lead.buildingInterest ?? lead.building_interest ?? null,
    apartmentNumber: lead.apartmentNumber ?? lead.apartment_number ?? null,
    block: lead.block ?? null,
    message: lead.message || null,
    createdAt: lead.createdAt ?? lead.created_at ?? null,
    updatedAt: lead.updatedAt ?? lead.updated_at ?? null,
  };
}

function mapCustomer(row, req) {
  const fullName = [row.first_name, row.middle_name, row.last_name]
    .filter((part) => part && String(part).trim())
    .join(" ");
  const customer = {
    id: Number(row.id),
    customerNumber: row.customer_number,
    fullName,
    phone: row.phone,
    email: row.email || null,
    customerType: row.customer_type,
    premiseType: row.premise_type || null,
    apartmentNumber: row.apartment_number,
    block: row.block || null,
    businessName: row.business_name || null,
    buildingId: row.building_id != null ? Number(row.building_id) : null,
    buildingName: row.building_name || null,
    popName: row.pop_name || null,
    productName: row.product_name || null,
    paymentFrequency: row.payment_frequency,
    subscriptionStatus: row.subscription_status || null,
    status: row.status,
    hasDstv: Boolean(row.has_dstv),
    tvCount: Math.max(1, Number(row.tv_count) || 1),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (scopeHas(req, "customers.pricing")) {
    customer.packagePrice = row.package_price != null ? Number(row.package_price) : null;
  }
  if (scopeHas(req, "customers.financials")) {
    customer.lastPaymentDate = row.last_payment_date
      ? String(row.last_payment_date).slice(0, 10)
      : null;
  }
  if (scopeHas(req, "customers.dstv_serial")) {
    customer.dstvDecoderSerial = row.dstv_decoder_serial || null;
  }
  return customer;
}

const CUSTOMER_FROM = `
  FROM customers c
  JOIN buildings b ON b.id = c.building_id
  LEFT JOIN pops pop ON pop.id = b.pop_id
  JOIN products p ON p.id = c.product_id
`;

const CUSTOMER_COLUMNS = `
  c.id, c.customer_number, c.first_name, c.middle_name, c.last_name,
  c.phone, c.email, c.customer_type, c.premise_type, c.apartment_number,
  c.block, c.business_name, c.building_id, b.name AS building_name,
  pop.name AS pop_name, p.name AS product_name, p.has_dstv,
  c.payment_frequency, c.package_price, c.subscription_status, c.status,
  c.last_payment_date, c.dstv_decoder_serial, c.tv_count,
  c.created_at, c.updated_at
`;

function customerFilters(req) {
  const conditions = ["1=1"];
  const params = [];
  const search = likeTerm(req.query.search);
  if (search) {
    conditions.push(
      `(c.customer_number LIKE ? ESCAPE '\\\\'
        OR c.phone LIKE ? ESCAPE '\\\\'
        OR c.email LIKE ? ESCAPE '\\\\'
        OR c.first_name LIKE ? ESCAPE '\\\\'
        OR c.last_name LIKE ? ESCAPE '\\\\'
        OR c.apartment_number LIKE ? ESCAPE '\\\\'
        OR c.business_name LIKE ? ESCAPE '\\\\'
        OR c.shop_location LIKE ? ESCAPE '\\\\'
        ${isShopSearchTerm(req.query.search) ? `OR ${shopIdentityMatchSql("c")}` : ""})`
    );
    params.push(search, search, search, search, search, search, search, search);
  }
  if (req.query.status === "active" || req.query.status === "cancelled") {
    conditions.push("c.status = ?");
    params.push(req.query.status);
  }
  const buildingId = Number(req.query.buildingId);
  if (Number.isInteger(buildingId) && buildingId > 0) {
    conditions.push("c.building_id = ?");
    params.push(buildingId);
  }
  if (req.partnerAccess?.customerScope === "dstv") {
    conditions.push("p.has_dstv = 1");
  }
  return { where: conditions.join(" AND "), params };
}

async function getIndex(req, res) {
  return res.json({
    version: "2026-11-03",
    endpoints: endpointsForScopes(req.apiKey.scopes),
  });
}

async function getMe(req, res) {
  return res.json({
    key: {
      id: req.apiKey.id,
      name: req.apiKey.name,
      prefix: req.apiKey.prefix,
      scopes: req.apiKey.scopes,
      expiresAt: req.apiKey.expiresAt,
      rateLimitPerMinute: req.apiKey.rateLimitPerMinute,
    },
    owner: {
      id: req.user.id,
      name: req.user.name,
    },
  });
}

async function listCustomers(req, res, next) {
  try {
    const { page, limit, offset } = pageParams(req.query);
    const { where, params } = customerFilters(req);
    const [countRows, rows] = await Promise.all([
      query(`SELECT COUNT(*) AS total ${CUSTOMER_FROM} WHERE ${where}`, params),
      query(
        `SELECT ${CUSTOMER_COLUMNS} ${CUSTOMER_FROM}
         WHERE ${where}
         ORDER BY c.id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      ),
    ]);
    const total = Number(countRows[0]?.total || 0);
    return res.json({
      data: rows.map((row) => mapCustomer(row, req)),
      pagination: pagination(page, limit, total),
    });
  } catch (err) {
    return next(err);
  }
}

async function getCustomer(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Customer id is invalid" });
    }
    const { where, params } = customerFilters(req);
    const rows = await query(
      `SELECT ${CUSTOMER_COLUMNS} ${CUSTOMER_FROM}
       WHERE ${where} AND c.id = ?
       LIMIT 1`,
      [...params, id]
    );
    if (!rows[0]) return res.status(404).json({ error: "Customer not found" });
    return res.json({ customer: mapCustomer(rows[0], req) });
  } catch (err) {
    return next(err);
  }
}

async function listTransactions(req, res, next) {
  try {
    const { page, limit, offset } = pageParams(req.query);
    const conditions = ["1=1"];
    const params = [];
    if (["PENDING", "SUCCESS", "FAILED"].includes(req.query.status)) {
      conditions.push("status = ?");
      params.push(req.query.status);
    }
    const account = String(req.query.accountReference || req.query.customerNumber || "").trim();
    if (account) {
      conditions.push("account_reference = ?");
      params.push(account.slice(0, 191));
    }
    const phone = likeTerm(req.query.phone);
    if (phone) {
      conditions.push("phone LIKE ? ESCAPE '\\\\'");
      params.push(phone);
    }
    const where = conditions.join(" AND ");
    const [countRows, rows] = await Promise.all([
      query(`SELECT COUNT(*) AS total FROM payment_transactions WHERE ${where}`, params),
      query(
        `SELECT id, mpesa_receipt AS mpesaReceipt, phone, amount,
                account_reference AS accountReference, status, channel,
                transaction_date AS transactionDate, created_at AS createdAt
         FROM payment_transactions
         WHERE ${where}
         ORDER BY id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      ),
    ]);
    const total = Number(countRows[0]?.total || 0);
    return res.json({
      data: rows.map((row) => ({
        ...row,
        id: Number(row.id),
        amount: row.amount != null ? Number(row.amount) : null,
      })),
      pagination: pagination(page, limit, total),
    });
  } catch (err) {
    return next(err);
  }
}

async function listPackages(req, res, next) {
  try {
    const { page, limit, offset } = pageParams(req.query);
    const conditions = ["p.is_active = 1"];
    const params = [];
    const buildingId = Number(req.query.buildingId);
    if (Number.isInteger(buildingId) && buildingId > 0) {
      conditions.push("p.building_id = ?");
      params.push(buildingId);
    }
    const search = likeTerm(req.query.search);
    if (search) {
      conditions.push("p.name LIKE ? ESCAPE '\\\\'");
      params.push(search);
    }
    const where = conditions.join(" AND ");
    const from = "FROM products p JOIN buildings b ON b.id = p.building_id";
    const [countRows, rows] = await Promise.all([
      query(`SELECT COUNT(*) AS total ${from} WHERE ${where}`, params),
      query(
        `SELECT p.id, p.name, p.mbps, p.payment_frequency AS paymentFrequency,
                p.has_dstv AS hasDstv, p.price, p.monthly_price AS monthlyPrice,
                p.building_id AS buildingId, b.name AS buildingName
         ${from}
         WHERE ${where}
         ORDER BY b.name ASC, p.name ASC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      ),
    ]);
    const total = Number(countRows[0]?.total || 0);
    return res.json({
      data: rows.map((row) => ({
        ...row,
        id: Number(row.id),
        mbps: Number(row.mbps) || 0,
        hasDstv: Boolean(row.hasDstv),
        price: row.price != null ? Number(row.price) : null,
        monthlyPrice: row.monthlyPrice != null ? Number(row.monthlyPrice) : null,
        buildingId: Number(row.buildingId),
      })),
      pagination: pagination(page, limit, total),
    });
  } catch (err) {
    return next(err);
  }
}

async function listBuildings(req, res, next) {
  try {
    const rows = await query(
      `SELECT id, name,
              address_street AS street,
              address_city AS city,
              address_country AS country
       FROM buildings
       ORDER BY name ASC
       LIMIT 500`
    );
    return res.json({
      data: rows.map((row) => ({
        id: Number(row.id),
        name: row.name,
        street: row.street || null,
        city: row.city || null,
        country: row.country || null,
      })),
    });
  } catch (err) {
    return next(err);
  }
}

async function getLeads(req, res, next) {
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    const leads = Array.isArray(body?.leads) ? body.leads.map(toPublicLead) : [];
    return originalJson({
      data: leads,
      pagination: body?.pagination || null,
    });
  };
  return listLeads(req, res, next);
}

async function postLead(req, res, next) {
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (body && typeof body === "object" && body.lead) {
      return originalJson({ ...body, lead: toPublicLead(body.lead) });
    }
    return originalJson(body);
  };
  return createManualLead(req, res, next);
}

module.exports = {
  getIndex,
  getMe,
  listCustomers,
  getCustomer,
  listTransactions,
  listPackages,
  listBuildings,
  getLeads,
  postLead,
  toPublicLead,
  mapCustomer,
};
