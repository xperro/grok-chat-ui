(() => {
  const locale = new URLSearchParams(location.search).get("lang") === "es" ? "es" : "en";
  const previewLabel = locale === "es" ? "Vista previa local" : "Local UI demo";
  document.querySelector("[data-copy=eyebrow]").removeAttribute("data-copy");
  document.querySelector(".eyebrow").textContent = previewLabel;
  const state = {
    workspace: true,
    trusted: true,
    phase: "stopped",
    progress: "",
    url: "",
    oauthClientId: "",
    tasks: [{ id: "npm:test" }, { id: "npm:build" }],
    setup: {
      paths: ["README.md", "example/app.ts"],
      taskIds: ["npm:test"],
      allowEdits: false,
      mode: "cloud",
      publicOrigin: "",
    },
  };

  function postMessage(message) {
    switch (message.type) {
      case "configure": {
        const { allowEdits, taskIds, mode, publicOrigin, start } = message;
        Object.assign(state.setup, { allowEdits, taskIds, mode, publicOrigin });
        if (start) {
          state.phase = "running";
          state.url = "https://demo.example.invalid/mcp";
          state.oauthClientId = "preview-client";
        }
        break;
      }
      case "stop":
        state.phase = "stopped";
        state.url = "";
        state.oauthClientId = "";
        state.tested = false;
        break;
      case "pickFiles":
        if (!state.setup.paths.includes("example/notes.md")) state.setup.paths.push("example/notes.md");
        break;
      case "removeFile":
        state.setup.paths.splice(message.index, 1);
        break;
      case "testConnection":
        state.tested = true;
        break;
      case "ready":
        break;
      default:
        return;
    }

    window.postMessage({ type: "state", locale, state }, location.origin);
  }

  window.acquireVsCodeApi = () => ({ postMessage });
})();
