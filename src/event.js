export class Invalid extends Error {}

function field(data, key, max, required = false) {
  const value = data[key] ?? "";
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) {
    throw new Invalid("Revisa el campo " + key + ".");
  }
  return value.trim().replace(/\s+/g, " ");
}

function badge(data) {
  const phone = field(data, "whatsapp", 32).replace(/[ ()-]/g, "").replace(/^\+/, "");
  if (phone && !/^[1-9][0-9]{7,14}$/.test(phone)) {
    throw new Invalid("Incluye el código de país, por ejemplo +58 412 1234567.");
  }
  return [field(data, "profesion", 48, true), field(data, "interes", 72, true), phone];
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
    this.cache = { people, sessions, codes, ranking, conexiones, cursor:last.cursor };
    return this.cache;
  }

  async state(url) {
    const { ranking, conexiones, cursor } = await this.snapshot();
    const state = { ranking, conexiones, participar:url.origin + "/participar.html" };
    if (url.searchParams.has("tv")) {
      state.ranking = ranking.slice(0,4).filter(p => p.count);
      const since = url.searchParams.get("desde");
      state.eventos = since && /^\d{1,15}$/.test(since) && Number(since) < cursor
        ? [...await this.query("SELECT * FROM activity WHERE id > $1 ORDER BY id LIMIT 50", Number(since))] : [];
      state.cursor = state.eventos.at(-1)?.id ?? cursor;
    }
    return state;
  }

  async profile(session, code) {
    const { people, sessions, codes } = await this.snapshot();
    const me = sessions.get(session);
    if (!me) return {};
    const { id, name, profesion, interes, whatsapp, count, puesto } = me;
    const result = { id, name, profesion, interes, whatsapp, count, puesto, codigo:me.code,
      contactos:[], recibidas:[], enviadas:[] };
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

  async reset() {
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
      await this.query("UPDATE links SET confirmed=$1 WHERE id=$2", event.id, link.id);
    } else {
      await this.query("DELETE FROM links WHERE id=$1", link.id);
    }
  }
}
