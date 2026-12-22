import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { createEvent, initialize } from "../src/database.js";
import { route } from "../src/router.js";
import { createLuma } from "../src/luma.js";

const origin = "https://networking.example.org";
const password = crypto.randomUUID();

async function setup(t, luma) {
  const db = new PGlite();
  t.after(() => db.close());
  const transaction = (_,run) => db.transaction(tx =>
    run(async (text,...args) => (await tx.query(text,args)).rows));
  await transaction(true,initialize);
  const env = {
    ADMIN_PASSWORD:password, GOOGLE_CLIENT_ID:"cliente-prueba", page:() => new Response("ok"),
    event:createEvent(transaction,{luma:Boolean(luma)}), luma, query:fn=>transaction(false,fn), write:fn=>transaction(true,fn)
  };
  function send(path, cookie="", data, admin=false, from=origin) {
    const headers = new Headers({cookie,origin:from});
    if (admin) headers.set("Authorization","Basic "+btoa("admin:"+password));
    const body = JSON.stringify(data);
    if (body) {
      headers.set("Content-Type","application/json");
      headers.set("Content-Length",String(Buffer.byteLength(body)));
    }
    return route(new Request(origin+path,{headers,body,method:body?"POST":"GET"}),env);
  }
  async function evento(slug="test", estado="live") {
    assert.equal((await send("/api/control","",{accion:"crear-evento",nombre:"Evento "+slug,slug},true)).status,200);
    if (estado !== "draft") {
      assert.equal((await send("/api/control","",{accion:"actualizar-evento",slug,estado},true)).status,200);
    }
    return slug;
  }
  async function session(slug="test") {
    const response = await send("/e/"+slug+"/registro");
    assert.equal(response.status,200);
    return response.headers.get("Set-Cookie").split(";")[0];
  }
  async function join(nombre,whatsapp="",profesion="Diseño",slug="test") {
    const cookie = await session(slug);
    assert.equal((await send("/api/e/"+slug+"/participar",cookie,{accion:"registro",nombre,
      profesion,interes:"Viajes",whatsapp})).status,200);
    return cookie;
  }
  return { send,join,session,evento, restart:()=>{ env.event = createEvent(transaction); } };
}

test("operator routes and cross-origin writes are restricted", async t=>{
  const {send,evento} = await setup(t);
  const slug = await evento();
  assert.equal((await send("/api/e/"+slug+"/estado")).status,401);
  for (const url of ["/e/"+slug+"/control","/e/"+slug+"/tv","/control"]) {
    assert.equal((await send(url)).status,200); // login page, not a Basic-auth challenge
    assert.equal((await send(url,"",undefined,true)).status,200);
  }
  // Login form: wrong password -> 403, right password -> admin cookie that opens pages and APIs.
  const login = (clave) => send("/api/admin/login","",{clave});
  assert.equal((await login("malisima")).status,403);
  const good = await login(password);
  assert.equal(good.status,200);
  const adminCookie = good.headers.get("Set-Cookie").split(";")[0];
  assert.equal((await send("/control",adminCookie)).status,200);
  assert.equal((await send("/api/e/"+slug+"/estado",adminCookie)).status,200);

  const reset = {accion:"reiniciar"};
  assert.equal((await send("/api/e/"+slug+"/control","",reset)).status,401);
  assert.equal((await send("/api/e/"+slug+"/control","",reset,true,"https://other.example")).status,403);
  assert.equal((await send("/api/e/"+slug+"/participar","",reset)).status,403);
  assert.equal((await send("/e/"+slug+"/qr.png")).headers.get("Content-Type"),"image/svg+xml");
});

