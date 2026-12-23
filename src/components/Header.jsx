import { Menu, Settings, Sparkles, Wifi, WifiOff } from "lucide-react";

export function Header({ styles, isOnline, onOpenSidebar, onOpenSettings }) {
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
        <span className={`zp-connection ${isOnline ? "is-online" : "is-offline"}`} role="status">
          {isOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
          <span>{isOnline ? "Connected" : "Offline"}</span>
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
