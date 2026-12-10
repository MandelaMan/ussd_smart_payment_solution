import type { CustomerIpSuggestion } from "../../lib/api";
import { SearchableSelect } from "../ui/SearchableSelect";

export function FreeIpSelect({
  choices,
  previewIp,
  loading,
  disabled,
  currentIp,
  onSelect,
}: {
  choices: CustomerIpSuggestion[];
  previewIp: string;
  loading: boolean;
  disabled?: boolean;
  /** Address this customer already has. Listed as the current IP, not a free one. */
  currentIp?: string | null;
  onSelect: (suggestion: CustomerIpSuggestion) => void;
}) {
  const held = String(currentIp || "").trim();
  return (
    <SearchableSelect
      value={choices.some((suggestion) => suggestion.ip === previewIp) ? previewIp : ""}
      onChange={(ip) => {
        const suggestion = choices.find((item) => item.ip === ip);
        if (!suggestion) return;
        onSelect(suggestion);
      }}
      options={choices.map((suggestion) => ({
        value: suggestion.ip,
        label:
          held && suggestion.ip === held
            ? `Current IP ${suggestion.ip}`
            : `Free IP ${suggestion.ip}`,
        keywords: suggestion.ip,
      }))}
      placeholder="Click to find Free IPs"
      searchPlaceholder="Search free IPs…"
      emptyLabel="No free IP matches"
      isLoading={loading}
      disabled={disabled || choices.length === 0}
    />
  );
}
