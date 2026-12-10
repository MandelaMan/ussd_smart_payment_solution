import { useEffect, useRef, useState } from "react";
import {
  api,
  type CustomerIpCheck,
  type CustomerIpSuggestion,
  type CustomerIpSuggestions,
} from "../lib/api";
import { useDebouncedValue } from "./useDebouncedValue";

type Args = {
  enabled: boolean;
  buildingId: number | null;
  prefix: string;
  lastOctet: string;
  previewIp: string | null;
  /** Address this customer already holds. It is not treated as taken. */
  ownIp?: string | null;
};

/**
 * Free static addresses for a building, plus a live check of the address
 * currently typed. Used wherever staff must choose or change an IP.
 */
export function useCustomerIpSuggestions({
  enabled,
  buildingId,
  prefix,
  lastOctet,
  previewIp,
  ownIp,
}: Args) {
  const [plan, setPlan] = useState<CustomerIpSuggestions | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [liveIpCheck, setLiveIpCheck] = useState<CustomerIpCheck | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    if (!enabled || !buildingId || !prefix) {
      setPlan(null);
      setLoading(false);
      setError(false);
      return;
    }

    const id = requestId.current + 1;
    requestId.current = id;
    setLoading(true);
    setError(false);
    setPlan(null);

    api
      .suggestCustomerIps(buildingId, prefix)
      .then((next) => {
        if (requestId.current !== id) return;
        setPlan(next);
      })
      .catch(() => {
        if (requestId.current !== id) return;
        setPlan(null);
        setError(true);
      })
      .finally(() => {
        if (requestId.current !== id) return;
        setLoading(false);
      });
  }, [enabled, buildingId, prefix]);

  const planForPrefix = plan && plan.preferredPrefix === prefix ? plan : null;
  const typedHost = Number(lastOctet);
  const typedHostKnown = Boolean(
    planForPrefix &&
      Number.isInteger(typedHost) &&
      typedHost >= 1 &&
      typedHost <= 254
  );
  const own = String(ownIp || "").trim();
  const preview = String(previewIp || "").trim();
  const isOwnAddress = Boolean(own && preview && own === preview);

  const snapshotReserved = Boolean(
    typedHostKnown && planForPrefix?.reservedLastOctets.includes(typedHost)
  );
  const snapshotTaken = Boolean(
    typedHostKnown && planForPrefix?.unavailableLastOctets.includes(typedHost)
  );
  const snapshotReleasable = Boolean(
    typedHostKnown && planForPrefix?.releasableLastOctets.includes(typedHost)
  );

  const debouncedPreviewIp = useDebouncedValue(enabled ? previewIp || "" : "", 300);

  useEffect(() => {
    if (!enabled || !debouncedPreviewIp || isOwnAddress) {
      setLiveIpCheck(null);
      return;
    }
    let cancelled = false;
    api
      .checkCustomerIp(debouncedPreviewIp)
      .then((result) => {
        if (!cancelled) setLiveIpCheck(result);
      })
      .catch(() => {
        if (!cancelled) setLiveIpCheck(null);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, debouncedPreviewIp, isOwnAddress]);

  const liveStatus =
    liveIpCheck && liveIpCheck.ip === previewIp ? liveIpCheck.status : null;
  const typedIpReserved =
    !isOwnAddress &&
    (liveStatus === "reserved" || (liveStatus == null && snapshotReserved));
  const typedIpTaken =
    !isOwnAddress &&
    (liveStatus === "taken" || (liveStatus == null && !snapshotReserved && snapshotTaken));
  const typedIpReleasable =
    !isOwnAddress &&
    (liveStatus === "releasable" ||
      (liveStatus == null && !snapshotReserved && !snapshotTaken && snapshotReleasable));

  const freeIpChoices: CustomerIpSuggestion[] = (plan?.suggestions ?? [])
    .filter(
      (suggestion) =>
        suggestion.ip !== own &&
        !(
          liveIpCheck?.ip === suggestion.ip &&
          (liveIpCheck.status === "taken" || liveIpCheck.status === "reserved")
        )
    )
    .slice(0, 20);

  return {
    plan,
    loading,
    error,
    freeIpChoices,
    typedIpReserved,
    typedIpTaken,
    typedIpReleasable,
    isOwnAddress,
  };
}
