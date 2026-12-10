import { useContext, useLayoutEffect, useMemo, useRef, type ReactElement } from "react";
import {
  UNSAFE_LocationContext,
  UNSAFE_NavigationContext,
  useLocation,
  useNavigate,
  useOutlet,
  type Location,
} from "react-router-dom";
import { Box } from "@chakra-ui/react";
import { ScreenActiveProvider } from "../lib/screenActivity";

const MAX_SCREENS = 20;

function useInertNavigation() {
  const real = useContext(UNSAFE_NavigationContext);
  return useMemo(
    () => ({
      ...real,
      navigator: {
        createHref: real.navigator.createHref.bind(real.navigator),
        encodeLocation: real.navigator.encodeLocation?.bind(real.navigator),
        go() {},
        push() {},
        replace() {},
      },
    }),
    [real]
  );
}

/**
 * Leave visited screens mounted but hidden so in-progress forms, selections,
 * and dialogs are still there when the user comes back.
 */
export function KeepAliveScreens() {
  const outlet = useOutlet();
  const location = useLocation();
  const navigate = useNavigate();
  const inertNavigation = useInertNavigation();
  const cacheRef = useRef(new Map<string, ReactElement>());
  const locationsRef = useRef(new Map<string, Location>());
  const orderRef = useRef<string[]>([]);
  const lastSearchRef = useRef(new Map<string, string>());
  const pathRef = useRef<string | null>(null);

  const pathname = location.pathname;

  if (outlet) {
    cacheRef.current.set(pathname, outlet);
    locationsRef.current.set(pathname, location);
    orderRef.current = [pathname, ...orderRef.current.filter((path) => path !== pathname)];
    while (orderRef.current.length > MAX_SCREENS) {
      const drop = orderRef.current.pop();
      if (!drop || drop === pathname) continue;
      cacheRef.current.delete(drop);
      locationsRef.current.delete(drop);
    }
  }

  useLayoutEffect(() => {
    const from = pathRef.current;
    pathRef.current = pathname;
    if (from && from !== pathname && !location.search) {
      const saved = lastSearchRef.current.get(pathname);
      if (saved) {
        navigate({ pathname, search: saved }, { replace: true });
        return;
      }
    }
    lastSearchRef.current.set(pathname, location.search);
  }, [pathname, location.search, navigate]);

  const paths = orderRef.current.filter((path) => cacheRef.current.has(path));

  return (
    <>
      {paths.map((path) => {
        const active = path === pathname;
        const element = active ? outlet : cacheRef.current.get(path);
        const frozen = locationsRef.current.get(path);
        if (!element) return null;
        const body =
          active || !frozen ? (
            element
          ) : (
            <UNSAFE_NavigationContext.Provider value={inertNavigation}>
              <UNSAFE_LocationContext.Provider
                value={{ location: frozen, navigationType: "POP" as never }}
              >
                {element}
              </UNSAFE_LocationContext.Provider>
            </UNSAFE_NavigationContext.Provider>
          );
        return (
          <ScreenActiveProvider key={path} active={active}>
            <Box
              data-draft-page={path}
              display={active ? "flex" : "none"}
              flex={active ? "1" : undefined}
              flexDirection="column"
              minW={0}
              w="full"
              minH={active ? 0 : undefined}
            >
              {body}
            </Box>
          </ScreenActiveProvider>
        );
      })}
    </>
  );
}
