import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";

// ============================================================
// window.storage compatibility layer
// The app uses this small interface for local browser storage.
// It does not replace server-side identity, access control, or
// a future shared workspace service.
// ============================================================
window.storage = {
  async get(key) {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    return { key, value: raw };
  },
  async set(key, value) {
    localStorage.setItem(key, value);
    return { key, value };
  },
  async delete(key) {
    localStorage.removeItem(key);
    return { key, deleted: true };
  },
  async list(prefix) {
    const keys = Object.keys(localStorage).filter((k) => !prefix || k.startsWith(prefix));
    return { keys };
  },
};

// Keep technical exception details out of the visible interface.
// A React boundary handles render failures without exposing stack
// traces, paths, tokens, or other diagnostic information to visitors.
class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    // Diagnostic output stays in the browser console for development.
    console.error("Zynora Prime interface error", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main
          role="alert"
          style={{
            minHeight: "100vh",
            display: "grid",
            placeContent: "center",
            padding: 24,
            background: "#F8FAFC",
            color: "#172033",
            fontFamily: "Inter, sans-serif",
            textAlign: "center",
          }}
        >
          <h1 style={{ fontSize: 20 }}>Zynora Prime couldn't load this screen.</h1>
          <p style={{ maxWidth: 440, lineHeight: 1.6 }}>
            Please refresh the page. If the problem continues, try again later or contact support.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              justifySelf: "center",
              padding: "10px 16px",
              border: 0,
              borderRadius: 8,
              background: "#2563EB",
              color: "#FFFFFF",
              font: "inherit",
              cursor: "pointer",
            }}
          >
            Refresh page
          </button>
        </main>
      );
    }
    return this.props.children;
  }
}

// Global events are diagnostic signals, not a reason to destroy the
// entire interface. React render errors are handled by AppErrorBoundary.
window.addEventListener("error", (event) => {
  console.error("Zynora Prime runtime error", event.error || event.message);
});
window.addEventListener("unhandledrejection", (event) => {
  console.error("Zynora Prime asynchronous error", event.reason);
});

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>
);

// Registering the service worker enables offline app-shell loading.
// The app remains usable when service workers are unavailable.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error) => {
      console.warn("Zynora Prime offline support could not be enabled.", error);
    });
  });
}
