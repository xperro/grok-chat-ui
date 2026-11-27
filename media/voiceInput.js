/* global acquireVsCodeApi */
/**
 * Voice input for the Grok Chat composer.
 *
 * VS Code webviews block getUserMedia. On Windows we use host-side
 * System.Speech (Spanish when the language pack is installed).
 */
(function () {
  const $ = (id) => document.getElementById(id);

  /** @type {Record<string, string>} */
  let i18n = {};
  let voiceLocale = "es-ES";
  let voiceListening = false;
  let voiceState = "idle";
  /** Baseline text when a partial hypothesis starts. */
  let voiceBase = "";
  /** True while host System.Speech session is active. */
  let hostMode = false;

  function tr(key, fallback) {
    return (i18n && i18n[key]) || fallback || key;
  }

  function post(msg) {
    try {
      if (typeof window.__xgrokPost === "function") {
        window.__xgrokPost(msg);
      }
    } catch (_) {
      /* ignore */
    }
  }

  function speechLangFromUi(locale) {
    const raw = String(locale || "en").toLowerCase();
    // México first — matches free Windows “Español (México)” speech packs.
    if (raw.startsWith("es")) return "es-MX";
    if (raw.startsWith("zh")) return "zh-CN";
    if (raw.startsWith("pt")) return "pt-BR";
    if (raw.startsWith("fr")) return "fr-FR";
    return "en-US";
  }

  function autoresizeInput(input) {
    if (!input) return;
    input.style.height = "auto";
    const maxPx = Math.floor(window.innerHeight * 0.4);
    const next = Math.min(input.scrollHeight, maxPx);
    input.style.height = Math.max(44, next) + "px";
  }

  function updateVoiceUi(extraTitle) {
    const btn = $("btnMic");
    if (!btn) return;
    const status = $("voiceStatus");
    btn.classList.remove(
      "voice-unsupported",
      "connecting",
      "listening",
      "stopping",
      "voice-error"
    );
    const composer =
      typeof document.querySelector === "function"
        ? document.querySelector(".composer")
        : null;
    const authLocked = composer?.classList.contains("auth-locked");
    btn.disabled = voiceState === "stopping" || !!authLocked;
    if (voiceState === "connecting") {
      btn.classList.add("connecting");
      btn.setAttribute("aria-pressed", "true");
      const msg = extraTitle || tr("voiceConnecting", "Opening microphone…");
      btn.setAttribute("title", msg);
      btn.setAttribute("aria-label", msg);
      if (status) {
        status.textContent = msg;
        status.className = "voice-status processing";
      }
    } else if (voiceState === "listening") {
      btn.classList.add("listening");
      btn.setAttribute("aria-pressed", "true");
      const msg =
        extraTitle || tr("voiceListening", "Listening… tap to stop");
      btn.setAttribute("title", msg);
      btn.setAttribute("aria-label", msg);
      if (status) {
        status.textContent = msg;
        status.className = "voice-status listening";
      }
    } else if (voiceState === "stopping") {
      btn.classList.add("stopping");
      btn.setAttribute("aria-pressed", "true");
      const msg = extraTitle || tr("voiceProcessing", "Processing voice input…");
      btn.setAttribute("title", msg);
      btn.setAttribute("aria-label", msg);
      if (status) {
        status.textContent = msg;
        status.className = "voice-status processing";
      }
    } else if (voiceState === "error") {
      btn.classList.add("voice-error");
      btn.setAttribute("aria-pressed", "false");
      const msg = extraTitle || tr("voiceError", "Voice input failed.");
      btn.setAttribute("title", msg);
      btn.setAttribute("aria-label", msg);
      if (status) {
        status.textContent = msg;
        status.className = "voice-status error";
      }
    } else {
      btn.setAttribute("aria-pressed", "false");
      const msg =
        extraTitle || tr("voiceMic", "Voice input — tap to speak");
      btn.setAttribute("title", msg);
      btn.setAttribute("aria-label", msg);
      if (status) {
        status.textContent = tr("voiceReady", "Voice ready");
        status.className = "voice-status";
      }
    }
  }

  function stopVoiceInput() {
    if (voiceState === "stopping" || voiceState === "idle") return;
    if (hostMode || voiceListening || voiceState === "connecting") {
      post({ type: "voiceStop" });
    }
    voiceState = "stopping";
    updateVoiceUi(tr("voiceProcessing", "Processing voice input…"));
  }

  function applyPartial(text) {
    const input = $("input");
    if (!input) return;
    const piece = String(text || "").trim();
    if (!piece) return;
    const base = voiceBase;
    input.value = base
      ? base.replace(/\s+$/, "") + " " + piece
      : piece;
    autoresizeInput(input);
  }

  function applyFinal(text) {
    const input = $("input");
    if (!input) return;
    const piece = String(text || "").trim();
    if (!piece) return;
    const base = voiceBase || input.value || "";
    const next = base
      ? base.replace(/\s+$/, "") + (piece ? " " + piece : "")
      : piece;
    input.value = next;
    voiceBase = next;
    autoresizeInput(input);
    if (input) input.focus();
  }

  function startVoiceInput() {
    const input = $("input");
    if (input) {
      input.focus();
      voiceBase = input.value || "";
    } else {
      voiceBase = "";
    }
    hostMode = true;
    voiceListening = false;
    voiceState = "connecting";
    updateVoiceUi(tr("voiceConnecting", "Opening microphone…"));
    post({ type: "voiceStart", lang: voiceLocale });
  }

  function toggleVoiceInput() {
    if (voiceState === "connecting" || voiceState === "listening") stopVoiceInput();
    else if (voiceState === "stopping") return;
    else startVoiceInput();
  }

  function wire() {
    const btn = $("btnMic");
    if (btn && btn.dataset.voiceBound !== "1") {
      btn.dataset.voiceBound = "1";
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleVoiceInput();
      });
    }
    const send = $("send");
    if (send && send.dataset.voiceBound !== "1") {
      send.dataset.voiceBound = "1";
      send.addEventListener(
        "click",
        () => {
          if (voiceListening) stopVoiceInput();
        },
        true
      );
    }
    const input = $("input");
    if (input && input.dataset.voiceBound !== "1") {
      input.dataset.voiceBound = "1";
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && voiceListening) {
          stopVoiceInput();
        }
      });
    }
    updateVoiceUi();
  }

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "state") {
      if (msg.i18n && typeof msg.i18n === "object") {
        i18n = msg.i18n;
      }
      const langPref = msg.language || msg.locale || "auto";
      const resolved =
        msg.locale || (langPref !== "auto" ? langPref : "en");
      voiceLocale = speechLangFromUi(resolved);
      updateVoiceUi();
      return;
    }

    if (msg.type === "voicePartial") {
      if (!voiceListening) {
        voiceListening = true;
        hostMode = true;
      }
      voiceState = "listening";
      updateVoiceUi();
      applyPartial(msg.text);
      return;
    }

    if (msg.type === "voiceFinal") {
      if (!voiceListening) {
        voiceListening = true;
        hostMode = true;
      }
      if (voiceState !== "stopping") {
        voiceState = "listening";
        updateVoiceUi();
      }
      applyFinal(msg.text);
      return;
    }

    if (msg.type === "voiceSubmit") {
      const text = String(msg.text || "").trim();
      if (text && typeof window.__xgrokSendVoice === "function") {
        window.__xgrokSendVoice(text);
      }
      const input = $("input");
      voiceBase = input ? input.value || "" : "";
      return;
    }

    if (msg.type === "voiceState") {
      const allowed = ["idle", "connecting", "listening", "stopping", "error"];
      if (!allowed.includes(msg.status)) return;
      voiceState = msg.status;
      voiceListening = voiceState === "listening";
      hostMode = voiceState === "connecting" || voiceState === "listening";
      if (voiceState === "idle" || voiceState === "error") voiceBase = "";
      updateVoiceUi(msg.message);
      return;
    }

    if (msg.type === "voiceHostStatus") {
      if (msg.listening) {
        hostMode = true;
        voiceListening = true;
        voiceState = "listening";
        updateVoiceUi(
          msg.message ||
            tr("voiceOsDictation", "Speak now… tap mic to stop")
        );
      } else {
        voiceListening = false;
        hostMode = false;
        voiceState = "idle";
        updateVoiceUi(
          msg.message || tr("voiceMic", "Voice input — tap to speak")
        );
      }
      return;
    }

    if (msg.type === "voicePrepareDictation") {
      const input = $("input");
      if (input) input.focus();
      // Wait for the webview to paint the focus before Windows receives Win+H.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (input) input.focus();
          post({
            type: "voiceInputReady",
            requestId: String(msg.requestId || ""),
          });
        });
      });
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wire);
  } else {
    wire();
  }
})();
