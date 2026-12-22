import { EventStore } from "./event.js";
import { handleEvent } from "./router.js";

export async function initialize(query) {
  await query("SELECT pg_advisory_xact_lock(7040281)");
  await query(`CREATE TABLE IF NOT EXISTS events (
    id SERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    date TEXT, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','closed')),
    branding JSONB NOT NULL DEFAULT '{}', revision INTEGER NOT NULL DEFAULT 0,
    mission_goal INTEGER, mission_start INTEGER, mission_title TEXT,
    mission_description TEXT, mission_professions TEXT,
    mission_manual BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await query(`CREATE TABLE IF NOT EXISTS accounts (
    id SERIAL PRIMARY KEY, google_sub TEXT UNIQUE NOT NULL, email TEXT,
    name TEXT NOT NULL, profesion TEXT, interes TEXT, whatsapp TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await query(`CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, account INTEGER REFERENCES accounts(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await query(`CREATE TABLE IF NOT EXISTS registrations (
    id SERIAL PRIMARY KEY, event INTEGER REFERENCES events(id) NOT NULL,
    session TEXT REFERENCES sessions(id) NOT NULL,
    account INTEGER REFERENCES accounts(id),
    code TEXT NOT NULL, name TEXT NOT NULL, profesion TEXT NOT NULL,
    interes TEXT NOT NULL, whatsapp TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await query("CREATE UNIQUE INDEX IF NOT EXISTS reg_event_session ON registrations(event, session)");
  await query("CREATE UNIQUE INDEX IF NOT EXISTS reg_event_account ON registrations(event, account) WHERE account IS NOT NULL");
  await query("CREATE UNIQUE INDEX IF NOT EXISTS reg_event_code ON registrations(event, code)");
  await query(`CREATE TABLE IF NOT EXISTS links (
    id SERIAL PRIMARY KEY, event INTEGER REFERENCES events(id) NOT NULL,
    sender INTEGER REFERENCES registrations(id) NOT NULL,
    recipient INTEGER REFERENCES registrations(id) NOT NULL,
    confirmed INTEGER, sender_profession TEXT, recipient_profession TEXT,
    CHECK(sender <> recipient)
  )`);
  await query("CREATE UNIQUE INDEX IF NOT EXISTS event_pair ON links(event,least(sender,recipient),greatest(sender,recipient))");
  await query("CREATE TABLE IF NOT EXISTS mission_approvals (registration INTEGER PRIMARY KEY REFERENCES registrations(id))");
  await query(`CREATE TABLE IF NOT EXISTS activity (
    id SERIAL PRIMARY KEY, event INTEGER REFERENCES events(id) NOT NULL,
    primero TEXT, segundo TEXT, at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await query(`CREATE TABLE IF NOT EXISTS assets (
    id SERIAL PRIMARY KEY, event INTEGER REFERENCES events(id) NOT NULL,
    kind TEXT NOT NULL, mime TEXT NOT NULL, data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  // ALTER TABLE locks the table even when the column exists, so check first.
  const [linked] = await query(`SELECT 1 FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name='registrations' AND column_name='luma'`);
  if (!linked) {
    await query("ALTER TABLE events ADD COLUMN luma_event TEXT");
    await query("ALTER TABLE events ADD COLUMN luma_status TEXT NOT NULL DEFAULT 'approved'");
    await query("ALTER TABLE registrations ADD COLUMN email TEXT");
    await query("ALTER TABLE registrations ADD COLUMN luma TEXT");
  }
  const [keyed] = await query(`SELECT 1 FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name='events' AND column_name='luma_key'`);
  if (!keyed) {
    await query("ALTER TABLE events ADD COLUMN luma_key TEXT");
    await query("ALTER TABLE events ADD COLUMN luma_calendar TEXT");
  }
}

export function createEvent(transaction, extra = {}) {
  const cache = new Map();
  return async (request, slug) => {
    const write = request.method === "POST";
    return transaction(write, async query => {
      const [event] = await query("SELECT * FROM events WHERE slug=$1", slug);
      if (!event) {
        const error = new Error("Este evento no existe.");
        error.missing = true;
        throw error;
      }
      // Serialize mutations across function instances. Readers reuse only matching revisions.
      const [row] = await query(write
        ? "UPDATE events SET revision=revision+1 WHERE id=$1 RETURNING revision-1 AS revision"
        : "SELECT revision FROM events WHERE id=$1", event.id);
      const store = new EventStore(query, event, extra);
      const cached = cache.get(event.id);
      if (cached?.revision === row.revision) store.cache = cached.snapshot;
      const response = await handleEvent(request, store);
      if (!write && store.cache) cache.set(event.id, { revision:row.revision, snapshot:store.cache });
      return response;
    });
  };
}
