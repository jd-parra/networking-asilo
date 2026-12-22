export class Invalid extends Error {
  constructor(message, field) {
    super(message);
    this.field = field;
  }
}

function field(data, key, max, required = false) {
  const value = data[key] ?? "";
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) {
    throw new Invalid("Revisa este campo.", key);
  }
  return value.trim().replace(/\s+/g, " ");
}

function badge(data, whatsapp = true) {
  let phone = "";
  if (whatsapp) {
    const rawPhone = field(data, "whatsapp", 32);
    phone = rawPhone.replace(/[ ()-]/g, "").replace(/^\+/, "");
    if (rawPhone && !/^[1-9][0-9]{7,14}$/.test(phone)) {
      throw new Invalid("Escribe un número válido con su código de país.", "whatsapp");
    }
  }
  return [field(data, "profesion", 48, true), field(data, "interes", 72, true), phone];
}

function normalizeProfession(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
}

const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]{2,}$/;

const dynamics = branding => ({ ranking:true, misiones:true, whatsapp:true,
  ...(branding?.dinamicas ?? {}) });

export class EventStore {
  constructor(query, event, extra = {}) {
    this.query = query;
    this.event = event;
    this.extra = extra;
  }

  dinamicas() {
    return dynamics(this.event.branding);
  }

  luma() {
    return Boolean(this.extra.luma && this.event.luma_key && this.event.luma_event);
  }

  info() {
    return { luma:this.luma(), slug:this.event.slug, nombre:this.event.name, fecha:this.event.date,
      estado:this.event.status, branding:this.event.branding };
  }

  async accountOf(session) {
    if (!session) return null;
    const [row] = await this.query("SELECT account FROM sessions WHERE id=$1", session);
    return row?.account ?? null;
  }

  async snapshot() {
    if (this.cache) return this.cache;
    const people = new Map(), sessions = new Map(), accounts = new Map(), codes = new Map();
    for (const person of await this.query("SELECT * FROM registrations WHERE event=$1", this.event.id)) {
      people.set(person.id, person);
      sessions.set(person.session, person);
      if (person.account != null) accounts.set(person.account, person);
      codes.set(person.code, person);
      Object.assign(person, { count: 0, turn: 0, links: [] });
    }
    let conexiones = 0, pendientes = 0;
    for (const link of await this.query("SELECT * FROM links WHERE event=$1 ORDER BY id DESC", this.event.id)) {
      if (link.confirmed) conexiones++; else pendientes++;
      for (const id of [link.sender, link.recipient]) {
        const p = people.get(id);
        p.links.push(link);
        if (link.confirmed) {
          p.count++;
          p.turn = Math.max(p.turn, link.confirmed);
        }
      }
    }
    const ranking = [...people.values()]
      .sort((a,b) => b.count - a.count || a.turn - b.turn || a.id - b.id)
      .map((p,i) => {
        p.puesto = i + 1;
        return { id:p.id, name:p.name, count:p.count, puesto:p.puesto };
      });
    const [last] = await this.query(
      "SELECT COALESCE(MAX(id),0) AS cursor FROM activity WHERE event=$1", this.event.id);
    const settings = this.event;
    const goal = settings.mission_goal;
    let mission = null;
    if (goal !== null && this.dinamicas().misiones) {
      let completed = 0;
      const professions = settings.mission_professions?.split(", ") ?? [];
      const valid = new Set(professions.map(normalizeProfession));
      const manual = settings.mission_manual;
      const approvals = manual ? await this.query(
        "SELECT ma.registration AS person FROM mission_approvals ma JOIN registrations r ON r.id=ma.registration WHERE r.event=$1",
        this.event.id) : [];
      const approved = new Set(approvals.map(row => row.person));
      const pending = [];
      for (const person of people.values()) {
        const connections = person.links.filter(link => link.confirmed > settings.mission_start);
        person.missionCount = connections.length;
        const matches = valid.size === 0 ? [] : connections.filter(link => {
          const profession = link.sender === person.id ? link.recipient_profession : link.sender_profession;
          return profession != null && valid.has(normalizeProfession(profession));
        });
        person.missionProfessionMatched = valid.size === 0 || matches.length > 0;
        const eligible = person.missionCount >= goal && person.missionProfessionMatched;
        person.missionPending = eligible && manual && !approved.has(person.id);
        person.missionCompleted = eligible && !person.missionPending;
        if (person.missionPending) {
          const contacts = matches.map(link => people.get(link.sender === person.id ? link.recipient : link.sender).name);
          pending.push({ id:person.id, nombre:person.name, coincidencias:contacts });
        }
        if (person.missionCompleted) completed++;
      }
      mission = { meta:goal, completaron:completed,
        titulo:settings.mission_title ?? "Misión del evento",
        descripcion:settings.mission_description ?? "",
        ...(professions.length ? { profesiones:professions } : {}),
        ...(manual ? { manual:true, inicio:settings.mission_start, pendientes:pending } : {}) };
    }
    this.cache = { people, sessions, accounts, codes, ranking, conexiones, pendientes,
      cursor:last.cursor, mission };
    return this.cache;
  }

