import { r as reactExports, j as jsxRuntimeExports, c as createRoot } from "../chunks/client-Cd8D_Os3.js";
function SuggestionPanel({ suggestion, isGenerating }) {
  const scrollRef = reactExports.useRef(null);
  reactExports.useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [suggestion]);
  if (!suggestion && !isGenerating) return null;
  return /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: { display: "flex", flexDirection: "column" }, children: [
    /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }, children: [
      /* @__PURE__ */ jsxRuntimeExports.jsx("span", { style: { fontSize: "11px", color: "#818cf8", textTransform: "uppercase", letterSpacing: "0.05em", fontWeight: 700 }, children: "💡 AI Suggestion" }),
      isGenerating && /* @__PURE__ */ jsxRuntimeExports.jsxs("span", { style: { display: "flex", alignItems: "center", gap: "6px", fontSize: "10px", color: "#10b981", fontWeight: 600 }, children: [
        /* @__PURE__ */ jsxRuntimeExports.jsx("span", { className: "pulse-dot", style: {
          width: "6px",
          height: "6px",
          backgroundColor: "#10b981",
          borderRadius: "50%",
          boxShadow: "0 0 4px #10b981"
        } }),
        "Streaming (~250ms)"
      ] })
    ] }),
    /* @__PURE__ */ jsxRuntimeExports.jsx(
      "div",
      {
        ref: scrollRef,
        style: {
          maxHeight: "180px",
          overflowY: "auto",
          backgroundColor: "#0f172a",
          /* slate-900 */
          padding: "12px",
          borderRadius: "8px",
          fontSize: "14px",
          lineHeight: "1.6",
          color: "#f8fafc",
          /* slate-50 */
          whiteSpace: "pre-wrap",
          border: "1px solid #1e293b",
          /* slate-800 */
          boxShadow: "inset 0 2px 4px 0 rgb(0 0 0 / 0.05)"
        },
        children: suggestion || /* @__PURE__ */ jsxRuntimeExports.jsx("span", { style: { color: "#64748b", fontStyle: "italic" }, children: "Thinking..." })
      }
    )
  ] });
}
function FloatingOverlay() {
  const [position, setPosition] = reactExports.useState({ x: 24, y: 24 });
  const [isDragging, setIsDragging] = reactExports.useState(false);
  const dragOffset = reactExports.useRef({ x: 0, y: 0 });
  const [isVisible, setIsVisible] = reactExports.useState(false);
  const [state, setState] = reactExports.useState("IDLE");
  const [transcript, setTranscript] = reactExports.useState("");
  const [suggestion, setSuggestion] = reactExports.useState("");
  const [isGenerating, setIsGenerating] = reactExports.useState(false);
  const [debugMsg, setDebugMsg] = reactExports.useState("");
  reactExports.useEffect(() => {
    const handleMessage = (message) => {
      var _a, _b, _c, _d, _e;
      switch (message.type) {
        case "STATE_CHANGED":
          if ((_a = message.payload) == null ? void 0 : _a.state) setState(message.payload.state);
          break;
        case "TRANSCRIPT_CHUNK":
          if ((_b = message.payload) == null ? void 0 : _b.data) {
            setTranscript(message.payload.data);
            setSuggestion("");
          }
          break;
        case "LLM_TOKEN":
          if ((_c = message.payload) == null ? void 0 : _c.data) {
            setSuggestion((prev) => prev + message.payload.data);
          }
          setIsGenerating(true);
          break;
        case "LLM_DONE":
          setIsGenerating(false);
          break;
        case "SHOW_OVERLAY":
          setIsVisible(true);
          setDebugMsg("");
          break;
        case "HIDE_OVERLAY":
          setIsVisible(false);
          setTranscript("");
          setSuggestion("");
          setDebugMsg("");
          break;
        case "ERROR":
          console.error("[VoiceMeet] UI Error:", (_d = message.payload) == null ? void 0 : _d.error);
          setDebugMsg(((_e = message.payload) == null ? void 0 : _e.error) || "An error occurred.");
          break;
      }
    };
    chrome.runtime.onMessage.addListener(handleMessage);
    chrome.runtime.sendMessage({ type: "PING" }, (response) => {
      if (response == null ? void 0 : response.state) setState(response.state);
    });
    return () => chrome.runtime.onMessage.removeListener(handleMessage);
  }, []);
  const onMouseDown = (e) => {
    if (e.button !== 0) return;
    setIsDragging(true);
    dragOffset.current = {
      x: e.clientX - position.x,
      y: e.clientY - position.y
    };
  };
  reactExports.useEffect(() => {
    const onMouseMove = (e) => {
      if (!isDragging) return;
      const newX = e.clientX - dragOffset.current.x;
      const newY = e.clientY - dragOffset.current.y;
      const maxX = window.innerWidth - 350;
      const maxY = window.innerHeight - 50;
      setPosition({
        x: Math.max(0, Math.min(newX, maxX)),
        y: Math.max(0, Math.min(newY, maxY))
      });
    };
    const onMouseUp = () => setIsDragging(false);
    if (isDragging) {
      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", onMouseUp);
      document.body.style.userSelect = "none";
    } else {
      document.body.style.userSelect = "";
    }
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.body.style.userSelect = "";
    };
  }, [isDragging]);
  if (!isVisible) return null;
  return /* @__PURE__ */ jsxRuntimeExports.jsxs(
    "div",
    {
      style: {
        position: "absolute",
        left: position.x,
        top: position.y,
        width: "360px",
        backgroundColor: "#1e293b",
        /* slate-800 */
        borderRadius: "12px",
        boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(255,255,255,0.1)",
        color: "#f8fafc",
        fontFamily: "Inter, system-ui, -apple-system, sans-serif",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        zIndex: 999999,
        // Smooth scaling when appearing
        animation: "fadeIn 0.2s ease-out"
      },
      children: [
        /* @__PURE__ */ jsxRuntimeExports.jsxs(
          "div",
          {
            onMouseDown,
            style: {
              padding: "10px 16px",
              backgroundColor: "#0f172a",
              /* slate-900 */
              cursor: isDragging ? "grabbing" : "grab",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              borderBottom: "1px solid #334155"
            },
            children: [
              /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: { display: "flex", alignItems: "center", gap: "8px" }, children: [
                /* @__PURE__ */ jsxRuntimeExports.jsx("div", { style: {
                  width: "8px",
                  height: "8px",
                  borderRadius: "50%",
                  backgroundColor: state === "CAPTURING" ? "#10b981" : state === "PROCESSING" ? "#6366f1" : state === "ERROR" ? "#ef4444" : "#f59e0b"
                } }),
                /* @__PURE__ */ jsxRuntimeExports.jsx("span", { style: { fontSize: "13px", fontWeight: 600, color: "#e2e8f0", letterSpacing: "0.02em" }, children: "Voice Meet AI" })
              ] }),
              /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: { display: "flex", alignItems: "center", gap: "12px" }, children: [
                /* @__PURE__ */ jsxRuntimeExports.jsx("span", { style: { fontSize: "10px", color: "#64748b", userSelect: "none" }, children: isDragging ? "Dragging..." : "Drag to move" }),
                /* @__PURE__ */ jsxRuntimeExports.jsx(
                  "button",
                  {
                    onClick: () => chrome.runtime.sendMessage({ type: "CLOSE_SESSION" }),
                    style: {
                      background: "none",
                      border: "none",
                      color: "#94a3b8",
                      cursor: "pointer",
                      fontSize: "16px",
                      lineHeight: 1,
                      padding: "0 4px",
                      display: "flex",
                      alignItems: "center"
                    },
                    title: "Close AI",
                    children: "×"
                  }
                )
              ] })
            ]
          }
        ),
        /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: { padding: "16px" }, children: [
          transcript && /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: { marginBottom: "16px" }, children: [
            /* @__PURE__ */ jsxRuntimeExports.jsx("span", { style: { fontSize: "10px", color: "#94a3b8", textTransform: "uppercase", fontWeight: 600 }, children: "👤 Interviewer said:" }),
            /* @__PURE__ */ jsxRuntimeExports.jsxs("p", { style: {
              fontSize: "13px",
              margin: "6px 0 0",
              color: "#cbd5e1",
              fontStyle: "italic",
              borderLeft: "2px solid #475569",
              paddingLeft: "8px"
            }, children: [
              '"',
              transcript,
              '"'
            ] })
          ] }),
          /* @__PURE__ */ jsxRuntimeExports.jsx(SuggestionPanel, { suggestion, isGenerating }),
          state === "INITIALIZING" && /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: { textAlign: "center", padding: "24px 0", color: "#f59e0b" }, children: [
            /* @__PURE__ */ jsxRuntimeExports.jsx("span", { style: { fontSize: "28px", display: "block", marginBottom: "12px" }, children: "⏳" }),
            /* @__PURE__ */ jsxRuntimeExports.jsx("p", { style: { fontSize: "13px", fontWeight: 500 }, children: "Connecting to Voice Meet AI..." }),
            /* @__PURE__ */ jsxRuntimeExports.jsx("p", { style: { fontSize: "11px", color: "#64748b", marginTop: "6px" }, children: "Establishing audio & WebSocket" })
          ] }),
          state === "CAPTURING" && !transcript && !isGenerating && !suggestion && /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: { textAlign: "center", padding: "24px 0", color: "#cbd5e1" }, children: [
            /* @__PURE__ */ jsxRuntimeExports.jsx("span", { style: { fontSize: "28px", display: "block", marginBottom: "12px" }, children: "🎧" }),
            /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: { display: "flex", alignItems: "center", justifyContent: "center", gap: "8px" }, children: [
              /* @__PURE__ */ jsxRuntimeExports.jsx("span", { className: "pulse-dot", style: {
                width: "8px",
                height: "8px",
                backgroundColor: "#10b981",
                borderRadius: "50%",
                boxShadow: "0 0 6px #10b981"
              } }),
              /* @__PURE__ */ jsxRuntimeExports.jsx("p", { style: { fontSize: "13px", fontWeight: 500 }, children: "Listening to conversation..." })
            ] }),
            /* @__PURE__ */ jsxRuntimeExports.jsx("p", { style: { fontSize: "11px", color: "#64748b", marginTop: "6px" }, children: "Waiting for speech to process" })
          ] }),
          state === "PROCESSING" && !transcript && !suggestion && /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: { textAlign: "center", padding: "24px 0", color: "#818cf8" }, children: [
            /* @__PURE__ */ jsxRuntimeExports.jsx("span", { style: { fontSize: "28px", display: "block", marginBottom: "12px" }, children: "⚙️" }),
            /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: { display: "flex", alignItems: "center", justifyContent: "center", gap: "8px" }, children: [
              /* @__PURE__ */ jsxRuntimeExports.jsx("span", { className: "pulse-dot", style: {
                width: "8px",
                height: "8px",
                backgroundColor: "#6366f1",
                borderRadius: "50%",
                boxShadow: "0 0 6px #6366f1"
              } }),
              /* @__PURE__ */ jsxRuntimeExports.jsx("p", { style: { fontSize: "13px", fontWeight: 500 }, children: "AI is processing the question..." })
            ] })
          ] })
        ] }),
        debugMsg && /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: {
          backgroundColor: "#7f1d1d",
          /* Tailwind red-900 */
          color: "#fca5a5",
          /* Tailwind red-300 */
          fontSize: "11px",
          padding: "8px 12px",
          borderTop: "1px solid #991b1b",
          /* red-800 */
          fontWeight: 500,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center"
        }, children: [
          /* @__PURE__ */ jsxRuntimeExports.jsxs("span", { children: [
            "⚠️ ",
            debugMsg
          ] }),
          /* @__PURE__ */ jsxRuntimeExports.jsx(
            "button",
            {
              onClick: () => setDebugMsg(""),
              style: { background: "none", border: "none", color: "#fca5a5", cursor: "pointer", fontSize: "14px" },
              children: "×"
            }
          )
        ] }),
        /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { style: {
          padding: "10px 16px",
          backgroundColor: "#0f172a",
          borderTop: "1px solid #334155",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center"
        }, children: [
          /* @__PURE__ */ jsxRuntimeExports.jsx("div", { style: { display: "flex", gap: "8px" }, children: /* @__PURE__ */ jsxRuntimeExports.jsx("button", { style: {
            background: "#334155",
            color: "#cbd5e1",
            border: "none",
            borderRadius: "6px",
            padding: "6px 10px",
            fontSize: "11px",
            fontWeight: 600,
            cursor: "pointer"
          }, children: "🎤 Mute Mic" }) }),
          state === "CAPTURING" ? /* @__PURE__ */ jsxRuntimeExports.jsx(
            "button",
            {
              onClick: () => chrome.runtime.sendMessage({ type: "STOP_CAPTURE" }),
              style: {
                background: "#dc2626",
                color: "#f8fafc",
                border: "none",
                borderRadius: "6px",
                padding: "6px 12px",
                fontSize: "11px",
                fontWeight: 600,
                cursor: "pointer",
                boxShadow: "0 2px 4px rgba(220, 38, 38, 0.2)"
              },
              children: "⏹ Stop Recording"
            }
          ) : /* @__PURE__ */ jsxRuntimeExports.jsx(
            "button",
            {
              onClick: () => chrome.runtime.sendMessage({ type: "CLOSE_SESSION" }),
              style: {
                background: "#10b981",
                color: "#f8fafc",
                border: "none",
                borderRadius: "6px",
                padding: "6px 16px",
                fontSize: "11px",
                fontWeight: 600,
                cursor: "pointer",
                boxShadow: "0 2px 4px rgba(16, 185, 129, 0.2)"
              },
              children: "Done"
            }
          )
        ] })
      ]
    }
  );
}
console.log("[VoiceMeetAI] Content script injected and waiting for trigger.");
function injectOverlay() {
  if (document.getElementById("voice-meet-ai-host")) return;
  const hostDiv = document.createElement("div");
  hostDiv.id = "voice-meet-ai-host";
  hostDiv.style.position = "fixed";
  hostDiv.style.top = "0";
  hostDiv.style.left = "0";
  hostDiv.style.width = "100vw";
  hostDiv.style.height = "100vh";
  hostDiv.style.pointerEvents = "none";
  hostDiv.style.zIndex = "2147483647";
  document.body.appendChild(hostDiv);
  const shadowRoot = hostDiv.attachShadow({ mode: "open" });
  const styleLink = document.createElement("link");
  styleLink.rel = "stylesheet";
  styleLink.href = chrome.runtime.getURL("content/overlay.css");
  shadowRoot.appendChild(styleLink);
  const reactRootDiv = document.createElement("div");
  reactRootDiv.id = "react-root";
  reactRootDiv.style.pointerEvents = "auto";
  shadowRoot.appendChild(reactRootDiv);
  const root = createRoot(reactRootDiv);
  root.render(/* @__PURE__ */ jsxRuntimeExports.jsx(FloatingOverlay, {}));
}
injectOverlay();
//# sourceMappingURL=index.js.map
