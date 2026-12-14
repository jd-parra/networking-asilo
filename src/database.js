import { EventStore } from "./event.js";
import { handleEvent } from "./router.js";

export async function initialize(query) {
  await query("SELECT pg_advisory_xact_lock(7040281)");
  await query("CREATE TABLE IF NOT EXISTS event_version (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL)");
  await query("INSERT INTO event_version(id,revision) VALUES(1,0) ON CONFLICT DO NOTHING");
  await query("ALTER TABLE event_version ADD COLUMN IF NOT EXISTS mission_goal INTEGER");
  await query(`ALTER TABLE event_version
    ADD COLUMN IF NOT EXISTS mission_start INTEGER,
    ADD COLUMN IF NOT EXISTS mission_title TEXT,
    ADD COLUMN IF NOT EXISTS mission_description TEXT,
    ADD COLUMN IF NOT EXISTS mission_professions TEXT,
    ADD COLUMN IF NOT EXISTS mission_manual BOOLEAN NOT NULL DEFAULT FALSE`);
  await query(`CREATE TABLE IF NOT EXISTS people (
    id SERIAL PRIMARY KEY, session TEXT UNIQUE NOT NULL, code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL, profesion TEXT NOT NULL, interes TEXT NOT NULL, whatsapp TEXT NOT NULL
  )`);
  await query(`CREATE TABLE IF NOT EXISTS mission_approvals (
    person INTEGER PRIMARY KEY REFERENCES people(id)
  )`);
  await query(`CREATE TABLE IF NOT EXISTS links (
    id SERIAL PRIMARY KEY, sender INTEGER REFERENCES people(id) NOT NULL,
    recipient INTEGER REFERENCES people(id) NOT NULL, confirmed INTEGER, CHECK(sender <> recipient)
  )`);
  await query(`ALTER TABLE links
    ADD COLUMN IF NOT EXISTS sender_profession TEXT,
    ADD COLUMN IF NOT EXISTS recipient_profession TEXT`);
  await query("CREATE UNIQUE INDEX IF NOT EXISTS event_pair ON links(least(sender,recipient),greatest(sender,recipient))");
  await query("CREATE TABLE IF NOT EXISTS activity (id SERIAL PRIMARY KEY, primero TEXT, segundo TEXT)");
}

export function createEvent(transaction) {
  let cached;
  return request => {
    const write = request.method === "POST";
    return transaction(write, async query => {
      // Serialize mutations across function instances. Readers reuse only matching revisions.
      const [row] = await query(write
        ? "UPDATE event_version SET revision=revision+1 WHERE id=1 RETURNING revision-1 AS revision"
        : "SELECT revision FROM event_version WHERE id=1");
      const store = new EventStore(query);
      if (cached?.revision === row.revision) store.cache = cached.snapshot;
      const response = await handleEvent(request, store);
      if (!write && store.cache) cached = { revision:row.revision, snapshot:store.cache };
      return response;
    });
  };
}