  async state(url) {
    const { ranking, conexiones, pendientes, cursor, mission, people } = await this.snapshot();
    const dinamicas = this.dinamicas();
    const state = { ranking, conexiones, evento:this.info(),
      participar:url.origin + "/e/" + this.event.slug + "/registro" };
    if (this.extra.googleClientId) state.google = this.extra.googleClientId;
    if (dinamicas.misiones) state.mision = mission;
    if (url.searchParams.has("tv")) {
      state.ranking = dinamicas.ranking ? ranking.slice(0,4).filter(p => p.count) : [];
      if (mission?.manual) {
        const { pendientes:pend, ...summary } = mission;
        state.mision = summary;
      }
      const since = url.searchParams.get("desde");
      state.eventos = since && /^\d{1,15}$/.test(since) && Number(since) < cursor
        ? [...await this.query(
          "SELECT * FROM activity WHERE event=$1 AND id > $2 ORDER BY id LIMIT 50",
          this.event.id, Number(since))] : [];
      state.cursor = state.eventos.at(-1)?.id ?? cursor;
    } else if (url.searchParams.has("registros")) {
      state.ranking = ranking.map(person => {
        const { profesion, interes, account, created_at } = people.get(person.id);
        return { ...person, profesion, interes, cuenta:account != null, registrado:created_at };
      });
      state.pendientes = pendientes;
    }
    if (url.searchParams.has("stats")) {
      state.estadisticas = await this.stats(ranking);
    }
    return state;
  }

  async stats(ranking) {
    const { people, conexiones, pendientes, mission } = await this.snapshot();
    const porHora = await this.query(
      `SELECT date_trunc('hour', at) AS hora, count(*)::int AS total FROM activity
       WHERE event=$1 AND segundo IS NOT NULL GROUP BY 1 ORDER BY 1`, this.event.id);
    const profesiones = await this.query(
      `SELECT profesion, count(*)::int AS total FROM registrations
       WHERE event=$1 GROUP BY profesion ORDER BY total DESC, profesion LIMIT 5`, this.event.id);
    const conCuenta = [...people.values()].filter(p => p.account != null).length;
    const registros = [...people.values()].map(p => p.created_at).sort();
    const luma = {};
    for (const p of people.values()) if (p.luma) luma[p.luma] = (luma[p.luma] ?? 0) + 1;
    return {
      ...(this.luma() ? { luma } : {}), registrados:people.size, conexiones, pendientes, conCuenta,
      misionCompletaron:mission?.completaron ?? null,
      porHora, profesionesTop:profesiones,
      primerRegistro:registros[0] ?? null, ultimoRegistro:registros.at(-1) ?? null,
      sinPuntos:ranking.filter(p => !p.count).length
    };
  }

  async csv() {
    const { ranking, people } = await this.snapshot();
    const rows = ["nombre,profesion,interes,conexiones,puesto,cuenta_google"];
    for (const person of ranking) {
      const p = people.get(person.id);
      const cell = v => '"' + String(v ?? "").replaceAll('"', '""') + '"';
      rows.push([cell(p.name), cell(p.profesion), cell(p.interes), p.count, p.puesto,
        p.account != null ? "si" : "no"].join(","));
    }
    return rows.join("\r\n") + "\r\n";
  }

