import { createContext, useContext, type ReactNode } from "react";

const ScreenActiveContext = createContext(true);

/** True when this screen is the one currently shown. Hidden kept-alive screens are false. */
export function useScreenActive() {
  return useContext(ScreenActiveContext);
}

export function ScreenActiveProvider({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  return (
    <ScreenActiveContext.Provider value={active}>{children}</ScreenActiveContext.Provider>
  );
}