test("events stay isolated and drafts are hidden", async t=>{
  const {send,join,evento,session} = await setup(t);
  await evento("alfa");
  await evento("beta","draft");
  assert.equal((await send("/e/beta/registro")).status,404);
  assert.equal((await send("/api/e/beta/perfil")).status,403);
  const cookie = await session("alfa");
  assert.equal((await send("/api/e/beta/perfil",cookie)).status,404);
  assert.equal((await send("/api/control","",{accion:"actualizar-evento",slug:"beta",estado:"live"},true)).status,200);
  const ana = await join("Ana","","Diseño","alfa");
  const profile = async (who,s="alfa") => (await send("/api/e/"+s+"/perfil",who)).json();
  assert.equal((await profile(ana)).name,"Ana");
  assert.equal((await profile(ana,"beta")).id,undefined);
  assert.equal((await send("/e/alfa/registro")).status,200);
  assert.equal((await send("/e/no-existe/registro")).status,404);
});

test("landing lists only live events and legacy paths redirect", async t=>{
  const {send,evento} = await setup(t);
  await evento("alfa");
  await evento("beta","draft");
  const {enVivo,pasados} = await (await send("/api/eventos")).json();
  assert.deepEqual(enVivo.map(e=>e.slug),["alfa"]);
  assert.deepEqual(pasados,[]);
  assert.equal((await send("/registro")).headers.get("Location"),origin+"/e/alfa/registro");
  assert.equal((await send("/")).status,200);
  await send("/api/control","",{accion:"actualizar-evento",slug:"alfa",estado:"closed"},true);
  const cerrado = await (await send("/api/eventos")).json();
  assert.deepEqual(cerrado.enVivo,[]);
  assert.equal(cerrado.pasados[0].slug,"alfa");
  assert.equal(cerrado.pasados[0].registrados,0);
  const ana = await send("/e/alfa/registro");
  assert.equal(ana.status,200);
});

test("two independent profiles, privacy, scoring, recovery and reset",async t=>{
  const {send,join,evento,restart} = await setup(t);
  await evento();
  const ana = await join("Ana","+58 412 1234567"), jose = await join("José");
  const profile = async (user,code="") => (await send("/api/e/test/perfil?c="+code,user)).json();
  const board = async () => (await send("/api/e/test/estado?tv=1&desde=0","",undefined,true)).json();
  const post = async (who,accion,fields={}) => (await send("/api/e/test/participar",who,{accion,...fields})).status;
  const codigo = (await profile(ana)).codigo;
  assert.equal((await send("/e/test/personal.png",ana)).status,200);
  assert.equal((await profile(jose,codigo)).gafete.whatsapp,undefined);
  assert.equal(await post(ana,"solicitar",{codigo}),409);
  assert.equal(await post(jose,"solicitar",{codigo}),200);
  assert.equal(await post(ana,"solicitar",{codigo:(await profile(jose)).codigo}),409);
  const [pending] = (await profile(ana)).recibidas;
  assert.equal((await profile(jose)).enviadas[0].whatsapp,undefined);
  assert.equal(await post(jose,"aceptar",pending),409);
  assert.equal(await post(ana,"aceptar",pending),200);
  assert.equal(await post(ana,"aceptar",pending),409);
  restart();
  assert.equal((await profile(jose)).contactos[0].whatsapp,"584121234567");
  const rescanned = await profile(jose,codigo);
  assert.equal(rescanned.contacto,pending.id);
  assert.equal(rescanned.destino,undefined);
  const state = await board();
  assert.equal(state.conexiones,1);
  assert.equal(state.participar,origin+"/e/test/registro");
  assert.equal(state.eventos.length,3);
  assert.deepEqual(state.ranking.map(p=>p.puesto),[1,2]);
  assert.doesNotMatch(JSON.stringify(state),/584121234567|session|codigo/);
  assert.equal(await post(ana,"gafete",{profesion:"Arte",interes:"Viajes",whatsapp:""}),200);
  assert.equal((await profile(jose)).contactos[0].whatsapp,undefined);
  await send("/api/e/test/control","",{accion:"reiniciar"},true);
  assert.equal((await board()).conexiones,0);
  assert.equal((await profile(ana)).codigo,codigo);
});

