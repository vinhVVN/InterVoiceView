import { c as createRoot, j as jsxRuntimeExports, R as React } from "../chunks/client-Cd8D_Os3.js";
function Popup() {
  const [status, setStatus] = React.useState("idle");
  const handleToggle = async () => {
    if (status === "idle") {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      chrome.runtime.sendMessage({ type: "START_CAPTURE", tabId: tab.id });
      setStatus("capturing");
    } else {
      chrome.runtime.sendMessage({ type: "STOP_CAPTURE" });
      setStatus("idle");
    }
  };
  return /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: {
    width: 200,
    padding: 16,
    fontFamily: "sans-serif",
    background: "#0f172a",
    color: "#f1f5f9",
    borderRadius: 8
  }, children: [
    /* @__PURE__ */ jsxRuntimeExports.jsx("h2", { style: { margin: "0 0 12px", fontSize: 14, color: "#818cf8" }, children: "🎙️ Voice Meet AI" }),
    /* @__PURE__ */ jsxRuntimeExports.jsx(
      "button",
      {
        id: "btn-toggle",
        onClick: handleToggle,
        style: {
          width: "100%",
          padding: "8px 0",
          borderRadius: 6,
          border: "none",
          cursor: "pointer",
          fontWeight: 600,
          background: status === "idle" ? "#6366f1" : "#ef4444",
          color: "#fff",
          fontSize: 13
        },
        children: status === "idle" ? "▶ Start Listening" : "■ Stop"
      }
    ),
    /* @__PURE__ */ jsxRuntimeExports.jsxs("p", { style: { fontSize: 11, color: "#64748b", marginTop: 8, textAlign: "center" }, children: [
      "Status: ",
      /* @__PURE__ */ jsxRuntimeExports.jsx("strong", { style: { color: status === "capturing" ? "#10b981" : "#94a3b8" }, children: status.toUpperCase() })
    ] })
  ] });
}
const root = createRoot(document.getElementById("root"));
root.render(/* @__PURE__ */ jsxRuntimeExports.jsx(Popup, {}));
//# sourceMappingURL=index.js.map
