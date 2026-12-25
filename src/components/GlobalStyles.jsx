export function GlobalStyles({ palette, dataSaver }) {
  return (
    <style>{`
      ${
        dataSaver
          ? "/* Data saver: skipping web font download, using system fonts instead */"
          : "@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@600;700&family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap');"
      }
      * { box-sizing: border-box; }
      html, body, #root { min-height: 100%; }
      body { margin: 0; }
      button, input, textarea, select { font: inherit; }
      button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible {
        outline: 3px solid ${palette.accent};
        outline-offset: 2px;
      }
      ::-webkit-scrollbar { width: 6px; }
      ::-webkit-scrollbar-thumb { background: ${palette.borderMuted}; border-radius: 3px; }

      @keyframes typing-bounce {
        0%, 60%, 100% { transform: translateY(0); opacity: 0.4; }
        30% { transform: translateY(-4px); opacity: 1; }
      }

      @keyframes panel-slide-in {
        from { transform: translateX(100%); }
        to { transform: translateX(0); }
      }

      @keyframes sidebar-slide-in {
        from { transform: translateX(-100%); }
        to { transform: translateX(0); }
      }

      @keyframes cursor-blink {
        0%, 100% { opacity: 1; }
        50% { opacity: 0; }
      }

      .zp-cursor {
        display: inline-block;
        width: 2px;
        height: 14px;
        background: ${palette.accent};
        margin-left: 2px;
        vertical-align: text-bottom;
        animation: cursor-blink 0.8s step-start infinite;
      }

      @media (max-width: 760px) {
        .zp-chat { padding-left: 18px !important; padding-right: 18px !important; }
        .zp-input-bar-wrap { padding-left: 18px !important; padding-right: 18px !important; }
        .zp-msg-wrap { max-width: 92% !important; }
      }

      @media (max-width: 600px) {
        .zp-chat { padding-bottom: max(16px, env(safe-area-inset-bottom)) !important; }
        .zp-input-bar-wrap { padding-bottom: max(16px, env(safe-area-inset-bottom)) !important; }
      }

      @media (max-width: 480px) {
        .zp-header, .zp-chat, .zp-input-bar-wrap { padding-left: 14px !important; padding-right: 14px !important; }
        .zp-chat { padding-top: 18px !important; }
        .zp-msg-wrap { max-width: 96% !important; }
      }

      @media (max-width: 360px) {
        .zp-chat, .zp-input-bar-wrap { padding-left: 10px !important; padding-right: 10px !important; }
      }

      @media (hover: none) {
        .zp-chat .zp-msg-actions {
          opacity: 1 !important;
        }
        .zp-conv-actions {
          opacity: 1 !important;
        }
      }

      /* Keyboard users: tabbing into a message's action buttons should
         reveal them the same way mouse hover does. */
      .zp-msg-wrap:focus-within .zp-msg-actions {
        opacity: 1 !important;
      }

      .zp-conv-item:hover .zp-conv-actions,
      .zp-conv-item:focus-within .zp-conv-actions {
        opacity: 1 !important;
      }

      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after {
          scroll-behavior: auto !important;
          animation-duration: 0.01ms !important;
          animation-iteration-count: 1 !important;
          transition-duration: 0.01ms !important;
        }
      }

      button:disabled { cursor: not-allowed !important; }
      /* Refreshed, calm and accessible Zynora Prime chat experience. */
      .zp-header { min-height: 70px; background: ${palette.surface}; }
      .zp-header-brand, .zp-header-actions { display: flex; align-items: center; gap: 12px; }
      .zp-brand-mark { width: 38px; height: 38px; border-radius: 13px; display: grid; place-items: center; color: ${palette.accent}; background: ${palette.bg}; border: 1px solid ${palette.border}; }
      .zp-brand-name { font-family: 'Space Grotesk', sans-serif; font-size: 17px; font-weight: 700; letter-spacing: -0.035em; }
      .zp-brand-name span { color: ${palette.accent}; }
      .zp-brand-caption { margin-top: 2px; color: ${palette.textMuted}; font-size: 11px; letter-spacing: 0.015em; }
      .zp-header-icon { transition: background 0.16s ease, border-color 0.16s ease; }
      .zp-header-icon:hover { background: ${palette.bg}; border-color: ${palette.accent} !important; }
      .zp-connection { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: ${palette.textMuted}; padding: 7px 10px; border: 1px solid ${palette.border}; border-radius: 999px; background: ${palette.bg}; }
      .zp-connection.is-online svg { color: #16845B; }
      .zp-connection.is-offline svg { color: ${palette.errorText}; }
      .zp-connection.is-busy svg { color: ${palette.accent}; }
      .zp-status-spin { animation: zp-status-rotate 1.1s linear infinite; }
      @keyframes zp-status-rotate { to { transform: rotate(360deg); } }
      .zp-welcome { max-width: 760px; margin: auto !important; }
      .zp-welcome-mark { display: grid; place-items: center; width: 58px; height: 58px; border-radius: 20px; color: ${palette.accent}; background: ${palette.surface}; border: 1px solid ${palette.border}; box-shadow: 0 8px 26px rgba(20, 35, 65, 0.055); margin-bottom: 22px; }
      .zp-welcome-eyebrow { color: ${palette.accent}; font-size: 10px; font-weight: 700; letter-spacing: 0.16em; }
      .zp-welcome-title { margin: 13px 0 0; color: ${palette.text}; font-family: 'Space Grotesk', sans-serif; font-size: clamp(28px, 4vw, 39px); line-height: 1.16; letter-spacing: -0.045em; font-weight: 600; }
      .zp-welcome-copy { max-width: 530px; margin: 12px 0 0; color: ${palette.textMuted}; font-size: 14px; line-height: 1.75; }
      .zp-starter-heading { width: 100%; display: flex; flex-direction: column; gap: 5px; margin-top: 34px; text-align: left; color: ${palette.text}; font-size: 13px; font-weight: 650; }
      .zp-starter-caption { color: ${palette.textMuted}; font-size: 11.5px; font-weight: 400; }
      .zp-starter-grid { margin-top: 14px !important; grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
      .zp-starter-card { position: relative; min-height: 94px; display: flex; align-items: flex-start; gap: 12px; text-align: left; transition: border-color 0.16s ease, transform 0.16s ease, box-shadow 0.16s ease; }
      .zp-starter-card:hover:not(:disabled) { border-color: ${palette.accent} !important; transform: translateY(-2px); box-shadow: 0 8px 22px rgba(20, 35, 65, 0.07); }
      .zp-starter-icon { display: grid; place-items: center; width: 36px; height: 36px; flex: 0 0 36px; border-radius: 11px; color: ${palette.accent}; background: ${palette.bg}; }
      .zp-starter-card-copy { display: flex; flex-direction: column; gap: 5px; min-width: 0; padding-right: 10px; }
      .zp-starter-card-title { color: ${palette.text}; font-size: 12.5px; font-weight: 650; line-height: 1.35; }
      .zp-starter-card-hint { color: ${palette.textMuted}; font-size: 11px; line-height: 1.5; }
      .zp-starter-arrow { position: absolute; top: 15px; right: 13px; color: ${palette.textMuted}; opacity: 0.65; }
      .zp-welcome-trust { display: flex; align-items: center; justify-content: center; gap: 7px; margin-top: 24px; color: ${palette.textMuted}; font-size: 11px; line-height: 1.5; }
      .zp-welcome-trust svg { color: #16845B; flex: 0 0 auto; }
      .zp-input-bar-wrap { max-width: 820px !important; }
      .zp-composer { border-radius: 20px !important; box-shadow: 0 7px 28px rgba(20, 35, 65, 0.055); transition: border-color 0.16s ease, box-shadow 0.16s ease; }
      .zp-composer:focus-within { border-color: ${palette.accent} !important; box-shadow: 0 0 0 3px ${palette.accent}18, 0 8px 26px rgba(20, 35, 65, 0.06); }
      .zp-composer textarea { min-height: 34px; }
      .zp-composer button { transition: background 0.16s ease, transform 0.16s ease; }
      .zp-composer button:hover:not(:disabled) { background: ${palette.bg}; }
      .zp-composer button[aria-label="Send"]:hover:not(:disabled) { transform: translateY(-1px); }
      .zp-composer-hint { padding: 8px 8px 0; color: ${palette.textMuted}; font-size: 10.5px; text-align: center; }
      .zp-msg-wrap { max-width: 84%; }
      .zp-msg-wrap > div[dir="auto"] { border-radius: 16px; }
      @media (max-width: 600px) {
        .zp-header { min-height: 62px; }
        .zp-header-brand, .zp-header-actions { gap: 8px; }
        .zp-brand-mark { width: 34px; height: 34px; border-radius: 11px; }
        .zp-brand-name { font-size: 15px; }
        .zp-brand-caption { font-size: 10px; }
        .zp-connection { padding: 6px 8px; font-size: 10.5px; }
        .zp-welcome { padding: 20px 2px !important; }
        .zp-welcome-mark { width: 52px; height: 52px; margin-bottom: 18px; }
        .zp-welcome-title { font-size: clamp(27px, 8vw, 34px); }
        .zp-welcome-copy { font-size: 13px; }
        .zp-starter-heading { margin-top: 27px; }
        .zp-starter-grid { grid-template-columns: 1fr !important; gap: 9px !important; }
        .zp-starter-card { min-height: 78px; padding: 13px !important; }
        .zp-welcome-trust { align-items: flex-start; max-width: 300px; text-align: left; }
        .zp-msg-wrap { max-width: 94% !important; }
        .zp-composer-hint { font-size: 10px; }
      }
      @media (max-width: 360px) { .zp-connection span { display: none; } .zp-header-brand, .zp-header-actions { gap: 6px; } }
      @media (prefers-reduced-motion: reduce) { .zp-starter-card, .zp-header-icon, .zp-composer, .zp-composer button { transition: none !important; } }
    `}</style>
  );
}
