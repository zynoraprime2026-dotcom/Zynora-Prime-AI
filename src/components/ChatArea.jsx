import { useRef, useEffect } from "react";
import {
  BookOpen, GraduationCap, PenLine, Search, Compass, Sparkles,
  ArrowUpRight, ShieldCheck,
} from "lucide-react";
import { MessageBubble } from "./MessageBubble.jsx";
import { TypingIndicator } from "./TypingIndicator.jsx";
import { ErrorBanner } from "./ErrorBanner.jsx";

const STARTER_CARDS = [
  {
    icon: BookOpen,
    label: "Explore Islamic knowledge",
    hint: "Approach faith questions with care and evidence",
    prompt: "Help me explore an Islamic question carefully. Distinguish Qur'an, authentic Sunnah, scholarly explanations and matters of disagreement. Be clear when something needs qualified scholarly guidance.",
    tone: "faith",
  },
  {
    icon: GraduationCap,
    label: "Learn & understand",
    hint: "Make a difficult topic easier to understand",
    prompt: "Help me understand a topic step by step. Start by asking what I want to learn and adapt the explanation to my level.",
    tone: "learn",
  },
  {
    icon: Search,
    label: "Research & explore",
    hint: "Investigate a question and useful sources",
    prompt: "Help me research a topic carefully. Clarify the question, separate established facts from uncertainty, and use reliable sources where available.",
    tone: "research",
  },
  {
    icon: PenLine,
    label: "Write & create",
    hint: "Turn an idea into clear, thoughtful work",
    prompt: "Help me create a polished piece of writing. First ask what I am working on and who it is for.",
    tone: "create",
  },
  {
    icon: Compass,
    label: "Plan & solve",
    hint: "Find practical next steps for a challenge",
    prompt: "Help me work through a challenge and develop a practical plan. Ask for the context you need, then guide me through clear next steps.",
    tone: "plan",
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
  const shouldAutoScrollRef = useRef(true);

  function handleScroll() {
    const element = scrollRef.current;
    if (!element) return;
    const distanceFromBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 120;
  }

  // Follow new messages while the person is already at the bottom, but
  // never pull them away from older messages when they are reading history.
  useEffect(() => {
    const element = scrollRef.current;
    if (element && shouldAutoScrollRef.current) {
      element.scrollTo({ top: element.scrollHeight, behavior: "auto" });
    }
  }, [messages, status, error]);

  const isEmpty = messages.length === 0;

  return (
    <main ref={scrollRef} onScroll={handleScroll} className="zp-chat" style={styles.chatArea} aria-label="Conversation" aria-busy={status === "streaming"} tabIndex={0}>
      {isEmpty && !error && (
        <section className="zp-welcome" style={styles.welcome} aria-labelledby="zp-welcome-title">
          <div className="zp-welcome-mark" aria-hidden="true">
            <Sparkles size={25} strokeWidth={1.7} />
          </div>
          <div className="zp-welcome-eyebrow">ZYNORA PRIME · AI ASSISTANT</div>
          <h1 id="zp-welcome-title" className="zp-welcome-title">
            {profileName ? `Welcome back, ${profileName}.` : "A thoughtful place to begin."}
          </h1>
          <p className="zp-welcome-copy">
            What is on your mind today? Ask a question, explore an idea, or work through something important.
          </p>

          <div className="zp-starter-heading">
            <span>Where would you like to start?</span>
            <span className="zp-starter-caption">Choose a direction or write your own message</span>
          </div>
          <div className="zp-starter-grid" style={styles.suggestionGrid}>
            {STARTER_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.label}
                  className={`zp-starter-card zp-starter-card--${card.tone}`}
                  style={{
                    ...styles.suggestionCard,
                    ...(status !== "idle" ? { opacity: 0.45, cursor: "default" } : {}),
                  }}
                  disabled={status !== "idle" || !onSuggestion}
                  onClick={() => onSuggestion?.(card.prompt)}
                >
                  <span className="zp-starter-icon"><Icon size={19} strokeWidth={1.8} /></span>
                  <span className="zp-starter-card-copy">
                    <span className="zp-starter-card-title">{card.label}</span>
                    <span className="zp-starter-card-hint">{card.hint}</span>
                  </span>
                  <ArrowUpRight className="zp-starter-arrow" size={16} />
                </button>
              );
            })}
          </div>

          <div className="zp-welcome-trust">
            <ShieldCheck size={15} strokeWidth={1.8} />
            <span>Thoughtful answers. Clear limits. Respect for the people we serve.</span>
          </div>
        </section>
      )}

      <div className="zp-sr-only" role="status" aria-live="polite" aria-atomic="true">
        {status === "streaming" ? "Zynora Prime is responding." : ""}
      </div>

      {messages.map((m, i) => {
        if (m.role === "assistant" && m.content === "" && m.streaming) {
          return <TypingIndicator key={i} styles={styles} dataSaver={dataSaver} />;
        }
        if (m.role === "assistant" && m.content === "" && !m.streaming) return null;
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
    </main>
  );
}
