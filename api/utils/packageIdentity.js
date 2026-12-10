const { productPremiseType } = require("./productPremise");

function normalizePackageMbps(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.trunc(n);
}

/**
 * A catalog package is unique per building and premise only when category,
 * plan, billing frequency, speed, and extra bandwidth all match.
 * plan_variant_id already encodes category + plan + billing frequency.
 */
function catalogPackageLookup(input = {}) {
  const premise = productPremiseType({
    premiseType: input.premiseType ?? input.premise_type,
  });
  const speed = normalizePackageMbps(input.mbps);
  const extra = normalizePackageMbps(
    input.extraBandwidth ?? input.extra_bandwidth
  );
  const params = [
    Number(input.planVariantId ?? input.plan_variant_id),
    Number(input.buildingId ?? input.building_id),
    premise,
    speed,
    extra,
  ];
  let sql = `SELECT id
             FROM products
             WHERE plan_variant_id = ? AND building_id = ? AND premise_type = ?
               AND mbps = ? AND extra_bandwidth = ?`;
  const excludeProductId = input.excludeProductId ?? input.exclude_product_id;
  if (excludeProductId != null && excludeProductId !== "") {
    sql += ` AND id <> ?`;
    params.push(Number(excludeProductId));
  }
  sql += ` LIMIT 1`;
  return { sql, params, premise, speed, extra };
}

function duplicateCatalogPackageMessage(premise) {
  const place = premise === "shop" ? "shops" : "apartments";
  return `This speed and extra bandwidth already exist for ${place} in this building. Change the bandwidth or edit the existing package.`;
}

module.exports = {
  normalizePackageMbps,
  catalogPackageLookup,
  duplicateCatalogPackageMessage,
};
