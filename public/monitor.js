"use strict";

const byId = id => document.getElementById(id);
const control = Boolean(byId("reset"));
const feedback = byId("feedback");
const code = location.hash.slice(1);
let last = "";
let busy = false;
let revision = 0;
let currentProfile;
let editing = false;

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

function renderProfile(state) {
  currentProfile = state;
  if (!state.id) editing = false;
  byId("register").hidden = Boolean(state.id) && !editing;
  byId("profile").hidden = !state.id || editing;
  byId("name").disabled = editing;
  byId("cancel-edit").hidden = !editing;
  byId("save").textContent = editing ? "Guardar cambios" : "Crear gafete";
  if (!state.id) return;
  byId("who").textContent = state.name;
  byId("role").textContent = state.profesion || "";
  byId("topic").textContent = state.interes ? "Hablemos de " + state.interes : "";
  byId("stats").textContent = state.count + (state.count === 1 ? " conexión" : " conexiones") +
    (state.count ? " · Puesto " + state.puesto : "");
  byId("share").href = location.origin + "/participar.html#" + state.codigo;
  if (!byId("personal").src) byId("personal").src = "personal.png";

  const invite = byId("invite");
  invite.textContent = state.aviso || "";
  if (state.destino) {
    invite.textContent = "¿Conectar con " + state.destino + "?";
    showBadgeDetails(invite, state.gafete);
    invite.append(button("Enviar solicitud", "solicitar"));
  }
  const pending = byId("pending");
  pending.replaceChildren();
  for (const item of state.recibidas) {
    const div = document.createElement("div");
    div.textContent = item.nombre + " quiere intercambiar gafetes contigo.";
    showBadgeDetails(div, item);
    const detail = document.createElement("p");
    detail.textContent = "Ambos guardarán el gafete del otro en «Mis contactos» de esta ronda.";
    div.append(detail, button("Guardar contacto", "aceptar", item.id), button("Rechazar", "rechazar", item.id));
    pending.append(div);
  }
  for (const item of state.enviadas) {
    const div = document.createElement("div");
    div.textContent = "Esperando a " + item.nombre;
    div.append(button("Cancelar solicitud", "cancelar", item.id));
    pending.append(div);
  }
  const list = byId("contacts");
  list.replaceChildren();
  for (const item of state.contactos) {
    const li = document.createElement("li");
    li.textContent = item.nombre;
    showBadgeDetails(li, item);
    if (item.whatsapp) {
      const chat = document.createElement("a");
      chat.className = "whatsapp-link";
      chat.href = "https://wa.me/" + item.whatsapp;
      chat.target = "_blank";
      chat.rel = "noopener noreferrer";
      chat.textContent = "Escribir por WhatsApp";
      chat.setAttribute("aria-label", "Escribir por WhatsApp a " + item.nombre);
      li.append(chat);
    }
    list.append(li);
  }
  if (!state.count) list.textContent = "Aquí verás los gafetes que guardes durante esta ronda.";
}

function renderControl(state) {
  byId("total").textContent = state.conexiones;
  byId("people").textContent = "Participantes registrados · " + state.ranking.length;
  document.querySelector("[data-join]").href = state.participar;
  byId("all").replaceChildren(...state.ranking.map(person => {
    const li = document.createElement("li");
    li.textContent = (person.count ? person.puesto : "–") + "  ·  " + person.name + "  ·  " + person.count;
    return li;
  }));
}

async function refresh() {
  const current = ++revision;
  try {
    const response = await fetch(control ? "api/estado" : "api/perfil?c=" + encodeURIComponent(code));
    if (!response.ok) throw new Error();
    const state = await response.json();
    if (current !== revision) return;
    if (control) document.querySelector("[data-connection]").textContent = "Marcador conectado";
    if (feedback.textContent === "Reconectando…" || feedback.textContent === "Conectando…") feedback.textContent = "";
    const snapshot = JSON.stringify(state);
    if (snapshot === last) return;
    if (control) renderControl(state);
    else renderProfile(state);
    last = snapshot;
  } catch {
    if (current !== revision) return;
    if (control) document.querySelector("[data-connection]").textContent = "Sin conexión";
    feedback.textContent = "Reconectando…";
  }
}

async function submit(body) {
  if (busy) return;
  busy = true;
  revision++;
  try {
    const response = await fetch(control ? "api/control" : "api/participar", {
      method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(body)
    });
    const result = await response.json();
    feedback.textContent = result.error || "";
    if (response.ok && body.accion === "gafete") {
      editing = false;
      last = "";
    }
    await refresh();
  } catch {
    feedback.textContent = "No se pudo verificar la acción. Revisa tu conexión.";
  } finally {
    busy = false;
    if (!control && currentProfile?.id && !live) poll();
  }
}

if (control) {
  byId("reset").onclick = () => {
    if (confirm("¿Borrar las conexiones y solicitudes? Se conservarán los perfiles.")) submit({accion:"reiniciar"});
  };
} else {
  byId("edit").onclick = () => {
    editing = true;
    byId("name").value = currentProfile.name;
    byId("profession").value = currentProfile.profesion || "";
    byId("interest").value = currentProfile.interes || "";
    byId("whatsapp").value = currentProfile.whatsapp ? "+" + currentProfile.whatsapp : "";
    renderProfile(currentProfile);
    byId("profession").focus();
  };
  byId("cancel-edit").onclick = () => {
    editing = false;
    feedback.textContent = "";
    renderProfile(currentProfile);
  };
  byId("register").onsubmit = event => {
    event.preventDefault();
    submit({
      accion: editing ? "gafete" : "registro",
      nombre: byId("name").value,
      profesion: byId("profession").value,
      interes: byId("interest").value,
      whatsapp: byId("whatsapp").value
    });
  };
  window.addEventListener("hashchange", () => location.reload());
}
let live;
let timer;
async function poll() {
  clearTimeout(timer);
  if (document.hidden) return;
  if (!busy) await refresh();
  if (!control && currentProfile?.id && (!live || live.readyState === WebSocket.CLOSED)) {
    live = new WebSocket(new URL("/api/live", location.href.replace(/^http/, "ws")));
    live.onmessage = () => { if (!busy && !document.hidden) refresh(); };
    live.onopen = () => { if (!busy) refresh(); };
    live.onclose = () => {
      clearTimeout(timer);
      timer = setTimeout(poll, 8000);
    };
  }
  clearTimeout(timer);
  timer = setTimeout(poll, control ? 5000 : live?.readyState === WebSocket.OPEN ? 60000 : 10000);
}
document.addEventListener("visibilitychange", poll);
poll();