  async profile(session, code) {
    const { people, sessions, accounts, codes, mission } = await this.snapshot();
    const accountId = await this.accountOf(session);
    const me = sessions.get(session) ?? accounts.get(accountId);
    const dinamicas = this.dinamicas();
    const result = { evento:this.info() };
    if (this.extra.googleClientId) result.google = this.extra.googleClientId;
    if (accountId != null) {
      const [account] = await this.query(
        "SELECT name,email,profesion,interes,whatsapp FROM accounts WHERE id=$1", accountId);
      result.cuenta = { nombre:account?.name, email:account?.email,
        profesion:account?.profesion, interes:account?.interes, whatsapp:account?.whatsapp };
    }
    if (!me) return result;
    const { id, name, profesion, interes, whatsapp, count, puesto } = me;
    Object.assign(result, { id, name, profesion, interes, codigo:me.code,
      contactos:[], recibidas:[], enviadas:[] });
    if (dinamicas.whatsapp) result.whatsapp = whatsapp;
    if (dinamicas.ranking) {
      result.count = count;
      result.puesto = puesto;
    }
    if (mission) {
      const { meta, titulo, descripcion } = mission;
      result.mision = { meta, titulo, descripcion, avance:Math.min(me.missionCount, meta) };
      if (mission.manual) {
        result.mision.manual = true;
        result.mision.pendienteValidacion = me.missionPending;
        result.mision.cumplida = me.missionCompleted;
      }
      if (mission.profesiones) {
        result.mision.profesiones = mission.profesiones;
        result.mision.profesionCumplida = me.missionProfessionMatched;
        result.mision.cumplida = me.missionCompleted;
      }
    }
    const target = codes.get(code);
    if (code) {
      if (!target) result.aviso = "Este código no pertenece a esta ronda.";
      else if (target === me) result.aviso = "Este es tu propio QR.";
    }
    for (const link of me.links) {
      const sent = link.sender === id;
      const other = people.get(sent ? link.recipient : link.sender);
      const item = { id:link.id, nombre:other.name, profesion:other.profesion, interes:other.interes };
      if (link.confirmed && other.whatsapp && dinamicas.whatsapp) item.whatsapp = other.whatsapp;
      result[link.confirmed ? "contactos" : sent ? "enviadas" : "recibidas"].push(item);
      if (target === other && link.confirmed) result.contacto = link.id;
      if (target === other) result.aviso = link.confirmed ? "Ya están conectados." : "Ya hay una solicitud pendiente.";
    }
    if (target && !result.aviso) {
      result.destino = target.name;
      result.gafete = { profesion:target.profesion, interes:target.interes };
    }
    return result;
  }

  async startMission({ meta: goal, titulo, descripcion, profesiones, manual }) {
    if (!this.dinamicas().misiones) throw new Invalid("Las misiones están desactivadas en este evento.");
    const { ranking, cursor, mission } = await this.snapshot();
    if (!Number.isSafeInteger(goal) || goal < 1) throw new Invalid("Escribe una meta de al menos una conexión.");
    if (titulo != null && (typeof titulo !== "string" || titulo.length > 65)) {
      throw new Invalid("El nombre de la misión admite hasta 65 caracteres.");
    }
    if (descripcion != null && (typeof descripcion !== "string" || descripcion.length > 160)) {
      throw new Invalid("La descripción admite hasta 160 caracteres.");
    }
    if (profesiones != null && (typeof profesiones !== "string" || profesiones.length > 160)) {
      throw new Invalid("La lista de profesiones admite hasta 160 caracteres.");
    }
    const allowed = (profesiones ?? "").split(",").map(value => value.trim()).filter(Boolean);
    if (manual != null && typeof manual !== "boolean") throw new Invalid("La validación manual debe activarse o desactivarse.");
    if (mission) throw new Invalid("Termina la misión activa antes de empezar otra.");
    if (ranking.length <= goal) throw new Invalid("Necesitas al menos " + (goal + 1) + " asistentes para esta misión.");
    await this.query(`UPDATE events SET mission_goal=$1, mission_start=$2,
      mission_title=$3, mission_description=$4, mission_professions=$5, mission_manual=$6 WHERE id=$7`,
      goal, cursor, titulo?.trim() || null, descripcion?.trim() || null, allowed.join(", ") || null,
      manual === true, this.event.id);
  }

  async approveMission({ participante, inicio }) {
    const { people, mission } = await this.snapshot();
    if (!mission?.manual || mission.inicio !== inicio) {
      throw new Invalid("La misión cambió. Revisa la lista antes de aprobar.");
    }
    if (!people.get(participante)?.missionPending) {
      throw new Invalid("Esta persona ya no tiene una revisión pendiente.");
    }
    await this.query("INSERT INTO mission_approvals(registration) VALUES($1)", participante);
  }

