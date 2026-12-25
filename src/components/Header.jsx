import { Menu, Settings, Sparkles, Wifi, WifiOff, LoaderCircle } from "lucide-react";

export function Header({ styles, isOnline, status, onOpenSidebar, onOpenSettings }) {
  return (
    <header className="zp-header" style={styles.header}>
      <div className="zp-header-brand">
        <button
          className="zp-header-icon"
          style={styles.iconButton}
          aria-label="Open conversation history"
          onClick={onOpenSidebar}
        >
          <Menu size={19} strokeWidth={1.8} color={styles.palette.textMuted} />
        </button>
        <div className="zp-brand-mark" aria-hidden="true">
          <Sparkles size={19} strokeWidth={1.8} />
        </div>
        <div className="zp-brand-copy">
          <div className="zp-brand-name">
            Zynora <span>Prime</span>
          </div>
          <div className="zp-brand-caption">Intelligence with purpose</div>
        </div>
      </div>

      <div className="zp-header-actions">
        <span
          className={`zp-connection ${status === "streaming" ? "is-busy" : isOnline ? "is-online" : "is-offline"}`}
          role="status"
          title={status === "streaming" ? "Zynora Prime is processing your message." : "This indicator shows your device internet connection, not AI service availability."}
          aria-live="polite"
        >
          {status === "streaming" ? <LoaderCircle className="zp-status-spin" size={13} /> : isOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
          <span>{status === "streaming" ? "Responding" : isOnline ? "Online" : "Offline"}</span>
        </span>
        <button
          className="zp-header-icon"
          style={styles.iconButton}
          aria-label="Open settings"
          onClick={onOpenSettings}
        >
          <Settings size={18} strokeWidth={1.8} color={styles.palette.textMuted} />
        </button>
      </div>
    </header>
  );
}
