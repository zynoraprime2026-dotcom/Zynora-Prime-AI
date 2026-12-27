import { useState, useEffect } from "react";
import { FileText, Check, Copy, Pencil, RotateCcw, Volume2, Square } from "lucide-react";
import { renderMarkdown } from "../lib/markdown.jsx";
import { speechLocaleFor } from "../lib/constants";
import { speakableText, speakText, stopSpeaking } from "../lib/voice";

// Arabic-script detection for RTL rendering. dir="auto" picks the
// direction per message, but Arabic script reads better with slightly
// larger text and looser line height (Naskh glyphs sit low and connect).
const RTL_RE = /[\u0600-\u06FF\u0750-\u077F]/;

export function MessageBubble({ styles, role, content, streaming, attachmentName, isImage, imageData, imageMimeType, sources, onRegenerate, onEdit, disabled, dataSaver, replyLanguage }) {
  const [hovered, setHovered] = useState(false);
  const isRTL = RTL_RE.test(content);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  const [speaking, setSpeaking] = useState(false);

  const ttsSupported =
    typeof window !== "undefined" && "speechSynthesis" in window;

  // If this bubble unmounts while reading aloud, stop the audio.
  useEffect(() => {
    return () => {
      if (ttsSupported) stopSpeaking();
    };
  }, [ttsSupported]);

  function toggleReadAloud() {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    // speakText cancels anything already playing — only one message
    // reads at a time.
    setSpeaking(true);
    speakText(content, speechLocaleFor(replyLanguage)).then(() => setSpeaking(false));
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can fail — fail silently, no "copied" confirmation shown.
    }
  }

  function startEdit() {
    setDraft(content);
    setEditing(true);
  }

  function saveEdit() {
    setEditing(false);
    if (draft.trim() && draft.trim() !== content.trim()) {
      onEdit(draft);
    }
  }

  function handleEditKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      saveEdit();
    } else if (e.key === "Escape") {
      setEditing(false);
    }
  }

  return (
    <div
      className="zp-msg-wrap"
      style={{ alignSelf: role === "user" ? "flex-end" : "flex-start", maxWidth: "80%" }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div
        className="zp-msg-sender"
        style={{
          color: styles.palette.textMuted,
          fontSize: 10.5,
          fontWeight: 600,
          letterSpacing: "0.025em",
          margin: role === "user" ? "0 3px 5px 0" : "0 3px 5px",
          textAlign: role === "user" ? "right" : "left",
        }}
      >
        {role === "user" ? "You" : "Zynora Prime"}
      </div>
      {attachmentName && (
        <div style={styles.attachmentChip}>
          {isImage && imageData ? (
            <img src={`data:${imageMimeType};base64,${imageData}`} alt="" style={styles.attachmentThumb} />
          ) : (
            <FileText size={12} style={{ flexShrink: 0 }} />
          )}
          <span style={styles.conversationItemLabel}>{attachmentName}</span>
        </div>
      )}

      {editing ? (
        <div style={{ ...styles.bubble, ...styles.userBubble, maxWidth: "100%", padding: 0 }}>
          <textarea
            autoFocus
            dir="auto"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleEditKeyDown}
            style={styles.editTextarea}
            rows={Math.min(6, draft.split("\n").length + 1)}
          />
          <div style={styles.editActionsRow}>
            <button onClick={() => setEditing(false)} style={styles.editCancelButton}>
              Cancel
            </button>
            <button onClick={saveEdit} style={styles.editSaveButton}>
              Save & submit
            </button>
          </div>
        </div>
      ) : (
        <div
          dir="auto"
          style={{
            ...styles.bubble,
            maxWidth: "100%",
            ...(role === "user" ? styles.userBubble : styles.assistantBubble),
            ...(isRTL ? { fontSize: 15.5, lineHeight: 1.85 } : {}),
          }}
        >
          {/* User messages are shown as plain text (they typed it, no need
              to interpret markdown). Assistant replies get full rendering,
              plus a blinking cursor while more text is still arriving. */}
          {role === "user" ? (
            content
          ) : (
            <>
              {renderMarkdown(content, styles)}
              {streaming && (dataSaver ? <span>▍</span> : <span className="zp-cursor" />)}
            </>
          )}
        </div>
      )}

      {/* Shown only when Gemini actually searched the web for this reply
          — not every message has this, only ones where live search
          genuinely helped answer the question. */}
      {!streaming && !editing && sources && sources.length > 0 && (
        <div style={styles.sourcesList}>
          <div style={styles.sourcesLabel}>Sources</div>
          {sources.map((s, i) => (
            <a
              key={i}
              href={s.uri}
              target="_blank"
              rel="noopener noreferrer"
              style={styles.sourceLink}
            >
              {i + 1}. {s.title}
            </a>
          ))}
        </div>
      )}

      {/* Actions don't make sense on a reply that's still streaming in, or
          while editing (Save/Cancel above already cover that). */}
      {!streaming && !editing && (
        <div
          className="zp-msg-actions"
          style={{
            display: "flex",
            gap: 4,
            justifyContent: role === "user" ? "flex-end" : "flex-start",
            height: 22,
            marginTop: 2,
            opacity: hovered ? 1 : 0,
            transition: "opacity 0.15s",
          }}
        >
          <button
            onClick={handleCopy}
            style={styles.actionButton}
            aria-label="Copy message"
            title="Copy"
          >
            {copied ? (
              <Check size={13} color={styles.palette.accent} />
            ) : (
              <Copy size={13} color={styles.palette.textMuted} />
            )}
          </button>

          {ttsSupported && (
            <button
              onClick={toggleReadAloud}
              style={styles.actionButton}
              aria-label={speaking ? "Stop reading aloud" : "Read message aloud"}
              title={speaking ? "Stop" : "Listen"}
            >
              {speaking ? (
                <Square size={13} color={styles.palette.accent} />
              ) : (
                <Volume2 size={13} color={styles.palette.textMuted} />
              )}
            </button>
          )}

          {onEdit && (
            <button
              onClick={startEdit}
              disabled={disabled}
              style={{ ...styles.actionButton, opacity: disabled ? 0.4 : 1 }}
              aria-label="Edit message"
              title="Edit"
            >
              <Pencil size={13} color={styles.palette.textMuted} />
            </button>
          )}

          {onRegenerate && (
            <button
              onClick={onRegenerate}
              disabled={disabled}
              style={{ ...styles.actionButton, opacity: disabled ? 0.4 : 1 }}
              aria-label="Regenerate response"
              title="Regenerate"
            >
              <RotateCcw size={13} color={styles.palette.textMuted} />
            </button>
          )}

          {dataSaver && content && (
            <span
              title="Approximate size of this reply — Data Saver keeps these small"
              style={{
                fontSize: 10.5,
                color: styles.palette.textMuted,
                alignSelf: "center",
                marginLeft: 2,
                whiteSpace: "nowrap",
              }}
            >
              ≈{(Math.max(content.length, 1) / 1024).toFixed(1)} KB
            </span>
          )}
        </div>
      )}
    </div>
  );
}
