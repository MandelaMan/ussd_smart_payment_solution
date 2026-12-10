import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Box, Button, Flex, IconButton, Text } from "@chakra-ui/react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { api } from "../../lib/api";
import { EmailImage, emailImageWidth } from "./resizableEmailImage";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle, Color } from "@tiptap/extension-text-style";
import { TableKit } from "@tiptap/extension-table";
import {
  FiBold,
  FiItalic,
  FiUnderline,
  FiList,
  FiLink,
  FiType,
  FiHash,
  FiImage,
  FiUpload,
  FiCode,
  FiGrid,
  FiMinus,
  FiRotateCcw,
  FiRotateCw,
  FiAlignLeft,
  FiAlignCenter,
  FiAlignRight,
  FiDroplet,
} from "react-icons/fi";
import { LuQuote, LuStrikethrough } from "react-icons/lu";
import { commitDraft, draftProxyStyle } from "../../lib/formDrafts";
import { fieldControlStyles } from "../../theme";
import { sanitizeHtml } from "../../lib/sanitizeHtml";
import type { PlaceholderOption } from "../../lib/emailPlaceholders";
import { PlaceholderSuggestMenu } from "./PlaceholderSuggestMenu";
import {
  useEditorPlaceholderSuggest,
  useTextPlaceholderSuggest,
} from "./usePlaceholderSuggest";

type Props = {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  minH?: string;
  disabled?: boolean;
  /** When set, typing {{ opens a searchable variable list. */
  placeholders?: readonly PlaceholderOption[];
  invalid?: boolean;
};

function parsePx(value: string, fallback: number): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
}

function ToolbarButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <IconButton
      aria-label={label}
      title={label}
      size="xs"
      variant={active ? "solid" : "ghost"}
      colorPalette={active ? "brand" : "gray"}
      disabled={disabled}
      onMouseDown={(e) => {
        e.preventDefault();
        onClick();
      }}
    >
      {children}
    </IconButton>
  );
}

const MAX_EMAIL_IMAGE_BYTES = 4 * 1024 * 1024;
const IMAGE_WIDTH_PRESETS = [160, 320, 480] as const;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read the image."));
    reader.readAsDataURL(blob);
  });
}

/** Shrink large photos before upload. GIFs are kept so animation is not lost. */
async function prepareEmailImage(file: File): Promise<Blob> {
  const allowed = ["image/jpeg", "image/png", "image/gif", "image/webp"];
  if (!allowed.includes(file.type)) {
    throw new Error("Use a PNG, JPEG, GIF, or WebP image.");
  }
  if (file.size > MAX_EMAIL_IMAGE_BYTES && file.type === "image/gif") {
    throw new Error("GIF images must be under 4 MB.");
  }
  if (file.type === "image/gif" || file.size <= 400 * 1024) {
    if (file.size > MAX_EMAIL_IMAGE_BYTES) {
      throw new Error("Image must be under 4 MB.");
    }
    return file;
  }
  const bitmap = await createImageBitmap(file);
  try {
    const maxEdge = 1600;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (scale === 1 && file.size <= MAX_EMAIL_IMAGE_BYTES) return file;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      if (file.size > MAX_EMAIL_IMAGE_BYTES) {
        throw new Error("Image must be under 4 MB.");
      }
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    const type = file.type === "image/png" ? "image/png" : "image/jpeg";
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((next) => resolve(next), type, 0.86);
    });
    if (!blob || blob.size > MAX_EMAIL_IMAGE_BYTES) {
      throw new Error("Image must be under 4 MB.");
    }
    return blob;
  } finally {
    bitmap.close();
  }
}

function ToolbarDivider() {
  return <Box w="1px" h="18px" bg="border" mx={1} flexShrink={0} />;
}

/** Returns true when TipTap HTML has no visible text. */
export function isRichTextEmpty(html: string): boolean {
  if (/<(img|table|hr)\b/i.test(html)) return false;
  const text = html
    .replace(/<br\s*\/?>/gi, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/<[^>]+>/g, "")
    .trim();
  return text.length === 0;
}