  async endMission() {
    await this.query(`DELETE FROM mission_approvals WHERE registration IN
      (SELECT id FROM registrations WHERE event=$1)`, this.event.id);
    await this.query(`UPDATE events SET mission_goal=NULL, mission_start=NULL,
      mission_title=NULL, mission_description=NULL, mission_professions=NULL,
      mission_manual=FALSE WHERE id=$1`, this.event.id);
  }

  async reset() {
    await this.endMission();
    this.cache = null;
    await this.query("DELETE FROM links WHERE event=$1", this.event.id);
    await this.query("DELETE FROM activity WHERE event=$1", this.event.id);
    await this.query("INSERT INTO activity(event,primero) VALUES($1,NULL)", this.event.id);
  }

  async change(session, data) {
    const { sessions, accounts, codes, people } = await this.snapshot();
    const accountId = await this.accountOf(session);
    const me = sessions.get(session) ?? accounts.get(accountId);
    const action = data.accion;
    const dinamicas = this.dinamicas();
    this.cache = null;
    if (action === "registro") {
      if (this.event.status !== "live") throw new Invalid("Este evento no está abierto.");
      if (me) throw new Invalid("Ya tienes un perfil en este evento.");
      const name = field(data, "nombre", 32, true);
      const [profesion, interes, whatsapp] = badge(data, dinamicas.whatsapp);
      const email = this.luma() ? field(data, "correo", 120, true).toLowerCase() : null;
      if (email && !EMAIL.test(email)) throw new Invalid("Escribe un correo válido.", "correo");
      await this.query("INSERT INTO sessions(id) VALUES($1) ON CONFLICT DO NOTHING", session);
      await this.query(`INSERT INTO registrations(event,session,account,code,name,profesion,interes,whatsapp,email,luma)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        this.event.id, session, accountId, crypto.randomUUID(), name, profesion, interes, whatsapp,
        email, email && "pendiente");
      if (accountId != null) {
        await this.query("UPDATE accounts SET name=$1,profesion=$2,interes=$3,whatsapp=$4 WHERE id=$5",
          name, profesion, interes, whatsapp || null, accountId);
      }
      await this.query("INSERT INTO activity(event,primero) VALUES($1,$2)", this.event.id, name);
      return;
    }
    if (!me) throw new Invalid("Primero crea tu gafete.");
    if (action === "gafete") {
      const [profesion, interes, whatsapp] = badge(data, dinamicas.whatsapp);
      await this.query("UPDATE registrations SET profesion=$1,interes=$2,whatsapp=$3 WHERE id=$4",
        profesion, interes, whatsapp, me.id);
      if (me.account != null) {
        await this.query("UPDATE accounts SET profesion=$1,interes=$2,whatsapp=$3 WHERE id=$4",
          profesion, interes, whatsapp || null, me.account);
      }
      return;
    }
    if (this.event.status !== "live") throw new Invalid("Este evento ya cerró.");
    if (action === "solicitar") {
      const other = codes.get(data.codigo);
      if (!other || other === me) throw new Invalid("Código inválido o propio.");
      if (me.links.some(l => l.sender === other.id || l.recipient === other.id)) {
        throw new Invalid("Ya existe una conexión o solicitud.");
      }
      await this.query("INSERT INTO links(event,sender,recipient) VALUES($1,$2,$3)",
        this.event.id, me.id, other.id);
      return;
    }
    const link = me.links.find(l => l.id === data.id && !l.confirmed);
    if (!link || !["cancelar","aceptar","rechazar"].includes(action) ||
        (action === "cancelar" ? link.sender : link.recipient) !== me.id) {
      throw new Invalid("Solicitud no disponible.");
    }
    if (action === "aceptar") {
      const [event] = await this.query(
        "INSERT INTO activity(event,primero,segundo) VALUES($1,$2,$3) RETURNING id",
        this.event.id, people.get(link.sender).name, me.name);
      await this.query(`UPDATE links SET confirmed=$1, sender_profession=$2, recipient_profession=$3
        WHERE id=$4`, event.id, people.get(link.sender).profesion, people.get(link.recipient).profesion, link.id);
    } else {
      await this.query("DELETE FROM links WHERE id=$1", link.id);
    }
  }
}
