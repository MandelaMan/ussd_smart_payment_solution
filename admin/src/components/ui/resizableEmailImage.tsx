import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import Image from "@tiptap/extension-image";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

export function emailImageWidth(value: unknown): number | null {
  const n = Number(String(value ?? "").replace(/px$/i, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

function EmailImageView({ node, updateAttributes, selected, editor }: NodeViewProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const width = emailImageWidth(node.attrs.width);

  function startResize(event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    const img = imgRef.current;
    if (!img || !editor.isEditable) return;
    const startX = event.clientX;
    const startWidth = img.getBoundingClientRect().width;
    const move = (ev: PointerEvent) => {
      const next = Math.round(
        Math.min(800, Math.max(48, startWidth + ev.clientX - startX))
      );
      updateAttributes({ width: next });
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  }

  return (
    <NodeViewWrapper
      className="email-image-frame"
      style={{ width: width ? `${width}px` : undefined, maxWidth: "100%" }}
    >
      <img
        ref={imgRef}
        src={node.attrs.src}
        alt={node.attrs.alt || ""}
        title={node.attrs.title || undefined}
        width={width || undefined}
        draggable={false}
        className={selected ? "ProseMirror-selectednode" : undefined}
        style={{
          width: width ? `${width}px` : "auto",
          maxWidth: "100%",
          height: "auto",
          display: "block",
        }}
      />
      {selected && editor.isEditable ? (
        <button
          type="button"
          className="email-image-resize"
          aria-label="Resize image"
          title="Drag to resize"
          onPointerDown={startResize}
        />
      ) : null}
    </NodeViewWrapper>
  );
}

/** Email image that keeps a pixel width in the saved HTML. */
export const EmailImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (element) => {
          const fromAttr = emailImageWidth(element.getAttribute("width"));
          if (fromAttr) return fromAttr;
          const style = element.getAttribute("style") || "";
          const match = style.match(/(?:^|;)\s*width:\s*(\d+(?:\.\d+)?)px/i);
          return match ? emailImageWidth(match[1]) : null;
        },
        renderHTML: (attributes) => {
          const px = emailImageWidth(attributes.width);
          if (!px) return { style: "max-width:100%;height:auto;" };
          return {
            width: String(px),
            style: `width:${px}px;max-width:100%;height:auto;`,
          };
        },
      },
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(EmailImageView);
  },
});