test("missions count only new confirmations and stay under operator control", async t => {
  const { send, join, evento, restart } = await setup(t);
  await evento();
  const details = { titulo:"Rompe el hielo", descripcion:"Conoce a alguien nuevo." };
  const activate = { accion:"activar-mision", meta:1, ...details };
  assert.equal((await send("/api/e/test/control", "", activate)).status, 401);
  const operate = action => send("/api/e/test/control", "", action, true);
  const profile = async cookie => (await send("/api/e/test/perfil", cookie)).json();
  const a = await join("Ana");
  assert.equal((await operate(activate)).status, 409);
  const b = await join("Bea");
  const c = await join("César");

  const connect = async (from, to) => {
    const target = await profile(to);
    assert.equal((await send("/api/e/test/participar", from, { accion:"solicitar", codigo:target.codigo })).status, 200);
    const [{id}] = (await profile(to)).recibidas;
    const confirm = { accion:"aceptar", id };
    assert.equal((await send("/api/e/test/participar", to, confirm)).status, 200);
    assert.equal((await send("/api/e/test/participar", to, confirm)).status, 409);
  };
  await connect(a, b);
  assert.equal((await operate({ ...activate, meta:0 })).status, 409);
  assert.equal((await operate({ ...activate, meta:2 })).status, 200);
  assert.deepEqual((await profile(a)).mision, { ...details, meta:2, avance:0 });
  await operate({ accion:"terminar-mision" });
  assert.equal((await operate(activate)).status, 200);
  assert.equal((await operate(activate)).status, 409);
  assert.deepEqual((await profile(a)).mision, { ...details, meta:1, avance:0 });
  restart();
  await connect(a, c);
  assert.deepEqual((await profile(a)).mision, { ...details, meta:1, avance:1 });
  assert.deepEqual((await profile(c)).mision, { ...details, meta:1, avance:1 });
  assert.deepEqual((await profile(b)).mision, { ...details, meta:1, avance:0 });
  const state = await (await send("/api/e/test/estado", "", undefined, true)).json();
  assert.deepEqual(state.mision, { ...details, meta:1, completaron:2 });
  await operate({ accion:"terminar-mision" });
  assert.equal((await profile(a)).mision, undefined);
  assert.equal((await profile(a)).count, 2);
  await operate(activate);
  assert.deepEqual((await profile(a)).mision, { ...details, meta:1, avance:0 });
  await operate({ accion:"reiniciar" });
  assert.equal((await profile(a)).mision, undefined);
});

test("profession missions require a matching confirmed contact at the time of connection", async t => {
  const { send, join, evento } = await setup(t);
  await evento();
  const ana = await join("Ana");
  const bea = await join("Bea", "", "Asistente de abogado");
  const carla = await join("Carla", "", "ABÓGADA");
  const profile = async who => (await send("/api/e/test/perfil", who)).json();
  const post = (who, accion, details) => send("/api/e/test/participar", who, { accion, ...details });
  const activate = await send("/api/e/test/control", "", {
    accion:"activar-mision", meta:1, profesiones:"Abogado, Abogada"
  }, true);
  assert.equal(activate.status, 200);

  const connect = async who => {
    const { codigo } = await profile(ana);
    assert.equal((await post(who, "solicitar", { codigo })).status, 200);
    const [{id}] = (await profile(ana)).recibidas;
    assert.equal((await post(ana, "aceptar", { id })).status, 200);
  };
  await connect(bea);
  let mission = (await profile(ana)).mision;
  assert.equal(mission.avance, 1);
  assert.equal(mission.profesionCumplida, false);
  assert.equal(mission.cumplida, false);
  assert.equal((await post(bea, "gafete", { profesion:"Abogada", interes:"Viajes" })).status, 200);
  assert.equal((await profile(ana)).mision.cumplida, false);
  await connect(carla);
  assert.equal((await profile(ana)).mision.cumplida, true);
  assert.equal((await profile(carla)).mision.cumplida, false);
  assert.equal((await post(carla, "gafete", { profesion:"Ingeniería", interes:"Viajes" })).status, 200);
  const state = await (await send("/api/e/test/estado", "", undefined, true)).json();
  assert.equal(state.mision.completaron, 1);
});

