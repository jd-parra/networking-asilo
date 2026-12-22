"use strict";

window.asiloListo = true;

const byId = id => document.getElementById(id);
const control = Boolean(byId("reset"));
const feedback = byId("feedback");
const SLUG = location.pathname.match(/^\/e\/([a-z0-9][a-z0-9-]*)/)?.[1] ?? "";
const API = "/api/e/" + SLUG + "/";
const BASE = "/e/" + SLUG + "/";
let code = location.hash.slice(1);
let last = "";
let busy = false;
let revision = 0;
let currentProfile;
let brandingApplied = "";
let prefilled = false;
let googleInit;
const tabs = [...document.querySelectorAll("#badge-tabs [role=tab]")];
let activeTab = "badge-tab";
let draftStarted = false;

function applyBranding(evento) {
  const snapshot = JSON.stringify(evento);
  if (!evento || snapshot === brandingApplied) return null;
  brandingApplied = snapshot;
  return window.asiloMarca?.(evento);
}

function showTab(id) {
  activeTab = id;
  byId("request-alert").hidden = id === "contacts-tab" || !currentProfile?.recibidas?.length;
  for (const tab of tabs) {
    const selected = tab.id === id;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    byId(tab.getAttribute("aria-controls")).hidden = !selected;
  }
  if (id === "edit" && !draftStarted) {
    byId("name").value = currentProfile.name;
    byId("profession").value = currentProfile.profesion || "";
    byId("interest").value = currentProfile.interes || "";
    fillPhone(currentProfile.whatsapp);
    clearFormErrors();
    draftStarted = true;
  }
}

function button(text, action, id) {
  const node = document.createElement("button");
  node.className = action === "aceptar" || action === "solicitar" ? "monitor-primary" : "monitor-secondary";
  node.textContent = text;
  node.onclick = () => submit({accion: action, id, codigo: code});
  return node;
}

function showBadgeDetails(container, badge) {
  if (!badge) return;
  for (const text of [badge.profesion, badge.interes && "Me interesa hablar de " + badge.interes]) {
    if (!text) continue;
    const detail = document.createElement("p");
    detail.textContent = text;
    container.append(detail);
  }
}

function addChat(container, item) {
  if (item.whatsapp) {
    const chat = document.createElement("a");
    chat.className = "whatsapp-link";
    chat.href = "https://wa.me/" + item.whatsapp;
    chat.target = "_blank";
    chat.rel = "noopener noreferrer";
    chat.textContent = "Escribirle por WhatsApp";
    chat.setAttribute("aria-label", "Escribirle por WhatsApp a " + item.nombre);
    container.append(chat);
  }
}

function renderGoogle(state) {
  const show = Boolean(state.google);
  for (const el of document.querySelectorAll("[data-cuenta='editor']")) el.hidden = !show || Boolean(state.id);
  for (const el of document.querySelectorAll("[data-cuenta='perfil']")) el.hidden = !show || !state.id || Boolean(state.cuenta);
  for (const el of document.querySelectorAll(".cuenta-status")) {
    el.textContent = state.cuenta ? "Conectado con Google · " + (state.cuenta.email || state.cuenta.nombre) : "";
  }
  document.querySelector("[data-cuenta='editor']")?.classList.toggle("connected", Boolean(state.cuenta));
  if (show) initGoogle(state.google);
  if (!state.id && state.cuenta && !prefilled) {
    prefilled = true;
    byId("name").value ||= state.cuenta.nombre || "";
    byId("profession").value ||= state.cuenta.profesion || "";
    byId("interest").value ||= state.cuenta.interes || "";
    byId("email").value ||= state.cuenta.email || "";
    if (state.cuenta.whatsapp) fillPhone(state.cuenta.whatsapp);
  }
}

