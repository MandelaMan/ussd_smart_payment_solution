import { useEffect } from "react";
import { installFormDraftKeeper } from "../lib/formDrafts";

/** Keeps typed form values for this tab and puts them back after a reload. */
export function FormDraftKeeper() {
  useEffect(() => installFormDraftKeeper(), []);
  return null;
}
