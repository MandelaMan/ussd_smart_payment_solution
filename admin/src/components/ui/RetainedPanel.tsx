import { Box } from "@chakra-ui/react";
import type { ReactNode } from "react";

type Props = {
  active: boolean;
  mounted: boolean;
  children: ReactNode;
  /** Stretch to fill a flex column (inbox layouts). */
  fill?: boolean;
};

/** Keep a tab's inputs mounted after it is opened, and hide it while another tab is showing. */
export function RetainedPanel({ active, mounted, children, fill = false }: Props) {
  if (!mounted) return null;
  return (
    <Box
      display={active ? (fill ? "flex" : "block") : "none"}
      flex={active && fill ? "1" : undefined}
      flexDirection={fill ? "column" : undefined}
      minH={active && fill ? 0 : undefined}
      h={active && fill ? "100%" : undefined}
      minW={0}
      w="full"
    >
      {children}
    </Box>
  );
}
