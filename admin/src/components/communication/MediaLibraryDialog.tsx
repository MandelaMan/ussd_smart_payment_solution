import { useEffect, useState } from "react";
import { Box, Button, Flex, SimpleGrid, Spinner, Text } from "@chakra-ui/react";
import { api, type MediaItem } from "../../lib/api";
import { ModalShell } from "../ui/ModalShell";
import { toaster } from "../ui/toaster";

type Props = {
  open: boolean;
  onClose: () => void;
  onSelect: (item: MediaItem) => void;
};

export function MediaLibraryDialog({ open, onClose, onSelect }: Props) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setLoaded(false);
    void api
      .listMedia("image")
      .then((res) => setItems(res.items || []))
      .catch((e) => {
        toaster.create({
          type: "error",
          title: e instanceof Error ? e.message : "Failed to load media",
        });
      })
      .finally(() => {
        setLoading(false);
        setLoaded(true);
      });
  }, [open]);

  return (
    <ModalShell open={open} onClose={onClose} maxW="44rem">
      <Flex direction="column" maxH="min(640px, calc(100dvh - 4rem))" minH={0}>
        <Box px={4} py={3} borderBottomWidth="1px" borderColor="border">
          <Text fontWeight="700" fontSize="md">
            Media library
          </Text>
          <Text fontSize="xs" color="fg.muted">
            Pick an image already stored in the system. Customer emails load it
            from the public site.
          </Text>
        </Box>
        <Box flex="1" overflowY="auto" px={4} py={3} minH="240px">
          {loading || !loaded ? (
            <Flex justify="center" py={10}>
              <Spinner size="sm" color="brand.600" />
            </Flex>
          ) : items.length === 0 ? (
            <Text fontSize="sm" color="fg.muted" textAlign="center" py={8}>
              No images yet. Upload one in Communication → Media.
            </Text>
          ) : (
            <SimpleGrid columns={{ base: 2, sm: 3 }} gap={3}>
              {items.map((item) => (
                <Box
                  key={String(item.id)}
                  as="button"
                  textAlign="left"
                  borderWidth="1px"
                  borderColor="border"
                  borderRadius="md"
                  overflow="hidden"
                  bg="bg.panel"
                  onClick={() => {
                    onSelect(item);
                    onClose();
                  }}
                >
                  <Box bg="bg.muted" h="110px">
                    <img
                      src={item.previewUrl}
                      alt={item.originalName}
                      style={{
                        width: "100%",
                        height: "110px",
                        objectFit: "contain",
                      }}
                    />
                  </Box>
                  <Text px={2} py={1.5} fontSize="xs" lineClamp={2}>
                    {item.originalName}
                  </Text>
                </Box>
              ))}
            </SimpleGrid>
          )}
        </Box>
        <Flex px={4} py={3} borderTopWidth="1px" borderColor="border" justify="flex-end">
          <Button size="sm" variant="outline" onClick={onClose}>
            Close
          </Button>
        </Flex>
      </Flex>
    </ModalShell>
  );
}