export function RichTextEditor({
  value,
  onChange,
  placeholder = "Write your message…",
  minH = "220px",
  disabled = false,
  placeholders,
  invalid = false,
}: Props) {
  const [htmlMode, setHtmlMode] = useState(false);
  const [htmlDraft, setHtmlDraft] = useState("");
  const externalUpdate = useRef(false);
  const proxyRef = useRef<HTMLTextAreaElement>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const minHeightPx = parsePx(minH, 120);
  const [bodyHeight, setBodyHeight] = useState(minHeightPx);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const htmlAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const placeholderKeyRef = useRef<(event: KeyboardEvent) => boolean>(() => false);
  const placeholderSyncRef = useRef<(ed: Editor) => void>(() => {});
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
      }),
      Underline,
      Link.configure({
        openOnClick: false,
        HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" },
      }),
      Placeholder.configure({ placeholder }),
      EmailImage.configure({
        allowBase64: true,
      }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TextStyle,
      Color,
      TableKit.configure({ table: { resizable: false } }),
    ],
    content: value || "",
    editable: !disabled,
    onUpdate: ({ editor: ed }) => {
      const html = ed.getHTML();
      onChange(html);
      // Only a focused edit is the user typing. Loading saved content must not
      // replace a draft that a reload still needs to put back.
      if (!externalUpdate.current && ed.isFocused) {
        commitDraft(proxyRef.current, isRichTextEmpty(html) ? "" : html);
      }
      if (!externalUpdate.current) placeholderSyncRef.current(ed);
    },
    onSelectionUpdate: ({ editor: ed }) => {
      if (!externalUpdate.current) placeholderSyncRef.current(ed);
    },
    editorProps: {
      attributes: {
        class: "rich-text-editor-content",
      },
      handleKeyDown: (_view, event) => placeholderKeyRef.current(event),
    },
  });

  const placeholderOptions = placeholders ?? [];
  const textSuggest = useTextPlaceholderSuggest({
    enabled: htmlMode && !disabled && placeholderOptions.length > 0,
    options: placeholderOptions,
    value: htmlDraft,
    onChange: (next) => {
      setHtmlDraft(next);
      onChange(next);
      commitDraft(proxyRef.current, isRichTextEmpty(next) ? "" : next);
    },
    getElement: () => htmlAreaRef.current,
  });
  const editorSuggest = useEditorPlaceholderSuggest({
    editor,
    options: placeholderOptions,
    enabled: !htmlMode && !disabled && placeholderOptions.length > 0,
  });
  placeholderKeyRef.current = (event) =>
    htmlMode ? false : editorSuggest.handleKeyDown(event);
  placeholderSyncRef.current = (ed) => {
    if (!htmlMode) editorSuggest.sync(ed);
  };

  useEffect(() => {
    if (!editor) return;
    const current = editor.getHTML();
    const next = value || "";
    if (current !== next && !(isRichTextEmpty(current) && isRichTextEmpty(next))) {
      externalUpdate.current = true;
      editor.commands.setContent(next);
      externalUpdate.current = false;
    }
    if (htmlMode) setHtmlDraft((draft) => (draft === next ? draft : next));
  }, [editor, value, htmlMode]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  useEffect(() => {
    setBodyHeight((current) => Math.max(current, minHeightPx));
  }, [minHeightPx]);

  function onResizePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (disabled) return;
    event.preventDefault();
    const startY = event.clientY;
    const startH = bodyHeight;
    const maxH = Math.max(minHeightPx + 160, Math.round(window.innerHeight * 0.55));
    function move(ev: PointerEvent) {
      const next = startH + (ev.clientY - startY);
      setBodyHeight(Math.min(maxH, Math.max(minHeightPx, next)));
    }
    function up() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function setLink() {
    if (!editor) return;
    const previous = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("Link URL", previous || "https://");
    if (url === null) return;
    const trimmed = url.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor
      .chain()
      .focus()
      .extendMarkRange("link")
      .setLink({ href: trimmed })
      .run();
  }

  function insertImageFromUrl() {
    if (!editor) return;
    const url = window.prompt("Image URL", "https://");
    const trimmed = url?.trim();
    if (!trimmed || trimmed === "https://") return;
    editor.chain().focus().setImage({ src: trimmed }).run();
  }

  function setImageWidth(next: number | null) {
    if (!editor) return;
    editor.chain().focus().updateAttributes("image", { width: next }).run();
  }

  async function insertImageFromFile(file: File | undefined) {
    if (!editor || !file || uploadingImage) return;
    setUploadingImage(true);
    try {
      const prepared = await prepareEmailImage(file);
      const contentBase64 = await blobToDataUrl(prepared);
      const uploaded = await api.uploadEmailImage(contentBase64);
      if (!uploaded?.url) throw new Error("Image upload did not return a link.");
      editor.chain().focus().setImage({ src: uploaded.url, alt: file.name }).run();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "Could not upload the image.");
    } finally {
      setUploadingImage(false);
    }
  }

  function toggleHtmlMode() {
    if (!editor) return;
    if (!htmlMode) {
      setHtmlDraft(editor.getHTML());
      setHtmlMode(true);
      return;
    }
    editor.commands.setContent(htmlDraft);
    onChange(editor.getHTML());
    setHtmlMode(false);
  }

  if (!editor) return null;

  const toolsDisabled = disabled || htmlMode;
  const inTable = editor.isActive("table");
  const imageSelected = editor.isActive("image");
  const selectedImageWidth = emailImageWidth(editor.getAttributes("image").width);

  return (
    <Box
      w="full"
      borderWidth="1px"
      borderColor={invalid ? "red.500" : "border"}
      borderRadius="md"
      bg={fieldControlStyles.bg}
      boxShadow={fieldControlStyles.boxShadow}
      overflow="hidden"
      opacity={disabled ? 0.7 : 1}
      position="relative"
    >
      <textarea
        ref={proxyRef}
        data-draft-proxy=""
        tabIndex={-1}
        aria-hidden="true"
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        style={draftProxyStyle}
      />
      <Flex
        gap={0.5}
        px={2}
        py={1.5}
        borderBottomWidth="1px"
        borderColor="border"
        bg="bg.muted"
        flexWrap="wrap"
        align="center"
      >
        <ToolbarButton
          label="Bold"
          active={editor.isActive("bold")}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          <FiBold />
        </ToolbarButton>
        <ToolbarButton
          label="Italic"
          active={editor.isActive("italic")}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          <FiItalic />
        </ToolbarButton>
        <ToolbarButton
          label="Underline"
          active={editor.isActive("underline")}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
        >
          <FiUnderline />
        </ToolbarButton>
        <ToolbarButton
          label="Strikethrough"
          active={editor.isActive("strike")}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().toggleStrike().run()}
        >
          <LuStrikethrough />
        </ToolbarButton>
        <ToolbarButton
          label="Heading"
          active={editor.isActive("heading", { level: 2 })}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
        >
          <FiType />
        </ToolbarButton>
        <Box
          as="label"
          title="Text color"
          position="relative"
          display="inline-flex"
          alignItems="center"
          justifyContent="center"
          w="24px"
          h="24px"
          borderRadius="sm"
          cursor={toolsDisabled ? "not-allowed" : "pointer"}
          opacity={toolsDisabled ? 0.4 : 1}
          color={(editor.getAttributes("textStyle").color as string) || "fg"}
          _hover={toolsDisabled ? undefined : { bg: "bg.emphasized" }}
        >
          <FiDroplet />
          <input
            type="color"
            aria-label="Text color"
            disabled={toolsDisabled}
            value={(editor.getAttributes("textStyle").color as string) || "#000000"}
            onChange={(e) => editor.chain().focus().setColor(e.target.value).run()}
            style={{
              position: "absolute",
              inset: 0,
              opacity: 0,
              width: "100%",
              height: "100%",
              cursor: "inherit",
            }}
          />
        </Box>
        <ToolbarDivider />
        <ToolbarButton
          label="Bullet list"
          active={editor.isActive("bulletList")}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        >
          <FiList />
        </ToolbarButton>
        <ToolbarButton
          label="Numbered list"
          active={editor.isActive("orderedList")}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
        >
          <FiHash />
        </ToolbarButton>
        <ToolbarButton
          label="Quote"
          active={editor.isActive("blockquote")}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
        >
          <LuQuote />
        </ToolbarButton>
        <ToolbarButton
          label="Code block"
          active={editor.isActive("codeBlock")}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
        >
          <FiCode />
        </ToolbarButton>
        <ToolbarDivider />
        <ToolbarButton
          label="Align left"
          active={editor.isActive({ textAlign: "left" })}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().setTextAlign("left").run()}
        >
          <FiAlignLeft />
        </ToolbarButton>
        <ToolbarButton
          label="Align center"
          active={editor.isActive({ textAlign: "center" })}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().setTextAlign("center").run()}
        >
          <FiAlignCenter />
        </ToolbarButton>
        <ToolbarButton
          label="Align right"
          active={editor.isActive({ textAlign: "right" })}
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().setTextAlign("right").run()}
        >
          <FiAlignRight />
        </ToolbarButton>
        <ToolbarDivider />
        <ToolbarButton
          label="Link"
          active={editor.isActive("link")}
          disabled={toolsDisabled}
          onClick={setLink}
        >
          <FiLink />
        </ToolbarButton>
        <ToolbarButton
          label="Insert image from URL"
          disabled={toolsDisabled}
          onClick={insertImageFromUrl}
        >
          <FiImage />
        </ToolbarButton>
        <Button
          size="xs"
          variant="ghost"
          gap={1}
          title="Upload an image from your computer"
          disabled={toolsDisabled || uploadingImage}
          onMouseDown={(e) => {
            e.preventDefault();
            imageInputRef.current?.click();
          }}
        >
          <FiUpload />
          {uploadingImage ? "Uploading…" : "Upload image"}
        </Button>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            insertImageFromFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <ToolbarButton
          label="Insert table"
          active={inTable}
          disabled={toolsDisabled}
          onClick={() =>
            editor
              .chain()
              .focus()
              .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
              .run()
          }
        >
          <FiGrid />
        </ToolbarButton>
        <ToolbarButton
          label="Horizontal line"
          disabled={toolsDisabled}
          onClick={() => editor.chain().focus().setHorizontalRule().run()}
        >
          <FiMinus />
        </ToolbarButton>
        <ToolbarDivider />
        <ToolbarButton
          label="Undo"
          disabled={toolsDisabled || !editor.can().undo()}
          onClick={() => editor.chain().focus().undo().run()}
        >
          <FiRotateCcw />
        </ToolbarButton>
        <ToolbarButton
          label="Redo"
          disabled={toolsDisabled || !editor.can().redo()}
          onClick={() => editor.chain().focus().redo().run()}
        >
          <FiRotateCw />
        </ToolbarButton>
        <Button
          size="xs"
          variant="ghost"
          disabled={toolsDisabled || editor.isActive("paragraph")}
          onMouseDown={(e) => {
            e.preventDefault();
            editor.chain().focus().setParagraph().run();
          }}
        >
          Clear style
        </Button>
        <Button
          size="xs"
          variant={htmlMode ? "solid" : "ghost"}
          colorPalette={htmlMode ? "brand" : "gray"}
          ml="auto"
          title={htmlMode ? "Back to visual editor" : "Edit HTML source"}
          disabled={disabled}
          onMouseDown={(e) => {
            e.preventDefault();
            toggleHtmlMode();
          }}
        >
          {"</>"} HTML
        </Button>
      </Flex>
      {imageSelected && !htmlMode ? (
        <Flex
          gap={2}
          px={2}
          py={1}
          borderBottomWidth="1px"
          borderColor="border"
          bg="bg.subtle"
          flexWrap="wrap"
          align="center"
        >
          <Text fontSize="xs" color="fg.muted">
            Image width
          </Text>
          <input
            type="range"
            aria-label="Image width"
            min={80}
            max={640}
            value={selectedImageWidth ?? 320}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onChange={(e) => setImageWidth(Number(e.target.value))}
          />
          <input
            type="number"
            aria-label="Image width in pixels"
            min={48}
            max={800}
            value={selectedImageWidth ?? ""}
            placeholder="Auto"
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onChange={(e) => {
              const next = Number(e.target.value);
              setImageWidth(Number.isFinite(next) && next > 0 ? next : null);
            }}
            style={{ width: 72, fontSize: "0.8rem", padding: "2px 6px" }}
          />
          {IMAGE_WIDTH_PRESETS.map((px) => (
            <Button
              key={px}
              size="2xs"
              variant={selectedImageWidth === px ? "solid" : "ghost"}
              colorPalette={selectedImageWidth === px ? "brand" : "gray"}
              disabled={disabled}
              onMouseDown={(e) => {
                e.preventDefault();
                setImageWidth(px);
              }}
            >
              {px}px
            </Button>
          ))}
          <Button
            size="2xs"
            variant="ghost"
            disabled={disabled}
            onMouseDown={(e) => {
              e.preventDefault();
              setImageWidth(null);
            }}
          >
            Full width
          </Button>
          <Text fontSize="xs" color="fg.muted">
            Or drag the corner handle
          </Text>
        </Flex>
      ) : null}
      {inTable && !htmlMode ? (
        <Flex
          gap={1}
          px={2}
          py={1}
          borderBottomWidth="1px"
          borderColor="border"
          bg="bg.subtle"
          flexWrap="wrap"
          align="center"
        >
          {(
            [
              ["+ Row", () => editor.chain().focus().addRowAfter().run()],
              ["+ Column", () => editor.chain().focus().addColumnAfter().run()],
              ["− Row", () => editor.chain().focus().deleteRow().run()],
              ["− Column", () => editor.chain().focus().deleteColumn().run()],
              ["Delete table", () => editor.chain().focus().deleteTable().run()],
            ] as const
          ).map(([label, run]) => (
            <Button
              key={label}
              size="2xs"
              variant="ghost"
              disabled={disabled}
              onMouseDown={(e) => {
                e.preventDefault();
                run();
              }}
            >
              {label}
            </Button>
          ))}
        </Flex>
      ) : null}
      {htmlMode ? (
        <textarea
          ref={htmlAreaRef}
          data-no-draft=""
          aria-label="HTML source"
          value={htmlDraft}
          disabled={disabled}
          spellCheck={false}
          onChange={(e) => {
            const next = e.target.value;
            setHtmlDraft(next);
            onChange(next);
            commitDraft(proxyRef.current, isRichTextEmpty(next) ? "" : next);
            textSuggest.sync(next, e.target.selectionStart ?? next.length);
          }}
          onKeyDown={(e) => {
            textSuggest.handleKeyDown(e);
          }}
          onKeyUp={(e) => {
            if (
              e.key === "ArrowDown" ||
              e.key === "ArrowUp" ||
              e.key === "Enter" ||
              e.key === "Escape" ||
              e.key === "Tab"
            ) {
              return;
            }
            textSuggest.sync(e.currentTarget.value, e.currentTarget.selectionStart ?? 0);
          }}
          onClick={(e) =>
            textSuggest.sync(e.currentTarget.value, e.currentTarget.selectionStart ?? 0)
          }
          onSelect={(e) =>
            textSuggest.sync(e.currentTarget.value, e.currentTarget.selectionStart ?? 0)
          }
          style={{
            display: "block",
            width: "100%",
            minHeight: minH,
            height: bodyHeight,
            padding: "8px 12px",
            border: "none",
            outline: "none",
            resize: "none",
            background: "transparent",
            fontFamily:
              "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
            fontSize: "0.8rem",
            lineHeight: 1.5,
            boxSizing: "border-box",
          }}
        />
      ) : null}
      <Box
        display={htmlMode ? "none" : "block"}
        w="full"
        px={3}
        py={2}
        h={`${bodyHeight}px`}
        minH={minH}
        overflowY="auto"
        css={{
          "& .tiptap, & .ProseMirror, & .rich-text-editor-content": {
            width: "100%",
            maxWidth: "100%",
            outline: "none",
            minHeight: minH,
            fontSize: "0.925rem",
            lineHeight: 1.55,
            boxSizing: "border-box",
          },
          "& > div": {
            width: "100%",
          },
          "& .rich-text-editor-content p": { margin: "0 0 0.65em" },
          "& .rich-text-editor-content p:last-child": { marginBottom: 0 },
          "& .rich-text-editor-content h2": {
            fontSize: "1.15rem",
            fontWeight: 700,
            margin: "0 0 0.5em",
          },
          "& .rich-text-editor-content ul, & .rich-text-editor-content ol": {
            paddingLeft: "1.25rem",
            margin: "0 0 0.65em",
          },
          "& .rich-text-editor-content a": {
            color: "var(--chakra-colors-brand-600)",
            textDecoration: "underline",
          },
          "& .rich-text-editor-content s": { textDecoration: "line-through" },
          "& .rich-text-editor-content img": {
            maxWidth: "100%",
            height: "auto",
            borderRadius: "4px",
            margin: "0.25em 0",
          },
          "& .email-image-frame": {
            position: "relative",
            display: "inline-block",
            maxWidth: "100%",
            lineHeight: 0,
            margin: "0.25em 0",
          },
          "& .email-image-frame img": {
            display: "block",
            margin: 0,
          },
          "& .email-image-resize": {
            position: "absolute",
            right: "-6px",
            bottom: "-6px",
            width: "14px",
            height: "14px",
            padding: 0,
            border: "2px solid white",
            borderRadius: "3px",
            background: "var(--chakra-colors-brand-500)",
            cursor: "nwse-resize",
            zIndex: 2,
          },
          "& .rich-text-editor-content img.ProseMirror-selectednode": {
            outline: "2px solid var(--chakra-colors-brand-500)",
          },
          "& .rich-text-editor-content blockquote": {
            borderLeft: "3px solid var(--chakra-colors-border)",
            paddingLeft: "0.75rem",
            margin: "0 0 0.65em",
            color: "var(--chakra-colors-fg-muted)",
          },
          "& .rich-text-editor-content pre": {
            background: "var(--chakra-colors-bg-muted)",
            borderRadius: "6px",
            padding: "0.6rem 0.75rem",
            margin: "0 0 0.65em",
            overflowX: "auto",
            fontFamily:
              "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
            fontSize: "0.8rem",
          },
          "& .rich-text-editor-content code": {
            fontFamily:
              "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
            fontSize: "0.85em",
          },
          "& .rich-text-editor-content hr": {
            border: "none",
            borderTop: "1px solid var(--chakra-colors-border)",
            margin: "0.75em 0",
          },
          "& .rich-text-editor-content table": {
            borderCollapse: "collapse",
            width: "100%",
            margin: "0 0 0.65em",
            tableLayout: "fixed",
          },
          "& .rich-text-editor-content th, & .rich-text-editor-content td": {
            border: "1px solid var(--chakra-colors-border)",
            padding: "4px 8px",
            verticalAlign: "top",
          },
          "& .rich-text-editor-content th": {
            background: "var(--chakra-colors-bg-muted)",
            fontWeight: 600,
            textAlign: "left",
          },
          "& .rich-text-editor-content .selectedCell": {
            background: "var(--chakra-colors-brand-50)",
          },
          "& .rich-text-editor-content p.is-editor-empty:first-child::before": {
            color: "var(--chakra-colors-fg-muted)",
            content: "attr(data-placeholder)",
            float: "left",
            height: 0,
            pointerEvents: "none",
          },
        }}
      >
        <EditorContent editor={editor} style={{ width: "100%" }} />
      </Box>
      <Flex
        role="separator"
        aria-orientation="horizontal"
        aria-label="Drag to extend the message"
        title="Drag to extend the message"
        align="center"
        justify="center"
        h="12px"
        flexShrink={0}
        cursor={disabled ? "default" : "ns-resize"}
        borderTopWidth="1px"
        borderColor="border"
        bg="bg.subtle"
        onPointerDown={onResizePointerDown}
      >
        <Box w="40px" h="3px" borderRadius="full" bg="fg.muted" opacity={0.45} />
      </Flex>
      <PlaceholderSuggestMenu
        {...(htmlMode ? textSuggest.menuProps : editorSuggest.menuProps)}
      />
    </Box>
  );
}

/** Sanitize HTML before sending to the mail API. */
export function sanitizeEmailHtml(html: string): string {
  return sanitizeHtml(html);
}
