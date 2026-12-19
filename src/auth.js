import { Invalid } from "./event.js";

// Verify a Google Identity Services credential and return the account profile.
export async function verifyGoogle(credential, clientId) {
  if (!clientId) throw new Invalid("El acceso con Google no está configurado.");
  if (typeof credential !== "string" || credential.length > 8192 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(credential)) {
    throw new Invalid("Credencial inválida.");
  }
  const url = "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(credential);
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Invalid("No se pudo verificar la cuenta de Google.");
  const info = await response.json();
  if (info.aud !== clientId || info.email_verified !== "true") {
    throw new Invalid("La cuenta de Google no es válida para este sitio.");
  }
  const name = typeof info.name === "string" && info.name.trim() ? info.name.trim().slice(0, 32)
    : info.email?.split("@")[0]?.slice(0, 32);
  if (!info.sub || !name) throw new Invalid("La cuenta de Google no devolvió un nombre.");
  return { sub:info.sub, email:info.email ?? null, name };
}

// Find or create the account and attach it to the session. Registrations the
// session made as a guest move under the account unless it already has one.
export async function linkGoogle(query, session, { sub, email, name }) {
  await query("INSERT INTO sessions(id) VALUES($1) ON CONFLICT DO NOTHING", session);
  const [account] = await query(
    `INSERT INTO accounts(google_sub,email,name) VALUES($1,$2,$3)
     ON CONFLICT (google_sub) DO UPDATE SET email=excluded.email
     RETURNING id`, sub, email, name);
  await query("UPDATE sessions SET account=$1 WHERE id=$2", account.id, session);
  await query(`UPDATE registrations r SET account=$1 WHERE r.session=$2 AND r.account IS NULL
    AND NOT EXISTS (SELECT 1 FROM registrations x WHERE x.event=r.event AND x.account=$1)`,
    account.id, session);
  const [row] = await query(
    "SELECT name,email,profesion,interes,whatsapp FROM accounts WHERE id=$1", account.id);
  return { nombre:row.name, email:row.email, profesion:row.profesion,
    interes:row.interes, whatsapp:row.whatsapp };
}
