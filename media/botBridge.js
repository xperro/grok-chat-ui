(() => {
  "use strict";
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const originals = new Map([...document.querySelectorAll("[data-copy]")].map((el) => [el.dataset.copy, el.textContent]));
  const es = {
    eyebrow: "TU PROYECTO, CONECTADO", lead: "Elige qué compartir. Mantén el control de cada acción.",
    workspaceNotice: "Abre una carpeta de proyecto local para comenzar.", trustNotice: "Confirma que confías en este proyecto antes de compartir archivos.", trust: "Revisar confianza",
    filesTitle: "Elige tus archivos", filesHint: "Solo se podrán leer estos archivos. Puedes cambiar la selección antes de conectar.", emptyFiles: "Todavía no compartes nada. Empieza con unos pocos archivos.", pickFiles: "Elegir archivos…", fileLimit: "Hasta 40 archivos de texto, de 100 KB cada uno. Las credenciales y los archivos fuera del proyecto quedan protegidos.",
    permissionsTitle: "Define los permisos", permissionsHint: "La lectura está habilitada. Tú eliges todo lo demás.", allowEdits: "Permitir que Bot proponga cambios", editsHint: "Revisa la vista previa y aprueba cada cambio en VS Code antes de aplicarlo.",
    tasksTitle: "Tareas que Bot puede solicitar", refreshTasks: "Actualizar", tasksHint: "Elige tareas existentes del proyecto. Cada ejecución pide tu aprobación y puede acceder al proyecto completo.", emptyTasks: "No encontramos tareas del proyecto. Puedes conectar y compartir archivos igualmente.",
    connectionTitle: "Conecta con Grok Bot", connectionHint: "Elige desde dónde quieres conectarte.", cloud: "Grok Bot en la nube", cloudHint: "Preparamos una dirección segura temporal automáticamente. Sin terminal ni cuenta de Cloudflare.", local: "Solo en este computador", localHint: "Para una aplicación MCP local. Un Bot en la nube no puede acceder a esta dirección.",
    advanced: "Ya tengo una conexión HTTPS", custom: "Usar mi propia dirección", publicAddress: "Dirección HTTPS", cloudConsent: "El acceso remoto utiliza Cloudflare. La primera conexión descarga y verifica su componente oficial. Para conectarse también se necesita tu clave privada. La dirección temporal deja de funcionar al desconectar.",
    start: "Preparar conexión", stop: "Desconectar", readyTitle: "Tu conexión está lista", connectInstructions: "Abre grok.com/connectors → Nuevo conector → Personalizado. Introduce la dirección MCP y copia los campos OAuth de abajo en el formulario de Grok.", connectionAddress: "Dirección de conexión", copyUrl: "Copiar dirección", privateKey: "Clave privada", copyKey: "Copiar clave", keyHint: "Para clientes que admiten un token Bearer fijo. Esta clave no es el secreto de cliente OAuth.",
    clientId: "ID de cliente", clientSecretLabel: "Secreto de cliente", copyValue: "Copiar", copySecret: "Copiar secreto", secretHint: "Úsalo solo en el campo Secreto de cliente. Déjalo vacío si eliges ninguno (solo PKCE).", authorizeEndpoint: "Endpoint de autorización", tokenEndpoint: "Endpoint de token", scope: "Ámbitos", manualBearer: "Clave Bearer manual para otros clientes MCP",
    oauthMethod: "Método de autenticación con token: ninguno (solo PKCE, recomendado), con el secreto de cliente vacío. Si usas el secreto, selecciona client_secret_post o client_secret_basic. Siempre se requiere PKCE S256.",
    instruction1: "Copia la dirección y los campos OAuth en el conector personalizado de grok.com/connectors.", instruction2: "Pulsa Guardar y conectar; después aprueba el acceso en la confirmación de VS Code.", instruction3: "Pide a Bot que liste los archivos compartidos. Si reinicias la conexión, actualiza la dirección y las credenciales OAuth en Grok.", availability: "Las opciones de conector personalizado y autenticación dependen de tu cuenta de Grok Bot.",
    openGrok: "Abrir conectores de Grok ↗", testConnection: "Probar conexión", keepOpen: "Mantén VS Code abierto mientras Bot trabaja. Puedes volver a esta pantalla para desconectar.", footer: "Tu inicio de sesión del chat es independiente. No se comparte ninguna clave de xAI ni de OpenRouter.",
  };
  const errors = {
    BRIDGE_STOP_TO_EDIT: ["Disconnect before changing your selection.", "Desconecta antes de cambiar la selección."],
    BRIDGE_TRUST: ["Review workspace trust before connecting.", "Revisa la confianza del proyecto antes de conectar."],
    BRIDGE_WORKSPACE: ["Open a local project folder first.", "Primero abre una carpeta de proyecto local."],
    BRIDGE_FILES: ["Choose at least one file to share.", "Elige al menos un archivo para compartir."],
    BRIDGE_FILES_SKIPPED: ["Some files could not be added. Choose text files inside your project, up to 100 KB each, without credentials.", "Algunos archivos no se pudieron agregar. Elige archivos de texto del proyecto, de hasta 100 KB y sin credenciales."],
    BRIDGE_FILES_INVALID: ["Some selected files changed or are no longer available. Remove them and choose your files again.", "Algunos archivos seleccionados cambiaron o ya no están disponibles. Quítalos y vuelve a elegirlos."],
    BRIDGE_ADDRESS: ["Enter an HTTPS address without passwords or query parameters.", "Introduce una dirección HTTPS sin contraseñas ni parámetros adicionales."],
    BRIDGE_TASK: ["Refresh project tasks and select them again.", "Actualiza las tareas del proyecto y vuelve a seleccionarlas."],
    BRIDGE_NOT_RUNNING: ["Prepare the connection first.", "Primero prepara la conexión."],
    BRIDGE_TEST: ["The address is not responding yet. Wait a moment and try again. For your own HTTPS address, check its connection service.", "La dirección todavía no responde. Espera un momento y vuelve a probar. Si usas tu propia dirección HTTPS, revisa su servicio de conexión."],
    TUNNEL_PLATFORM: ["Automatic remote access is not available on this system. Use a local connection or your own HTTPS address.", "El acceso remoto automático no está disponible en este sistema. Usa una conexión local o tu propia dirección HTTPS."],
    TUNNEL_CHECKSUM: ["The download could not be verified and was not executed. Try again.", "No se pudo verificar la descarga y no se ejecutó. Vuelve a intentarlo."],
    TUNNEL_DISCONNECTED: ["Remote access ended. Prepare a new connection and update the address in Grok Bot.", "Terminó el acceso remoto. Prepara otra conexión y actualiza la dirección en Grok Bot."],
    TUNNEL_DOWNLOAD: ["Could not download the connection component. Check your internet connection and try again.", "No pudimos descargar el componente de conexión. Revisa internet y vuelve a intentarlo."],
    TUNNEL_TIMEOUT: ["Remote access took too long to start. Check your internet connection and try again.", "El acceso remoto tardó demasiado en iniciar. Revisa internet y vuelve a intentarlo."],
    TUNNEL_START: ["Could not start remote access. Check whether your firewall or antivirus blocked Cloudflare, then try again.", "No pudimos iniciar el acceso remoto. Revisa si el firewall o antivirus bloqueó Cloudflare y vuelve a intentarlo."],
  };
  let spanish = false, state, initialized = false, lastPhase;
  let taskSignature = "";
  const say = (en, translated) => spanish ? translated : en;
  const send = (type, data = {}) => vscode.postMessage({ type, ...data });
  const configure = (start = false) => {
    const mode = document.querySelector('input[name="connection"]:checked')?.value || "cloud";
    send("configure", { allowEdits: $("allowEdits").checked, taskIds: [...document.querySelectorAll("[data-task]:checked")].map((el) => el.dataset.task), mode, publicOrigin: $("publicOrigin").value.trim(), ...(start ? { start: true } : {}) });
  };
  const connectionChoice = () => {
    const mode = document.querySelector('input[name="connection"]:checked')?.value;
    $("cloudConsent").hidden = mode !== "cloud";
    $("publicOrigin").disabled = state?.phase !== "stopped" || mode !== "custom";
    if (mode === "custom") $("advanced").open = true;
  };
  function render(next, locale) {
    state = next; spanish = locale === "es";
    document.documentElement.lang = spanish ? "es" : "en";
    document.querySelectorAll("[data-copy]").forEach((el) => { el.textContent = spanish ? es[el.dataset.copy] || originals.get(el.dataset.copy) : originals.get(el.dataset.copy); });
    const stopped = state.phase === "stopped", running = state.phase === "running";
    const reset = !initialized || stopped && lastPhase && lastPhase !== "stopped";
    $("workspaceNotice").hidden = state.workspace;
    $("trustNotice").hidden = state.trusted || !state.workspace;
    const statuses = { stopped: say("Not connected", "Sin conexión"), starting: say("Preparing…", "Preparando…"), running: say("Ready to connect", "Lista para conectar"), stopping: say("Disconnecting…", "Desconectando…") };
    $("status").textContent = statuses[state.phase]; $("status").classList.toggle("active", running);
    const fileList = $("fileList"); fileList.replaceChildren();
    for (const [index, file] of state.setup.paths.entries()) {
      const row = document.createElement("div"); row.className = "file-item";
      const label = document.createElement("span"); label.textContent = file;
      const remove = document.createElement("button"); remove.className = "remove"; remove.textContent = "×"; remove.disabled = !stopped;
      remove.setAttribute("aria-label", say("Stop sharing ", "Dejar de compartir ") + file); remove.addEventListener("click", () => send("removeFile", { index }));
      row.append(label, remove); fileList.append(row);
    }
    $("emptyFiles").hidden = state.setup.paths.length > 0;
    $("fileCount").textContent = `${state.setup.paths.length} / 40 ${say("files", "archivos")}`;
    $("pickFiles").disabled = !stopped || !state.workspace || !state.trusted || state.setup.paths.length >= 40;
    if (reset) {
      $("allowEdits").checked = state.setup.allowEdits;
      document.querySelectorAll('input[name="connection"]').forEach((el) => { el.checked = el.value === state.setup.mode; });
      $("publicOrigin").value = state.setup.publicOrigin;
    }
    const signature = JSON.stringify([spanish, state.tasks.map((task) => task.id)]);
    if (signature !== taskSignature || reset) {
      const selected = reset ? state.setup.taskIds : [...document.querySelectorAll("[data-task]:checked")].map((el) => el.dataset.task);
      const list = $("taskList"); list.replaceChildren();
      for (const task of state.tasks) {
        const label = document.createElement("label"); label.className = "option";
        const input = document.createElement("input"); input.type = "checkbox"; input.dataset.task = task.id; input.checked = selected.includes(task.id); input.addEventListener("change", () => {
          if (document.querySelectorAll("[data-task]:checked").length > 30) { input.checked = false; return; }
          configure();
        });
        const name = task.id.replace(/^(npm|saved):/, "");
        const names = { test: say("Run tests", "Ejecutar pruebas"), "test:integration": say("Run integration tests", "Pruebas de integración"), typecheck: say("Check types", "Verificar tipos"), build: say("Build project", "Compilar proyecto"), lint: say("Check code style", "Revisar estilo del código"), start: say("Start application", "Iniciar aplicación"), package: say("Create package", "Crear paquete") };
        const text = document.createElement("span");
        const title = document.createElement("strong"); title.textContent = names[name] || name;
        text.append(title);
        if (names[name]) { const detail = document.createElement("small"); detail.textContent = name; text.append(detail); }
        label.append(input, text); list.append(label);
      }
      taskSignature = signature;
    }
    $("emptyTasks").hidden = state.tasks.length > 0;
    $("allowEdits").disabled = !stopped;
    document.querySelectorAll('[name="connection"], [data-task]').forEach((el) => { el.disabled = !stopped; });
    $("refreshTasks").disabled = !stopped;
    $("start").hidden = !stopped;
    $("start").disabled = !state.workspace || !state.trusted || !state.setup.paths.length;
    $("stop").hidden = stopped;
    $("stop").disabled = state.phase === "stopping";
    $("connectionCard").hidden = !running;
    $("connectionUrl").value = state.url;
    const origin = state.url ? new URL(state.url).origin : "";
    $("oauthClientId").value = state.oauthClientId || "";
    $("oauthAuthorize").value = origin ? `${origin}/authorize` : "";
    $("oauthToken").value = origin ? `${origin}/token` : "";
    $("testConnection").disabled = !running || state.progress === "testing";
    $("connectionHealth").textContent = state.received ? say("This connection has received activity.", "Esta conexión ya recibió actividad.") : state.tested ? say("Address verified. Ready for Grok Bot.", "Dirección verificada. Lista para Grok Bot.") : "";
    let progress = "";
    if (state.progress.startsWith("download:")) progress = say("Downloading the verified connection component… ", "Descargando el componente de conexión verificado… ") + state.progress.split(":")[1] + "%";
    else if (state.progress === "connecting") progress = say("Preparing your secure address…", "Preparando tu dirección segura…");
    else if (state.progress === "preparing") progress = say("Checking your selected files…", "Comprobando los archivos seleccionados…");
    else if (state.progress === "testing") progress = say("Testing the connection…", "Probando la conexión…");
    $("progress").textContent = progress;
    const feedback = $("feedback"); feedback.hidden = !state.error && !state.notice; feedback.classList.toggle("error", !!state.error);
    const notices = { COPIED_URL: say("Address copied.", "Dirección copiada."), COPIED_KEY: say("Private key copied. Paste it only in the connector's authentication form.", "Clave privada copiada. Pégala solo en el formulario de autenticación del conector."), CONNECTION_OK: say("Connection verified.", "Conexión verificada.") };
    feedback.textContent = state.error ? (errors[state.error] || ["Could not prepare the connection. Check your selected files and try again.", "No pudimos preparar la conexión. Revisa los archivos seleccionados y vuelve a intentarlo."])[spanish ? 1 : 0] : notices[state.notice] || "";
    initialized = true; lastPhase = state.phase; connectionChoice();
  }
  $("allowEdits").addEventListener("change", () => configure());
  $("publicOrigin").addEventListener("change", () => configure());
  document.querySelectorAll('[name="connection"]').forEach((input) => input.addEventListener("change", () => { connectionChoice(); configure(); }));
  $("start").addEventListener("click", () => { $("start").disabled = true; configure(true); });
  for (const id of ["pickFiles", "stop", "copyUrl", "copyKey", "copyClientId", "copyClientSecret", "copyAuthorize", "copyToken", "copyScope", "testConnection", "openGrok", "refreshTasks"]) $(id).addEventListener("click", () => send(id));
  $("trust").addEventListener("click", () => send("trustWorkspace"));
  window.addEventListener("message", (event) => { const message = event.data; if (message?.type === "state" && message.state) render(message.state, message.locale); });
  send("ready");
})();
