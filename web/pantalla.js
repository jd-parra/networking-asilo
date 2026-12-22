"use strict";

const params = new URLSearchParams(location.search);
const preview = location.protocol === "file:";
const SLUG = location.pathname.match(/^\/e\/([a-z0-9][a-z0-9-]*)/)?.[1] ?? "";
const section = location.pathname.split("/").pop();
const isTV = section === "tv" || params.get("vista") === "tv" || (preview && !location.search);
const isQR = section === "qr" || params.get("vista") === "qr";
const isVertical = isQR || section === "ranking-vertical" || params.get("formato") === "vertical";
if (isTV) {
  document.body.append(document.getElementById("tv").content.cloneNode(true));
  document.title = "Asilo Digital · TV";
  startTV();
} else {
  document.body.append(document.getElementById(isQR ? "qr" : "ranking").content.cloneNode(true));
  document.body.classList.toggle("is-vertical", isVertical);
  document.title = "Asilo Digital · " + (isQR ? "QR vertical" : isVertical ? "Vertical" : "Horizontal");
  const frame = document.querySelector("iframe");
  if (frame) frame.src = preview ? "en-vivo.html?monitor=1" : "/e/" + SLUG + "/en-vivo?monitor=1";
  if (!preview) {
    fetch("/api/e/" + SLUG + "/estado", { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(state => state?.evento && window.asiloMarca?.(state.evento))
      .catch(() => {});
  }
}

function rotateSponsors(container) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const interacting = () => document.hidden || container.matches(":focus-within, :hover");
  async function cycle() {
    const logos = [...container.querySelectorAll("a")];
    if (logos.length < 2) return setTimeout(cycle, 5000);
    // Branding can replace the logos between turns: continue from the one on screen.
    let active = Math.max(0, logos.findIndex(logo => !logo.hidden));
    if (!interacting()) {
      if (!reduced.matches) {
        await container.animate([{opacity:1}, {opacity:0}], {duration:380}).finished;
      }
      if (!interacting()) {
        active = (active + 1) % logos.length;
        logos.forEach((logo, index) => { logo.hidden = index !== active; });
      }
      if (!reduced.matches) {
        await container.animate([{opacity:0}, {opacity:1}], {duration:380}).finished;
      }
    }
    setTimeout(cycle, 5000);
  }
  setTimeout(cycle, 5000);
}

function startTV() {
  const screen = document.querySelector(".tv");
  const status = document.getElementById("tv-status");
  const total = document.getElementById("tv-total");
  const result = document.getElementById("tv-result");
  const qr = screen.querySelector("aside img");
  rotateSponsors(screen.querySelector(".rotation"));
  const caption = document.getElementById("tv-caption");
  const sound = document.getElementById("tv-sound");
  const full = document.getElementById("tv-full");
  const steps = [...screen.querySelectorAll(".tv-steps li")];
  const stepDuration = 6500 / 1.2;
  screen.style.setProperty("--step-duration", stepDuration + "ms");
  const story = screen.querySelector(".tv-story");
  const rankingPanel = screen.querySelector(".tv-ranking");
  let phase = 0;
  let previous = null;
  let previousRanking = "";
  let topIds = new Set();
  let cursor = null;
  let brandingApplied = "";
  let rankingEnabled = true;
  const announcements = [];
  let timer;
  let audio;

  function chime(topEntry = false) {
    if (audio?.state !== "running") return;
    const notes = topEntry ? [392, 523.25, 659.25, 783.99, 1046.5] : [523.25, 659.25, 783.99];
    const rhythm = topEntry ? [0, .11, .22, .44, .6] : [0, .105, .21];
    notes.forEach((frequency, index) => {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      const start = audio.currentTime + rhythm[index];
      if (topEntry) tone.type = "triangle";
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(.075, start + .015);
      gain.gain.exponentialRampToValueAtTime(.0001, start + .55);
      tone.connect(gain).connect(audio.destination);
      tone.start(start);
      tone.stop(start + .56);
    });
  }

  sound.onclick = async () => {
    try {
      if (audio?.state === "running") {
        await audio.close();
        audio = null;
      } else {
        audio ??= new AudioContext();
        await audio.resume();
        chime();
      }
      const enabled = audio?.state === "running";
      sound.textContent = enabled ? "Silenciar" : "Activar sonido";
      sound.setAttribute("aria-pressed", String(enabled));
    } catch {
      sound.textContent = "Reintentar sonido";
    }
  };
  full.hidden = !document.fullscreenEnabled;
  full.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      full.textContent = "Reintentar pantalla completa";
    }
  };
  document.addEventListener("fullscreenchange", () => {
    full.textContent = document.fullscreenElement ? "Salir de pantalla completa" : "Pantalla completa";
  });
  let hideTools;
  function revealTools() {
    screen.classList.remove("quiet");
    clearTimeout(hideTools);
    hideTools = setTimeout(() => screen.classList.add("quiet"), 4500);
  }
  document.addEventListener("pointermove", revealTools);
  document.addEventListener("pointerdown", revealTools);
  revealTools();

  function displayPhase() {
    const showRanking = phase >= steps.length;
    screen.classList.toggle("show-ranking", showRanking);
    story.setAttribute("aria-hidden", String(showRanking));
    rankingPanel.setAttribute("aria-hidden", String(!showRanking));
    steps.forEach((node, index) => node.classList.toggle("current", index === phase));
  }

  function clearAnnouncements() {
    clearTimeout(timer);
    timer = null;
    announcements.length = 0;
    screen.classList.remove("celebrating");
    result.textContent = "";
    document.querySelector(".confetti-layer")?.remove();
  }

  function announceNext() {
    if (!announcements.length || document.hidden) {
      clearAnnouncements();
      return;
    }
    const event = announcements.shift();
    screen.classList.add("celebrating");
    result.textContent = event.message;
    if (event.topEntry) {
      chime(true);
    } else if (event.connection) {
      celebrate();
      chime();
    }
    timer = setTimeout(announceNext, 2300);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearAnnouncements();
  });

  function update(state) {
    if (state.evento) {
      rankingEnabled = state.evento.branding?.dinamicas?.ranking !== false;
      const snapshot = JSON.stringify(state.evento);
      if (snapshot !== brandingApplied) {
        brandingApplied = snapshot;
        window.asiloMarca?.(state.evento);
      }
    }
    const { ranking, conexiones } = state;
    const change = conexiones - previous;
    const first = previous === null;
    previous = conexiones;
    if (first || change) total.textContent = conexiones + (conexiones === 1 ? " conexión" : " conexiones");
    const leaders = ranking.slice(0, 4).filter(person => person.count > 0);
    const reset = change < 0 || state.cursor < cursor || state.eventos?.some(event => !event.primero);
    if (reset) {
      clearAnnouncements();
      topIds.clear();
    }
    const entrants = leaders.filter(person => !topIds.has(person.id));
    topIds = new Set(leaders.map(person => person.id));
    if (!leaders.length && phase >= steps.length) {
      phase = 0;
      displayPhase();
    }
    const snapshot = JSON.stringify(leaders);
    if (snapshot !== previousRanking) {
      previousRanking = snapshot;
      renderLeaders(leaders);
    }
    cursor = state.cursor ?? null;
    if (first || document.hidden) return;
    if (state.eventos) {
      for (const { primero, segundo } of state.eventos) {
        if (!primero) continue;
        if (segundo) {
          announcements.push({ message: primero + " y " + segundo + " · +1 cada uno", connection: true });
        } else {
          announcements.push({ message: "Se unió " + primero, connection: false });
        }
      }
    } else {
      for (let i = 0; i < change; i++) {
        announcements.push({ message: "¡Nueva conexión! +1 para ambos", connection: true });
      }
    }
    if (change >= 0 || state.eventos?.some(event => event.segundo)) {
      for (const person of entrants) {
        announcements.push({ message: "Top 4 · " + person.name, topEntry: true });
      }
    }
    if (!timer && announcements.length) announceNext();
  }

  function renderLeaders(leaders) {
    const headline = screen.querySelector(".tv-ranking h2");
    const [first] = leaders;
    headline.replaceChildren();
    if (first) {
      const name = document.createElement("span");
      name.className = "alias";
      name.textContent = first.name;
      headline.append("¡", name, " va ganando!");
    }
    const list = screen.querySelector(".tv-leaders");
    const rows = new Map([...list.children].map(row => [row.dataset.id, row]));
    const positions = new Map([...list.children].map(row => [row, row.getBoundingClientRect()]));
    const animate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    leaders.forEach((person, index) => {
      const id = String(person.id);
      let row = rows.get(id);
      if (!row) {
        row = document.createElement("li");
        row.dataset.id = id;
        row.innerHTML = '<span class="place"></span><span class="alias"></span><b></b><span class="meter" aria-hidden="true"><i></i></span>';
      }
      rows.delete(id);
      const rank = index + 1;
      row.classList.toggle("first", rank === 1);
      row.querySelector(".place").textContent = rank + "º";
      row.querySelector(".alias").textContent = person.name;
      const score = row.querySelector("b");
      const increased = person.count > Number(score.textContent);
      score.textContent = person.count;
      row.style.setProperty("--share", person.count / leaders[0].count);
      if (row !== list.children[index]) list.insertBefore(row, list.children[index] || null);
      if (animate && increased) {
        score.animate([{ transform: "scale(1.4)" }, { transform: "scale(1)" }], { duration: 550 });
      }
    });
    for (const row of rows.values()) row.remove();
    if (!animate) return;
    for (const row of list.children) {
      const before = positions.get(row);
      if (!before) continue;
      const after = row.getBoundingClientRect();
      const x = before.left - after.left;
      const y = before.top - after.top;
      if (x || y) row.animate([{ transform: "translate(" + x + "px," + y + "px)" },
        { transform: "none" }], { duration: 520, easing: "ease-out" });
    }
  }

  async function poll() {
    try {
      const url = "/api/e/" + SLUG + "/estado?tv=1" + (cursor === null ? "" : "&desde=" + cursor);
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error();
      const state = await response.json();
      if (status.textContent !== "En vivo") status.textContent = "En vivo";
      status.dataset.state = "live";
      if (!qr.getAttribute("src")) qr.src = "qr.png";
      update(state);
    } catch {
      status.textContent = "Reconectando…";
      status.dataset.state = "";
    } finally {
      setTimeout(poll, 1800);
    }
  }

  displayPhase();
  setInterval(() => {
    const rankingTicks = rankingEnabled && previous > 0 ? 2 : 0;
    phase = (phase + 1) % (steps.length + rankingTicks);
    displayPhase();
  }, stepDuration);
  if (preview) {
    status.textContent = "Demostración";
    status.dataset.state = "demo";
    qr.src = "assets/qr-demo.png";
    caption.textContent = "QR de muestra";
    const ranking = ["Ana", "José", "Camila", "Diego", "Sofía", "Luis"].map((name, id) => ({ id, name, count: 0 }));
    const pairs = [[0, 1], [0, 2], [0, 3], [1, 2], [2, 3], [2, 4], [4, 5], [1, 4], [3, 4], [1, 5]];
    let connections = 4;
    function demoRound() {
      ranking.forEach(person => person.count = 0);
      for (const [turn, [a, b]] of pairs.slice(0, connections).entries()) {
        ranking[a].turn = ranking[b].turn = turn;
        ranking[a].count++;
        ranking[b].count++;
      }
      const eventos = pairs.slice(previous ?? connections, connections).map(([a, b]) => ({
        primero: ranking[a].name, segundo: ranking[b].name
      }));
      update({ ranking: [...ranking].sort((a, b) => b.count - a.count || a.turn - b.turn || a.id - b.id), conexiones: connections, eventos });
    }
    demoRound();
    setInterval(() => {
      if (timer) return;
      connections = connections === pairs.length ? 4 : connections + 1;
      demoRound();
    }, stepDuration);
    document.getElementById("tv-burst").onclick = () => {
      clearAnnouncements();
      connections = 4;
      demoRound();
      connections += 5;
      demoRound();
    };
  } else {
    document.getElementById("tv-burst").hidden = true;
    poll();
  }
}
