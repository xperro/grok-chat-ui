(() => {
  const params = new URLSearchParams(location.search);
  if (params.get("view") === "editor") {
    document.body.classList.replace("sidebar-mode", "editor-mode");
  }

  const models = [
    { id: "demo-grok", providerId: "xai", name: "Grok (demo)", reasoning: true },
    { id: "demo-openrouter", providerId: "openrouter", name: "OpenRouter (demo)", free: true },
  ];
  const providers = [
    { id: "xai", name: "Grok / xAI", configured: true },
    { id: "openrouter", name: "OpenRouter", configured: true },
  ];
  let providerId = "xai";
  let model = models[0].id;
  let language = Object.hasOwn(WEBVIEW, params.get("lang")) ? params.get("lang") : "en";
  let pendingReply;
  const emit = (type, fields = {}) => window.postMessage({ type, ...fields }, location.origin);

  function showState() {
    const locale = language === "auto" ? "en" : language;
    emit("state", {
      hasAuth: true,
      authLabel: locale === "es" ? "Vista previa local" : "Local UI demo",
      providerId,
      providers,
      models,
      model,
      language,
      locale,
      setupCompleted: true,
      i18n: {
        ...WEBVIEW.en,
        ...WEBVIEW[locale],
        ...PRIORITY_WEBVIEW[locale],
        ...IMAGINE_WEBVIEW.en,
        ...IMAGINE_WEBVIEW[locale],
        ...PRIORITY_IMAGINE[locale],
      },
    });
  }

  function postMessage(message) {
    switch (message.type) {
      case "ready":
      case "refreshProviderModels":
        showState();
        break;
      case "setProvider":
        providerId = message.providerId;
        model = models.find((entry) => entry.providerId === providerId)?.id;
        showState();
        break;
      case "setLanguage":
        language = message.language;
        showState();
        break;
      case "sendMessage":
        pendingReply = setTimeout(() => {
          pendingReply = undefined;
          emit("streamDelta", {
            text: language === "es"
              ? "Esta es una **respuesta ficticia** de la vista previa local."
              : "This is a **sample response** from the local UI preview.",
          });
          emit("streamDone");
        }, 350);
        break;
      case "cancel":
        clearTimeout(pendingReply);
        pendingReply = undefined;
        emit("streamDone", { cancelled: true });
        break;
      case "voiceStart":
        emit("voiceState", {
          status: "error",
          message: "Voice input requires the VS Code extension host.",
        });
        break;
      case "voiceStop":
        emit("voiceState", { status: "idle" });
        break;
      case "manageBotBridge":
        location.assign("bot.html?lang=" + encodeURIComponent(language));
        break;
      case "openEditor":
        params.set("view", params.get("view") === "editor" ? "sidebar" : "editor");
        location.search = params.toString();
        break;
    }
  }

  window.acquireVsCodeApi = () => ({ postMessage });
})();
