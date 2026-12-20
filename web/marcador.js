"use strict";

// Los identificadores mantienen la compatibilidad con los cuatro contadores de prueba.
const participants = [
  { id: "chispas", name: "Valeria Ruiz", initial: 24 },
  { id: "cometas", name: "Andrés Silva", initial: 23 },
  { id: "fuego", name: "Camila León", initial: 19 },
  { id: "neon", name: "Diego Pérez", initial: 16 }
];

const picker = document.querySelector("[data-participants]");
if (picker) {
  for (const person of participants) picker.add(new Option(person.name, person.id));
  if (picker.hasAttribute("data-team")) picker.value = participants[1].id;
} else {
  initBoard();
}

function initBoard() {
  const teamList = document.querySelector("[data-team-list]");
  const leadLabel = document.querySelector("[data-lead-label]");
  const leadName = document.querySelector("[data-lead-name]");
  const leadDetail = document.querySelector("[data-lead-detail]");
  const lastPlay = document.querySelector("[data-last-play]");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const options = new URLSearchParams(location.search);
  const shared = options.has("monitor");
  const boardLabel = document.querySelector("[data-board-label]");
  const scriptedPlays = ["cometas", "cometas", "fuego", "neon", "chispas", "fuego", "neon", "chispas"];
  let timer = null;
  let nextPlay = 0;
  let previousTotal = 0;

  function makeRow(team) {
    team.count = shared ? 0 : team.initial;
    const row = document.createElement("li");
    row.className = "team";
    row.dataset.team = team.id;
    row.innerHTML = '<span class="team-position" aria-hidden="true"></span><span class="team-icon" aria-hidden="true"></span><span class="team-name"><strong></strong><span class="track" aria-hidden="true"></span></span><strong class="team-count"></strong>';
    row.querySelector(".team-icon").textContent = team.name.split(" ").slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
    row.querySelector(".team-name strong").textContent = team.name;
    team.row = row;
    teamList.append(row);
  }

  if (!shared) participants.forEach(makeRow);
  if (!shared) teamList.querySelectorAll(".sk-team").forEach(row => row.remove());

  function renderBoard(changedTeam, fullList = participants) {
    const sorted = [...participants].sort((left, right) => right.count - left.count);
    const previousTops = new Map(participants.map(team => [team.id, team.row.offsetTop]));
    const best = sorted[0]?.count || 0;
    const currentTotal = fullList.reduce((sum, person) => sum + person.count, 0);
    sorted.forEach((team, position) => {
      const rank = position + 1;
      team.row.classList.toggle("first", best > 0 && rank === 1);
      team.row.querySelector(".team-position").textContent = team.count ? rank : "–";
      team.row.querySelector(".track").style.setProperty("--share", best ? team.count / best : 0);
      team.row.querySelector(".team-count").textContent = team.count;
      const currentRow = teamList.children[position];
      if (currentRow !== team.row) teamList.insertBefore(team.row, currentRow);
    });

    leadLabel.textContent = best ? "¡Va ganando!" : "Inicio de ronda";
    leadName.textContent = best ? sorted[0].name : "Sin conexiones";
    leadDetail.textContent = !best ? "Esperando el primer QR" : best + (best === 1 ? " QR recolectado" : " QR recolectados");
    if (currentTotal >= 250 && previousTotal < 250) {
      if (options.get("festejo") === "exterior" && window.parent !== window) {
        const origin = location.protocol === "file:" ? "*" : location.origin;
        window.parent.postMessage({ type: "recolecta", action: "goalReached" }, origin);
      } else {
        celebrate();
      }
    }
    previousTotal = currentTotal;

    if (reducedMotion.matches) return;

    for (const team of participants) {
      const distance = previousTops.get(team.id) - team.row.offsetTop;
      if (distance) {
        team.row.animate([{ transform: "translateY(" + distance + "px)" }, { transform: "translateY(0)" }], {
          duration: 460, easing: "cubic-bezier(.18,.72,.27,1)"
        });
      }
    }

    if (changedTeam) {
      changedTeam.row.querySelector(".team-count").animate([
        { transform: "scale(1.26)", opacity: .65 },
        { transform: "scale(1)", opacity: 1 }
      ], { duration: 420, easing: "ease-out" });
    }
  }

  function addScan(id) {
    const team = participants.find(option => option.id === id);
    if (!team) return;
    team.count += 1;
    lastPlay.textContent = team.name + " sumó 1 QR.";
    renderBoard(team);
  }

  function start() {
    if (timer !== null) return;
    timer = setInterval(() => {
      addScan(scriptedPlays[nextPlay % scriptedPlays.length]);
      nextPlay += 1;
    }, 3200);
  }

  function pause() {
    clearInterval(timer);
    timer = null;
  }

  function reset() {
    for (const team of participants) team.count = team.initial;
    nextPlay = 0;
    lastPlay.textContent = "Marcador reiniciado.";
    renderBoard();
  }

  async function watchMonitor() {
    boardLabel.textContent = "Conectando…";
    boardLabel.setAttribute("aria-busy", "true");
    lastPlay.textContent = "Esperando el primer registro.";
    let version = null;
    const slug = location.pathname.match(/^\/e\/([a-z0-9][a-z0-9-]*)/)?.[1] ?? "";

    async function poll() {
      try {
        const response = await fetch("/api/e/" + slug + "/estado", { cache: "no-store" });
        if (!response.ok) throw new Error("Marcador fuera de línea");
        const state = await response.json();
        if (state.evento) window.asiloMarca?.(state.evento);
        if (state.ranking) {
          boardLabel.textContent = "Conexiones en vivo";
          boardLabel.removeAttribute("aria-busy");
          const snapshot = JSON.stringify(state.ranking);
          if (snapshot === version) return;
          if (version === null) {
            previousTotal = state.conexiones * 2;
            teamList.querySelectorAll(".sk-team").forEach(row => row.remove());
          }
          version = snapshot;
          const visible = state.ranking.slice(0, 4);
          const old = new Map(participants.map(person => [person.id, person]));
          participants.length = 0;
          for (const entry of visible) {
            const person = old.get(entry.id) || { id: entry.id, name: entry.name };
            old.delete(entry.id);
            if (!person.row) makeRow(person);
            person.count = entry.count;
            participants.push(person);
          }
          for (const person of old.values()) person.row?.remove();
          lastPlay.textContent = state.ranking.length
            ? (state.ranking.length > 4 ? "Top 4 de " : "") + state.ranking.length +
              " participantes · " + state.conexiones + " conexiones mutuas"
            : "Escanea el QR del evento para registrarte.";
          renderBoard(null, state.ranking);
          return;
        }
        if (version === null) participants.forEach(makeRow);
        boardLabel.textContent = "Simulación en vivo";
        boardLabel.removeAttribute("aria-busy");
        if (state.version === version) return;

        for (const team of participants) team.count = state.fichas[team.id];
        if (version === null) previousTotal = participants.reduce((total, team) => total + team.count, 0);
        version = state.version;
        const changedTeam = participants.find(team => team.id === state.equipo);
        lastPlay.textContent = changedTeam
          ? changedTeam.name + " suma " + state.puntos + " QR."
          : "Esperando el primer registro.";
        renderBoard(changedTeam);
      } catch {
        boardLabel.textContent = "Reconectando…";
        boardLabel.setAttribute("aria-busy", "true");
      } finally {
        setTimeout(poll, 1000);
      }
    }

    await poll();
  }

  if (!shared) renderBoard();

  if (shared) {
    watchMonitor();
  } else if (options.has("control")) {
    window.addEventListener("message", event => {
      if (event.source !== window.parent || event.data?.type !== "recolecta") return;
      if (location.protocol !== "file:" && event.origin !== location.origin) return;
      const { action, team } = event.data;
      if (action === "add") addScan(team);
      else if (action === "reset") reset();
      else if (action === "start") start();
      else if (action === "pause") pause();
    });
  } else {
    start();
  }
}
