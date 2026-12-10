import { KeepAliveScreens } from "./KeepAliveScreens";

/**
 * Visited screens stay mounted so entered information is still there
 * after switching to another screen.
 */
export function MobilePageTransition() {
  return <KeepAliveScreens />;
}
