import { AlertTriangle } from "lucide-react";

export function ErrorBanner({ styles, error, onDismiss }) {
  return (
    <div role="alert" aria-live="assertive" style={styles.errorBanner}>
      <AlertTriangle
        size={15}
        color={styles.palette.errorText}
        style={{ flexShrink: 0, marginTop: 1 }}
        aria-hidden="true"
      />
      <div style={{ flex: 1, fontSize: 13.5, lineHeight: 1.4 }}>
        {error.message}
      </div>
      <button type="button" onClick={error.retry} style={styles.retryButton}>
        Retry
      </button>
      <button
        type="button"
        onClick={onDismiss}
        style={styles.dismissButton}
        aria-label="Dismiss error"
      >
        ×
      </button>
    </div>
  );
}
