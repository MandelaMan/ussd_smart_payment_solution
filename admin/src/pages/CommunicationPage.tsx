import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Box } from "@chakra-ui/react";
import { TabStrip } from "../components/ui/TabStrip";
import { RetainedPanel } from "../components/ui/RetainedPanel";
import { ListPageStack } from "../components/ui/pageLayout";
import { MobilePageChrome } from "../components/ui/MobilePageChrome";
import { ListPageStickyChrome } from "../components/ui/ListPageStickyChrome";
import { ModuleReportsButton } from "../components/module/ModuleReportsButton";
import { CustomerWhatsAppChannel } from "../components/communication/CustomerWhatsAppChannel";
import { CustomerEmailChannel } from "../components/communication/CustomerEmailChannel";
import { EmailTemplatesPanel } from "../components/communication/EmailTemplatesPanel";
import { MediaPanel } from "../components/communication/MediaPanel";
import { MOBILE_BOTTOM_NAV_OFFSET } from "../lib/mobileNav";

const SECTIONS = [
  { id: "whatsapp", label: "WhatsApp" },
  { id: "email", label: "Email" },
  { id: "templates", label: "Email templates" },
  { id: "media", label: "Media" },
] as const;

type Section = (typeof SECTIONS)[number]["id"];

function toSection(value: string | null): Section {
  return SECTIONS.find((s) => s.id === value)?.id ?? "whatsapp";
}

/** Viewport height left after mobile page chrome + tabs + bottom nav. */
const CHANNEL_MOBILE_H = `calc(var(--app-height, 100dvh) - 11.25rem - ${MOBILE_BOTTOM_NAV_OFFSET})`;

export function CommunicationPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const sectionParam = searchParams.get("channel");
  const section = toSection(sectionParam);
  const [mounted, setMounted] = useState<Set<Section>>(() => new Set([section]));

  useEffect(() => {
    setMounted((prev) => {
      if (prev.has(section)) return prev;
      const next = new Set(prev);
      next.add(section);
      return next;
    });
  }, [section]);

  function setSection(next: string) {
    const id = toSection(next);
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (id === "whatsapp") p.delete("channel");
        else p.set("channel", id);
        return p;
      },
      { replace: true }
    );
  }

  const chrome = (
    <ListPageStickyChrome gap={{ base: 3, lg: 5 }}>
      <MobilePageChrome
        title="Communication"
        desktopActions={<ModuleReportsButton moduleKey="communication" />}
      />
      <TabStrip
        tabs={[...SECTIONS]}
        active={section}
        onChange={setSection}
        fitContent
      />
    </ListPageStickyChrome>
  );

  return (
    <ListPageStack>
      {chrome}
      <Box
        flex={{ lg: 1 }}
        minW={0}
        minH={0}
        h={{ base: CHANNEL_MOBILE_H, lg: "100%" }}
        maxH={{ base: CHANNEL_MOBILE_H, lg: "100%" }}
        display="flex"
        flexDirection="column"
      >
        <Box flex="1" minH={0} display="flex" flexDirection="column">
          <RetainedPanel active={section === "whatsapp"} mounted={mounted.has("whatsapp")} fill>
            <CustomerWhatsAppChannel />
          </RetainedPanel>
          <RetainedPanel active={section === "email"} mounted={mounted.has("email")} fill>
            <CustomerEmailChannel />
          </RetainedPanel>
          <RetainedPanel active={section === "templates"} mounted={mounted.has("templates")} fill>
            <EmailTemplatesPanel active={section === "templates"} />
          </RetainedPanel>
          <RetainedPanel active={section === "media"} mounted={mounted.has("media")} fill>
            <MediaPanel />
          </RetainedPanel>
        </Box>
      </Box>
    </ListPageStack>
  );
}
