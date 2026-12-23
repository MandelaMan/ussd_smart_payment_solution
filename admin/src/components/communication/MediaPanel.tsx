import { useCallback, useEffect, useRef, useState } from "react";
import {
  Box,
  Button,
  Flex,
  IconButton,
  SimpleGrid,
  Spinner,
  Text,
} from "@chakra-ui/react";
import { FiCopy, FiFileText, FiTrash2, FiUpload } from "react-icons/fi";
import { api, type MediaItem } from "../../lib/api";
import { canUseCommunication } from "../../lib/rbac";
import { useAuth } from "../../lib/authContext";
import { toaster } from "../ui/toaster";
import {
  blobToDataUrl,
  formatMediaSize,
  prepareMediaFile,
} from "../../lib/mediaUpload";

export function MediaPanel() {
  const { user } = useAuth();
  const canEdit = canUseCommunication(user);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listMedia();
      setItems(res.items || []);
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Failed to load media",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function uploadFiles(fileList: FileList | null) {
    const files = Array.from(fileList || []);
    if (!files.length || uploading) return;
    setUploading(true);
    try {
      for (const file of files) {
        const prepared = await prepareMediaFile(file);
        const contentBase64 = await blobToDataUrl(prepared);
        await api.uploadMedia({ contentBase64, fileName: file.name });
      }
      toaster.create({
        type: "success",
        title: files.length === 1 ? "File uploaded" : `${files.length} files uploaded`,
      });
      await load();
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Upload failed",
      });
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function copyUrl(item: MediaItem) {
    try {
      await navigator.clipboard.writeText(item.url);
      toaster.create({ type: "success", title: "Public link copied" });
    } catch {
      toaster.create({ type: "error", title: "Could not copy the link" });
    }
  }

  async function remove(item: MediaItem) {
    if (item.system) return;
    if (!window.confirm(`Delete "${item.originalName}" from the media library?`)) return;
    setDeletingId(String(item.id));
    try {
      await api.deleteMedia(item.id);
      setItems((prev) => prev.filter((row) => String(row.id) !== String(item.id)));
      toaster.create({ type: "success", title: "File deleted" });
    } catch (e) {
      toaster.create({
        type: "error",
        title: e instanceof Error ? e.message : "Could not delete the file",
      });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <Flex
      direction="column"
      borderWidth="1px"
      borderColor="border"
      borderRadius={{ base: "md", lg: "lg" }}
      bg="bg.panel"
      overflow="hidden"
      flex="1"
      w="full"
      h="100%"
      minH={0}
    >
      <Flex
        px={3}
        py={3}
        borderBottomWidth="1px"
        borderColor="border"
        justify="space-between"
        align="center"
        gap={2}
        flexWrap="wrap"
        flexShrink={0}
      >
        <Box minW={0} flex="1">
          <Text fontWeight="700" fontSize="md" color="brand.800">
            Media
          </Text>
          <Text fontSize="xs" color="fg.muted">
            Upload images and PDFs once, then reuse them in email templates.
            Customer mail loads images from the public link.
          </Text>
        </Box>
        {canEdit ? (
          <>
            <Button
              size="sm"
              colorPalette="brand"
              loading={uploading}
              onClick={() => inputRef.current?.click()}
            >
              <FiUpload />
              Upload files
            </Button>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp,application/pdf"
              multiple
              hidden
              onChange={(e) => void uploadFiles(e.target.files)}
            />
          </>
        ) : null}
      </Flex>

      <Box flex="1" overflowY="auto" px={3} py={3} minH={0}>
        {loading ? (
          <Flex justify="center" py={10}>
            <Spinner size="sm" color="brand.600" />
          </Flex>
        ) : items.length === 0 ? (
          <Text fontSize="sm" color="fg.muted" textAlign="center" py={10}>
            No files yet. Upload a PNG, JPEG, GIF, WebP, or PDF.
          </Text>
        ) : (
          <SimpleGrid columns={{ base: 1, sm: 2, lg: 3, xl: 4 }} gap={3}>
            {items.map((item) => (
              <Box
                key={String(item.id)}
                borderWidth="1px"
                borderColor="border"
                borderRadius="md"
                overflow="hidden"
                bg="bg.panel"
              >
                <Flex
                  h="140px"
                  bg="bg.muted"
                  align="center"
                  justify="center"
                  overflow="hidden"
                >
                  {item.kind === "image" ? (
                    <img
                      src={item.previewUrl}
                      alt={item.originalName}
                      style={{
                        maxWidth: "100%",
                        maxHeight: "140px",
                        objectFit: "contain",
                      }}
                    />
                  ) : (
                    <FiFileText size={36} />
                  )}
                </Flex>
                <Box px={3} py={2}>
                  <Text fontSize="sm" fontWeight="600" lineClamp={2}>
                    {item.originalName}
                  </Text>
                  <Text fontSize="xs" color="fg.muted">
                    {item.system ? "System file · " : ""}
                    {formatMediaSize(item.sizeBytes)}
                  </Text>
                  <Flex mt={2} gap={1}>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => void copyUrl(item)}
                    >
                      <FiCopy />
                      Copy link
                    </Button>
                    {canEdit && !item.system ? (
                      <IconButton
                        aria-label={`Delete ${item.originalName}`}
                        size="xs"
                        variant="ghost"
                        colorPalette="red"
                        loading={deletingId === String(item.id)}
                        onClick={() => void remove(item)}
                      >
                        <FiTrash2 />
                      </IconButton>
                    ) : null}
                  </Flex>
                </Box>
              </Box>
            ))}
          </SimpleGrid>
        )}
      </Box>
    </Flex>
  );
}
