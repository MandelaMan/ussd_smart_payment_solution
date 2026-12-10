export const EXTRA_DECODER_UNIT_FEE = 3500;
export const MAX_EXTRA_DECODER_COUNT = 10;

export function normalizeExtraDecoderCount(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(MAX_EXTRA_DECODER_COUNT, Math.floor(n));
}

export function extraDecoderFee(extraCount: unknown): number {
  return normalizeExtraDecoderCount(extraCount) * EXTRA_DECODER_UNIT_FEE;
}

/** Included decoder plus extras — used for the one-time 2900 charge. */
export function decodersOwnedCount(extraCount: unknown): number {
  return normalizeExtraDecoderCount(extraCount) + 1;
}

export function decoderSignupFee(
  extraCount: unknown,
  unitFee = 2900
): number {
  const unit = Number(unitFee);
  const fee = Number.isFinite(unit) && unit > 0 ? unit : 2900;
  return decodersOwnedCount(extraCount) * fee;
}

/** Keep one serial slot per extra decoder, preserving values already entered. */
export function resizeExtraDecoderSerials(
  serials: readonly string[],
  extraCount: unknown
): string[] {
  const count = normalizeExtraDecoderCount(extraCount);
  const next = serials.slice(0, count).map((serial) => String(serial || ""));
  while (next.length < count) next.push("");
  return next;
}

/** Included decoder first, then each extra. Empty slots stay so they can be filled in. */
export function decoderSerialSlots(
  primary: string | null | undefined,
  extras: readonly string[] | null | undefined,
  extraCount: unknown
): string[] {
  const list = [
    String(primary || "").trim(),
    ...(extras || []).map((serial) => String(serial || "").trim()),
  ];
  return Array.from({ length: decodersOwnedCount(extraCount) }, (_, index) => list[index] || "");
}