test("only the operator can approve eligible participants in a manual mission", async t => {
  const { send, join, evento, restart } = await setup(t);
  await evento();
  const attendee = await join("Ana");
  const lawyer = await join("Bea", "", "Abogada");
  const profile = async who => (await send("/api/e/test/perfil", who)).json();
  const operate = action => send("/api/e/test/control", "", action, true);
  const board = async () => (await send("/api/e/test/estado", "", undefined, true)).json();
  const activate = { accion:"activar-mision", meta:1, profesiones:"Abogada", manual:true };
  assert.equal((await operate(activate)).status, 200);
  const { inicio } = (await board()).mision;
  const approve = { accion:"aprobar-mision", inicio, participante:(await profile(attendee)).id };
  assert.equal((await operate(approve)).status, 409);

  const codigo = (await profile(lawyer)).codigo;
  assert.equal((await send("/api/e/test/participar", attendee, { accion:"solicitar", codigo })).status, 200);
  const [{id}] = (await profile(lawyer)).recibidas;
  assert.equal((await send("/api/e/test/participar", lawyer, { accion:"aceptar", id })).status, 200);
  const { mision } = await board();
  assert.equal(mision.completaron, 0);
  assert.deepEqual(mision.pendientes, [{ id:approve.participante, nombre:"Ana", coincidencias:["Bea"] }]);
  assert.equal((await profile(attendee)).mision.pendienteValidacion, true);
  assert.equal((await profile(attendee)).mision.cumplida, false);
  const tv = await (await send("/api/e/test/estado?tv=1", "", undefined, true)).json();
  assert.equal(tv.mision.pendientes, undefined);
  assert.equal((await send("/api/e/test/control", attendee, approve)).status, 401);
  assert.equal((await operate({ ...approve, inicio:inicio - 1 })).status, 409);

  assert.equal((await operate(approve)).status, 200);
  assert.equal((await operate(approve)).status, 409);
  restart();
  assert.equal((await profile(attendee)).mision.cumplida, true);
  assert.equal((await profile(attendee)).mision.pendienteValidacion, false);
  assert.equal((await board()).mision.completaron, 1);
  await operate({ accion:"terminar-mision" });
  await operate(activate);
  assert.equal((await board()).mision.completaron, 0);
  assert.deepEqual((await board()).mision.pendientes, []);
});

test("organizer sees new badge details before the first connection, including edits",async t=>{
  const {send,join,evento}=await setup(t);
  await evento();
  const badges=async()=> (await send("/api/e/test/estado?registros=1","",undefined,true)).json();
  assert.equal((await send("/api/e/test/estado?registros=1")).status,401);
  assert.deepEqual((await badges()).ranking,[]);
  const cookie=await join("Ana","584121234567","Ingeniera");
  const [person]=(await badges()).ranking;
  assert.equal(person.name,"Ana");
  assert.equal(person.profesion,"Ingeniera");
  assert.equal(person.cuenta,false);
  const change={accion:"gafete",profesion:"Diseñadora",interes:"Fotografía"};
  assert.equal((await send("/api/e/test/participar",cookie,change)).status,200);
  assert.equal((await badges()).ranking[0].profesion,change.profesion);
  for (const route of ["/api/e/test/estado","/api/e/test/estado?tv=1&registros=1"]) {
    assert.doesNotMatch(await (await send(route,"",undefined,true)).text(),/whatsapp|session|codigo/);
  }
});