function initGoogle(clientId) {
  for (const el of document.querySelectorAll("[data-google]")) {
    if (!el.firstElementChild) {
      const sk = document.createElement("div");
      sk.className = "sk sk-google";
      el.append(sk);
    }
  }
  googleInit ??= new Promise(resolve => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = resolve;
    script.onerror = resolve;
    document.head.append(script);
  }).then(() => {
    if (!window.google?.accounts?.id) {
      for (const el of document.querySelectorAll("[data-google] .sk")) el.remove();
      for (const el of document.querySelectorAll(".cuenta-status")) el.textContent = "Google no está disponible.";
      return;
    }
    google.accounts.id.initialize({ client_id: clientId, callback: onGoogle });
    for (const el of document.querySelectorAll("[data-google]")) {
      el.querySelector(".sk")?.remove();
      google.accounts.id.renderButton(el, { theme:"outline", size:"large", text:"continue_with", locale:"es",
        width:Math.min(400, el.clientWidth || 300) });
    }
  });
}

async function onGoogle({ credential }) {
  const statuses = document.querySelectorAll(".cuenta-status");
  for (const el of statuses) el.textContent = "Verificando…";
  try {
    const response = await fetch("/api/auth/google", {
      method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({credential})
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "No se pudo verificar Google.");
    prefilled = false;
    last = "";
    await refresh();
  } catch (error) {
    for (const el of statuses) el.textContent = error.message;
  }
}

function renderProfile(state) {
  const dinamicas = { ranking:true, misiones:true, whatsapp:true, ...(state.evento?.branding?.dinamicas ?? {}) };
  applyBranding(state.evento);
  renderGoogle(state);
  const phoneField = document.querySelector(".phone-field");
  if (phoneField) phoneField.hidden = !dinamicas.whatsapp;
  const askEmail = Boolean(state.evento?.luma) && !state.id;
  byId("email-field").hidden = !askEmail;
  byId("email").disabled = !askEmail;
  const previousRequests = new Set(currentProfile?.recibidas?.map(item => item.id));
  currentProfile = state;
  byId("badge-tabs").hidden = !state.id;
  byId("name").disabled = Boolean(state.id);
  byId("cancel-edit").hidden = !state.id;
  byId("save").textContent = state.id ? "Guardar cambios" : "Crear gafete";
  byId("register").querySelector("h1").textContent = state.id ? "Editar gafete" : "Tu gafete";
  if (!state.id) {
    activeTab = "badge-tab";
    draftStarted = false;
    byId("editor").hidden = false;
    byId("editor").removeAttribute("role");
    byId("editor").removeAttribute("aria-labelledby");
    byId("profile").hidden = byId("directory").hidden = byId("request-alert").hidden = true;
    return;
  }
  byId("editor").setAttribute("role", "tabpanel");
  byId("editor").setAttribute("aria-labelledby", "edit");
  showTab(activeTab);
  const requests = state.recibidas.length;
  byId("requests").hidden = !requests;
  byId("requests").textContent = requests || "";
  byId("contacts-tab").setAttribute("aria-label", requests
    ? "Contactos, " + requests + (requests === 1 ? " solicitud recibida" : " solicitudes recibidas")
    : "Contactos");
  renderMission(state.mision);
  const incoming = state.recibidas.filter(item => !previousRequests.has(item.id));
  if (incoming.length) {
    byId("request-announcement").textContent = incoming.length === 1
      ? incoming[0].nombre + " te envió una solicitud."
      : "Recibiste " + incoming.length + " solicitudes nuevas.";
  } else if (!requests) {
    byId("request-announcement").textContent = "";
  }
  byId("request-alert-text").textContent = requests === 1 ? "Tienes 1 solicitud recibida" : "Tienes " + requests + " solicitudes recibidas";
  byId("received-count").textContent = requests;
  byId("sent-count").textContent = state.enviadas.length;
  byId("inbox-empty").hidden = Boolean(requests);
  byId("outbox-empty").hidden = Boolean(state.enviadas.length);
  byId("who").textContent = state.name;
  byId("role").textContent = state.profesion || "";
  byId("topic").textContent = state.interes ? "Hablemos de " + state.interes : "";
  byId("stats").textContent = state.count == null ? "" :
    state.count + (state.count === 1 ? " conexión" : " conexiones") +
    (state.count ? " · Puesto " + state.puesto : "");
  if (!byId("personal").src) byId("personal").src = BASE + "personal.png";

  const invite = byId("invite");
  invite.textContent = state.aviso || "";
  if (state.destino) {
    invite.textContent = "¿Conectar con " + state.destino + "?";
    showBadgeDetails(invite, state.gafete);
    invite.append(button("Enviar solicitud", "solicitar"));
  }
  const matched = state.contactos.find(item => item.id === state.contacto);
  if (matched) {
    invite.textContent = matched.nombre + " ya está en tus contactos.";
    addChat(invite, matched);
  }
  byId("received-requests").replaceChildren(...state.recibidas.map(item => {
    const row = document.createElement("li");
    const name = document.createElement("strong");
    name.textContent = item.nombre;
    row.append(name);
    showBadgeDetails(row, item);
    row.append(button("Guardar contacto", "aceptar", item.id), button("Rechazar", "rechazar", item.id));
    return row;
  }));
  byId("sent-requests").replaceChildren(...state.enviadas.map(item => {
    const row = document.createElement("li");
    const detail = document.createElement("p");
    detail.textContent = "Esperando respuesta de " + item.nombre + ".";
    row.append(detail, button("Cancelar solicitud", "cancelar", item.id));
    return row;
  }));
  const list = byId("contacts");
  list.replaceChildren();
  for (const item of state.contactos) {
    const li = document.createElement("li");
    li.textContent = item.nombre;
    showBadgeDetails(li, item);
    addChat(li, item);
    list.append(li);
  }
  if (!state.count) list.textContent = "Aquí verás los gafetes que guardes durante esta ronda.";
}

function renderMission(mission) {
  const card = byId("current-mission");
  card.hidden = !mission;
  if (!mission) return;
  byId("current-mission-title").textContent = mission.titulo || "Misión del evento";
  const description = byId("current-mission-description");
  description.textContent = mission.descripcion || "";
  description.hidden = !mission.descripcion;
  const completed = mission.cumplida ?? mission.avance >= mission.meta;
  const professionStatus = byId("mission-profession-status");
  professionStatus.hidden = !mission.profesiones;
  if (mission.profesiones) {
    const professions = new Intl.ListFormat("es", { type:"disjunction" }).format(mission.profesiones);
    professionStatus.textContent = mission.profesionCumplida
      ? "Profesión requerida · cumplida"
      : "Falta una conexión con alguien de profesión " + professions + ".";
  }
  card.dataset.completed = String(completed);
  const progressText = "Conexiones nuevas · " + mission.avance + " de " + mission.meta;
  const label = completed ? "¡Misión completada!" : mission.pendienteValidacion ? "Pendiente de validación por el organizador" : progressText;
  const progress = byId("mission-progress");
  if (progress.textContent !== label) progress.textContent = label;
  byId("mission-meter").max = mission.meta;
  byId("mission-meter").value = mission.avance;
}

function renderMissionReview(mission, online) {
  const section = byId("mission-review");
  section.hidden = !mission?.manual;
  if (section.hidden) return;
  byId("mission-review-title").textContent = "Pendientes de validar · " + mission.pendientes.length;
  byId("mission-review-empty").hidden = Boolean(mission.pendientes.length);
  const rows = mission.pendientes.map(person => {
    const row = document.createElement("li");
    const detail = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = person.nombre;
    detail.append(name);
    if (person.coincidencias.length) {
      const matches = document.createElement("p");
      matches.textContent = "Conexiones que coinciden · " + person.coincidencias.join(", ");
      detail.append(matches);
    }
    const approve = document.createElement("button");
    approve.type = "button";
    approve.className = "monitor-secondary";
    approve.textContent = "Aprobar";
    approve.setAttribute("aria-label", "Aprobar misión de " + person.nombre);
    approve.disabled = !online;
    approve.onclick = () => submit({ accion:"aprobar-mision", participante:person.id, inicio:mission.inicio });
    row.append(detail, approve);
    return row;
  });
  const list = byId("mission-pending");
  list.replaceChildren(...rows);
}

let controlState;
function renderMissionControls() {
  const status = byId("mission-status");
  const online = byId("reset").dataset.online === "true";
  const mission = controlState?.mision;
  renderMissionReview(mission, online);
  const rule = byId("mission-rule");
  rule.hidden = !mission?.profesiones;
  if (mission?.profesiones) {
    const professions = new Intl.ListFormat("es", { type:"disjunction" }).format(mission.profesiones);
    rule.textContent = "Al menos una conexión nueva debe ser con alguien de profesión " + professions + ".";
  }
  const goal = Number(byId("mission-goal").value);
  const validGoal = Number.isSafeInteger(goal) && goal >= 1;
  const ready = validGoal && (controlState?.ranking.length ?? 0) > goal;
  byId("mission-form").hidden = Boolean(mission);
  byId("mission-start").disabled = !online || !ready;
  byId("mission-end").hidden = !mission;
  byId("mission-end").disabled = !online;
  if (!online) status.textContent = "Esperando conexión con el evento.";
  else if (mission) {
    const goalLabel = mission.meta === 1 ? " conexión por persona" : " conexiones por persona";
    const completed = mission.completaron === 1 ? "1 persona completó" : mission.completaron + " personas completaron";
    status.textContent = (mission.titulo || "Misión del evento") + " · " + mission.meta + goalLabel + " · " + completed;
  }
  else if (!validGoal) status.textContent = "Escribe una meta de al menos una conexión.";
  else if (!ready) status.textContent = "Necesitas al menos " + (goal + 1) + " asistentes para esta misión.";
  else status.textContent = "El progreso empieza a contar al activar la misión.";
}

function renderStats(stats) {
  const section = byId("event-stats");
  if (!section || !stats) return;
  section.hidden = false;
  byId("stat-pending").textContent = stats.pendientes;
  byId("stat-accounts").textContent = stats.conCuenta;
  byId("stat-no-points").textContent = stats.sinPuntos;
  byId("stat-mission").textContent = stats.misionCompletaron ?? "–";
  const luma = byId("luma-sync");
  luma.hidden = !stats.luma;
  if (stats.luma) {
    const { nuevo = 0, ya = 0, espera = 0, omitido = 0, pendiente = 0 } = stats.luma;
    byId("luma-summary").textContent = [
      nuevo + (nuevo === 1 ? " registrado desde aquí" : " registrados desde aquí"),
      ya + " ya aprobados en Luma",
      espera && espera + " en espera o rechazados en Luma",
      omitido && omitido + " no admitidos por Luma",
      pendiente && pendiente + " sin enviar"
    ].filter(Boolean).join(" · ");
    byId("luma-retry").hidden = !pendiente;
  }
  const times = byId("stat-times");
  times.textContent = "";
  if (stats.primerRegistro) {
    const format = value => new Date(value).toLocaleString("es",
      { day:"numeric", month:"short", hour:"numeric", minute:"2-digit" });
    times.textContent = "Primer registro " + format(stats.primerRegistro) +
      " · último " + format(stats.ultimoRegistro);
  }
  const hours = byId("stat-hours");
  hours.replaceChildren(...stats.porHora.map(row => {
    const li = document.createElement("li");
    const hora = new Date(row.hora).toLocaleString("es", { hour:"numeric", minute:"2-digit" });
    li.textContent = hora + " · " + row.total + (row.total === 1 ? " conexión" : " conexiones");
    return li;
  }));
  byId("stat-hours-block").hidden = !stats.porHora.length;
  const professions = byId("stat-professions");
  professions.replaceChildren(...stats.profesionesTop.map(row => {
    const li = document.createElement("li");
    li.textContent = row.profesion + " · " + row.total;
    return li;
  }));
  byId("stat-professions-block").hidden = !stats.profesionesTop.length;
}

function renderControl(state) {
  controlState = state;
  applyBranding(state.evento);
  const dinamicas = { misiones:true, ...(state.evento?.branding?.dinamicas ?? {}) };
  const missions = byId("mission-controls");
  if (missions) missions.hidden = !dinamicas.misiones;
  renderMissionControls();
  byId("total").textContent = state.conexiones;
  byId("people").textContent = state.ranking.length;
  byId("reset").disabled = !state.ranking.length;
  document.querySelector("[data-join]").href = state.participar;
  const exportLink = document.querySelector(".export-link");
  if (exportLink) exportLink.href = API + "export.csv";
  renderStats(state.estadisticas);
  renderAttendees();
}

function renderAttendees() {
  if (!controlState) return;
  const list = byId("all");
  const ranking = byId("scores")?.getAttribute("aria-pressed") !== "false";
  const search = byId("attendee-search");
  const normalize = value => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const term = normalize(search?.value || "");
  const attendees = controlState.ranking.filter(person =>
    !term || normalize([person.name, person.profesion, person.interes].join(" ")).includes(term));
  if (!ranking) attendees.sort((a,b) => b.id - a.id);
  if (search) byId("attendee-tools").hidden = !controlState.ranking.length;
  list.setAttribute("aria-label", ranking ? "Clasificación por puntos" : "Asistentes por orden de registro");
  list.classList.toggle("recent", !ranking);
  byId("waiting").hidden = Boolean(attendees.length);
  byId("waiting").textContent = "Cuando alguien cree su gafete, verás aquí su nombre y sus puntos.";
  if (term) byId("waiting").textContent = "No hay gafetes que coincidan con tu búsqueda.";
  list.replaceChildren(...attendees.map(person => {
    const li = document.createElement("li");
    const position = document.createElement("span");
    position.textContent = person.count ? person.puesto + "º" : "–";
    const name = document.createElement("strong");
    name.textContent = person.name;
    const score = document.createElement("span");
    score.textContent = person.count + (person.count === 1 ? " punto" : " puntos");
    if (ranking) li.append(position, name, score);
    else {
      const detail = document.createElement("span");
      detail.textContent = [person.profesion, person.interes].filter(Boolean).join(" · ") +
        (person.cuenta ? " · Google" : "");
      li.append(name, score, detail);
    }
    return li;
  }));
}

function setConnection(connected) {
  const label = document.querySelector("[data-connection]");
  label.textContent = connected ? "En línea" : "Sin conexión";
  label.classList.toggle("connected", connected);
  if (byId("reset").dataset.online !== String(connected)) {
    byId("reset").dataset.online = String(connected);
    renderMissionControls();
  }
  byId("reset").disabled = !connected || !Number(byId("people").textContent);
}

async function refresh() {
  const current = ++revision;
  try {
    const response = await fetch(control ? API + "estado?registros=1&stats=1" : API + "perfil?c=" + encodeURIComponent(code));
    if (!response.ok) throw new Error();
    const state = await response.json();
    if (current !== revision) return;
    if (control) setConnection(true);
    if (feedback.textContent === "Reconectando…" || feedback.textContent === "Conectando…") {
      feedback.textContent = "";
      feedback.removeAttribute("aria-busy");
    }
    const snapshot = JSON.stringify(state);
    if (snapshot === last) return;
    if (control) renderControl(state);
    else renderProfile(state);
    last = snapshot;
    document.getElementById("skeleton")?.remove();
  } catch {
    if (current !== revision) return;
    if (control) setConnection(false);
    feedback.setAttribute("aria-busy", "true");
    feedback.textContent = "Reconectando…";
  }
}

const formFields = {
  nombre: ["name", "Escribe tu nombre o alias."],
  profesion: ["profession", "Escribe tu profesión u oficio."],
  interes: ["interest", "Escribe un tema del que quieras hablar."],
  correo: ["email", "Escribe tu correo."],
  whatsapp: ["whatsapp", ""]
};

function setFieldError(key, message) {
  const [id] = formFields[key];
  const input = byId(id);
  if (message) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
  byId(id + "-error").textContent = message;
}

function clearFormErrors() {
  for (const key of Object.keys(formFields)) setFieldError(key, "");
  byId("form-error").textContent = "";
}

function updatePhoneHint() {
  const prefix = byId("phone-prefix").value;
  const phone = byId("whatsapp");
  phone.autocomplete = prefix ? "tel-national" : "tel";
  phone.placeholder = prefix === "58" ? "412 1234567" : prefix ? "Número sin código de país" : "+58 412 1234567";
}

function fillPhone(number) {
  if (!number) {
    byId("whatsapp").value = "";
    return;
  }
  const options = [...byId("phone-prefix").options].filter(option => option.value);
  const prefix = options.map(option => option.value).sort((a,b) => b.length - a.length)
    .find(value => number.startsWith(value)) ?? "";
  byId("phone-prefix").value = prefix;
  byId("whatsapp").value = prefix ? number.slice(prefix.length) : "+" + number;
  updatePhoneHint();
}

function readBadgeForm() {
  clearFormErrors();
  const result = {};
  let firstError;
  for (const [key,[id,required]] of Object.entries(formFields)) {
    const field = byId(id);
    const value = field.value.trim();
    result[key] = value;
    if (required && !field.disabled && !value) {
      setFieldError(key, required);
      firstError ??= field;
    }
  }

  if (!byId("email").disabled && result.correo && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(result.correo)) {
    setFieldError("correo", "Escribe un correo válido, como tu@correo.com.");
    firstError ??= byId("email");
  }
  if (result.whatsapp) {
    const phone = result.whatsapp.replace(/[ ()-]/g, "");
    const prefix = byId("phone-prefix").value;
    const international = phone.startsWith("+");
    const digits = international ? phone.slice(1) : prefix + phone;
    if ((!international && !prefix) || !/^\d{6,15}$/.test(phone.replace(/^\+/, "")) || !/^[1-9]\d{7,14}$/.test(digits)) {
      setFieldError("whatsapp", prefix ? "Escribe un número de WhatsApp válido." : "Incluye un código internacional, por ejemplo +58.");
      firstError ??= byId("whatsapp");
    } else {
      result.whatsapp = digits;
    }
  }
  if (firstError) {
    firstError.focus();
    return null;
  }
  return result;
}

async function submit(body) {
  if (busy) return;
  busy = true;
  revision++;
  const badgeForm = body.accion === "registro" || body.accion === "gafete";
  const missionAction = ["activar-mision","terminar-mision","aprobar-mision"].includes(body.accion);
  const status = badgeForm ? byId("form-error") : missionAction ? byId("mission-error") : feedback;
  status.removeAttribute("aria-busy");
  if (badgeForm) byId("save").disabled = true;
  try {
    const response = await fetch(control ? API + "control" : API + "participar", {
      method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(body)
    });
    const result = await response.json();
    if (badgeForm && result.error) {
      if (Object.prototype.hasOwnProperty.call(formFields, result.campo)) {
        setFieldError(result.campo, result.error);
        byId(formFields[result.campo][0]).focus();
      } else byId("form-error").textContent = result.error;
    } else status.textContent = result.error || "";
    if (response.ok && body.accion === "solicitar") {
      code = "";
      history.replaceState(null, "", location.pathname);
      showTab("contacts-tab");
    }
    if (response.ok && body.accion === "gafete") {
      draftStarted = false;
      showTab("badge-tab");
      last = "";
    }
    await refresh();
    if (response.ok && body.accion === "aceptar") byId("contacts").scrollIntoView({block:"center"});
  } catch {
    status.textContent = "No se pudo verificar la acción. Revisa tu conexión.";
  } finally {
    busy = false;
    if (badgeForm) byId("save").disabled = false;
  }
}

let copyTimer;
async function copyLink(link, message, confirmation) {
  clearTimeout(copyTimer);
  try {
    await navigator.clipboard.writeText(link);
    message.textContent = confirmation;
    copyTimer = setTimeout(() => { message.textContent = ""; }, 3000);
  } catch {
    message.textContent = "Copia este enlace: " + link;
  }
}

if (control) {
  if (byId("attendee-search")) {
    const updateList = () => {
      renderAttendees();
      byId("all").scrollTop = 0;
    };
    byId("attendee-search").oninput = updateList;
    for (const id of ["recent","scores"]) {
      byId(id).onclick = () => {
        byId("recent").setAttribute("aria-pressed", String(id === "recent"));
        byId("scores").setAttribute("aria-pressed", String(id === "scores"));
        updateList();
      };
    }
  }
  byId("copy-link").onclick = () => copyLink(
    document.querySelector("[data-join]").href, byId("copy-result"), "Enlace de registro copiado."
  );
  byId("luma-retry").onclick = async () => {
    const retry = byId("luma-retry");
    retry.disabled = true;
    retry.setAttribute("aria-busy", "true");
    await submit({ accion:"sincronizar-luma" });
    retry.disabled = false;
    retry.removeAttribute("aria-busy");
  };
  byId("mission-goal").oninput = renderMissionControls;
  byId("mission-form").onsubmit = event => {
    event.preventDefault();
    submit({
      accion: "activar-mision",
      titulo: byId("mission-title").value,
      descripcion: byId("mission-description").value,
      profesiones: byId("mission-professions").value,
      manual: byId("mission-manual").checked,
      meta: Number(byId("mission-goal").value)
    });
  };
  byId("mission-end").onclick = () => {
    if (confirm("¿Terminar la misión activa? Los puntos y las conexiones se conservan.")) submit({accion:"terminar-mision"});
  };
  byId("reset").onclick = () => {
    if (confirm("¿Borrar las conexiones y solicitudes, y terminar la misión? Se conservarán los gafetes.")) submit({accion:"reiniciar"});
  };
} else {
  byId("request-alert").onclick = () => {
    showTab("contacts-tab");
    byId("pending-title").focus();
  };
  tabs.forEach((tab, index) => {
    tab.onclick = () => showTab(tab.id);
    tab.onkeydown = event => {
      const next = {ArrowRight:index+1, ArrowLeft:index-1, Home:0, End:tabs.length-1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length];
      showTab(target.id);
      target.focus();
    };
  });
  byId("cancel-edit").onclick = () => {
    draftStarted = false;
    feedback.textContent = "";
    showTab("badge-tab");
    byId("badge-tab").focus();
  };
  for (const [key,[id]] of Object.entries(formFields)) {
    byId(id).addEventListener("input", () => setFieldError(key, ""));
  }
  byId("phone-prefix").onchange = () => {
    updatePhoneHint();
    setFieldError("whatsapp", "");
  };
  byId("register").onsubmit = event => {
    event.preventDefault();
    if (busy) return;
    const badge = readBadgeForm();
    if (badge) submit({accion:currentProfile?.id ? "gafete" : "registro", ...badge});
  };
  byId("share").onclick = async () => {
    const url = location.origin + BASE + "registro#" + currentProfile.codigo;
    const message = byId("share-result");
    message.textContent = "";
    if (navigator.share) {
      try {
        await navigator.share({ title: "Mi gafete de Asilo Digital", url });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }
    await copyLink(url, message, "Enlace de tu gafete copiado.");
  };
  byId("scan").onclick = async () => {
    try {
      const { openScanner } = await import("./scanner.js");
      openScanner(async next => {
        code = next;
        history.replaceState(null, "", location.pathname + "#" + next);
        last = "";
        await refresh();
        byId("invite").scrollIntoView({block:"center"});
      });
    } catch {
      feedback.textContent = "No se pudo cargar el lector. Usa la cámara del teléfono.";
    }
  };
  window.addEventListener("hashchange", () => location.reload());
}
let timer;
async function poll() {
  clearTimeout(timer);
  if (document.hidden) return;
  if (!busy && (control || !currentProfile || currentProfile.id)) await refresh();
  clearTimeout(timer);
  timer = setTimeout(poll, control ? 5000 : 4000);
}
document.addEventListener("visibilitychange", poll);
poll();
