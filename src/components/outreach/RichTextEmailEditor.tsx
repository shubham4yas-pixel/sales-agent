"use client";

import { useEffect, useState } from "react";
import TextAlign from "@tiptap/extension-text-align";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Italic,
  Link2,
  List,
  ListOrdered,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
  Unlink,
} from "lucide-react";
import {
  emailHtmlToPlainText,
  normalizeUserLinkInput,
  sanitizeEmailHtml,
  validateSafeEmailHref,
} from "@/lib/outreach/rich-text";

interface RichTextEmailEditorProps {
  initialHtml: string;
  readOnly?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  onChange: (value: { html: string; text: string }) => void;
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
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active !== undefined ? active : undefined}
      disabled={disabled}
      onMouseDown={(e) => {
        // Keep focus & active text selection inside ProseMirror when tapping toolbar buttons
        e.preventDefault();
      }}
      onClick={onClick}
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
        active
          ? "bg-indigo-600/15 text-indigo-700 ring-1 ring-indigo-500/30 dark:bg-indigo-400/20 dark:text-indigo-200"
          : "text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)] hover:text-[var(--sa-ink)]"
      }`}
    >
      {children}
    </button>
  );
}

function ToolbarDivider() {
  return <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--sa-border)]" />;
}

export function RichTextEmailEditor({
  initialHtml,
  readOnly = false,
  placeholder = "Write or refine your message…",
  ariaLabel = "Email body",
  onChange,
}: RichTextEmailEditorProps) {
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState("");
  const [linkLabelInput, setLinkLabelInput] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editable: !readOnly,
    content: initialHtml || "<p></p>",
    extensions: [
      StarterKit.configure({
        blockquote: false,
        code: false,
        codeBlock: false,
        heading: false,
        horizontalRule: false,
        undoRedo: { depth: 100 },
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          defaultProtocol: "https",
          protocols: ["http", "https", "mailto"],
          HTMLAttributes: {
            target: "_blank",
            rel: "noopener noreferrer",
          },
          isAllowedUri: (url) => Boolean(validateSafeEmailHref(url)),
        },
      }),
      TextAlign.configure({
        types: ["paragraph"],
        alignments: ["left", "center", "right", "justify"],
        defaultAlignment: "left",
      }),
    ],
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": ariaLabel,
        "data-placeholder": placeholder,
        class: "sa-rte-content",
      },
    },
    onUpdate: ({ editor: activeEditor }) => {
      const sanitized = sanitizeEmailHtml(activeEditor.getHTML());
      const plain = emailHtmlToPlainText(sanitized);
      onChange({ html: sanitized, text: plain });
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  const toolbarState = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e) {
        return {
          bold: false,
          italic: false,
          underline: false,
          strike: false,
          bulletList: false,
          orderedList: false,
          link: false,
          alignLeft: true,
          alignCenter: false,
          alignRight: false,
          alignJustify: false,
          canUndo: false,
          canRedo: false,
          selectionEmpty: true,
          activeHref: "",
        };
      }
      const attrs = e.getAttributes("link") as { href?: string };
      return {
        bold: e.isActive("bold"),
        italic: e.isActive("italic"),
        underline: e.isActive("underline"),
        strike: e.isActive("strike"),
        bulletList: e.isActive("bulletList"),
        orderedList: e.isActive("orderedList"),
        link: e.isActive("link"),
        alignLeft:
          e.isActive({ textAlign: "left" }) ||
          (!e.isActive({ textAlign: "center" }) &&
            !e.isActive({ textAlign: "right" }) &&
            !e.isActive({ textAlign: "justify" })),
        alignCenter: e.isActive({ textAlign: "center" }),
        alignRight: e.isActive({ textAlign: "right" }),
        alignJustify: e.isActive({ textAlign: "justify" }),
        canUndo: e.can().undo(),
        canRedo: e.can().redo(),
        selectionEmpty: e.state.selection.empty,
        activeHref: typeof attrs?.href === "string" ? attrs.href : "",
      };
    },
  });

  function openLinkEditor() {
    if (!editor || readOnly) return;
    if (linkPopoverOpen) {
      setLinkPopoverOpen(false);
      setLinkError(null);
      return;
    }
    const existingHref = toolbarState?.activeHref ?? "";
    const { from, to } = editor.state.selection;
    const selectedText = from !== to ? editor.state.doc.textBetween(from, to, " ") : "";
    setLinkUrlInput(existingHref);
    setLinkLabelInput(selectedText);
    setLinkError(null);
    setLinkPopoverOpen(true);
  }

  function applyLink() {
    if (!editor || readOnly) return;
    const rawUrl = linkUrlInput.trim();
    if (!rawUrl) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setLinkPopoverOpen(false);
      setLinkError(null);
      return;
    }
    const safeUrl = normalizeUserLinkInput(rawUrl);
    if (!safeUrl) {
      setLinkError("Enter a valid http(s) URL or email address.");
      return;
    }

    const { from, to } = editor.state.selection;
    if (editor.isActive("link") && from === to) {
      editor.chain().focus().extendMarkRange("link").setLink({ href: safeUrl }).run();
    } else if (from === to) {
      const displayLabel = linkLabelInput.trim() || safeUrl.replace(/^mailto:/i, "");
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: displayLabel,
          marks: [{ type: "link", attrs: { href: safeUrl, target: "_blank", rel: "noopener noreferrer" } }],
        })
        .run();
    } else {
      editor.chain().focus().setLink({ href: safeUrl }).run();
    }

    setLinkPopoverOpen(false);
    setLinkError(null);
  }

  function removeLink() {
    if (!editor || readOnly) return;
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    setLinkPopoverOpen(false);
    setLinkError(null);
  }

  const controlsDisabled = readOnly || !editor;

  return (
    <div className="space-y-2">
      {/* Compact Gmail-Style Formatting Toolbar */}
      <div
        role="toolbar"
        aria-label="Email formatting"
        className={`flex flex-wrap items-center gap-0.5 rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/75 px-1.5 py-1 ${
          readOnly ? "opacity-55" : ""
        }`}
      >
        <ToolbarButton
          label="Undo (Ctrl+Z)"
          disabled={controlsDisabled || !toolbarState?.canUndo}
          onClick={() => editor?.chain().focus().undo().run()}
        >
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Redo (Ctrl+Y)"
          disabled={controlsDisabled || !toolbarState?.canRedo}
          onClick={() => editor?.chain().focus().redo().run()}
        >
          <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>

        <ToolbarDivider />

        <ToolbarButton
          label="Bold (Ctrl+B)"
          active={toolbarState?.bold}
          disabled={controlsDisabled}
          onClick={() => editor?.chain().focus().toggleBold().run()}
        >
          <Bold className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Italic (Ctrl+I)"
          active={toolbarState?.italic}
          disabled={controlsDisabled}
          onClick={() => editor?.chain().focus().toggleItalic().run()}
        >
          <Italic className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Underline (Ctrl+U)"
          active={toolbarState?.underline}
          disabled={controlsDisabled}
          onClick={() => editor?.chain().focus().toggleUnderline().run()}
        >
          <Underline className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Strikethrough"
          active={toolbarState?.strike}
          disabled={controlsDisabled}
          onClick={() => editor?.chain().focus().toggleStrike().run()}
        >
          <Strikethrough className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>

        <ToolbarDivider />

        <ToolbarButton
          label="Bulleted list"
          active={toolbarState?.bulletList}
          disabled={controlsDisabled}
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
        >
          <List className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Numbered list"
          active={toolbarState?.orderedList}
          disabled={controlsDisabled}
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>

        <ToolbarDivider />

        <ToolbarButton
          label="Align left"
          active={toolbarState?.alignLeft}
          disabled={controlsDisabled}
          onClick={() => editor?.chain().focus().setTextAlign("left").run()}
        >
          <AlignLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Align center"
          active={toolbarState?.alignCenter}
          disabled={controlsDisabled}
          onClick={() => editor?.chain().focus().setTextAlign("center").run()}
        >
          <AlignCenter className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Align right"
          active={toolbarState?.alignRight}
          disabled={controlsDisabled}
          onClick={() => editor?.chain().focus().setTextAlign("right").run()}
        >
          <AlignRight className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Justify"
          active={toolbarState?.alignJustify}
          disabled={controlsDisabled}
          onClick={() => editor?.chain().focus().setTextAlign("justify").run()}
        >
          <AlignJustify className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>

        <ToolbarDivider />

        <ToolbarButton
          label={toolbarState?.link ? "Edit hyperlink" : "Insert hyperlink"}
          active={toolbarState?.link || linkPopoverOpen}
          disabled={controlsDisabled}
          onClick={openLinkEditor}
        >
          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
        </ToolbarButton>
        {toolbarState?.link && !readOnly ? (
          <ToolbarButton label="Remove hyperlink" disabled={controlsDisabled} onClick={removeLink}>
            <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
        ) : null}
      </div>

      {/* Inline Link Input Popover */}
      {linkPopoverOpen && !readOnly ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/5 px-2.5 py-2 text-xs">
          {toolbarState?.selectionEmpty && !toolbarState?.link ? (
            <input
              type="text"
              value={linkLabelInput}
              onChange={(e) => setLinkLabelInput(e.target.value)}
              placeholder="Link text (optional)"
              aria-label="Link text"
              className="h-7 min-w-36 flex-1 rounded-md border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-2 text-xs text-[var(--sa-ink)]"
            />
          ) : null}
          <input
            type="text"
            value={linkUrlInput}
            onChange={(e) => {
              setLinkUrlInput(e.target.value);
              setLinkError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              } else if (e.key === "Escape") {
                setLinkPopoverOpen(false);
                setLinkError(null);
              }
            }}
            placeholder="https://example.com or email@company.com"
            aria-label="Link URL"
            autoFocus
            className="h-7 min-w-48 flex-1 rounded-md border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-2 text-xs text-[var(--sa-ink)]"
          />
          <button
            type="button"
            onClick={applyLink}
            className="h-7 rounded-md bg-indigo-600 px-2.5 text-[11px] font-semibold text-white hover:bg-indigo-700"
          >
            Apply
          </button>
          {toolbarState?.link ? (
            <button
              type="button"
              onClick={removeLink}
              className="h-7 rounded-md border border-[var(--sa-border)] bg-[var(--sa-surface)] px-2 text-[11px] text-rose-600 hover:bg-rose-500/10"
            >
              Remove
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setLinkPopoverOpen(false);
              setLinkError(null);
            }}
            className="h-7 px-2 text-[11px] text-[var(--sa-muted)] hover:text-[var(--sa-ink)]"
          >
            Cancel
          </button>
          {linkError ? (
            <p className="w-full text-[11px] text-rose-600 dark:text-rose-400">{linkError}</p>
          ) : null}
        </div>
      ) : null}

      {/* Editable Rich-Text Surface */}
      <div
        className={`min-h-44 rounded-lg px-1 py-1.5 transition-colors ${
          readOnly ? "opacity-80" : "focus-within:bg-[var(--sa-canvas)]/40"
        }`}
      >
        {editor ? (
          <EditorContent editor={editor} />
        ) : (
          <div className="min-h-44 animate-pulse rounded-md bg-[var(--sa-surface-subtle)]/40 p-2 text-xs text-[var(--sa-muted)]">
            Loading editor…
          </div>
        )}
      </div>
    </div>
  );
}