test("branding, dynamics and stats are per event", async t=>{
  const {send,join,evento} = await setup(t);
  await evento("alfa");
  await evento("beta");
  assert.equal((await send("/api/control","",{accion:"actualizar-evento",slug:"alfa",
    branding:{color:"#123abc",lema:"Red de contactos",dinamicas:{ranking:false,whatsapp:false}}},true)).status,200);
  assert.equal((await send("/api/control","",{accion:"actualizar-evento",slug:"alfa",
    branding:{color:"no-es-color"}},true)).status,409);
  const ana = await join("Ana","","Diseño","alfa");
  await join("Bea","","Diseño","beta");
  const perfil = await (await send("/api/e/alfa/perfil",ana)).json();
  assert.equal(perfil.evento.branding.color,"#123abc");
  assert.equal(perfil.whatsapp,undefined);
  const estado = await (await send("/api/e/alfa/estado?tv=1&stats=1","",undefined,true)).json();
  assert.deepEqual(estado.ranking,[]);
  assert.equal(estado.estadisticas.registrados,1);
  assert.equal(estado.estadisticas.conCuenta,0);
  const {eventos} = await (await send("/api/control","",undefined,true)).json();
  const alfa = eventos.find(e=>e.slug==="alfa");
  assert.equal(alfa.registrados,1);
  assert.equal(alfa.conexiones,0);
  const csv = await send("/api/e/alfa/export.csv","",undefined,true);
  assert.match(csv.headers.get("Content-Type"),/text\/csv/);
  assert.match(await csv.text(),/Ana/);
});

test("Google links a session to a reusable account", async t=>{
  const {send,join,session,evento} = await setup(t);
  await evento("alfa");
  await evento("beta");
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    if (String(url).startsWith("https://oauth2.googleapis.com/")) {
      return Response.json({aud:"cliente-prueba",email_verified:"true",sub:"g-7",
        email:"ana@example.com",name:"Ana G"});
    }
    return realFetch(url);
  };
  t.after(()=>{ globalThis.fetch = realFetch; });
  const auth = cookie => send("/api/auth/google",cookie,{credential:"a.b.c"});
  const perfil = (who,slug) => send("/api/e/"+slug+"/perfil",who).then(r=>r.json());

  assert.equal((await auth("")).status,403);
  const guest = await join("Ana","","Diseño","alfa");
  assert.equal((await auth(guest)).status,200);
  const linked = await perfil(guest,"alfa");
  assert.equal(linked.cuenta.email,"ana@example.com");
  assert.equal(linked.name,"Ana");

  const otro = await session("beta");
  assert.equal((await auth(otro)).status,200);
  const nuevo = await perfil(otro,"beta");
  assert.equal(nuevo.id,undefined);
  assert.equal(nuevo.cuenta.nombre,"Ana G");

  assert.equal((await send("/api/e/beta/participar",otro,{accion:"registro",nombre:"Ana G",
    profesion:"Ingeniera",interes:"Robots"})).status,200);
  assert.equal((await perfil(otro,"beta")).name,"Ana G");

  const otroDispositivo = await session("beta");
  assert.equal((await auth(otroDispositivo)).status,200);
  const mismo = await perfil(otroDispositivo,"beta");
  assert.equal(mismo.name,"Ana G");
  assert.equal(mismo.codigo,(await perfil(otro,"beta")).codigo);
});

