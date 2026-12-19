// Migra el evento histórico de Neon a la base nueva (Supabase).
// Uso: SOURCE_URL=<neon> TARGET_URL=<supabase> node scripts/migrar-neon.mjs <slug> [nombre] [fecha]
import postgres from "postgres";
import { initialize } from "../src/database.js";

const [, , slug = "meetup-tech-merida", nombre = "Meetup Tech Mérida", fecha = "2026-12-16"] = process.argv;
if (!process.env.SOURCE_URL || !process.env.TARGET_URL) {
  console.error("Faltan SOURCE_URL (Neon) y TARGET_URL (Supabase).");
  process.exit(1);
}
const options = { max: 2, prepare: false };
const vieja = postgres(process.env.SOURCE_URL, options);
const nueva = postgres(process.env.TARGET_URL, options);
const queryFor = sql => (text, ...values) => sql.unsafe(text, values);

const people = await vieja.unsafe("SELECT * FROM people ORDER BY id");
const links = await vieja.unsafe("SELECT * FROM links ORDER BY id");
const activity = await vieja.unsafe("SELECT * FROM activity ORDER BY id");
console.log(`Neon: ${people.length} perfiles, ${links.length} enlaces, ${activity.length} actividad.`);

await nueva.begin(async sql => {
  const query = queryFor(sql);
  await initialize(query);
  const [event] = await query(
    `INSERT INTO events(slug,name,date,status) VALUES($1,$2,$3,'closed')
     ON CONFLICT (slug) DO UPDATE SET name=excluded.name RETURNING id`,
    slug, nombre, fecha);
  for (const p of people) {
    await query("INSERT INTO sessions(id) VALUES($1) ON CONFLICT DO NOTHING", p.session);
    const [reg] = await query(
      `INSERT INTO registrations(event,session,code,name,profesion,interes,whatsapp)
       VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (event,session) DO NOTHING RETURNING id`,
      event.id, p.session, p.code, p.name, p.profesion, p.interes, p.whatsapp);
    p.nuevo = reg?.id;
    if (!p.nuevo) {
      const [old] = await query(
        "SELECT id FROM registrations WHERE event=$1 AND session=$2", event.id, p.session);
      p.nuevo = old.id;
    }
  }
  const at = fecha + "T20:00:00Z";
  for (const a of activity) {
    await query(
      "INSERT INTO activity(id,event,primero,segundo,at) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
      a.id, event.id, a.primero, a.segundo, at);
  }
  await query(
    "SELECT setval(pg_get_serial_sequence('activity','id'), (SELECT MAX(id) FROM activity))");
  for (const l of links) {
    const sender = people.find(p => p.id === l.sender)?.nuevo;
    const recipient = people.find(p => p.id === l.recipient)?.nuevo;
    if (!sender || !recipient) continue;
    await query(
      `INSERT INTO links(event,sender,recipient,confirmed,sender_profession,recipient_profession)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
      event.id, sender, recipient, l.confirmed, l.sender_profession, l.recipient_profession);
  }
  console.log(`Importado en el evento ${event.id} (${slug}).`);
});

await vieja.end();
await nueva.end();
