/* global acquireVsCodeApi */
(function () {
  const vscode = acquireVsCodeApi();
  /** Shared postMessage for sibling scripts (e.g. voiceInput.js). */
  window.__xgrokPost = (msg) => {
    try {
      vscode.postMessage(msg);
    } catch (_) {
      /* ignore */
    }
  };
  const $ = (id) => document.getElementById(id);

  // Appearance: neon (default), light ("blanco"), terminal, grok, orange,
  // grey — applied ASAP to avoid a flash of the default theme, persisted
  // locally per machine.
  const THEME_KEY = "xgrok.theme";
  const THEMES = ["neon", "light", "terminal", "grok", "orange", "grey"];
  function applyTheme(theme) {
    if (THEMES.includes(theme) && theme !== "neon") {
      document.documentElement.setAttribute("data-theme", theme);
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
  }
  let currentTheme = "neon";
  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    if (savedTheme && THEMES.includes(savedTheme)) currentTheme = savedTheme;
  } catch (_) {
    /* ignore */
  }
  applyTheme(currentTheme);

  const screenConnect = $("screen-connect");
  const screenChat = $("screen-chat");
  const screenSetup = $("screen-setup");
  const settings = $("settings");
  const messagesEl = $("messages");
  const emptyState = $("emptyState");
  const input = $("input");
  const modelSelect = $("model");
  const providerSelect = $("provider");
  const connectStatus = $("connectStatus");
  const settingsStatus = $("settingsStatus");
  const sendBtn = $("send");
  const cancelBtn = $("cancel");
  const btnOAuth = $("btnOAuth");
  const usagePanel = $("usagePanel");
  const experienceMode = $("experienceMode");
  const imagineKind = $("imagineKind");
  const imagineModel = $("imagineModel");
  const imagineResolution = $("imagineResolution");
  const imagineAspect = $("imagineAspect");
  const imagineCount = $("imagineCount");
  const imagineDuration = $("imagineDuration");

  let streaming = false;
  let hasAuth = false;
  let assistantEl = null;
  /** Single live status line while tools/work are in progress (not stacked). */
  let statusEl = null;
  let i18n = {};
  /** @type {{ path: string, kind: 'file'|'folder'|'image', mimeType?:string, dataBase64?:string, previewUrl?:string }[]} */
  let attachments = [];
  /** @type {string|undefined} */
  let activeThreadId = undefined;
  /** @type {Array<{id:string,title:string,model:string,updatedAt:number,messageCount:number,active:boolean}>} */
  let threadList = [];
  let setupCompleted = false;
  /** @type {Array<{id:string,name:string,language:string,stack:string,description:string}>} */
  let templates = [];
  let setupBusy = false;
  /** Active Q&A group (question + answer + work UI). */
  let currentTurnEl = null;
  let turnSeq = 0;
  /** Friendly files card for the active turn. */
  let filesCardEl = null;
  /** Grouped tool-commands card for the active turn. */
  let toolCommandsEl = null;
  /** @type {Array<{callId:string,tool:string,label:string,status:string,input?:string,output?:string,diff?:any}>} */
  let toolCommandEntries = [];
  /** Safety unlock if host never answers cancel. */
  let cancelWatchTimer = null;
  /** @type {Record<string, unknown>|null} */
  let projectContext = null;
  let currentReasoningEffort = "smart";
  const modelCapabilities = new Map();
  let availableModels = [];
  // Keep each provider's last complete catalog.  Provider changes are
  // asynchronous, but a catalog that was already displayed is still valid
  // while the host confirms the new selection.  This prevents the selector
  // from getting stranded on its temporary "Loading models" option when
  // messages arrive out of order.
  const providerModelCache = new Map();
  let currentProviderId = "xai";
  let providerModelsReady = false;
  let providerModelsLoading = false;
  let providerModelsLoadTimer = null;
  /** Provider/model used by the reply currently being rendered. */
  let activeResponseMeta = { providerId: "xai", model: "" };
  const providerConfigured = new Map([["xai", false], ["openrouter", false]]);
  /** Accumulated reply text; rendered in small batches while streaming. */
  let pendingReply = "";
  let liveReplyTimer = null;
  let replyStatusTimer = null;
  let replyStatusTick = 0;
  /**
   * Prompt queue (like CLI): enqueue while a turn is running.
   * @type {Array<{id:string,text:string,display:string,attachments:Array<{path:string,kind:string}>,model:string,effort:string}>}
   */
  let promptQueue = [];
  let queueSeq = 0;
  /** Plan Mode: session-only toggle restricting the agent to read-only tools. */
  let planModeActive = false;
  /** Conversation-only mode: session-only conversation without project/editor context. */
  let cleanChatModeActive = false;
  let currentExperience = "chat";
  let imagineState = { available: false, credentialSource: "none", imageModels: [], videoModels: [], assets: [] };
  let imagineAssets = [];
  let imagineWorkingEl = null;

  function tr(key, fallback) {
    return (i18n && i18n[key]) || fallback || key;
  }

  function setQuickOptionsExpanded(select, expanded) {
    if (!select) return;
    if (select.id === "provider") {
      const xai = select.querySelector('option[value="xai"]');
      const router = select.querySelector('option[value="openrouter"]');
      if (xai) xai.textContent = expanded ? "Grok / xAI ★" : "xAI ★";
      if (router) router.textContent = expanded ? "OpenRouter" : "Router";
      return;
    }
    if (select.id === "permQuick") {
      const labels = expanded
        ? {
            ask: tr("permissionModeAsk", "Ask Before Changes"),
            acceptEdits: tr("permissionModeAcceptEdits", "Accept Edits"),
            full: tr("permissionModeFull", "Full Workspace Access"),
          }
        : {
            ask: tr("permQuickAsk", "Ask"),
            acceptEdits: tr("permQuickAcceptEdits", "Edits"),
            full: tr("permQuickFull", "Full"),
          };
      Object.entries(labels).forEach(([value, label]) => {
        const option = select.querySelector(`option[value="${value}"]`);
        if (option) option.textContent = label;
      });
    }
  }

  function wireExpandableQuickSelect(select) {
    if (!select) return;
    select.addEventListener("pointerdown", () => setQuickOptionsExpanded(select, true));
    select.addEventListener("focus", () => setQuickOptionsExpanded(select, true));
    select.addEventListener("blur", () => setQuickOptionsExpanded(select, false));
    select.addEventListener("change", () => setTimeout(() => setQuickOptionsExpanded(select, false), 0));
  }

  function updateAuthUi(state) {
    const mode = state.mode || "none";
    const oauthAvailable = !!state.oauthAvailable;
    const apiKeySaved = !!state.apiKeySaved;
    const validation = state.apiKeyValidation || "unknown";
    const method = $("authMethodSelect");
    if (method) {
      method.value = mode === "apikey" ? "apikey" : "oauth";
      method.querySelector('option[value="oauth"]').disabled = !oauthAvailable;
      method.querySelector('option[value="apikey"]').disabled = !apiKeySaved;
      method.disabled = !oauthAvailable && !apiKeySaved;
    }
    $("settingsAuthLabel").textContent =
      tr("activeAuthPrefix", "Active method:") + " " +
      (state.authLabel || tr("notConnected", "Not connected"));
    $("oauthCredentialState").textContent = oauthAvailable
      ? tr("credentialConnected", "Connected")
      : tr("credentialNotConnected", "Not connected");
    $("apiKeyCredentialState").textContent = !apiKeySaved
      ? tr("apiKeyNotSaved", "Not saved")
      : validation === "valid"
        ? tr("apiKeyValidated", "Saved · validated and working")
        : validation === "invalid"
          ? tr("apiKeyInvalid", "Saved · validation failed")
          : tr("apiKeyUnvalidated", "Saved · not validated");
    $("btnTestKey").disabled = !apiKeySaved;

    const priority = $("authPriorityHint");
    if (oauthAvailable && apiKeySaved && mode === "oauth") {
      priority.textContent = tr(
        "apiKeySavedOAuthActive",
        "API key saved, but SuperGrok OAuth is currently active."
      );
    } else if (oauthAvailable && apiKeySaved && mode === "apikey") {
      priority.textContent = tr(
        "oauthSavedApiKeyActive",
        "SuperGrok remains connected, but the API key is currently active."
      );
    } else {
      priority.textContent = "";
    }
  }

  /** Escape text before any intentional HTML (e.g. <br/> for newlines). */
  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function applyI18n(dict) {
    if (!dict) return;
    i18n = dict;
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (!key || dict[key] == null) return;
      const val = dict[key];
      if (el.getAttribute("data-i18n-html") === "1") {
        // Escape first so i18n strings cannot inject HTML/scripts; only <br/> is intentional.
        el.innerHTML = escapeHtml(String(val)).replace(/\n/g, "<br/>");
      } else {
        el.textContent = val;
      }
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const key = el.getAttribute("data-i18n-placeholder");
      if (key && dict[key] != null) el.setAttribute("placeholder", dict[key]);
    });
    document.querySelectorAll("[data-i18n-title]").forEach((el) => {
      const key = el.getAttribute("data-i18n-title");
      if (key && dict[key] != null) el.setAttribute("title", dict[key]);
    });
    document.querySelectorAll("[data-i18n-aria-label]").forEach((el) => {
      const key = el.getAttribute("data-i18n-aria-label");
      if (key && dict[key] != null) el.setAttribute("aria-label", dict[key]);
    });
    document.querySelectorAll("[data-i18n-label]").forEach((el) => {
      const key = el.getAttribute("data-i18n-label");
      if (key && dict[key] != null) el.setAttribute("data-label", dict[key]);
    });
    document.querySelectorAll("[data-i18n-prompt]").forEach((el) => {
      const key = el.getAttribute("data-i18n-prompt");
      if (key && dict[key] != null) el.setAttribute("data-prompt", dict[key]);
    });
    const ctxList = $("ctxList");
    if (ctxList && dict.ctxEmpty) {
      ctxList.setAttribute("data-empty", dict.ctxEmpty);
    }
    // rebind prompt chips
    document.querySelectorAll(".chip[data-prompt]").forEach((chip) => {
      chip.onclick = () => sendMessage(chip.getAttribute("data-prompt"));
    });
    renderAttachments();
    syncProviderCopy();
  }

  /** Keep assistant-facing copy aligned with the selected provider identity. */
  function syncProviderCopy() {
    const openRouter = currentProviderId === "openrouter";
    const emptyTitle = document.querySelector("#readyEmptyState [data-i18n='emptyTitle']");
    const authTitle = document.querySelector("#authRequiredState [data-i18n='authRequiredTitle']");
    const authBody = document.querySelector("#authRequiredState [data-i18n='authRequiredBody']");
    const authAction = $("btnOpenConnection");

    if (emptyTitle) {
      emptyTitle.textContent = openRouter
        ? tr("openRouterEmptyTitle", "Ask the selected model")
        : tr("emptyTitle", "Ask Grok");
    }
    if (authTitle) {
      authTitle.textContent = openRouter
        ? tr("openRouterAuthRequiredTitle", "Connect OpenRouter to continue")
        : tr("authRequiredTitle", "Welcome to your Grok coding workspace");
    }
    if (authBody) {
      authBody.textContent = openRouter
        ? tr("openRouterAuthRequiredBody", "Connect OpenRouter, choose a model, and start chatting.")
        : tr("authRequiredBody", "Connect with Grok OAuth or an xAI API key, then choose a model and start chatting.");
    }
    if (authAction) {
      authAction.textContent = openRouter
        ? tr("openRouterConnectAction", "Connect OpenRouter")
        : tr("connectToXai", "Connect to xAI");
      authAction.title = authAction.textContent;
    }
    if (currentExperience === "chat" && input) {
      input.placeholder = openRouter
        ? tr("openRouterPlaceholder", "Ask the selected model…")
        : tr("placeholder", "Ask Grok…");
    }
    if (projectContext) setProjectContextUi(projectContext);
  }

  function renderAttachments() {
    const list = $("ctxList");
    if (!list) return;
    list.innerHTML = "";
    if (!attachments.length) {
      return;
    }
    attachments.forEach((att, idx) => {
      const item = document.createElement("div");
      item.className = "ctx-item";
      const kind = document.createElement("span");
      kind.className = "kind";
      kind.textContent =
        att.kind === "folder"
          ? tr("kindFolder", "folder")
          : att.kind === "image"
            ? tr("kindImage", "image")
            : att.kind === "document"
              ? tr("kindDocument", "PDF")
              : tr("kindFile", "file");
      if (att.kind === "document") item.classList.add("ctx-item-document");
      const pathEl = document.createElement("span");
      pathEl.className = "path";
      pathEl.textContent = att.path;
      pathEl.title = att.path;
      if (att.kind === "image" && att.previewUrl) {
        const preview = document.createElement("img");
        preview.className = "ctx-image-preview";
        preview.src = att.previewUrl;
        preview.alt = "";
        item.appendChild(preview);
      }
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "rm";
      rm.setAttribute("aria-label", "Remove");
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        attachments.splice(idx, 1);
        renderAttachments();
        syncImagineControls();
      });
      item.appendChild(kind);
      item.appendChild(pathEl);
      item.appendChild(rm);
      list.appendChild(item);
    });
  }

  async function addImageFiles(files) {
    const allowed = currentExperience === "imagine"
      ? new Set(["image/png", "image/jpeg", "image/webp"])
      : new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
    const max = currentExperience === "imagine" ? 7 : 4;
    for (const file of Array.from(files || []).slice(0, Math.max(0, max - attachments.length))) {
      if (!allowed.has(file.type) || file.size > 8 * 1024 * 1024) continue;
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result || "")); reader.onerror = reject; reader.readAsDataURL(file);
      });
      const comma = dataUrl.indexOf(",");
      if (comma < 0) continue;
      attachments.push({ path: file.name || "pasted-image", kind: "image", mimeType: file.type, dataBase64: dataUrl.slice(comma + 1), previewUrl: dataUrl });
    }
    renderAttachments();
    syncImagineControls();
  }

  function addAttachments(items) {
    if (!items || !items.length) return;
    for (const it of items) {
      const path = String(it.path || "").replace(/\\/g, "/");
      const kind = it.kind === "folder" ? "folder" : it.kind === "document" ? "document" : it.kind === "image" ? "image" : "file";
      if (!path) continue;
      const exists = attachments.some(
        (a) => a.path === path && a.kind === kind
      );
      if (!exists) attachments.push({
        path,
        kind,
        mimeType: it.mimeType,
        dataBase64: it.dataBase64,
        previewUrl: it.previewUrl || (it.dataBase64 && it.mimeType ? `data:${it.mimeType};base64,${it.dataBase64}` : undefined),
      });
    }
    renderAttachments();
    syncImagineControls();
  }

  const IMAGE_RATIOS = ["auto", "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "2:1", "1:2", "19.5:9", "9:19.5", "20:9", "9:20"];
  const VIDEO_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3"];

  function fillSelect(select, values, preferred) {
    if (!select) return;
    const previous = preferred || select.value;
    select.innerHTML = "";
    values.forEach((value) => {
      const option = document.createElement("option");
      if (typeof value === "string") {
        option.value = value; option.textContent = value;
      } else {
        option.value = value.value; option.textContent = value.label || value.value;
        option.disabled = !!value.disabled;
      }
      select.appendChild(option);
    });
    const matching = Array.from(select.options).find((option) => option.value === previous && !option.disabled);
    if (matching) select.value = previous;
    else {
      const first = Array.from(select.options).find((option) => !option.disabled);
      if (first) select.value = first.value;
    }
  }

  function selectedImagineModel() {
    const models = imagineKind?.value === "video" ? imagineState.videoModels : imagineState.imageModels;
    return (models || []).find((model) => model.id === imagineModel?.value);
  }

  function syncImagineControls() {
    if (!experienceMode) return;
    const option = experienceMode.querySelector('option[value="imagine"]');
    if (option) {
      option.disabled = !imagineState.available;
      option.textContent = imagineState.available
        ? tr("imagineMode", "Imagine")
        : tr("imagineApiKeyRequired", "Imagine · connect SuperGrok");
      option.title = imagineState.available
        ? tr("imagineMode", "Imagine")
        : tr("imagineApiKeyTooltip", "Connect SuperGrok to enable the experimental Imagine test.");
      experienceMode.title = imagineState.available
        ? "Chat or Grok Imagine"
        : tr("imagineApiKeyTooltip", "Connect SuperGrok to enable the experimental Imagine test.");
    }
    if (!imagineState.available && currentExperience === "imagine") switchExperience("chat");

    const kind = imagineKind?.value === "video" ? "video" : "image";
    const models = kind === "video" ? imagineState.videoModels : imagineState.imageModels;
    fillSelect(imagineModel, (models || []).map((model) => ({
      value: model.id,
      label: model.name || model.id,
      disabled: !model.textInput && !attachments.some((item) => item.kind === "image"),
    })), imagineModel?.value);
    const model = selectedImagineModel();
    fillSelect(imagineResolution, (model?.resolutions || (kind === "video" ? ["480p", "720p"] : ["1k", "2k"])), imagineResolution?.value);
    fillSelect(imagineAspect, kind === "video" ? VIDEO_RATIOS : IMAGE_RATIOS, imagineAspect?.value || (kind === "video" ? "16:9" : "auto"));
    document.querySelectorAll(".image-option").forEach((el) => el.classList.toggle("hidden", kind !== "image"));
    document.querySelectorAll(".video-option").forEach((el) => el.classList.toggle("hidden", kind !== "video"));
    const hint = $("imagineHint");
    if (hint) {
      const source = imagineState.experimental
        ? tr("imagineOAuthExperimental", "Experimental SuperGrok OAuth")
        : tr("imagineApiKey", "xAI API key");
      const resolution = imagineResolution?.value || "";
      const unit = Number(model?.outputUsd?.[resolution]);
      const units = kind === "video" ? Number(imagineDuration?.value || 5) : Number(imagineCount?.value || 1);
      const estimate = Number.isFinite(unit) && unit > 0 ? ` · estimated output $${(unit * units).toFixed(2)}` : "";
      hint.textContent = `${source}${model ? ` · ${model.detail || model.id}` : ""}${estimate}`;
      hint.classList.toggle("hidden", currentExperience !== "imagine");
    }
  }

  function switchExperience(next) {
    const target = next === "imagine" && imagineState.available ? "imagine" : "chat";
    currentExperience = target;
    if (experienceMode) experienceMode.value = target;
    const composer = document.querySelector(".composer");
    composer?.classList.toggle("imagine-active", target === "imagine");
    $("imagineControls")?.classList.toggle("hidden", target !== "imagine");
    $("imagineHint")?.classList.toggle("hidden", target !== "imagine");
    input.placeholder = target === "imagine"
      ? tr("imaginePrompt", "Describe the image or video to create. Add reference images if needed…")
      : currentProviderId === "openrouter"
        ? tr("openRouterPlaceholder", "Ask the selected model…")
        : tr("placeholder", "Ask Grok…");
    attachments = target === "imagine"
      ? attachments.filter((item) => item.kind === "image").slice(0, 7)
      : attachments;
    renderAttachments();
    syncImagineControls();
    updateSendButton();
    if (target === "imagine") renderImagineHistory();
    else if (activeThreadId) vscode.postMessage({ type: "openThread", threadId: activeThreadId });
    else clearMessages();
  }

  function renderImagineHistory() {
    clearMessages();
    ensureMessagesList();
    const gallery = document.createElement("div");
    gallery.className = "imagine-gallery";
    if (!imagineAssets.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = tr("imagineEmpty", "Grok Imagine · Generate an image or video from the composer below.");
      gallery.appendChild(empty);
    } else {
      imagineAssets.forEach((asset) => gallery.appendChild(createImagineCard(asset)));
    }
    messagesEl.appendChild(gallery);
  }

  function createImagineCard(asset) {
    const card = document.createElement("article");
    card.className = "imagine-card";
    const media = document.createElement(asset.kind === "video" ? "video" : "img");
    media.src = asset.uri || "";
    if (asset.kind === "video") { media.controls = true; media.preload = "metadata"; }
    else media.alt = asset.prompt || "Grok Imagine result";
    card.appendChild(media);
    const meta = document.createElement("div");
    meta.className = "imagine-card-meta";
    const title = document.createElement("strong");
    title.textContent = asset.kind === "video"
      ? `Imagine ${tr("imagineVideo", "Video")}`
      : `Imagine ${tr("imagineImage", "Image")}`;
    const prompt = document.createElement("p"); prompt.textContent = asset.prompt || "";
    const detail = document.createElement("p");
    const cost = Number(asset.costUsd);
    detail.textContent = [asset.model, asset.resolution, asset.aspectRatio, Number.isFinite(cost) && cost > 0 ? `$${cost.toFixed(4)}` : ""].filter(Boolean).join(" · ");
    meta.append(title, prompt, detail);
    card.appendChild(meta);
    const actions = document.createElement("div"); actions.className = "imagine-card-actions";
    [
      [tr("imagineOpen", "Open"), "openImagineAsset"],
      [tr("imagineSave", "Save as…"), "saveImagineAsset"],
      [tr("imagineDelete", "Delete"), "deleteImagineAsset"],
    ].forEach(([label, type]) => {
      const button = document.createElement("button"); button.type = "button"; button.textContent = label;
      button.addEventListener("click", () => vscode.postMessage({ type, assetId: asset.id }));
      actions.appendChild(button);
    });
    card.appendChild(actions);
    return card;
  }

  function hideAllScreens() {
    screenConnect.classList.add("hidden");
    if (screenSetup) screenSetup.classList.add("hidden");
    screenChat.classList.add("hidden");
  }

  function showConnect() {
    showChat();
    screenConnect.classList.remove("hidden");
    settings.classList.add("hidden");
  }

  function closeConnect() {
    screenConnect.classList.add("hidden");
  }

  function setAuthGate(connected) {
    hasAuth = !!connected;
    $("authRequiredState").classList.toggle("hidden", hasAuth);
    $("readyEmptyState").classList.toggle("hidden", !hasAuth);
    const composer = document.querySelector(".composer");
    if (composer) composer.classList.toggle("auth-locked", !hasAuth);
    input.disabled = !hasAuth;
    sendBtn.disabled = !hasAuth || !providerModelsReady;
    const mic = $("btnMic");
    if (mic) mic.disabled = !hasAuth;
    $("connHint").textContent = hasAuth
      ? tr("connected", "Connected")
      : tr("notConnected", "Not connected");
  }

  function syncSelectedProviderAuth() {
    // A provider without credentials must never be selectable. Keep the
    // options disabled even after state hydration/reload, when the catalogs
    // for both providers are present in the same message.
    if (providerSelect) {
      Array.from(providerSelect.options).forEach((option) => {
        if (option.value === "xai" || option.value === "openrouter") {
          option.disabled = providerConfigured.get(option.value) !== true;
        }
      });
    }
    setAuthGate(providerConfigured.get(currentProviderId) === true);
  }

  function showSetup() {
    hideAllScreens();
    if (screenSetup) screenSetup.classList.remove("hidden");
    settings.classList.add("hidden");
    showSetupMain();
  }

  function showChat() {
    hideAllScreens();
    screenChat.classList.remove("hidden");
  }

  /** After auth: setup first (once), then chat. */
  function showAuthedHome() {
    closeConnect();
    if (!setupCompleted) {
      showSetup();
    } else {
      showChat();
    }
  }

  function showSetupMain() {
    const cards = document.querySelector(".setup-cards");
    const tpls = $("setupTemplates");
    if (cards) cards.classList.remove("hidden");
    if (tpls) tpls.classList.add("hidden");
    setSetupBusy(false);
  }

  function showTemplatePicker() {
    const cards = document.querySelector(".setup-cards");
    const tpls = $("setupTemplates");
    if (cards) cards.classList.add("hidden");
    if (tpls) tpls.classList.remove("hidden");
    renderTemplates();
  }

  function setSetupBusy(on) {
    setupBusy = !!on;
    ["optNewProject", "optIntegrate", "optSkip"].forEach((id) => {
      const el = $(id);
      if (el) el.disabled = on;
    });
    document.querySelectorAll(".template-item").forEach((el) => {
      el.disabled = on;
    });
  }

  function setSetupStatus(text, kind) {
    const el = $("setupStatus");
    if (!el) return;
    el.className = "status setup-status" + (kind === "err" ? " err" : kind === "ok" ? " ok" : "");
    el.textContent = text || "";
  }

  function renderScanHint(scan) {
    const el = $("setupScanHint");
    if (!el) return;
    if (!scan || !scan.hasWorkspace) {
      el.classList.remove("hidden");
      el.textContent = tr(
        "setupNoFolder",
        "No folder open. Use File → Open Folder before scaffolding or integrating."
      );
      return;
    }
    const bits = [];
    if (scan.looksEmpty) {
      bits.push(tr("setupLooksEmpty", "Workspace looks empty — good for a new base."));
    } else {
      bits.push(tr("setupLooksExisting", "Existing files detected — integrate works best."));
    }
    if (scan.stacks && scan.stacks.length) {
      bits.push(tr("setupDetected", "Detected:") + " " + scan.stacks.join(", "));
    } else if (scan.languages && scan.languages.length) {
      bits.push(tr("setupDetected", "Detected:") + " " + scan.languages.join(", "));
    }
    if (scan.hasGrokConfig) {
      bits.push(tr("setupHasGrok", "Grok config already present (AGENTS.md / .xgrok)."));
    }
    el.textContent = bits.join(" ");
    el.classList.toggle("hidden", !bits.length);
  }

  function renderTemplates() {
    const list = $("templateList");
    if (!list) return;
    list.innerHTML = "";
    (templates || []).forEach((t) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "template-item";
      btn.disabled = setupBusy;
      const name = document.createElement("span");
      name.className = "t-name";
      name.textContent = t.name;
      const meta = document.createElement("span");
      meta.className = "t-meta";
      meta.textContent = t.stack || t.language || "";
      const desc = document.createElement("span");
      desc.className = "t-desc";
      desc.textContent = t.description || "";
      btn.appendChild(name);
      btn.appendChild(meta);
      btn.appendChild(desc);
      btn.addEventListener("click", () => {
        if (setupBusy) return;
        setSetupBusy(true);
        setSetupStatus(tr("setupCreating", "Creating base project…"), "");
        vscode.postMessage({ type: "setupTemplate", templateId: t.id });
      });
      list.appendChild(btn);
    });
  }

  function setModels(models, selected, providerId) {
    providerModelsLoading = false;
    if (providerModelsLoadTimer) {
      clearTimeout(providerModelsLoadTimer);
      providerModelsLoadTimer = null;
    }
    availableModels = Array.isArray(models) ? models : [];
    currentProviderId = providerId === "openrouter" ? "openrouter" : "xai";
    // A state snapshot contains catalogs for every provider. Cache each one so
    // switching after reload does not discard the other provider's models.
    ["xai", "openrouter"].forEach((id) => {
      const providerModels = availableModels.filter((m) => (m.providerId || "xai") === id);
      const providerSelected = typeof selected === "string" &&
        providerModels.some((m) => m.id === selected) ? selected : "";
      providerModelCache.set(id, { models: availableModels.slice(), selected: providerSelected });
    });
    if (providerSelect) providerSelect.value = currentProviderId;
    modelSelect.innerHTML = "";
    modelCapabilities.clear();
    const visible = availableModels.filter((m) => (m.providerId || "xai") === currentProviderId);
    const groups = new Map();
    const sortedVisible = [...visible].sort((a, b) => {
      if (currentProviderId !== "openrouter") return 0;
      if (a.id === "openrouter/free") return b.id === "openrouter/free" ? 0 : -1;
      if (b.id === "openrouter/free") return 1;
      const freeOrder = Number(b.free === true) - Number(a.free === true);
      return freeOrder || String(a.name || a.id).localeCompare(String(b.name || b.id));
    });
    sortedVisible.forEach((m) => {
      modelCapabilities.set(m.id, { reasoning: m.reasoning === true, vision: m.vision === true, tools: m.tools === true, providerId: m.providerId || "xai" });
      let group = "Grok";
      if (currentProviderId === "openrouter") {
        group = m.free
          ? `🟢 ${tr("modelGroupFree", "FREE MODELS — no cost")}`
          : `💳 ${tr("modelGroupPaid", "PAID MODELS — billable usage")}`;
      }
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(m);
    });
    groups.forEach((items, label) => {
      const parent = document.createElement("optgroup");
      parent.label = label;
      items.forEach((m) => {
        const opt = document.createElement("option");
        opt.value = m.id;
        const promptPrice = Number(m.pricing && m.pricing.prompt);
        const completionPrice = Number(m.pricing && m.pricing.completion);
        const pricing = Number.isFinite(promptPrice) && Number.isFinite(completionPrice)
          ? `$${promptPrice}/M ${tr("modelPriceInput", "input")} · $${completionPrice}/M ${tr("modelPriceOutput", "output")}`
          : "";
        if (currentProviderId === "openrouter") {
          const modelName = m.id === "openrouter/free"
            ? tr("modelFreeAuto", "Free Auto ⚡")
            : m.name;
          opt.textContent = m.free
            ? `${tr("modelBadgeFree", "FREE")} · ${modelName}`
            : `${tr("modelBadgePaid", "PAID")} · ${modelName}${pricing ? ` · ${pricing}` : ""}`;
        } else {
          opt.textContent = m.name;
        }
        opt.title = [m.detail, pricing].filter(Boolean).join(" · ");
        if (m.id === selected) opt.selected = true;
        parent.appendChild(opt);
      });
      modelSelect.appendChild(parent);
    });
    providerModelsReady = providerConfigured.get(currentProviderId) === true && sortedVisible.length > 0;
    if (!sortedVisible.length) {
      const option = document.createElement("option");
      option.disabled = true;
      option.selected = true;
      option.textContent = providerConfigured.get(currentProviderId) === true
        ? tr("providerModelsUnavailable", "No models available")
        : tr("notConnected", "Not connected");
      modelSelect.appendChild(option);
    }
    modelSelect.disabled = streaming || !providerModelsReady;
    const selectedOption = modelSelect.selectedOptions && modelSelect.selectedOptions[0];
    modelSelect.title = selectedOption
      ? (selectedOption.title || selectedOption.textContent || tr("modelLabel", "Model"))
      : "";
    if (providerSelect) {
      providerSelect.title = currentProviderId === "openrouter" ? "OpenRouter" : "Grok / xAI";
    }
    syncProviderCopy();
  }

  function showProviderModelsLoading() {
    if (providerModelsLoadTimer) clearTimeout(providerModelsLoadTimer);
    providerModelsReady = false;
    providerModelsLoading = true;
    modelSelect.innerHTML = "";
    modelCapabilities.clear();
    if (providerConfigured.get(currentProviderId) === true) {
      const option = document.createElement("option");
      option.disabled = true;
      option.selected = true;
      option.textContent = tr("providerModelsLoading", "Loading models…");
      modelSelect.appendChild(option);
    }
    modelSelect.disabled = true;
    const loadingProviderId = currentProviderId;
    providerModelsLoadTimer = setTimeout(() => {
      if (!providerModelsLoading || currentProviderId !== loadingProviderId) return;
      providerModelsLoading = false;
      modelSelect.innerHTML = "";
      const option = document.createElement("option");
      option.disabled = true;
      option.selected = true;
      option.textContent = tr("providerModelsUnavailable", "Models could not be loaded");
      modelSelect.appendChild(option);
      modelSelect.disabled = true;
      syncReasoningEffortUi();
      updateSendButton();
    }, 15_000);
  }

  function reasoningSupportsModel(modelId) {
    const id = String(modelId || "").trim().toLowerCase();
    const discovered = modelCapabilities.get(modelId);
    if (discovered) return discovered.reasoning;
    return id === "grok-4.5" || id.startsWith("grok-4.5-") ||
      id === "grok-4.3" || id.startsWith("grok-4.3-") ||
      /grok-4\.20.*(?:reasoning|multi-agent)/.test(id);
  }

  function syncReasoningEffortUi() {
    const quick = $("reasoningEffort");
    const settings = $("reasoningEffortSettings");
    const supported = reasoningSupportsModel(modelSelect && modelSelect.value);
    [quick, settings].forEach((el) => {
      if (!el) return;
      let placeholder = el.querySelector("option[data-runtime-placeholder]");
      if (providerModelsLoading) {
        if (!placeholder) {
          placeholder = document.createElement("option");
          placeholder.dataset.runtimePlaceholder = "1";
          placeholder.disabled = true;
          el.prepend(placeholder);
        }
        placeholder.textContent = providerConfigured.get(currentProviderId) === true
          ? tr("providerModelsLoading", "Loading models…")
          : "";
        placeholder.selected = true;
        el.disabled = true;
        el.title = placeholder.textContent || tr("notConnected", "Not connected");
        return;
      }
      if (!providerModelsReady) {
        if (!placeholder) {
          placeholder = document.createElement("option");
          placeholder.dataset.runtimePlaceholder = "1";
          placeholder.disabled = true;
          el.prepend(placeholder);
        }
        placeholder.textContent = providerConfigured.get(currentProviderId) === true
          ? tr("providerModelsUnavailable", "Models unavailable")
          : tr("notConnected", "Not connected");
        placeholder.selected = true;
        el.disabled = true;
        el.title = placeholder.textContent;
        return;
      }
      if (!supported) {
        if (!placeholder) {
          placeholder = document.createElement("option");
          placeholder.dataset.runtimePlaceholder = "1";
          placeholder.disabled = true;
          el.prepend(placeholder);
        }
        placeholder.textContent = tr("effortUnavailable", "N/A");
        placeholder.selected = true;
        el.disabled = true;
        el.title = currentProviderId === "openrouter"
          ? tr("openRouterEffortUnsupported", "This model does not support adjustable reasoning effort.")
          : tr("effortUnsupported", "This model ignores effort. Use Grok 4.5 to control reasoning effort.");
        return;
      }
      if (placeholder) placeholder.remove();
      el.value = currentReasoningEffort || "smart";
      el.disabled = false;
      el.title = tr("effortHint", "Controls how much reasoning the model spends on each reply. Auto uses the model default.");
    });
  }

  function setProjectContextUi(pc) {
    projectContext = pc || null;
    const bar = $("ctxStatus");
    const dot = $("ctxDot");
    const label = $("ctxStatusLabel");
    const detail = $("ctxStatusDetail");
    const btn = $("btnLoadProject");
    const modeSel = $("ctxMode");
    if (!bar) return;
    const status = (pc && pc.status) || "empty";
    if (dot) {
      dot.className = "ctx-dot " + status;
    }
    if (modeSel && pc && pc.mode) {
      modeSel.value = String(pc.mode);
    }
    if (label) {
      if (status === "ready") {
        label.textContent =
          (pc && pc.label) || tr("ctxStatusReady", "Smart context ready");
      } else if (status === "loading") {
        label.textContent = tr("ctxStatusLoading", "Loading project map…");
      } else if (status === "none") {
        label.textContent = tr("ctxStatusNone", "No folder open");
      } else if (status === "error") {
        label.textContent = tr("ctxStatusError", "Context error");
      } else {
        label.textContent = tr("ctxStatusIdle", "Project context");
      }
    }
    if (detail) {
      if (status === "ready" && pc) {
        detail.textContent =
          pc.detail ||
          (pc.keyFileCount != null
            ? pc.keyFileCount + " " + tr("ctxKeyFiles", "key files")
            : "");
      } else if (status === "error" && pc && pc.detail) {
        detail.textContent = String(pc.detail);
      } else if (status === "empty" || status === "none") {
        detail.textContent = tr(
          currentProviderId === "openrouter" ? "openRouterCtxStatusHint" : "ctxStatusHint",
          currentProviderId === "openrouter"
            ? "Load a smart map so the selected model knows the project."
            : "Load a smart map (tree + key files) so Grok knows the project."
        );
      } else {
        detail.textContent = "";
      }
    }
    if (btn) {
      btn.disabled = status === "loading" || status === "none";
      btn.textContent =
        status === "ready"
          ? tr("refreshProject", "Refresh")
          : tr("loadProject", "Load project");
    }
    if (modeSel) {
      modeSel.disabled = status === "loading" || status === "none";
    }
    bar.title = (pc && pc.detail) || label?.textContent || "";
  }

  function setUsageExpanded(open) {
    if (!usagePanel) return;
    usagePanel.classList.toggle("collapsed", !open);
    const btn = $("btnUsageToggle");
    if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
    const chev = $("usageChevron");
    if (chev) chev.textContent = open ? "▾" : "▸";
    try {
      localStorage.setItem("xgrok.usageExpanded", open ? "1" : "0");
    } catch (_) {
      /* ignore */
    }
  }

  function setUsageBar(usage) {
    if (!usagePanel || !usage) return;
    const ui = usage.ui || {};
    const sg = ui.superGrok;
    const account = ui.accountUsage;
    const meter = ui.meter || {
      usedPct: 0,
      remainingPct: 100,
      kind: "none",
    };
    const status = (sg && sg.status) || ui.status || "unknown";
    const accountPct = account && account.limit > 0 ? (Number(account.used) / Number(account.limit)) * 100 : null;
    const usedPct = Math.max(
      0,
      Math.min(100, Number(sg ? sg.usedPct : accountPct != null ? accountPct : meter.usedPct) || 0)
    );
    const leftPct =
      sg && sg.remainingPct != null
        ? Math.max(0, Math.min(100, Number(sg.remainingPct)))
        : account && account.limit > 0 && account.remaining != null
          ? Math.max(0, Math.min(100, (Number(account.remaining) / Number(account.limit)) * 100))
          : meter.remainingPct != null
          ? Math.max(0, Math.min(100, Number(meter.remainingPct)))
          : Math.max(0, 100 - usedPct);

    const fill = $("usageBarFill");
    if (fill) {
      fill.className = "usage-bar-fill " + status;
      if (!sg && accountPct == null && meter.kind === "none") {
        fill.style.width = "0%";
      } else {
        fill.style.width = usedPct + "%";
      }
    }
    const mini = $("usageMiniFill");
    if (mini) {
      mini.className = "usage-mini-fill " + status;
      if (!sg && accountPct == null && meter.kind === "none") {
        mini.style.width = "0%";
      } else {
        mini.style.width = usedPct + "%";
      }
    }

    const pctEl = $("usagePctLine");
    if (pctEl) {
      pctEl.className = "usage-pct " + status;
      // Compact one-liner when collapsed
      if (sg) {
        const reset = sg.resetsAt
          ? " · " + tr("usageResetsShort", "reset") + " " + sg.resetsAt
          : "";
        pctEl.textContent =
          Math.round(usedPct) +
          "% " +
          tr("used", "used") +
          (usagePanel.classList.contains("collapsed")
            ? ""
            : " · " + Math.round(leftPct) + "% " + tr("left", "left")) +
          (usagePanel.classList.contains("collapsed") ? "" : "");
        // Always keep short in the toggle line
        pctEl.textContent =
          Math.round(usedPct) + "% " + tr("used", "used") + (sg.resetsAt ? " · " + sg.resetsAt : "");
        void reset;
      } else if (account) {
        pctEl.textContent = Math.round(usedPct) + "% " + tr("used", "used");
      } else if (ui.primary) {
        pctEl.textContent = ui.primary;
      } else if (meter.kind !== "none") {
        pctEl.textContent = usedPct + "% " + tr("used", "used");
      } else {
        const n = ui.requests != null ? ui.requests : 0;
        pctEl.textContent =
          n > 0
            ? tr("usageSession", "Session") + " · " + n
            : tr("usageZero", "Ready");
      }
    }

    const productsEl = $("usageProducts");
    if (productsEl) {
      productsEl.innerHTML = "";
      const products = (sg && sg.products) || [];
      if (products.length) {
        productsEl.classList.remove("hidden");
        products.forEach((p) => {
          const row = document.createElement("div");
          row.className = "usage-product";
          const name = document.createElement("span");
          name.className = "usage-product-name";
          name.textContent = p.label || p.id;
          const pct = document.createElement("span");
          pct.className = "usage-product-pct";
          pct.textContent = Math.round(Number(p.usedPct) || 0) + "%";
          const track = document.createElement("div");
          track.className = "usage-product-track";
          const pfill = document.createElement("div");
          pfill.className = "usage-product-fill";
          pfill.style.width =
            Math.max(0, Math.min(100, Number(p.usedPct) || 0)) + "%";
          track.appendChild(pfill);
          row.appendChild(name);
          row.appendChild(pct);
          row.appendChild(track);
          productsEl.appendChild(row);
        });
      } else {
        productsEl.classList.add("hidden");
      }
    }

    const detail = $("usageDetailLine");
    if (detail) {
      const providerLines = Array.isArray(ui.providers)
        ? ui.providers
            .filter((item) => item && Number(item.requests || 0) > 0)
            .map((item) => {
              const name = item.providerId === "openrouter" ? "OpenRouter" : "xAI";
              const tokens = Number(item.totalTokens || 0).toLocaleString();
              const cost = Number(item.costUsd || 0);
              return `${name}: ${Number(item.requests || 0)} msgs · ${tokens} tok${cost > 0 ? ` · $${cost.toFixed(4)}` : ""}`;
            })
        : [];
      detail.textContent = [ui.secondary || "", ...providerLines]
        .filter(Boolean)
        .join("\n");
    }
    const statusLine = $("usageStatusLine");
    if (statusLine) {
      statusLine.className = "usage-status " + status;
      statusLine.textContent = ui.statusText || "";
    }

    usagePanel.title = [ui.statusText, ui.secondary, ui.hint]
      .filter(Boolean)
      .join("\n");
  }

  function clearMessages() {
    messagesEl.innerHTML = "";
    messagesEl.appendChild(emptyState);
    emptyState.classList.remove("hidden");
    assistantEl = null;
    statusEl = null;
    filesCardEl = null;
    toolCommandsEl = null;
    toolCommandEntries = [];
    clearCancelWatch();
    currentTurnEl = null;
  }

  function ensureMessagesList() {
    emptyState.classList.add("hidden");
    if (emptyState.parentElement) emptyState.remove();
  }

  function previewText(text, max) {
    const line = String(text || "")
      .replace(/\s+/g, " ")
      .trim();
    const n = max || 72;
    if (line.length <= n) return line || "…";
    return line.slice(0, n - 1) + "…";
  }

  function getTurnBody(turn) {
    return turn ? turn.querySelector(".turn-body") : null;
  }

  function updateTurnSummary(turn) {
    if (!turn) return;
    const q = turn.dataset.question || "";
    const a = turn.dataset.answer || "";
    const title = turn.querySelector(".turn-summary-title");
    const sub = turn.querySelector(".turn-summary-sub");
    if (title) title.textContent = previewText(q, 80);
    if (sub) {
      sub.textContent = a
        ? previewText(a, 64)
        : tr("turnNoReplyYet", "No reply yet");
    }
  }

  /** Collapse every completed Q&A so the main view stays short. */
  function compactAllTurns(except) {
    messagesEl.querySelectorAll(".turn").forEach((turn) => {
      if (except && turn === except) return;
      turn.classList.add("collapsed");
      turn.classList.remove("active");
      const chev = turn.querySelector(".turn-chevron");
      if (chev) chev.textContent = "▸";
      updateTurnSummary(turn);
    });
  }

  function expandTurn(turn) {
    if (!turn) return;
    // Accordion: only one fully open at a time when browsing history
    messagesEl.querySelectorAll(".turn").forEach((t) => {
      if (t === turn) {
        t.classList.remove("collapsed");
        t.classList.add("active");
        const chev = t.querySelector(".turn-chevron");
        if (chev) chev.textContent = "▾";
      } else {
        t.classList.add("collapsed");
        t.classList.remove("active");
        const chev = t.querySelector(".turn-chevron");
        if (chev) chev.textContent = "▸";
      }
    });
    currentTurnEl = turn;
    turn.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  /**
   * Start a new Q&A group: previous turns compact into one-line previews.
   */
  function startNewTurn(userText) {
    ensureMessagesList();
    compactAllTurns();
    turnSeq += 1;
    const turn = document.createElement("div");
    turn.className = "turn active";
    turn.dataset.turnId = "t" + turnSeq;
    turn.dataset.question = userText || "";
    turn.dataset.answer = "";

    const bar = document.createElement("button");
    bar.type = "button";
    bar.className = "turn-bar";
    bar.setAttribute(
      "aria-label",
      tr("turnToggle", "Expand or collapse this exchange")
    );

    const chev = document.createElement("span");
    chev.className = "turn-chevron";
    chev.textContent = "▾";
    chev.setAttribute("aria-hidden", "true");

    const texts = document.createElement("div");
    texts.className = "turn-summary-texts";
    const title = document.createElement("div");
    title.className = "turn-summary-title";
    title.textContent = previewText(userText, 80);
    const sub = document.createElement("div");
    sub.className = "turn-summary-sub";
    sub.textContent = tr("turnOpen", "Open");
    texts.appendChild(title);
    texts.appendChild(sub);

    bar.appendChild(chev);
    bar.appendChild(texts);
    bar.addEventListener("click", () => {
      if (streaming && turn === currentTurnEl) return;
      if (turn.classList.contains("collapsed")) {
        expandTurn(turn);
      } else if (turn !== currentTurnEl || !streaming) {
        // Collapse this one (keep at least last expandable)
        turn.classList.add("collapsed");
        turn.classList.remove("active");
        chev.textContent = "▸";
        updateTurnSummary(turn);
      }
    });

    const body = document.createElement("div");
    body.className = "turn-body";

    turn.appendChild(bar);
    turn.appendChild(body);
    messagesEl.appendChild(turn);
    currentTurnEl = turn;
    return turn;
  }

  function appendToCurrentTurn(node) {
    ensureMessagesList();
    if (!currentTurnEl || !currentTurnEl.isConnected) {
      startNewTurn("");
    }
    const body = getTurnBody(currentTurnEl);
    if (body) {
      body.appendChild(node);
    } else {
      messagesEl.appendChild(node);
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function finishCurrentTurn(answerPreview) {
    if (!currentTurnEl) return;
    if (answerPreview) {
      currentTurnEl.dataset.answer = answerPreview;
    }
    currentTurnEl.classList.add("done");
    updateTurnSummary(currentTurnEl);
  }

  function formatRelativeTime(ts) {
    if (!ts) return "";
    const diff = Date.now() - Number(ts);
    if (diff < 60_000) return "now";
    if (diff < 3_600_000) return Math.floor(diff / 60_000) + "m";
    if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + "h";
    if (diff < 7 * 86_400_000) return Math.floor(diff / 86_400_000) + "d";
    try {
      return new Date(ts).toLocaleDateString();
    } catch {
      return "";
    }
  }

  function setHistoryOpen(open) {
    const drawer = $("historyDrawer");
    const btn = $("btnHistory");
    if (!drawer) return;
    drawer.classList.toggle("hidden", !open);
    drawer.setAttribute("aria-hidden", open ? "false" : "true");
    if (btn) btn.classList.toggle("active", !!open);
  }

  function renderHistoryList() {
    const list = $("historyList");
    const empty = $("historyEmpty");
    if (!list) return;
    list.innerHTML = "";
    const query = String($("historySearch")?.value || "").trim().toLowerCase();
    const items = (threadList || []).filter((item) => !query || String(item.title || "").toLowerCase().includes(query));
    if (empty) {
      empty.classList.toggle("hidden", items.length > 0);
    }
    items.forEach((t) => {
      const row = document.createElement("div");
      row.className = "history-item" + (t.active || t.id === activeThreadId ? " active" : "");
      row.dataset.id = t.id;

      const main = document.createElement("button");
      main.type = "button";
      main.className = "history-item-main";
      main.title = t.title || "";

      const title = document.createElement("span");
      title.className = "history-item-title";
      title.textContent = t.title || tr("newChat", "New conversation");

      const meta = document.createElement("span");
      meta.className = "history-item-meta";
      const parts = [];
      if (t.active || t.id === activeThreadId) {
        parts.push(tr("historyActive", "Active"));
      }
      if (t.messageCount != null) {
        parts.push(t.messageCount + " " + tr("historyMsgs", "msgs"));
      }
      const when = formatRelativeTime(t.updatedAt);
      if (when) parts.push(when);
      meta.textContent = parts.join(" · ");

      main.appendChild(title);
      main.appendChild(meta);
      main.addEventListener("click", () => {
        if (streaming) return;
        if (t.id === activeThreadId) {
          setHistoryOpen(false);
          return;
        }
        vscode.postMessage({ type: "openThread", threadId: t.id });
        setHistoryOpen(false);
      });

      const del = document.createElement("button");
      del.type = "button";
      del.className = "history-item-del";
      del.setAttribute("aria-label", tr("historyDelete", "Delete conversation"));
      del.title = tr("historyDelete", "Delete conversation");
      del.textContent = "×";
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        if (streaming) return;
        vscode.postMessage({ type: "deleteThread", threadId: t.id });
      });

      const rename = document.createElement("button");
      rename.type = "button";
      rename.className = "history-item-del history-item-rename";
      rename.title = tr("historyRename", "Rename conversation");
      rename.setAttribute("aria-label", rename.title);
      rename.textContent = "✎";
      rename.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!streaming) vscode.postMessage({ type: "renameThread", threadId: t.id });
      });

      row.appendChild(main);
      row.appendChild(rename);
      row.appendChild(del);
      list.appendChild(row);
    });
  }

  /**
   * Restore one story into the main chat as compactable Q&A turns.
   * Context tails are already stripped by the host.
   */
  function loadThreadMessages(messages, threadId) {
    activeThreadId = threadId || undefined;
    clearMessages();
    const list = Array.isArray(messages) ? messages : [];
    if (!list.length) {
      renderHistoryList();
      return;
    }
    let lastTurn = null;
    for (const m of list) {
      if (!m || !m.content) continue;
      if (m.role === "user") {
        lastTurn = startNewTurn(m.content);
        addMsg("user", m.content);
      } else if (m.role === "assistant") {
        if (!lastTurn) {
          lastTurn = startNewTurn(tr("turnReply", "Reply"));
        }
        addMsg("assistant", m.content, false, m.usage);
        if (m.usage) {
          addUsageLine(m.usage);
        }
        if (currentTurnEl) {
          currentTurnEl.dataset.answer = m.content;
          finishCurrentTurn(m.content);
        }
      }
    }
    // Compact all but the latest exchange
    const turns = messagesEl.querySelectorAll(".turn");
    if (turns.length > 1) {
      turns.forEach((t, i) => {
        if (i < turns.length - 1) {
          t.classList.add("collapsed");
          t.classList.remove("active");
          const chev = t.querySelector(".turn-chevron");
          if (chev) chev.textContent = "▸";
          updateTurnSummary(t);
        } else {
          t.classList.remove("collapsed");
          t.classList.add("active");
          currentTurnEl = t;
        }
      });
    }
    renderHistoryList();
  }

  /** Safe markdown renderer with accessible, collapsible code blocks. */
  function renderMarkdown(src) {
    const text = String(src || "");
    const parts = [];
    const fence = /```([^\n`]*)\n([\s\S]*?)```/g;
    let last = 0;
    let m;
    while ((m = fence.exec(text)) !== null) {
      if (m.index > last) {
        parts.push({ type: "text", value: text.slice(last, m.index) });
      }
      const meta = (m[1] || "").trim();
      const lang = meta.split(/\s+/)[0] || "";
      const pathMatch = meta.match(/(?:path=|file:)?([^\s]+\.[a-zA-Z0-9]+)/);
      parts.push({
        type: "code",
        lang,
        path: pathMatch ? pathMatch[1] : "",
        value: m[2].replace(/\n$/, ""),
      });
      last = m.index + m[0].length;
    }
    if (last < text.length) {
      parts.push({ type: "text", value: text.slice(last) });
    }

    const wrap = document.createElement("div");
    wrap.className = "body";
    for (const p of parts) {
      if (p.type === "code") {
        const block = document.createElement("section");
        block.className = "code-block";
        const head = document.createElement("div");
        head.className = "code-head";
        const language = document.createElement("span");
        language.className = "code-language";
        language.textContent = p.lang || tr("codeLabel", "Code");
        head.appendChild(language);

        if (p.path) {
          const apply = document.createElement("button");
          apply.type = "button";
          apply.textContent = tr("applyTo", "Apply →") + " " + p.path;
          apply.title = tr("applyCodeBlock", "Apply this code block to the workspace file");
          apply.addEventListener("click", () => {
            vscode.postMessage({
              type: "applyBlock",
              path: p.path,
              content: p.value,
            });
          });
          head.appendChild(apply);
        }

        const copy = document.createElement("button");
        copy.type = "button";
        copy.textContent = tr("copyCode", "Copy");
        copy.title = tr("copyCode", "Copy code");
        copy.addEventListener("click", () => {
          copyTextToClipboard(p.value)
            .then(() => flashCopyBtn(copy, true))
            .catch(() => flashCopyBtn(copy, false));
        });
        head.appendChild(copy);

        const collapse = document.createElement("button");
        collapse.type = "button";
        collapse.textContent = tr("collapseCode", "Collapse");
        collapse.title = tr("collapseCode", "Collapse code block");
        collapse.setAttribute("aria-expanded", "true");
        collapse.addEventListener("click", () => {
          const collapsed = block.classList.toggle("collapsed");
          collapse.setAttribute("aria-expanded", String(!collapsed));
          collapse.textContent = collapsed
            ? tr("expandCode", "Expand")
            : tr("collapseCode", "Collapse");
        });
        head.appendChild(collapse);

        const pre = document.createElement("pre");
        const code = document.createElement("code");
        if (p.lang) code.dataset.language = p.lang;
        code.textContent = p.value;
        pre.appendChild(code);
        block.appendChild(head);
        block.appendChild(pre);
        wrap.appendChild(block);
      } else {
        const html = escapeHtml(p.value)
          .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
          .replace(/`([^`]+)`/g, "<code>$1</code>")
          .replace(/\n\n/g, "</p><p>")
          .replace(/\n/g, "<br/>");
        const div = document.createElement("div");
        div.innerHTML = "<p>" + html + "</p>";
        wrap.appendChild(div);
      }
    }
    return wrap;
  }

  /**
   * Plain response text only (never includes "Grok" title).
   * Prefers original markdown in data-raw.
   */
  function getAssistantPlainText(shellOrBody) {
    if (!shellOrBody) return "";
    const shell = shellOrBody.classList?.contains("msg")
      ? shellOrBody
      : shellOrBody.closest?.(".msg.assistant") || shellOrBody.parentElement;
    const body =
      (shell && shell.querySelector && shell.querySelector(".body")) ||
      (shellOrBody.classList?.contains("body") ? shellOrBody : null);
    if (body && body.dataset && body.dataset.raw != null && body.dataset.raw !== "") {
      return String(body.dataset.raw).trim();
    }
    if (body) {
      return String(body.innerText || body.textContent || "").trim();
    }
    return "";
  }

  function flashCopyBtn(btn, ok) {
    if (!btn) return;
    const prev = btn.textContent;
    btn.textContent = ok ? "✓" : "!";
    btn.classList.toggle("copied", !!ok);
    setTimeout(() => {
      btn.textContent = prev || "⧉";
      btn.classList.remove("copied");
    }, 1200);
  }

  function copyTextToClipboard(text) {
    const value = String(text || "");
    if (!value) return Promise.reject(new Error("empty"));
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(value);
    }
    return new Promise((resolve, reject) => {
      try {
        const ta = document.createElement("textarea");
        ta.value = value;
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) resolve();
        else reject(new Error("copy failed"));
      } catch (e) {
        reject(e);
      }
    });
  }

  /** Provider-aware response header + copy icon (copies body only). */
  function buildAssistantHead(shell, metadata) {
    const head = document.createElement("div");
    head.className = "assistant-head";
    const roleEl = document.createElement("div");
    roleEl.className = "role";
    const providerId = metadata && metadata.providerId;
    const model = metadata && metadata.model;
    roleEl.textContent = providerId === "openrouter"
      ? (model || "OpenRouter")
      : tr("roleLabel", "Grok");
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "copy-btn";
    copyBtn.setAttribute(
      "aria-label",
      tr("copyReply", "Copy reply")
    );
    copyBtn.title = tr("copyReply", "Copy reply");
    copyBtn.textContent = "⧉";
    copyBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const plain = getAssistantPlainText(shell);
      copyTextToClipboard(plain)
        .then(() => flashCopyBtn(copyBtn, true))
        .catch(() => flashCopyBtn(copyBtn, false));
    });
    head.appendChild(roleEl);
    head.appendChild(copyBtn);
    return head;
  }

  function createAssistantShell(rawText, metadata) {
    const shell = document.createElement("div");
    shell.className = "msg assistant";
    shell.appendChild(buildAssistantHead(shell, metadata || activeResponseMeta));
    const body = document.createElement("div");
    body.className = "body";
    const raw = rawText != null ? String(rawText) : "";
    body.dataset.raw = raw;
    if (raw) {
      body.textContent = raw;
    }
    shell.appendChild(body);
    return { shell, body };
  }

  function addMsg(role, text, isError, metadata) {
    ensureMessagesList();
    if (role === "assistant" && !isError) {
      const { shell, body } = createAssistantShell(text || "", metadata);
      body.dataset.raw = text || "";
      // Render markdown immediately for history loads
      const rendered = renderMarkdown(text || "");
      rendered.dataset.raw = text || "";
      shell.replaceChild(rendered, body);
      // Re-bind copy to shell (still valid)
      appendToCurrentTurn(shell);
      return rendered;
    }
    const div = document.createElement("div");
    div.className = "msg " + role + (isError ? " error" : "");
    const body = document.createElement("div");
    body.className = "body";
    body.textContent = text;
    div.appendChild(body);
    appendToCurrentTurn(div);
    return body;
  }

  function formatUsageLine(usage) {
    if (!usage) return "";
    const parts = [];
    if (usage.providerId || usage.model) {
      const provider = usage.providerId === "openrouter" ? "OpenRouter" : "xAI";
      parts.push(usage.model ? `${provider} · ${usage.model}` : provider);
    }
    if (Number(usage.totalTokens || 0)) {
      parts.push(`${Number(usage.totalTokens || 0).toLocaleString()} tok`);
    }
    const prompt = Number(usage.promptTokens || 0);
    const completion = Number(usage.completionTokens || 0);
    if (prompt > 0 || completion > 0) {
      parts.push(
        `in ${prompt.toLocaleString()} · out ${completion.toLocaleString()}`
      );
    }
    const pct = Number(usage.rateUsedPct);
    if (Number.isFinite(pct) && pct > 0) {
      parts.push(`${Math.round(pct)}% used`);
    }
    const cached = Number(usage.cachedPromptTokens || 0);
    if (cached > 0) {
      parts.push(`${cached.toLocaleString()} cached`);
    }
    return parts.join(" · ");
  }

  function formatCostBadge(usage) {
    // Do not revive estimates persisted by older extension versions.
    if (usage && usage.costEstimated) return "";
    const cost = Number(usage && usage.costUsd);
    if (!Number.isFinite(cost) || cost <= 0) return "";
    const amount =
      cost < 0.01 ? cost.toFixed(6) : cost < 1 ? cost.toFixed(4) : cost.toFixed(2);
    return `$${amount}`;
  }

  function addUsageLine(usage) {
    if (typeof usage === "string") {
      if (!usage) return;
      const div = document.createElement("div");
      div.className = "msg usage";
      div.textContent = usage;
      appendToCurrentTurn(div);
      return;
    }
    const text = formatUsageLine(usage);
    if (!text) return;
    const div = document.createElement("div");
    div.className = "msg usage";
    div.appendChild(document.createTextNode(text));
    const costText = formatCostBadge(usage);
    if (costText) {
      div.appendChild(document.createTextNode(" · "));
      const cost = document.createElement("span");
      cost.className = "usage-cost";
      cost.textContent = costText;
      div.appendChild(cost);
    }
    appendToCurrentTurn(div);
  }

  /** Drop intermediate answer bubbles when tools start — only the final reply stays. */
  function discardEphemeralAssistant(force) {
    if (!assistantEl) return;
    const raw = (assistantEl.dataset.raw || assistantEl.textContent || "").trim();
    if (force || raw.length < 480) {
      const parent = assistantEl.parentElement;
      if (parent) parent.remove();
    }
    assistantEl = null;
  }

  function setWorkingStatus(text, level, phase) {
    if (!text) return;
    ensureMessagesList();
    if (!statusEl || !statusEl.isConnected) {
      statusEl = document.createElement("div");
      statusEl.className = "msg work-live";
      appendToCurrentTurn(statusEl);
    }
    statusEl.className =
      "msg work-live" +
      (level === "ok" ? " work-ok" : level === "fail" ? " work-fail" : "");
    statusEl.innerHTML = "";
    const pulse = document.createElement("span");
    pulse.className = "work-pulse";
    pulse.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.className = "work-label";
    label.textContent = text;
    statusEl.appendChild(pulse);
    statusEl.appendChild(label);
    if (phase) statusEl.dataset.phase = phase;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function clearWorkingStatus() {
    stopReplyStatusPulse();
    if (statusEl) {
      statusEl.remove();
      statusEl = null;
    }
  }

  function stopReplyStatusPulse() {
    if (replyStatusTimer) {
      clearInterval(replyStatusTimer);
      replyStatusTimer = null;
    }
    replyStatusTick = 0;
  }

  /** Soft “still working” pulse while the answer is buffered (not dead, not noisy). */
  function startReplyStatusPulse() {
    if (replyStatusTimer) return;
    const phrases = [
      () => tr("workPhaseThink", "Thinking…"),
      () => tr("workPhasePrepare", "Preparing reply…"),
    ];
    setWorkingStatus(phrases[0](), "info", "think");
    replyStatusTimer = setInterval(() => {
      replyStatusTick = (replyStatusTick + 1) % phrases.length;
      setWorkingStatus(phrases[replyStatusTick](), "info", "prepare");
    }, 2200);
  }

  function flushPendingReply() {
    if (liveReplyTimer) {
      clearTimeout(liveReplyTimer);
      liveReplyTimer = null;
    }
    stopReplyStatusPulse();
    const raw = (pendingReply || "").trim();
    pendingReply = "";
    if (!raw) {
      clearWorkingStatus();
      return null;
    }
    clearWorkingStatus();
    if (assistantEl && assistantEl.isConnected) {
      assistantEl.dataset.raw = raw;
      assistantEl.textContent = raw;
      updateAssistantMarkdown();
      if (currentTurnEl) {
        currentTurnEl.dataset.answer = raw;
        updateTurnSummary(currentTurnEl);
      }
      finishCurrentTurn(raw);
      return assistantEl;
    }
    const { shell, body } = createAssistantShell(raw, activeResponseMeta);
    body.dataset.raw = raw;
    const rendered = renderMarkdown(raw);
    rendered.dataset.raw = raw;
    shell.replaceChild(rendered, body);
    appendToCurrentTurn(shell);
    assistantEl = rendered;
    if (currentTurnEl) {
      currentTurnEl.dataset.answer = raw;
      updateTurnSummary(currentTurnEl);
    }
    finishCurrentTurn(raw);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return rendered;
  }

  function renderLiveReplySoon() {
    if (!assistantEl || !assistantEl.isConnected) {
      clearWorkingStatus();
      const created = createAssistantShell("", activeResponseMeta);
      appendToCurrentTurn(created.shell);
      assistantEl = created.body;
    }
    if (liveReplyTimer) return;
    liveReplyTimer = setTimeout(() => {
      liveReplyTimer = null;
      if (!assistantEl || !assistantEl.isConnected) return;
      assistantEl.dataset.raw = pendingReply;
      assistantEl.textContent = pendingReply;
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }, 50);
  }

  function addToolEvent(text, level) {
    discardEphemeralAssistant(true);
    setWorkingStatus(text, level);
  }

  function actionLabel(action) {
    if (action === "created") return tr("fileActionCreated", "Created");
    if (action === "deleted") return tr("fileActionDeleted", "Deleted");
    if (action === "updated") return tr("fileActionUpdated", "Updated");
    return tr("fileActionSaved", "Saved");
  }

  function actionIcon(action) {
    if (action === "created") return "+";
    if (action === "deleted") return "×";
    return "✓";
  }

  function basename(p) {
    const s = String(p || "").replace(/\\/g, "/");
    const i = s.lastIndexOf("/");
    return i >= 0 ? s.slice(i + 1) : s;
  }

  function openChangedFile(relPath, action) {
    const p = String(relPath || "").trim();
    if (!p) return;
    if (action === "deleted") return;
    vscode.postMessage({ type: "openFile", path: p });
  }

  function showFilesChanged(files, live, turnId) {
    const list = Array.isArray(files) ? files : [];
    if (!list.length) return;
    ensureMessagesList();
    if (!filesCardEl || !filesCardEl.isConnected) {
      filesCardEl = document.createElement("div");
      filesCardEl.className = "msg files-card";
      const body = getTurnBody(currentTurnEl);
      if (statusEl && statusEl.parentElement) {
        statusEl.parentElement.insertBefore(filesCardEl, statusEl);
      } else if (body) {
        body.appendChild(filesCardEl);
      } else {
        appendToCurrentTurn(filesCardEl);
      }
    }
    filesCardEl.classList.toggle("files-live", !!live);
    filesCardEl.innerHTML = "";
    const head = document.createElement("div");
    head.className = "files-head";
    head.textContent = live
      ? tr("filesChanging", "Updating files…")
      : tr("filesChangedTitle", "Files updated");
    filesCardEl.appendChild(head);
    const ul = document.createElement("ul");
    ul.className = "files-list";
    list.forEach((f) => {
      const deleted = f.action === "deleted";
      const li = document.createElement("li");
      li.className =
        "files-item files-" +
        (f.action || "saved") +
        (deleted ? " files-item-static" : " files-item-open");
      const openTitle = deleted
        ? f.path
        : tr("filesClickOpen", "Click to open") + " — " + f.path;
      li.title = openTitle;
      if (!deleted) {
        li.setAttribute("role", "button");
        li.tabIndex = 0;
        li.addEventListener("click", (e) => {
          e.preventDefault();
          openChangedFile(f.path, f.action);
        });
        li.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openChangedFile(f.path, f.action);
          }
        });
      }
      const badge = document.createElement("span");
      badge.className = "files-badge";
      badge.textContent = actionIcon(f.action);
      badge.title = actionLabel(f.action);
      const meta = document.createElement("div");
      meta.className = "files-meta";
      const name = document.createElement("span");
      name.className = "files-name";
      name.textContent = basename(f.path);
      const path = document.createElement("span");
      path.className = "files-path";
      path.textContent = f.path;
      const act = document.createElement("span");
      act.className = "files-action";
      act.textContent = actionLabel(f.action);
      meta.appendChild(name);
      meta.appendChild(path);
      li.appendChild(badge);
      li.appendChild(meta);
      li.appendChild(act);
      ul.appendChild(li);
    });
    filesCardEl.appendChild(ul);
    if (!live) {
      const foot = document.createElement("div");
      foot.className = "files-foot";
      foot.textContent = tr(
        "filesSavedHint",
        "Click a file to open it. Changes are already saved to disk."
      );
      filesCardEl.appendChild(foot);
      if (turnId) {
        const revertRow = document.createElement("div");
        revertRow.className = "files-revert-row";
        const revertBtn = document.createElement("button");
        revertBtn.type = "button";
        revertBtn.className = "btn btn-ghost files-revert";
        revertBtn.dataset.turnId = turnId;
        revertBtn.textContent = tr("filesRevert", "Revert this turn's changes");
        revertBtn.addEventListener("click", () => {
          revertBtn.disabled = true;
          revertBtn.textContent = tr("filesReverting", "Reverting…");
          vscode.postMessage({ type: "revertCheckpoint", turnId });
        });
        revertRow.appendChild(revertBtn);
        filesCardEl.appendChild(revertRow);
      }
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function addPlanBuildCard() {
    ensureMessagesList();
    const div = document.createElement("div");
    div.className = "msg plan-build";
    const hint = document.createElement("div");
    hint.className = "hint";
    hint.textContent = tr("planReadyHint", "Plan Mode is on — no changes were made this turn.");
    const build = document.createElement("button");
    build.type = "button";
    build.className = "btn btn-primary";
    build.textContent = tr("planBuild", "Build this plan");
    build.addEventListener("click", () => {
      div.remove();
      planModeActive = false;
      syncPlanModeUi();
      vscode.postMessage({ type: "setPlanMode", enabled: false });
      sendMessage(tr("planBuildTrigger", "Implement the plan above."));
    });
    div.appendChild(hint);
    div.appendChild(build);
    appendToCurrentTurn(div);
  }

  function clearFilesCard() {
    if (filesCardEl) {
      filesCardEl.remove();
      filesCardEl = null;
    }
  }

  function addApproveCard(payload) {
    discardEphemeralAssistant();
    // Keep status visible under the approve card (update label if present)
    if (payload.label) {
      setWorkingStatus(
        tr("waitingApproval", "Waiting for your approval…"),
        "info"
      );
    }
    ensureMessagesList();
    // Remove any stale cards for same call (safe attribute match, no CSS injection)
    const callId = String(payload.callId || "");
    document.querySelectorAll(".msg.approve").forEach((el) => {
      if (el.dataset.callId === callId) el.remove();
    });

    const div = document.createElement("div");
    div.className = "msg approve";
    div.dataset.callId = callId;
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = tr("approvalTitle", "Permission needed");
    const body = document.createElement("div");
    body.className = "hint";
    body.textContent = tr(
      "approvalBody",
      "Review the exact tool request below."
    );
    const detail = document.createElement("div");
    detail.className = "detail";
    detail.textContent = payload.label || payload.tool || "";
    const row = document.createElement("div");
    row.className = "approve-row";

    let diffInline = null;
    if (payload.diff) {
      diffInline = renderDiffInline(payload.diff);
      if (payload.diff.fullAvailable !== false) {
        const diff = document.createElement("button");
        diff.className = "btn btn-secondary";
        diff.type = "button";
        diff.textContent = payload.diff.hunk
          ? tr("openFullDiff", "View full diff")
          : tr("openDiff", "Open diff") + ` (+${payload.diff.added || 0}/-${payload.diff.removed || 0})`;
        diff.addEventListener("click", () => vscode.postMessage({ type: "openToolDiff", callId: payload.callId }));
        row.appendChild(diff);
      }
    }

    const yes = document.createElement("button");
    yes.className = "btn btn-ok";
    yes.type = "button";
    yes.textContent = tr("approve", "Allow once");
    yes.addEventListener("click", () => {
      vscode.postMessage({
        type: "toolDecision",
        callId: payload.callId,
        allow: true,
      });
      div.remove();
    });

    const all = document.createElement("button");
    all.className = "btn btn-primary";
    all.type = "button";
    all.textContent = tr("approveAll", "Allow this tool for this chat");
    all.addEventListener("click", () => {
      vscode.postMessage({
        type: "toolDecision",
        callId: payload.callId,
        allow: true,
        allowAll: true,
      });
      div.remove();
    });

    const no = document.createElement("button");
    no.className = "btn btn-danger";
    no.type = "button";
    no.style.width = "auto";
    no.textContent = tr("reject", "Deny");
    no.addEventListener("click", () => {
      vscode.postMessage({
        type: "toolDecision",
        callId: payload.callId,
        allow: false,
      });
      div.remove();
    });

    row.appendChild(yes);
    if (!payload.replay) row.appendChild(all);
    row.appendChild(no);
    div.appendChild(title);
    div.appendChild(body);
    div.appendChild(detail);
    if (diffInline) div.appendChild(diffInline);
    div.appendChild(row);
    appendToCurrentTurn(div);
  }

  /** Compact inline diff (+/- colored lines) shown inside the approval card. */
  function renderDiffInline(diff) {
    const wrap = document.createElement("div");
    wrap.className = "diff-inline";

    const head = document.createElement("div");
    head.className = "diff-head";
    const path = document.createElement("span");
    path.className = "diff-path";
    path.textContent = diff.path || "";
    const stats = document.createElement("span");
    const add = document.createElement("span");
    add.className = "stat-add";
    add.textContent = `+${diff.added || 0}`;
    const del = document.createElement("span");
    del.className = "stat-del";
    del.textContent = `-${diff.removed || 0}`;
    stats.appendChild(add);
    stats.appendChild(document.createTextNode(" "));
    stats.appendChild(del);
    head.appendChild(path);
    head.appendChild(stats);
    wrap.appendChild(head);

    if (diff.hunk) {
      const lines = document.createElement("div");
      lines.className = "lines";
      diff.hunk.split("\n").forEach((raw) => {
        const line = document.createElement("div");
        const marker = raw.charAt(0);
        const kind = marker === "+" ? "add" : marker === "-" ? "del" : "ctx";
        line.className = `line ${kind}`;
        line.textContent = raw.slice(1);
        lines.appendChild(line);
      });
      wrap.appendChild(lines);
      if (diff.truncated) {
        const note = document.createElement("div");
        note.className = "diff-truncated";
        note.textContent = tr("diffTruncated", "Diff truncated — view full diff for the rest.");
        wrap.appendChild(note);
      }
    }
    return wrap;
  }

  function statusIcon(status) {
    if (status === "running") return "◌";
    if (status === "ok") return "✓";
    return "!";
  }

  function clearToolCommandsCard() {
    if (toolCommandsEl) {
      toolCommandsEl.remove();
      toolCommandsEl = null;
    }
    toolCommandEntries = [];
  }

  function ensureToolCommandsCard() {
    ensureMessagesList();
    if (toolCommandsEl && toolCommandsEl.isConnected) return toolCommandsEl;
    toolCommandsEl = document.createElement("div");
    toolCommandsEl.className = "msg tool-commands";
    const body = getTurnBody(currentTurnEl);
    if (statusEl && statusEl.parentElement) {
      statusEl.parentElement.insertBefore(toolCommandsEl, statusEl);
    } else if (filesCardEl && filesCardEl.parentElement) {
      filesCardEl.parentElement.insertBefore(toolCommandsEl, filesCardEl.nextSibling);
    } else if (body) {
      body.appendChild(toolCommandsEl);
    } else {
      appendToCurrentTurn(toolCommandsEl);
    }
    return toolCommandsEl;
  }

  function renderToolCommandsCard() {
    if (!toolCommandEntries.length) {
      clearToolCommandsCard();
      return;
    }
    const card = ensureToolCommandsCard();
    const wasOpen = !!card.querySelector(".tool-commands-history")?.open;
    const running = [...toolCommandEntries].reverse().find((e) => e.status === "running");
    const latest = running || toolCommandEntries[toolCommandEntries.length - 1];
    const failed = toolCommandEntries.some((e) => e.status === "fail");
    card.classList.toggle("has-fail", failed);
    card.classList.toggle("is-running", !!running);
    card.innerHTML = "";

    const live = document.createElement("div");
    live.className = "tool-commands-live";
    const icon = document.createElement("span");
    icon.className = "tool-commands-icon" + (latest.status === "fail" ? " fail" : latest.status === "ok" ? " ok" : " run");
    icon.textContent = statusIcon(latest.status);
    icon.setAttribute("aria-hidden", "true");
    const current = document.createElement("span");
    current.className = "tool-commands-current";
    current.textContent = latest.label || latest.tool || tr("toolCommand", "Command");
    current.title = current.textContent;
    const count = document.createElement("span");
    count.className = "tool-commands-count";
    count.textContent = String(toolCommandEntries.length);
    count.title = tr("toolCommandsCount", "Commands this turn");
    live.appendChild(icon);
    live.appendChild(current);
    live.appendChild(count);
    card.appendChild(live);

    const details = document.createElement("details");
    details.className = "tool-commands-history";
    details.open = wasOpen;
    const summary = document.createElement("summary");
    summary.textContent = tr("toolCommandsExpand", "Show all commands") + " (" + toolCommandEntries.length + ")";
    details.appendChild(summary);

    const list = document.createElement("div");
    list.className = "tool-commands-list";
    toolCommandEntries.forEach((entry) => {
      const row = document.createElement("details");
      row.className = "tool-cmd tool-cmd-" + (entry.status || "ok");
      row.dataset.callId = entry.callId;
      const rowSum = document.createElement("summary");
      rowSum.className = "tool-cmd-summary";
      rowSum.textContent = statusIcon(entry.status) + " " + (entry.label || entry.tool || "Tool");
      row.appendChild(rowSum);
      const body = document.createElement("div");
      body.className = "tool-cmd-body";
      if (entry.input) {
        const label = document.createElement("strong");
        label.textContent = tr("toolInput", "Input");
        const pre = document.createElement("pre");
        pre.textContent = entry.input;
        body.append(label, pre);
      }
      if (entry.output) {
        const label = document.createElement("strong");
        label.textContent = tr("toolOutput", "Output");
        const pre = document.createElement("pre");
        pre.textContent = entry.output;
        body.append(label, pre);
      }
      if (entry.diff && entry.diff.fullAvailable !== false) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ctx-btn";
        button.textContent = tr("openDiff", "Open diff");
        button.addEventListener("click", () =>
          vscode.postMessage({ type: "openToolDiff", callId: entry.callId })
        );
        body.appendChild(button);
      }
      if (body.childNodes.length) row.appendChild(body);
      list.appendChild(row);
    });
    details.appendChild(list);
    card.appendChild(details);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function addOrUpdateToolAudit(payload) {
    const callId = String(payload.callId || "");
    if (!callId) return;
    discardEphemeralAssistant(true);
    let entry = toolCommandEntries.find((e) => e.callId === callId);
    if (!entry) {
      entry = {
        callId,
        tool: String(payload.tool || ""),
        label: String(payload.label || payload.tool || "Tool"),
        status: String(payload.status || "running"),
      };
      toolCommandEntries.push(entry);
    }
    entry.tool = String(payload.tool || entry.tool || "");
    entry.label = String(payload.label || entry.label || entry.tool || "Tool");
    entry.status = String(payload.status || entry.status || "running");
    if (payload.input != null) entry.input = String(payload.input);
    if (payload.output != null) entry.output = String(payload.output);
    if (payload.diff) entry.diff = payload.diff;
    renderToolCommandsCard();
  }

  function clearCancelWatch() {
    if (cancelWatchTimer) {
      clearTimeout(cancelWatchTimer);
      cancelWatchTimer = null;
    }
  }

  function forceUnlockAfterCancel(message) {
    clearCancelWatch();
    if (!streaming) return;
    stopReplyStatusPulse();
    clearWorkingStatus();
    setStreaming(false);
    const note = message || tr("cancelled", "Cancelled.");
    if (pendingReply.trim()) {
      pendingReply += "\n\n" + note;
      flushPendingReply();
    } else {
      addMsg("assistant", note, true);
      finishCurrentTurn(note);
    }
    assistantEl = null;
    pendingReply = "";
  }

  function setStreaming(on) {
    streaming = on;
    modelSelect.disabled = on || !providerModelsReady;
    if (providerSelect) providerSelect.disabled = on;
    // Keep input enabled so the user can queue more prompts while working
    input.disabled = currentExperience === "imagine" ? on : !hasAuth;
    cancelBtn.classList.toggle("visible", on);
    cancelBtn.disabled = !on;
    updateSendButton();
  }

  function updateSendButton() {
    if (!sendBtn) return;
    if (currentExperience === "imagine") {
      sendBtn.classList.remove("queue-mode");
      sendBtn.textContent = streaming
        ? tr("imagineGenerating", "Generating…")
        : tr("imagineGenerate", "Generate");
      sendBtn.title = streaming ? "Grok Imagine is generating media" : "Generate with Grok Imagine";
      sendBtn.disabled = streaming || !imagineState.available;
      return;
    }
    if (streaming) {
      sendBtn.disabled = !hasAuth || !providerModelsReady;
      sendBtn.classList.add("queue-mode");
      sendBtn.textContent = tr("queueAdd", "Queue");
      sendBtn.title = tr(
        "queueAddHint",
        "Add to queue — runs after the current reply"
      );
    } else {
      sendBtn.classList.remove("queue-mode");
      sendBtn.textContent = tr("send", "Send");
      sendBtn.title = tr("send", "Send");
      sendBtn.disabled = !hasAuth || !providerModelsReady;
    }
  }

  function renderPromptQueue() {
    const wrap = $("promptQueue");
    const list = $("promptQueueList");
    if (!wrap || !list) return;
    list.innerHTML = "";
    if (!promptQueue.length) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    promptQueue.forEach((item, idx) => {
      const li = document.createElement("li");
      li.className = "prompt-queue-item";
      li.dataset.id = item.id;
      const num = document.createElement("span");
      num.className = "prompt-queue-num";
      num.textContent = String(idx + 1);
      const text = document.createElement("span");
      text.className = "prompt-queue-text";
      text.textContent = item.display || item.text;
      text.title = item.text;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "prompt-queue-rm";
      rm.setAttribute("aria-label", tr("queueRemove", "Remove"));
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        promptQueue = promptQueue.filter((q) => q.id !== item.id);
        renderPromptQueue();
      });
      li.appendChild(num);
      li.appendChild(text);
      li.appendChild(rm);
      list.appendChild(li);
    });
  }

  function enqueuePrompt(text, display, atts, model, effort) {
    queueSeq += 1;
    promptQueue.push({
      id: "q" + queueSeq,
      text,
      display: display || text,
      attachments: atts || [],
      model: model || (modelSelect && modelSelect.value) || "",
      effort: effort || currentReasoningEffort || "auto",
    });
    renderPromptQueue();
  }

  function clearPromptQueue() {
    promptQueue = [];
    renderPromptQueue();
  }

  /** Start next queued prompt after current turn finishes. */
  function processNextInQueue() {
    if (streaming) return;
    if (!promptQueue.length) return;
    const next = promptQueue.shift();
    renderPromptQueue();
    if (!next || !next.text) {
      processNextInQueue();
      return;
    }
    // Restore attachments snapshot for that queued item
    const savedAtt = attachments.slice();
    attachments = (next.attachments || []).slice();
    renderAttachments();
    dispatchMessage(next.text, next.display, next.model, next.effort);
    // Keep composer attachments as after send (cleared in dispatch) —
    // do not restore previous to avoid confusion
    void savedAtt;
  }

  /**
   * Actually start a turn (must not be streaming).
   */
  function dispatchMessage(text, userDisplay, modelId, effortId) {
    const t = (text || "").trim();
    if (!t || streaming || !providerModelsReady) return;
    const display =
      userDisplay ||
      (attachments.length
        ? t + "\n\n[" + attachments.map((a) => a.path).join(", ") + "]"
        : t);
    startNewTurn(display);
    addMsg("user", display);
    assistantEl = null;
    pendingReply = "";
    clearWorkingStatus();
    clearFilesCard();
    clearToolCommandsCard();
    clearCancelWatch();
    setWorkingStatus(tr("workPhaseThink", "Thinking…"), "info", "start");
    setStreaming(true);
    const atts = attachments.slice();
    attachments = [];
    renderAttachments();
    const selectedModel = modelId || modelSelect.value;
    const selectedProvider =
      (modelCapabilities.get(selectedModel) || {}).providerId || currentProviderId;
    activeResponseMeta = {
      providerId: selectedProvider,
      model: selectedModel,
    };
    vscode.postMessage({
      type: "sendMessage",
      text: t,
      model: selectedModel,
      providerId: selectedProvider,
      effort: effortId || currentReasoningEffort || "auto",
      attachments: atts,
    });
  }

  function sendImagine(text) {
    if (!imagineState.available) {
      showConnect();
      return;
    }
    if (streaming) return;
    const prompt = String(text || input.value || "").trim();
    if (!prompt) return;
    const kind = imagineKind?.value === "video" ? "video" : "image";
    const model = selectedImagineModel();
    const imageAttachments = attachments.filter((item) => item.kind === "image");
    if (!model) {
      showImagineError("No compatible Grok Imagine model is available.");
      return;
    }
    if (!model.textInput && !imageAttachments.length) {
      showImagineError(`${model.name || model.id} requires a reference image.`);
      return;
    }
    const maxRefs = Number(model.maxReferenceImages || (kind === "video" ? 7 : 3));
    if (imageAttachments.length > maxRefs) {
      showImagineError(`This model accepts up to ${maxRefs} reference image(s).`);
      return;
    }
    input.value = "";
    autoresizeInput();
    setStreaming(true);
    renderImagineHistory();
    imagineWorkingEl = document.createElement("div");
    imagineWorkingEl.className = "msg assistant";
    imagineWorkingEl.textContent = kind === "video" ? "Starting Grok Imagine video…" : "Generating with Grok Imagine…";
    messagesEl.prepend(imagineWorkingEl);
    vscode.postMessage({
      type: "generateImagine",
      kind,
      prompt,
      model: model.id,
      resolution: imagineResolution?.value || (kind === "video" ? "480p" : "1k"),
      aspectRatio: imagineAspect?.value || (kind === "video" ? "16:9" : "auto"),
      count: Number(imagineCount?.value || 1),
      duration: Number(imagineDuration?.value || 5),
      attachments: imageAttachments,
    });
    attachments = [];
    renderAttachments();
    syncImagineControls();
  }

  function showImagineError(message) {
    renderImagineHistory();
    const error = document.createElement("div");
    error.className = "msg assistant error";
    error.textContent = message || "Grok Imagine could not complete the request.";
    messagesEl.prepend(error);
  }

  function sendMessage(text) {
    if (currentExperience === "imagine") {
      sendImagine(text);
      return;
    }
    if (!hasAuth) {
      showConnect();
      return;
    }
    if (!providerModelsReady) return;
    const t = (text || input.value || "").trim();
    if (!t) return;
    input.value = "";
    autoresizeInput();
    let userDisplay = t;
    if (attachments.length) {
      userDisplay +=
        "\n\n[" +
        attachments.map((a) => a.path).join(", ") +
        "]";
    }
    if (streaming) {
      // Queue while current turn runs (CLI-style)
      enqueuePrompt(t, userDisplay, attachments.slice(), modelSelect.value, currentReasoningEffort);
      attachments = [];
      renderAttachments();
      return;
    }
    dispatchMessage(t, userDisplay, modelSelect.value, currentReasoningEffort);
  }

  /** Voice uses the same queue-aware send path without clicking the button. */
  window.__xgrokSendVoice = (text) => sendMessage(text);

  function updateAssistantMarkdown() {
    if (!assistantEl) return;
    const raw = assistantEl.dataset.raw || "";
    const parent = assistantEl.parentElement; // .msg.assistant shell
    if (parent) {
      // Keep head (role + copy); replace only body
      const head = parent.querySelector(".assistant-head");
      parent.innerHTML = "";
      if (head) {
        parent.appendChild(head);
      } else {
        parent.appendChild(buildAssistantHead(parent));
      }
      const fresh = renderMarkdown(raw);
      fresh.dataset.raw = raw;
      parent.appendChild(fresh);
      assistantEl = fresh;
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  btnOAuth.addEventListener("click", () => {
    connectStatus.className = "status";
    connectStatus.textContent = tr("openingBrowser", "Opening browser…");
    btnOAuth.disabled = true;
    vscode.postMessage({ type: "loginOAuth" });
  });
  $("btnOpenConnection").addEventListener("click", showConnect);
  $("btnCloseConnection").addEventListener("click", closeConnect);
  $("btnReOAuth").addEventListener("click", () => {
    settingsStatus.className = "status";
    settingsStatus.textContent = tr("openingBrowser", "Opening browser…");
    vscode.postMessage({ type: "loginOAuth" });
  });

  function connectKey(skipValidation) {
    const key = $("apiKey").value.trim();
    if (!key) {
      connectStatus.className = "status err";
      connectStatus.textContent = tr("pasteKeyFirst", "Paste your API key first.");
      return;
    }
    connectStatus.className = "status";
    connectStatus.textContent = skipValidation
      ? tr("saving", "Saving…")
      : tr("validating", "Validating…");
    $("btnConnect").disabled = true;
    vscode.postMessage({
      type: "saveApiKey",
      key,
      skipValidation: !!skipValidation,
      activate: true,
      source: "connect",
    });
  }
  $("btnConnect").addEventListener("click", () => connectKey(false));
  $("btnSaveNoValidate").addEventListener("click", () => connectKey(true));
  $("apiKey").addEventListener("keydown", (e) => {
    if (e.key === "Enter") connectKey(false);
  });
  const connectOpenRouter = () => {
    connectStatus.className = "status";
    connectStatus.textContent = "Opening OpenRouter…";
    vscode.postMessage({ type: "connectOpenRouter" });
  };
  $("btnOpenRouterOAuth")?.addEventListener("click", connectOpenRouter);
  $("btnSettingsOpenRouterOAuth")?.addEventListener("click", connectOpenRouter);
  const saveOpenRouterKey = (inputId) => {
    const inputEl = $(inputId);
    const key = String(inputEl?.value || "").trim();
    if (!key) {
      settingsStatus.className = "status err";
      settingsStatus.textContent = "Enter an OpenRouter API key.";
      return;
    }
    vscode.postMessage({ type: "saveOpenRouterKey", key });
    inputEl.value = "";
  };
  $("btnOpenRouterKey")?.addEventListener("click", () => saveOpenRouterKey("openRouterKey"));
  $("btnSettingsOpenRouterKey")?.addEventListener("click", () => saveOpenRouterKey("openRouterKeyEdit"));
  $("btnDisconnectXai")?.addEventListener("click", () => vscode.postMessage({ type: "disconnectProvider", providerId: "xai" }));
  $("btnDisconnectOpenRouter")?.addEventListener("click", () => vscode.postMessage({ type: "disconnectProvider", providerId: "openrouter" }));
  $("btnRefreshModels")?.addEventListener("click", () => vscode.postMessage({ type: "refreshProviderModels" }));
  $("linkConsole").addEventListener("click", (e) => {
    e.preventDefault();
    vscode.postMessage({
      type: "openExternal",
      url: "https://console.x.ai/team/default/api-keys",
    });
  });
  [
    ["linkGrokSettings", "https://grok.com"],
    ["linkOpenRouterSettings", "https://openrouter.ai"],
  ].forEach(([id, url]) => {
    $(id)?.addEventListener("click", (e) => {
      e.preventDefault();
      vscode.postMessage({ type: "openExternal", url });
    });
  });
  document.querySelectorAll("[data-artist-link], #linkArtist").forEach((linkArtist) => {
    linkArtist.addEventListener("click", (e) => {
      e.preventDefault();
      vscode.postMessage({
        type: "openExternal",
        url: "https://www.anunknownartist.com",
      });
    });
  });
  $("btnMcpServers")?.addEventListener("click", () => vscode.postMessage({ type: "manageMcpServers" }));
  $("btnBotBridge")?.addEventListener("click", () => vscode.postMessage({ type: "manageBotBridge" }));
  document.querySelectorAll("[data-music-link]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      vscode.postMessage({ type: "openExternal", url: link.getAttribute("href") });
    });
  });
  document.querySelectorAll("[data-localman-link]").forEach((linkLocalMan) => {
    linkLocalMan.addEventListener("click", (e) => {
      e.preventDefault();
      vscode.postMessage({
        type: "openExternal",
        url: "https://marketplace.visualstudio.com/items?itemName=AnUnknownArtist.localman",
      });
    });
  });

  sendBtn.addEventListener("click", () => sendMessage());
  cancelBtn.addEventListener("click", () => {
    // Cancel only aborts the current turn — queue stays unless user clears it
    if (!streaming) return;
    cancelBtn.disabled = true;
    setWorkingStatus(tr("cancelling", "Cancelling…"), "info", "cancel");
    vscode.postMessage({ type: "cancel" });
    clearCancelWatch();
    // If host never answers (lost abort / hung tool), unlock UI so chat is usable
    cancelWatchTimer = setTimeout(() => {
      forceUnlockAfterCancel(tr("cancelledTimeout", "Cancelled (no response from host)."));
    }, 6_000);
  });
  const btnClearQueue = $("btnClearQueue");
  if (btnClearQueue) {
    btnClearQueue.addEventListener("click", () => clearPromptQueue());
  }
  updateSendButton();

  /** Grow composer with text; cap at ~40% of panel height (matches CSS max-height). */
  function autoresizeInput() {
    if (!input) return;
    input.style.height = "auto";
    const maxPx = Math.floor(window.innerHeight * 0.4);
    const next = Math.min(input.scrollHeight, maxPx);
    input.style.height = Math.max(44, next) + "px";
  }
  input.addEventListener("input", autoresizeInput);
  input.addEventListener("paste", (event) => {
    const images = Array.from(event.clipboardData?.files || []).filter((file) => file.type.startsWith("image/"));
    if (images.length) { event.preventDefault(); void addImageFiles(images); }
  });
  input.addEventListener("dragover", (event) => { event.preventDefault(); input.classList.add("drag-image"); });
  input.addEventListener("dragleave", () => input.classList.remove("drag-image"));
  input.addEventListener("drop", (event) => {
    event.preventDefault(); input.classList.remove("drag-image");
    void addImageFiles(Array.from(event.dataTransfer?.files || []).filter((file) => file.type.startsWith("image/")));
  });
  window.addEventListener("resize", autoresizeInput);
  autoresizeInput();

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  $("btnNew").addEventListener("click", () => {
    if (streaming) return;
    setHistoryOpen(false);
    clearMessages();
    vscode.postMessage({ type: "newChat" });
  });
  const btnHistory = $("btnHistory");
  if (btnHistory) {
    btnHistory.addEventListener("click", () => {
      const drawer = $("historyDrawer");
      const open = drawer && drawer.classList.contains("hidden");
      setHistoryOpen(!!open);
      if (open) {
        vscode.postMessage({ type: "listThreads" });
      }
    });
  }
  const btnHistoryClose = $("btnHistoryClose");
  if (btnHistoryClose) {
    btnHistoryClose.addEventListener("click", () => setHistoryOpen(false));
  }
  const btnHistoryNew = $("btnHistoryNew");
  if (btnHistoryNew) {
    btnHistoryNew.addEventListener("click", () => {
      if (streaming) return;
      clearMessages();
      setHistoryOpen(false);
      vscode.postMessage({ type: "newChat" });
    });
  }
  $("historySearch")?.addEventListener("input", renderHistoryList);
  $("btnHistoryClear")?.addEventListener("click", () => {
    if (!streaming) vscode.postMessage({ type: "clearHistory" });
  });
  $("btnCompactContext")?.addEventListener("click", () => {
    if (!streaming) vscode.postMessage({ type: "compactConversation", model: modelSelect.value, providerId: currentProviderId });
  });
  $("btnSettings").addEventListener("click", () => {
    setHistoryOpen(false);
    settings.classList.remove("hidden");
    settingsStatus.textContent = "";
  });
  $("btnEditor")?.addEventListener("click", () => {
    vscode.postMessage({ type: "openEditor" });
  });
  const closeSettings = () => settings.classList.add("hidden");
  $("btnCloseSettings").addEventListener("click", closeSettings);
  $("btnCloseSettingsIcon").addEventListener("click", closeSettings);

  const langSelect = $("langSelect");
  if (langSelect) {
    langSelect.addEventListener("change", () => {
      vscode.postMessage({
        type: "setLanguage",
        language: langSelect.value,
      });
    });
  }
  const themeSelect = $("themeSelect");
  if (themeSelect) {
    themeSelect.value = currentTheme;
    themeSelect.addEventListener("change", () => {
      currentTheme = themeSelect.value;
      applyTheme(currentTheme);
      try {
        localStorage.setItem(THEME_KEY, currentTheme);
      } catch (_) {
        /* ignore */
      }
    });
  }
  const agentModeSelect = $("agentModeSelect");
  if (agentModeSelect) {
    agentModeSelect.addEventListener("change", () => {
      vscode.postMessage({
        type: "setAgentMode",
        agentMode: agentModeSelect.value,
      });
    });
  }
  const btnResetAllow = $("btnResetAllow");
  if (btnResetAllow) {
    btnResetAllow.addEventListener("click", () => {
      vscode.postMessage({ type: "resetToolAllow" });
    });
  }

  function normalizePermMode(mode) {
    return mode === "full" ? "full" : mode === "acceptEdits" ? "acceptEdits" : "ask";
  }

  function syncPermissionUi(mode) {
    const m = normalizePermMode(mode);
    const sel = $("permissionModeSelect");
    if (sel) sel.value = m;
    const quick = $("permQuick");
    const quickTitle =
      m === "full"
        ? tr("permissionFullBody", "Auto-approve allowed tools inside this trusted workspace.")
        : m === "acceptEdits"
          ? tr("permissionAcceptEditsBody", "File writes/deletes run without prompts. Terminal and git commit still ask.")
          : tr("permissionAskBody", "Reading is automatic. Writing, deleting, and allowed terminal commands ask first.");
    if (quick) {
      quick.value = m;
      quick.classList.toggle("perm-full", m === "full");
      quick.classList.toggle("perm-acceptEdits", m === "acceptEdits");
      quick.classList.toggle("perm-ask", m === "ask");
      quick.title = quickTitle;
    }
    const permissionTitle = $("permissionModeTitle");
    const permissionDescription = $("permissionModeDescription");
    if (permissionTitle) {
      permissionTitle.textContent =
        m === "full"
          ? tr("permissionFullTitle", "Trusted workspace automation")
          : m === "acceptEdits"
            ? tr("permissionAcceptEditsTitle", "File edits run without prompts")
            : tr("permissionAskTitle", "You approve workspace changes");
    }
    if (permissionDescription) {
      permissionDescription.textContent =
        m === "full"
          ? tr("permissionFullBody", "Allowed tools run without repeated prompts. Workspace Trust, path protection, and terminal policies remain active.")
          : m === "acceptEdits"
            ? tr("permissionAcceptEditsBody", "File writes/deletes run without prompts. Terminal and git commit still ask.")
            : tr("permissionAskBody", "Reading is automatic. Writing, deleting, and allowed terminal commands ask first.");
    }
    if (btnResetAllow) {
      // Session allow only matters when asking for permissions
      btnResetAllow.style.display = m === "full" ? "none" : "";
    }
    // Hint on empty state
    const emptyBody = document.querySelector("#emptyState [data-i18n='emptyBody']");
    if (emptyBody && !emptyBody.getAttribute("data-user-edited")) {
      emptyBody.textContent =
        m === "full"
          ? tr(
              "emptyBodyFull",
              "Describe a task. Full Access is on — file writes save without prompts (workspace only)."
            )
          : tr(
              "emptyBody",
              "Describe a task. Add files or folders as context. Disk changes need approval."
            );
    }
  }

  function wirePermissionSelect(el) {
    if (!el || el.dataset.bound === "1") return;
    el.dataset.bound = "1";
    el.addEventListener("change", () => {
      const mode = normalizePermMode(el.value);
      syncPermissionUi(mode);
      vscode.postMessage({
        type: "setPermissionMode",
        permissionMode: mode,
      });
    });
  }
  wirePermissionSelect($("permissionModeSelect"));
  wirePermissionSelect($("permQuick"));
  wireExpandableQuickSelect(providerSelect);
  wireExpandableQuickSelect($("permQuick"));

  function syncPlanModeUi() {
    const btn = $("btnPlanMode");
    if (!btn) return;
    btn.classList.toggle("active", planModeActive);
    btn.setAttribute("aria-pressed", planModeActive ? "true" : "false");
    btn.title = planModeActive
      ? tr("planModeHintOn", "Plan Mode is ON — read-only investigation this turn.")
      : tr("planModeHint", "Investigate read-only, then approve a plan before any change.");
  }
  const btnPlanMode = $("btnPlanMode");
  if (btnPlanMode) {
    btnPlanMode.addEventListener("click", () => {
      planModeActive = !planModeActive;
      if (planModeActive) {
        cleanChatModeActive = false;
        syncCleanChatModeUi();
        vscode.postMessage({ type: "setCleanChatMode", enabled: false });
      }
      syncPlanModeUi();
      vscode.postMessage({ type: "setPlanMode", enabled: planModeActive });
    });
  }

  function syncCleanChatModeUi() {
    const btn = $("btnCleanChatMode");
    if (!btn) return;
    btn.classList.toggle("active", cleanChatModeActive);
    btn.setAttribute("aria-pressed", cleanChatModeActive ? "true" : "false");
    btn.title = cleanChatModeActive
      ? tr("cleanChatModeHintOn", "Conversation-only mode is ON — only the conversation is sent.")
      : tr("cleanChatModeHint", "Chat without README, Markdown files, project rules, editor context, or tools.");
    for (const id of ["btnAddFile", "btnAddFolder"]) {
      const control = $(id);
      if (control) control.disabled = cleanChatModeActive;
    }
  }
  const btnCleanChatMode = $("btnCleanChatMode");
  if (btnCleanChatMode) {
    btnCleanChatMode.addEventListener("click", () => {
      cleanChatModeActive = !cleanChatModeActive;
      if (cleanChatModeActive) {
        planModeActive = false;
        attachments = [];
        renderAttachments();
        syncPlanModeUi();
        vscode.postMessage({ type: "setPlanMode", enabled: false });
      }
      syncCleanChatModeUi();
      vscode.postMessage({
        type: "setCleanChatMode",
        enabled: cleanChatModeActive,
      });
    });
  }
  $("btnSaveKey").addEventListener("click", () => {
    const key = $("apiKeyEdit").value.trim();
    if (!key) {
      settingsStatus.className = "status err";
      settingsStatus.textContent = tr("writeKey", "Enter a key.");
      return;
    }
    settingsStatus.className = "status";
    settingsStatus.textContent = tr("saving", "Saving…");
    vscode.postMessage({
      type: "saveApiKey",
      key,
      skipValidation: true,
      activate: false,
      source: "settings",
    });
  });
  $("btnTestKey").addEventListener("click", () => {
    settingsStatus.className = "status";
    settingsStatus.textContent = tr("testingApiKey", "Testing API key…");
    $("btnTestKey").disabled = true;
    vscode.postMessage({ type: "testApiKey" });
  });
  $("authMethodSelect").addEventListener("change", (e) => {
    settingsStatus.className = "status";
    settingsStatus.textContent = tr("switchingAuth", "Changing active method…");
    vscode.postMessage({
      type: "setAuthMode",
      mode: e.target.value === "apikey" ? "apikey" : "oauth",
    });
  });

  experienceMode?.addEventListener("change", () => switchExperience(experienceMode.value));
  imagineKind?.addEventListener("change", syncImagineControls);
  imagineModel?.addEventListener("change", syncImagineControls);
  imagineResolution?.addEventListener("change", syncImagineControls);
  imagineAspect?.addEventListener("change", syncImagineControls);
  imagineCount?.addEventListener("change", syncImagineControls);
  imagineDuration?.addEventListener("change", syncImagineControls);

  modelSelect.addEventListener("change", () => {
    vscode.postMessage({ type: "setModel", model: modelSelect.value, providerId: currentProviderId });
    const selectedOption = modelSelect.selectedOptions && modelSelect.selectedOptions[0];
    modelSelect.title = selectedOption ? (selectedOption.title || selectedOption.textContent || "") : "";
    syncReasoningEffortUi();
  });
  providerSelect?.addEventListener("change", () => {
    const nextProviderId = providerSelect.value === "openrouter" ? "openrouter" : "xai";
    if (providerConfigured.get(nextProviderId) !== true) {
      // Defensive guard for programmatic changes or stale DOM state.
      providerSelect.value = currentProviderId;
      syncSelectedProviderAuth();
      return;
    }
    currentProviderId = nextProviderId;
    providerSelect.title = currentProviderId === "openrouter" ? "OpenRouter" : "Grok / xAI";
    const cached = providerModelCache.get(currentProviderId);
    if (cached) {
      // Render a known-good catalog immediately. The host will replace it
      // with the authoritative selection once the switch is persisted.
      setModels(cached.models, cached.selected, currentProviderId);
    } else {
      showProviderModelsLoading();
    }
    syncProviderCopy();
    syncSelectedProviderAuth();
    syncReasoningEffortUi();
    vscode.postMessage({ type: "setProvider", providerId: currentProviderId });
  });
  const reasoningEffortSelect = $("reasoningEffort");
  const reasoningEffortSettings = $("reasoningEffortSettings");
  [reasoningEffortSelect, reasoningEffortSettings].forEach((select) => {
    if (!select) return;
    select.addEventListener("change", () => {
      currentReasoningEffort = select.value || "auto";
      syncReasoningEffortUi();
      vscode.postMessage({
        type: "setReasoningEffort",
        effort: currentReasoningEffort,
      });
    });
  });

  document.querySelectorAll(".chip[data-prompt]").forEach((chip) => {
    chip.addEventListener("click", () =>
      sendMessage(chip.getAttribute("data-prompt"))
    );
  });

  const btnAddFile = $("btnAddFile");
  const btnAddFolder = $("btnAddFolder");
  const btnClearCtx = $("btnClearCtx");
  if (btnAddFile) {
    btnAddFile.addEventListener("click", () => {
      vscode.postMessage({ type: currentExperience === "imagine" ? "pickImagineImages" : "pickFiles" });
    });
  }
  if (btnAddFolder) {
    btnAddFolder.addEventListener("click", () => {
      vscode.postMessage({ type: "pickFolders" });
    });
  }
  if (btnClearCtx) {
    btnClearCtx.addEventListener("click", () => {
      attachments = [];
      renderAttachments();
      syncImagineControls();
    });
  }
  const btnLoadProject = $("btnLoadProject");
  if (btnLoadProject) {
    btnLoadProject.addEventListener("click", () => {
      const mode = ($("ctxMode") && $("ctxMode").value) || "smart";
      setProjectContextUi({
        status: "loading",
        mode,
        label: tr("ctxStatusLoading", "Loading project map…"),
      });
      vscode.postMessage({ type: "loadProjectContext", mode });
    });
  }
  function setUsageFetchStatus(msg) {
    const el = $("usageFetchLine");
    if (!el) return;
    if (msg && msg.loading) {
      el.className = "usage-fetch loading";
      el.textContent = tr("usageFetchLoading", "Fetching SuperGrok usage…");
      return;
    }
    if (msg && msg.ok === true) {
      el.className = "usage-fetch ok";
      el.textContent = tr("usageFetchOk", "SuperGrok pool loaded");
      return;
    }
    if (msg && msg.ok === false) {
      el.className = "usage-fetch err";
      const code = msg.error || "";
      let text = tr(
        "usageFetchFail",
        "Could not load SuperGrok pool from xAI."
      );
      if (code === "api_key_mode") {
        text = tr(
          "usageFetchApiKey",
          "API key mode: SuperGrok pool is only for SuperGrok login. Open grok.com → Settings → Usage."
        );
      } else if (code === "not_signed_in" || code === "no_token") {
        text = tr(
          "usageFetchNoAuth",
          "Sign in with SuperGrok to load subscription usage."
        );
      } else if (String(code).startsWith("http_401") || String(code).startsWith("http_403") || String(code).includes("grpc_16") || String(code).includes("grpc_7")) {
        text = tr(
          "usageFetchAuth",
          "xAI rejected the token for usage. Re-login SuperGrok, or open grok.com → Settings → Usage."
        );
      } else if (code === "parse_failed") {
        text = tr(
          "usageFetchParse",
          "Usage response received but could not be read. Open grok.com → Settings → Usage."
        );
      }
      el.textContent = text;
      return;
    }
    el.className = "usage-fetch";
    el.textContent = "";
  }

  // Usage panel: collapsed by default (remember preference)
  try {
    const pref = localStorage.getItem("xgrok.usageExpanded");
    setUsageExpanded(pref === "1");
  } catch (_) {
    setUsageExpanded(false);
  }
  const btnUsageToggle = $("btnUsageToggle");
  if (btnUsageToggle) {
    btnUsageToggle.addEventListener("click", () => {
      const open = usagePanel && usagePanel.classList.contains("collapsed");
      setUsageExpanded(!!open);
    });
  }
  const btnRefreshUsage = $("btnRefreshUsage");
  if (btnRefreshUsage) {
    btnRefreshUsage.addEventListener("click", (e) => {
      e.stopPropagation();
      setUsageFetchStatus({ loading: true });
      vscode.postMessage({ type: "refreshUsage" });
    });
  }
  const linkGrokUsage = $("linkGrokUsage");
  if (linkGrokUsage) {
    linkGrokUsage.addEventListener("click", (e) => {
      e.preventDefault();
      vscode.postMessage({
        type: "openExternal",
        url: "https://grok.com/?_s=usage",
      });
    });
  }
  const ctxMode = $("ctxMode");
  if (ctxMode) {
    ctxMode.addEventListener("change", () => {
      const mode = ctxMode.value || "smart";
      setProjectContextUi({
        status: "loading",
        mode,
        label: tr("ctxStatusLoading", "Loading project map…"),
      });
      vscode.postMessage({ type: "setContextMode", mode });
    });
  }

  const optNew = $("optNewProject");
  if (optNew) {
    optNew.addEventListener("click", () => {
      if (setupBusy) return;
      showTemplatePicker();
      setSetupStatus("", "");
    });
  }
  const optIntegrate = $("optIntegrate");
  if (optIntegrate) {
    optIntegrate.addEventListener("click", () => {
      if (setupBusy) return;
      setSetupBusy(true);
      setSetupStatus(
        tr("setupScanning", "Scanning project and writing Grok rules…"),
        ""
      );
      vscode.postMessage({ type: "setupIntegrate" });
    });
  }
  const optSkip = $("optSkip");
  if (optSkip) {
    optSkip.addEventListener("click", () => {
      if (setupBusy) return;
      setSetupBusy(true);
      vscode.postMessage({ type: "setupSkip" });
    });
  }
  const btnSetupBack = $("btnSetupBack");
  if (btnSetupBack) {
    btnSetupBack.addEventListener("click", () => {
      if (setupBusy) return;
      showSetupMain();
      setSetupStatus("", "");
    });
  }
  const btnProjectSetup = $("btnProjectSetup");
  if (btnProjectSetup) {
    btnProjectSetup.addEventListener("click", () => {
      settings.classList.add("hidden");
      vscode.postMessage({ type: "setupReset" });
    });
  }

  function setContextMeter(context) {
    if (!context) return;
    const pct = Math.max(0, Math.min(100, Number(context.usedPct) || 0));
    const pctEl = $("contextMeterPct"); const fill = $("contextMeterFill"); const detail = $("contextMeterDetail");
    if (pctEl) pctEl.textContent = pct.toFixed(pct % 1 ? 1 : 0) + "%";
    if (fill) { fill.style.width = pct + "%"; fill.className = context.status || "ok"; }
    if (detail) detail.textContent = `${context.estimated ? "≈" : ""}${Number(context.usedTokens || 0).toLocaleString()} / ${Number(context.limitTokens || 0).toLocaleString()} tokens`;
  }

  window.addEventListener("message", (event) => {
    const msg = event.data;
    switch (msg.type) {
      case "state": {
        if (msg.i18n) applyI18n(msg.i18n);
        const langPref = msg.language || msg.locale || "auto";
        if (langPref && langPref !== "auto") {
          document.documentElement.lang = String(langPref);
        } else if (msg.locale) {
          document.documentElement.lang = String(msg.locale);
        }
        const langSelect = $("langSelect");
        if (langSelect && msg.language != null) {
          langSelect.value = String(msg.language);
        }
        const agentModeSelect = $("agentModeSelect");
        if (agentModeSelect && msg.agentMode) {
          agentModeSelect.value = String(msg.agentMode);
        }
        currentReasoningEffort = String(msg.reasoningEffort || "smart");
        syncPermissionUi(msg.permissionMode || "ask");
        if (typeof msg.planModeActive === "boolean") {
          planModeActive = msg.planModeActive;
          syncPlanModeUi();
        }
        if (typeof msg.cleanChatModeActive === "boolean") {
          cleanChatModeActive = msg.cleanChatModeActive;
          if (cleanChatModeActive && attachments.length) {
            attachments = [];
            renderAttachments();
          }
          syncCleanChatModeUi();
        }
        if (Array.isArray(msg.providers)) {
          msg.providers.forEach((provider) => {
            if (provider && (provider.id === "xai" || provider.id === "openrouter")) {
              providerConfigured.set(provider.id, provider.configured === true);
            }
          });
        }
        const incomingProviderId = msg.providerId === "openrouter" ? "openrouter" : "xai";
        if (!(providerModelsLoading && incomingProviderId !== currentProviderId)) {
          setModels(msg.models, msg.model, incomingProviderId);
        }
        syncReasoningEffortUi();
        btnOAuth.disabled = false;
        $("btnConnect").disabled = false;
        $("settingsAuthLabel").textContent = msg.authLabel || "—";
        $("connHint").textContent = msg.hasAuth
          ? (msg.authLabel || tr("connected", "Connected"))
          : tr("notConnected", "Not connected");
        updateAuthUi(msg);
        const openRouterState = $("openRouterCredentialState");
        if (openRouterState) openRouterState.textContent = msg.openRouterConfigured ? "Connected · credential stored securely" : "Not connected";
        syncSelectedProviderAuth();
        const xaiConnected = providerConfigured.get("xai") === true;
        const openRouterConnected = providerConfigured.get("openrouter") === true;
        $("btnDisconnectXai").disabled = !xaiConnected;
        $("btnDisconnectOpenRouter").disabled = !openRouterConnected;
        if (msg.usage) setUsageBar(msg.usage);
        if (msg.threadId !== undefined) {
          activeThreadId = msg.threadId || undefined;
        }
        if (Array.isArray(msg.threads)) {
          threadList = msg.threads;
          renderHistoryList();
        }
        if (msg.setupCompleted != null) {
          setupCompleted = !!msg.setupCompleted;
        }
        if (Array.isArray(msg.templates)) {
          templates = msg.templates;
        }
        if (msg.projectScan) {
          renderScanHint(msg.projectScan);
        }
        if (msg.projectContext) {
          setProjectContextUi(msg.projectContext);
        }
        if (msg.imagine) {
          imagineState = msg.imagine;
          imagineAssets = Array.isArray(msg.imagine.assets) ? msg.imagine.assets : imagineAssets;
          syncImagineControls();
          if (currentExperience === "imagine") renderImagineHistory();
        }
        if (hasAuth) showAuthedHome();
        else {
          showChat();
          closeConnect();
        }
        break;
      }
      case "imagineState":
        if (msg.imagine) {
          imagineState = msg.imagine;
          imagineAssets = Array.isArray(msg.imagine.assets) ? msg.imagine.assets : imagineAssets;
          syncImagineControls();
          if (currentExperience === "imagine") renderImagineHistory();
        }
        break;
      case "projectContext":
        setProjectContextUi(msg.projectContext || msg);
        break;
      case "setupProgress":
        setSetupStatus(msg.message || "…", "");
        setSetupBusy(true);
        break;
      case "setupError":
        setSetupBusy(false);
        setSetupStatus(msg.message || "Error", "err");
        break;
      case "setupDone": {
        setupCompleted = true;
        setSetupBusy(false);
        const lines = [msg.message || tr("setupOk", "Setup complete.")];
        if (msg.written && msg.written.length) {
          lines.push(
            tr("setupWrote", "Wrote:") + " " + msg.written.slice(0, 12).join(", ")
          );
        }
        if (msg.nextSteps && msg.nextSteps.length) {
          lines.push(
            tr("setupNext", "Next:") + " " + msg.nextSteps.join(" · ")
          );
        }
        setSetupStatus(lines.join("\n"), "ok");
        showChat();
        break;
      }
      case "threadList": {
        if (msg.threadId !== undefined) {
          activeThreadId = msg.threadId || undefined;
        }
        if (Array.isArray(msg.threads)) {
          threadList = msg.threads;
          renderHistoryList();
        }
        break;
      }
      case "threadMessages": {
        if (streaming) break;
        loadThreadMessages(msg.messages || [], msg.threadId);
        break;
      }
      case "contextAdded": {
        addAttachments(msg.items || []);
        break;
      }
      case "imagineImagesAdded": {
        addAttachments(msg.items || []);
        syncImagineControls();
        break;
      }
      case "imagineProgress": {
        if (imagineWorkingEl) imagineWorkingEl.textContent = msg.message || "Generating with Grok Imagine…";
        break;
      }
      case "imagineResult": {
        const added = Array.isArray(msg.assets) ? msg.assets : [];
        const ids = new Set(added.map((asset) => asset.id));
        imagineAssets = [...added, ...imagineAssets.filter((asset) => !ids.has(asset.id))];
        imagineWorkingEl = null;
        setStreaming(false);
        renderImagineHistory();
        break;
      }
      case "imagineAssets": {
        imagineAssets = Array.isArray(msg.assets) ? msg.assets : [];
        if (currentExperience === "imagine") renderImagineHistory();
        break;
      }
      case "imagineError": {
        imagineWorkingEl = null;
        setStreaming(false);
        if (!msg.cancelled) showImagineError(msg.message || "Grok Imagine could not complete the request.");
        else renderImagineHistory();
        break;
      }
      case "usage":
        if (msg.usage) setUsageBar(msg.usage);
        break;
      case "usageFetch":
        setUsageFetchStatus(msg);
        break;
      case "usageLine":
        addUsageLine(msg.usage || msg.text || "");
        break;
      case "oauthProgress":
        connectStatus.className = "status";
        connectStatus.textContent = msg.message || "…";
        break;
      case "oauthSuccess":
        connectStatus.className = "status ok";
        connectStatus.textContent = tr(
          "superGrokConnected",
          "SuperGrok connected!"
        );
        btnOAuth.disabled = false;
        settings.classList.add("hidden");
        // state refresh will route to setup or chat
        break;
      case "oauthError":
        connectStatus.className = "status err";
        connectStatus.textContent = msg.message || "Error OAuth";
        settingsStatus.className = "status err";
        settingsStatus.textContent = msg.message || "Error OAuth";
        btnOAuth.disabled = false;
        break;
      case "keySaved":
        $("apiKey").value = "";
        $("apiKeyEdit").value = "";
        $("btnConnect").disabled = false;
        if (msg.source === "settings") {
          settingsStatus.className = "status ok";
          settingsStatus.textContent = msg.validated
            ? tr("apiKeySavedValidated", "API key saved, validated and working.")
            : tr("apiKeySavedUnvalidated", "API key saved. It has not been validated yet.");
        } else {
          connectStatus.className = "status ok";
          connectStatus.textContent = msg.validated
            ? tr("apiKeySavedValidated", "API key saved, validated and working.")
            : tr("apiKeySavedUnvalidated", "API key saved. It has not been validated yet.");
        }
        break;
      case "apiKeyTest":
        settingsStatus.className = msg.ok ? "status ok" : "status err";
        settingsStatus.textContent = msg.ok
          ? tr("apiKeyValidated", "API key validated and working.")
          : (msg.message || tr("apiKeyValidationFailed", "API key validation failed."));
        $("btnTestKey").disabled = false;
        break;
      case "authModeChanged":
        settingsStatus.className = "status ok";
        settingsStatus.textContent = tr("activeAuthChanged", "Active authentication method changed.");
        break;
      case "providerAuthChanged":
        connectStatus.className = "status ok";
        connectStatus.textContent = `${msg.providerId === "openrouter" ? "OpenRouter" : "xAI"} ${msg.connected ? "connected" : "disconnected"}.`;
        settingsStatus.className = "status ok";
        settingsStatus.textContent = connectStatus.textContent;
        break;
      case "keyError":
        connectStatus.className = "status err";
        connectStatus.textContent = msg.message || "Error";
        settingsStatus.className = "status err";
        settingsStatus.textContent = msg.message || "Error";
        $("btnConnect").disabled = false;
        break;
      case "loggedOut":
        activeThreadId = undefined;
        threadList = [];
        setHistoryOpen(false);
        clearMessages();
        renderHistoryList();
        setAuthGate(false);
        showChat();
        closeConnect();
        connectStatus.className = "status";
        connectStatus.textContent = tr("sessionClosed", "Session closed.");
        break;
      case "workStatus": {
        // Don't interrupt the soft "preparing" pulse with noisy tool labels (simple mode)
        const phaseKey = {
          start: "workPhaseStart",
          look: "workPhaseLook",
          read: "workPhaseRead",
          write: "workPhaseWrite",
          delete: "workPhaseDelete",
          run: "workPhaseRun",
          wait: "workPhaseWait",
          wrap: "workPhasePrepare",
          think: "workPhaseThink",
          prepare: "workPhasePrepare",
          cancel: "cancelling",
        };
        const pk = msg.phase && phaseKey[msg.phase];
        let phrase = pk
          ? tr(pk, msg.text || tr("working", "Thinking…"))
          : msg.text || tr("working", "Thinking…");
        // Never show "closing / wrapping" wording even if host sends old English
        if (/cerrando|wrapping|finaliz|bient[oô]t fini|即将完成/i.test(phrase)) {
          phrase = tr("workPhasePrepare", "Preparing reply…");
        }
        if (msg.agentMode === "detailed" && msg.text) {
          phrase = msg.text;
        }
        // If we already started buffering the answer, keep the soft prepare pulse
        if (pendingReply && msg.phase !== "wait" && msg.agentMode !== "detailed") {
          startReplyStatusPulse();
          break;
        }
        setWorkingStatus(phrase, msg.level || "info", msg.phase);
        break;
      }
      case "clearEphemeral":
        // Drop any partial live bubble (we prefer buffer-until-ready)
        discardEphemeralAssistant(true);
        pendingReply = "";
        break;
      case "filesChanged":
        showFilesChanged(msg.files || [], !!msg.live, msg.turnId);
        break;
      case "revertCheckpointDone": {
        const btn = document.querySelector('.files-revert[data-turn-id="' + String(msg.turnId || "") + '"]');
        if (btn) {
          btn.disabled = false;
          if (msg.ok) {
            btn.textContent = tr("filesRevertDone", "Reverted");
            btn.disabled = true;
          } else {
            btn.textContent = tr("filesRevert", "Revert this turn's changes");
            addToolEvent(tr("filesRevertFailed", "Could not revert some files."), "fail");
          }
        }
        break;
      }
      case "streamDelta": {
        const chunk = msg.text || "";
        if (!chunk) break;
        pendingReply += chunk;
        renderLiveReplySoon();
        break;
      }
      case "streamFinalize":
        // Handled on streamDone (full render at once)
        break;
      case "toolEvent":
        addToolEvent(msg.text || "", msg.level);
        break;
      case "toolApprove":
        addApproveCard(msg);
        break;
      case "toolAudit":
        addOrUpdateToolAudit(msg);
        break;
      case "contextUsage":
        setContextMeter(msg.context);
        break;
      case "contextCompaction": {
        const button = $("btnCompactContext"); if (button) button.disabled = !!msg.loading;
        if (msg.message) addToolEvent(msg.message, msg.ok === false ? "fail" : "ok");
        break;
      }
      case "streamDone": {
        clearCancelWatch();
        if (msg.providerId || msg.model) {
          activeResponseMeta = {
            providerId: msg.providerId || activeResponseMeta.providerId,
            model: msg.model || activeResponseMeta.model,
          };
        }
        if (msg.cancelled) {
          stopReplyStatusPulse();
          clearWorkingStatus();
          const note = tr("cancelled", "Cancelled.");
          if (pendingReply.trim()) {
            pendingReply += "\n\n" + note;
            flushPendingReply();
          } else if (assistantEl && (assistantEl.dataset.raw || "").trim()) {
            updateAssistantMarkdown();
            finishCurrentTurn(assistantEl.dataset.raw || "");
          } else {
            addMsg("assistant", note, true);
            finishCurrentTurn(note);
          }
          setStreaming(false);
          assistantEl = null;
          pendingReply = "";
          setTimeout(() => processNextInQueue(), 40);
          break;
        }
        // Reveal fully rendered answer in one step
        if (pendingReply.trim()) {
          flushPendingReply();
        } else if (assistantEl && (assistantEl.dataset.raw || "").trim()) {
          updateAssistantMarkdown();
          finishCurrentTurn(assistantEl.dataset.raw || "");
          clearWorkingStatus();
        } else {
          clearWorkingStatus();
          finishCurrentTurn(currentTurnEl?.dataset?.answer || "");
        }
        setStreaming(false);
        assistantEl = null;
        pendingReply = "";
        if (msg.planMode) {
          addPlanBuildCard();
        }
        // CLI-style: run next queued prompt automatically
        setTimeout(() => processNextInQueue(), 40);
        break;
      }
      case "streamError":
        clearCancelWatch();
        stopReplyStatusPulse();
        clearWorkingStatus();
        setStreaming(false);
        if (pendingReply.trim()) {
          // Show what we got + error note
          pendingReply +=
            "\n\n" + (msg.message || tr("toolFailed", "Could not complete that step."));
          flushPendingReply();
        } else {
          addMsg("assistant", msg.message || "Error", true);
          finishCurrentTurn(msg.message || "Error");
        }
        assistantEl = null;
        pendingReply = "";
        setTimeout(() => processNextInQueue(), 40);
        break;
    }
  });

  vscode.postMessage({ type: "ready" });
})();
