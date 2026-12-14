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

function badge(data) {
  const rawPhone = field(data, "whatsapp", 32);
  const phone = rawPhone.replace(/[ ()-]/g, "").replace(/^\+/, "");
  if (rawPhone && !/^[1-9][0-9]{7,14}$/.test(phone)) {
    throw new Invalid("Escribe un número válido con su código de país.", "whatsapp");
  }
  return [field(data, "profesion", 48, true), field(data, "interes", 72, true), phone];
}

function normalizeProfession(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
}

export class EventStore {
  constructor(query) {
    this.query = query;
  }

  async snapshot() {
    if (this.cache) return this.cache;
    const people = new Map(), sessions = new Map(), codes = new Map();
    for (const person of await this.query("SELECT * FROM people")) {
      people.set(person.id, person);
      sessions.set(person.session, person);
      codes.set(person.code, person);
      Object.assign(person, { count: 0, turn: 0, links: [] });
    }
    let conexiones = 0;
    for (const link of await this.query("SELECT * FROM links ORDER BY id DESC")) {
      if (link.confirmed) conexiones++;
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
    const [last] = await this.query("SELECT COALESCE(MAX(id),0) AS cursor FROM activity");
    const [settings] = await this.query("SELECT mission_goal,mission_start,mission_title,mission_description,mission_professions,mission_manual FROM event_version WHERE id=1");
    const goal = settings.mission_goal;
    let mission = null;
    if (goal !== null) {
      let completed = 0;
      const professions = settings.mission_professions?.split(", ") ?? [];
      const valid = new Set(professions.map(normalizeProfession));
      const manual = settings.mission_manual;
      const approvals = manual ? await this.query("SELECT person FROM mission_approvals") : [];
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
    this.cache = { people, sessions, codes, ranking, conexiones, cursor:last.cursor, mission };
    return this.cache;
  }

  async state(url) {
    const { ranking, conexiones, cursor, mission, people } = await this.snapshot();
    const state = { ranking, conexiones, participar:url.origin + "/registro", mision:mission };
    if (url.searchParams.has("tv")) {
      state.ranking = ranking.slice(0,4).filter(p => p.count);
      if (mission?.manual) {
        const { pendientes, ...summary } = mission;
        state.mision = summary;
      }
      const since = url.searchParams.get("desde");
      state.eventos = since && /^\d{1,15}$/.test(since) && Number(since) < cursor
        ? [...await this.query("SELECT * FROM activity WHERE id > $1 ORDER BY id LIMIT 50", Number(since))] : [];
      state.cursor = state.eventos.at(-1)?.id ?? cursor;
    } else if (url.searchParams.has("registros")) {
      state.ranking = ranking.map(person => {
        const { profesion, interes } = people.get(person.id);
        return { ...person, profesion, interes };
      });
    }
    return state;
  }

  async profile(session, code) {
    const { people, sessions, codes, mission } = await this.snapshot();
    const me = sessions.get(session);
    if (!me) return {};
    const { id, name, profesion, interes, whatsapp, count, puesto } = me;
    const result = { id, name, profesion, interes, whatsapp, count, puesto, codigo:me.code,
      contactos:[], recibidas:[], enviadas:[] };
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
      if (!target) result.aviso = "Este código no pertenece a la ronda.";
      else if (target === me) result.aviso = "Este es tu propio QR.";
    }
    for (const link of me.links) {
      const sent = link.sender === id;
      const other = people.get(sent ? link.recipient : link.sender);
      const item = { id:link.id, nombre:other.name, profesion:other.profesion, interes:other.interes };
      if (link.confirmed && other.whatsapp) item.whatsapp = other.whatsapp;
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
    await this.query(`UPDATE event_version SET mission_goal=$1, mission_start=$2,
      mission_title=$3, mission_description=$4, mission_professions=$5, mission_manual=$6 WHERE id=1`,
      goal, cursor, titulo?.trim() || null, descripcion?.trim() || null, allowed.join(", ") || null, manual === true);
  }

  async approveMission({ participante, inicio }) {
    const { people, mission } = await this.snapshot();
    if (!mission?.manual || mission.inicio !== inicio) {
      throw new Invalid("La misión cambió. Revisa la lista antes de aprobar.");
    }
    if (!people.get(participante)?.missionPending) {
      throw new Invalid("Esta persona ya no tiene una revisión pendiente.");
    }
    await this.query("INSERT INTO mission_approvals(person) VALUES($1)", participante);
  }

  async endMission() {
    await this.query("DELETE FROM mission_approvals");
    await this.query(`UPDATE event_version SET mission_goal=NULL, mission_start=NULL,
      mission_title=NULL, mission_description=NULL, mission_professions=NULL, mission_manual=FALSE WHERE id=1`);
  }

  async reset() {
    await this.endMission();
    this.cache = null;
    await this.query("DELETE FROM links");
    await this.query("DELETE FROM activity");
    await this.query("INSERT INTO activity(primero) VALUES(NULL)");
  }

  async change(session, data) {
    const { sessions, codes, people } = await this.snapshot();
    const me = sessions.get(session);
    const action = data.accion;
    this.cache = null;
    if (action === "registro") {
      if (me) throw new Invalid("Ya tienes un perfil.");
      const name = field(data, "nombre", 32, true);
      await this.query("INSERT INTO people(session,code,name,profesion,interes,whatsapp) VALUES($1,$2,$3,$4,$5,$6)",
        session, crypto.randomUUID(), name, ...badge(data));
      await this.query("INSERT INTO activity(primero) VALUES($1)", name);
      return;
    }
    if (!me) throw new Invalid("Primero crea tu gafete.");
    if (action === "gafete") {
      await this.query("UPDATE people SET profesion=$1,interes=$2,whatsapp=$3 WHERE id=$4", ...badge(data), me.id);
      return;
    }
    if (action === "solicitar") {
      const other = codes.get(data.codigo);
      if (!other || other === me) throw new Invalid("Código inválido o propio.");
      if (me.links.some(l => l.sender === other.id || l.recipient === other.id)) {
        throw new Invalid("Ya existe una conexión o solicitud.");
      }
      await this.query("INSERT INTO links(sender,recipient) VALUES($1,$2)", me.id, other.id);
      return;
    }
    const link = me.links.find(l => l.id === data.id && !l.confirmed);
    if (!link || !["cancelar","aceptar","rechazar"].includes(action) ||
        (action === "cancelar" ? link.sender : link.recipient) !== me.id) {
      throw new Invalid("Solicitud no disponible.");
    }
    if (action === "aceptar") {
      const [event] = await this.query("INSERT INTO activity(primero,segundo) VALUES($1,$2) RETURNING id",
        people.get(link.sender).name, me.name);
      await this.query(`UPDATE links SET confirmed=$1, sender_profession=$2, recipient_profession=$3
        WHERE id=$4`, event.id, people.get(link.sender).profesion, people.get(link.recipient).profesion, link.id);
    } else {
      await this.query("DELETE FROM links WHERE id=$1", link.id);
    }
  }
}