test("badges of a linked event are registered in Luma", async t=>{
  const calls = [], known = { "ya@example.com":"approved", "lista@example.com":"waitlist" };
  let down = false;
  const luma = createLuma("secreto-de-prueba", async (url,init) => {
    if (init.headers["x-luma-api-key"] === "luma_sk_mala123") return Response.json({},{status:401});
    if (!down && url.includes("get-self")) return Response.json({calendar:{name:"Calendario"}});
    if (!down && url.includes("calendars/events")) return Response.json({has_more:false,entries:[
      {id:"evt-abc12345",name:"Meetup",start_at:"2026-12-22T18:00:00Z",timezone:"America/Caracas",access:"manage"}]});
    if (down) return new Response("{}",{status:500});
    assert.equal(init.headers["x-luma-api-key"],"luma_sk_buena123");
    if (init.method === "GET") {
      const status = known[new URL(url).searchParams.get("id")];
      return status ? Response.json({approval_status:status}) : Response.json({},{status:404});
    }
    calls.push(JSON.parse(init.body));
    return Response.json({skipped:[]});
  });
  const {send,session,evento} = await setup(t,luma);
  await evento();
  const control = data => send("/api/control","",{accion:"actualizar-evento",slug:"test",...data},true);
  const registro = async (nombre,correo) => send("/api/e/test/participar",await session(),
    {accion:"registro",nombre,profesion:"Diseño",interes:"Viajes",correo});
  const stats = async () => (await (await send("/api/e/test/estado?stats=1","",undefined,true)).json()).estadisticas.luma;

  assert.equal((await registro("Libre")).status,200); // not linked yet: no email needed
  assert.equal(calls.length,0);
  const conectar = (llave,slug="test") => send("/api/control","",{accion:"conectar-luma",slug,llave},true);
  assert.equal((await control({luma:"evt-abc12345"})).status,409); // no key yet
  assert.equal((await send("/api/control","",{accion:"conectar-luma",slug:"test",llave:"luma_sk_buena123"})).status,401);
  const mala = await conectar("luma_sk_mala123");
  assert.equal(mala.status,409);
  assert.equal((await mala.json()).campo,"lumaLlave");
  assert.equal((await conectar("luma_sk_buena123")).status,200);
  assert.equal((await control({luma:"otro"})).status,409);
  assert.equal((await control({luma:"evt-abc12345",lumaEstado:"pending_approval"})).status,200);

  for (const correo of [undefined,"","mal@","a b@example.com"]) {
    const response = await registro("Ana",correo);
    assert.equal(response.status,409);
    assert.equal((await response.json()).campo,"correo");
  }
  assert.equal((await registro("Ana"," Ana@Example.com ")).status,200);
  assert.deepEqual(calls,[{event_id:"evt-abc12345",guests:[{email:"ana@example.com",name:"Ana"}],
    approval_status:"pending_approval",notify_guests:false}]);
  await registro("Bea","ya@example.com");
  await registro("Caro","lista@example.com");
  assert.equal(calls.length,1);
  assert.deepEqual(await stats(),{nuevo:1,ya:1,espera:1});

  down = true;
  assert.equal((await registro("Dani","dani@example.com")).status,200);
  assert.equal((await stats()).pendiente,1);
  down = false;
  assert.equal((await send("/api/e/test/control","",{accion:"sincronizar-luma"})).status,401);
  assert.equal((await send("/api/e/test/control","",{accion:"sincronizar-luma"},true)).status,200);
  assert.deepEqual(await stats(),{nuevo:2,ya:1,espera:1});

  for (const [path,admin] of [["/api/eventos"],["/api/e/test/estado?registros=1&stats=1",true]]) {
    assert.doesNotMatch(await (await send(path,"",undefined,admin)).text(),/example\.com|evt-/);
  }
  assert.equal((await send("/api/luma/eventos?evento=test")).status,401);

  // Every event has its own key: another event sees nothing of this calendar.
  await evento("otro");
  assert.equal((await send("/api/luma/eventos?evento=otro","",undefined,true)).status,409);
  assert.equal((await (await send("/api/luma/eventos?evento=test","",undefined,true)).json()).eventos.length,1);
  const panel = await (await send("/api/control","",undefined,true)).text();
  assert.match(panel,/"luma_calendario":"Calendario"/);
  assert.doesNotMatch(panel,/luma_sk|luma_key/);
  const enlace = async () => JSON.parse(await (await send("/api/control","",undefined,true)).text())
    .eventos.find(e=>e.slug==="test").luma;
  await conectar("luma_sk_buena123"); // rotating the key keeps the link
  assert.equal(await enlace(),"evt-abc12345");
  assert.equal((await conectar(null)).status,200);
  assert.equal(await enlace(),null);
  assert.equal((await registro("Eva")).status,200); // disconnected: no email needed again
});
