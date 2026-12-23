import { useRef, useEffect } from "react";
import { MessageBubble } from "./MessageBubble.jsx";
import { TypingIndicator } from "./TypingIndicator.jsx";
import { ErrorBanner } from "./ErrorBanner.jsx";

// Focused starter actions: useful across regions and clear about what
// the assistant can help with, without turning the welcome screen into
// a feature or language advertisement.
const STARTER_CARDS = [
  {
    icon: "✦",
    label: "Learn something",
    hint: "Understand a new topic, step by step",
    prompt: "Help me understand a topic step by step. Ask what I want to learn.",
  },
  {
    icon: "✎",
    label: "Write & create",
    hint: "Draft, improve or organise your ideas",
    prompt: "Help me create a polished piece of writing. First ask what I am working on and who it is for.",
  },
  {
    icon: "⌕",
    label: "Research a topic",
    hint: "Explore a question and find useful sources",
    prompt: "Help me research a topic carefully. Clarify my question and use reliable sources where available.",
  },
  {
    icon: "↗",
    label: "Plan & solve",
    hint: "Turn a challenge into practical next steps",
    prompt: "Help me work through a challenge and develop a practical plan. Ask me for the context first.",
  },
];

export function ChatArea({
  styles,
  messages,
  status,
  error,
  onRegenerate,
  onEditMessage,
  onDismissError,
  profileName,
  dataSaver,
  replyLanguage,
  onSuggestion,
}) {
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, status, error]);

  const isEmpty = messages.length === 0;

  return (
    <div ref={scrollRef} className="zp-chat" style={styles.chatArea}>
      {isEmpty && !error && (
        <div style={styles.welcome}>
          <div style={styles.welcomeBrand}>Zynora Prime</div>
          <div style={styles.welcomeTagline}>Intelligence with purpose</div>
          <div style={styles.welcomeGreeting}>
            {profileName ? `Welcome back, ${profileName}.` : "Welcome."} What would you like to work on today?
          </div>
          <div style={styles.suggestionGrid}>
            {STARTER_CARDS.map((card) => (
              <button
                key={card.label}
                style={{
                  ...styles.suggestionCard,
                  ...(status !== "idle" ? { opacity: 0.45, cursor: "default" } : {}),
                }}
                disabled={status !== "idle" || !onSuggestion}
                onClick={() => onSuggestion?.(card.prompt)}
                aria-label={card.label}
              >
                <span style={{ fontSize: 17 }} aria-hidden="true">{card.icon}</span>
                <div style={styles.suggestionCardLabel}>{card.label}</div>
                <div style={styles.suggestionCardHint}>{card.hint}</div>
              </button>
            ))}
          </div>
          <div style={{ ...styles.welcomeGreeting, marginTop: 18, fontSize: 12 }}>
            You can also attach a file or image, or use voice input when it is available on your device.
          </div>
        </div>
      )}

      {messages.map((m, i) => {
        if (m.role === "assistant" && m.content === "" && m.streaming) {
          return <TypingIndicator key={i} styles={styles} dataSaver={dataSaver} />;
        }
        if (m.role === "assistant" && m.content === "" && !m.streaming) {
          return null;
        }
        return (
          <MessageBubble
            key={i}
            styles={styles}
            role={m.role}
            content={m.content}
            streaming={!!m.streaming}
            attachmentName={m.attachmentName}
            isImage={m.isImage}
            imageData={m.imageData}
            imageMimeType={m.imageMimeType}
            sources={m.sources}
            onRegenerate={m.role === "assistant" ? () => onRegenerate(i) : undefined}
            onEdit={m.role === "user" ? (newContent) => onEditMessage(i, newContent) : undefined}
            disabled={status !== "idle"}
            dataSaver={dataSaver}
            replyLanguage={replyLanguage}
          />
        );
      })}

      {error && <ErrorBanner styles={styles} error={error} onDismiss={onDismissError} />}
    </div>
  );
}
