/** Default DSTV partner payout per account when a building has no rate set. */
const DEFAULT_DSTV_PARTNER_BASE_AMOUNT = 3370;

function resolveDstvPartnerBaseAmount(value) {
  if (value === false || value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

function envDstvPartnerBaseAmount() {
  return resolveDstvPartnerBaseAmount(
    process.env.DSTV_PARTNER_BASE_AMOUNT || DEFAULT_DSTV_PARTNER_BASE_AMOUNT
  );
}

/** Prefer the building's configured rate; fall back to env/default. */
function buildingDstvPartnerAmount(row) {
  return (
    resolveDstvPartnerBaseAmount(
      row?.dstv_partner_amount ?? row?.dstvPartnerAmount
    ) ?? envDstvPartnerBaseAmount()
  );
}

module.exports = {
  DEFAULT_DSTV_PARTNER_BASE_AMOUNT,
  resolveDstvPartnerBaseAmount,
  envDstvPartnerBaseAmount,
  buildingDstvPartnerAmount,
};
