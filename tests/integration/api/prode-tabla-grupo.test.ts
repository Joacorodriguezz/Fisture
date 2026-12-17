// Tabla del grupo del prode entre amigos (docs/41 D3, D4, D5 y D11): puntos filtrados por las competencias
// del grupo, su start_at y la semana; caché de la tabla; pronósticos ajenos después del cierre.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTestDb } from "../../helpers/use-test-db";
import { AHORA, DIA_MS } from "../../helpers/clock";
import { relojFijo } from "../../helpers/clock";
import { seedApp } from "../../helpers/fixtures";
import { callApi } from "../../helpers/api";
import { silenciarConsola } from "../../helpers/ctx";
import { matches, prodeGroupLeagues, prodeGroupMembers, prodeGroups, prodeMatches, prodePredictions, users } from "../../../drizzle/schema";
import { GET as GET_TABLA } from "../../../src/pages/api/prode/grupos/[id]/tabla";
import { GET as GET_PRONOSTICOS } from "../../../src/pages/api/prode/grupos/[id]/pronosticos";
import { PATCH as editar } from "../../../src/pages/api/prode/grupos/[id]";
import { POST as unirse } from "../../../src/pages/api/prode/grupos/unirse";
import { resumenGrupo } from "../../../src/lib/prode/grupos";
import { puntosPorUsuario } from "../../../src/lib/prode/puntos";

const en = (iso: string) => new Date(iso);
// Semana Fisture de AHORA (miércoles 21/10/2026): martes 20/10 00:00 ART a lunes 26/10
const SEMANA = { desde: Date.parse("2026-10-20T03:00:00Z"), hasta: Date.parse("2026-10-27T03:00:00Z") };

describe("tabla y pronósticos del grupo del prode", () => {
  const t = useTestDb();
  let fixtures: Awaited<ReturnType<typeof seedApp>>;
  relojFijo();

  const usuario = (id: string, displayName: string) =>
    ({ id, provider: "google", providerId: `provider-${id}`, email: `${id}@example.test`, name: `Nombre ${id}`, displayName });
  const partido = (id: string, inicio: string, extra: Partial<typeof matches.$inferInsert> = {}) => ({
    id, externalId: `x:${id}`, homeTeamId: "river", awayTeamId: "boca", leagueId: "test-league",
    dateTime: en(inicio), status: "finished", source: "espn", ...extra,
  });
  const pronostico = (userId: string, matchId: string, homeGoals: number, awayGoals: number, pasa?: string) =>
    ({ userId, matchId, homeGoals, awayGoals, pasa: pasa ?? null, createdAt: en("2026-10-01T00:00:00Z"), updatedAt: en("2026-10-01T00:00:00Z") });
  const filas = async (res: Response) => ((await res.json()) as { filas: { posicion: number; nombre: string; puntos: number; exactos: number; aciertos: number; esVos: boolean }[] }).filas;
  const resumen = (f: { posicion: number; nombre: string; puntos: number }[]) => f.map((x) => [x.posicion, x.nombre, x.puntos]);

  const tabla = (user: { id: string } | undefined, query = "alcance=semana&semana=actual", env?: Record<string, unknown>, id = "g1") =>
    callApi(GET_TABLA, t.DB, { user: user as any, params: { id }, path: `/api/prode/grupos/${id}/tabla?${query}`, env });
  const pronosticosDe = (user: { id: string } | undefined, partido: string | null, id = "g1") =>
    callApi(GET_PRONOSTICOS, t.DB, { user: user as any, params: { id }, path: `/api/prode/grupos/${id}/pronosticos${partido === null ? "" : `?partido=${partido}`}` });

  beforeEach(async () => {
    silenciarConsola(vi);
    fixtures = await seedApp(t.db);
    await t.db.insert(users).values([usuario("user-3", "Zoe"), usuario("user-4", "Beto"), usuario("user-9", "Ajeno")]);
    await t.DB.prepare("UPDATE users SET display_name = CASE id WHEN 'user-1' THEN 'Ana' ELSE 'Luis' END WHERE id IN ('user-1', 'user-2')").run();
    await t.DB.prepare("INSERT INTO leagues (id, external_id, name, country, season, is_featured) VALUES ('otra', 'x:otra', 'Otra liga', 'Argentina', 2026, 1)").run();

    await t.db.insert(matches).values([
      partido("m1", "2026-10-19T15:00:00Z", { homeScore: 1, awayScore: 0 }), // semana anterior
      partido("m2", "2026-10-20T18:00:00Z"), // esta semana, liga 2-1
      partido("m3", "2026-10-21T12:00:00Z", { source: "manual", homeScore: 1, awayScore: 0, round: "octavos" }), // esta semana, octavos 1-0 (pasa el local)
      partido("m4", "2026-10-21T10:00:00Z", { leagueId: "otra" }), // otra competencia
      partido("m5", "2026-10-10T15:00:00Z"), // antes del start_at del grupo
      partido("m6", "2026-10-21T20:00:00Z", { status: "scheduled" }), // todavía abierto
      partido("m7", "2026-10-21T14:00:00Z", { status: "scheduled" }), // empezó hace 1 h, sin cierre fijado
    ]);
    await t.db.insert(prodeMatches).values([
      { matchId: "m1", fase: "liga", createdAt: en("2026-10-01T00:00:00Z"), homeGoals90: 1, awayGoals90: 0 },
      { matchId: "m2", fase: "liga", createdAt: en("2026-10-01T00:00:00Z"), homeGoals90: 2, awayGoals90: 1 },
      { matchId: "m3", fase: "octavos", createdAt: en("2026-10-01T00:00:00Z") },
      { matchId: "m4", fase: "liga", createdAt: en("2026-10-01T00:00:00Z"), homeGoals90: 1, awayGoals90: 0 },
      { matchId: "m5", fase: "liga", createdAt: en("2026-10-01T00:00:00Z"), homeGoals90: 1, awayGoals90: 0 },
      { matchId: "m6", fase: "liga", createdAt: en("2026-10-01T00:00:00Z") },
      { matchId: "m7", fase: "liga", createdAt: en("2026-10-01T00:00:00Z") },
    ]);
    const predicciones = [
      // Ana: m1 3, m2 3, m3 3+1, m4 y m5 3 (no cuentan en el grupo)
      pronostico("user-1", "m1", 1, 0), pronostico("user-1", "m2", 2, 1), pronostico("user-1", "m3", 1, 0), pronostico("user-1", "m4", 1, 0), pronostico("user-1", "m5", 1, 0),
      pronostico("user-1", "m6", 1, 0), pronostico("user-1", "m7", 0, 0),
      // Luis: m1 0, m2 1, m3 1+1
      pronostico("user-2", "m1", 0, 0), pronostico("user-2", "m2", 1, 0), pronostico("user-2", "m3", 2, 0), pronostico("user-2", "m6", 0, 1),
      // Zoe se une hoy pero pronosticó m1 antes: 3; m2 0
      pronostico("user-3", "m1", 1, 0), pronostico("user-3", "m2", 0, 0),
      // Beto: igual que Zoe en el general
      pronostico("user-4", "m1", 1, 0), pronostico("user-4", "m2", 0, 0),
      // Ajeno al grupo
      pronostico("user-9", "m2", 2, 1), pronostico("user-9", "m6", 3, 3),
    ];
    // D1 acota las variables por sentencia: de a pocas filas
    for (let i = 0; i < predicciones.length; i += 8) await t.db.insert(prodePredictions).values(predicciones.slice(i, i + 8));
    await t.db.insert(prodeGroups).values({ id: "g1", name: "Amigos", inviteCode: "ABC123ABC123ABC123ABC1", ownerId: "user-1", createdAt: en("2026-10-15T00:00:00Z").getTime(), startAt: en("2026-10-15T00:00:00Z").getTime(), updatedAt: 1000 });
    await t.db.insert(prodeGroupLeagues).values({ groupId: "g1", leagueId: "test-league" });
    await t.db.insert(prodeGroupMembers).values(
      ["user-1", "user-2", "user-3", "user-4"].map((userId) => ({ groupId: "g1", userId, joinedAt: AHORA.getTime() })),
    );
  });

  describe("puntos del grupo con ligas", () => {
    it("la semana cuenta solo las competencias del grupo y el rango; liga y eliminatoria suman juntas", async () => {
      const res = await tabla(fixtures.user);
      expect(res.status).toBe(200);
      expect(resumen(await filas(res))).toEqual([
        [1, "Ana", 7], // m2 3 + m3 3+1; m4 (otra liga), m5 (antes del start_at) y m1 (otra semana) no cuentan
        [2, "Luis", 3], // m2 1 + m3 1+1
        [3, "Beto", 0],
        [3, "Zoe", 0],
      ]);
    });
    it("el general suma todas las semanas, incluso un pronóstico hecho antes de unirse, y desempata por exactos y nombre", async () => {
      expect(resumen(await filas(await tabla(fixtures.user, "alcance=general")))).toEqual([
        [1, "Ana", 10],
        [2, "Beto", 3], // exacto en m1
        [2, "Zoe", 3],
        [4, "Luis", 3], // mismos puntos pero sin exactos
      ]);
    });
    it("un grupo sin start_at cuenta también lo anterior", async () => {
      await t.DB.prepare("UPDATE prode_groups SET start_at = NULL WHERE id = 'g1'").run();
      expect((await filas(await tabla(fixtures.user, "alcance=general"))).find((f) => f.nombre === "Ana")?.puntos).toBe(13);
    });
    it("una semana pedida por ms devuelve esa semana", async () => {
      const anterior = SEMANA.desde - DIA_MS;
      const res = await tabla(fixtures.user, `alcance=semana&semana=${anterior}`);
      const cuerpo = (await res.json()) as { semana: { desde: number; hasta: number }; filas: { nombre: string; puntos: number }[] };
      expect(cuerpo.semana).toEqual({ desde: SEMANA.desde - 7 * DIA_MS, hasta: SEMANA.desde });
      expect(cuerpo.filas.find((f) => f.nombre === "Ana")?.puntos).toBe(3); // solo m1
    });
    it("devuelve la semana actual y los partidos de la semana con pronósticos del grupo", async () => {
      const cuerpo = (await (await tabla(fixtures.user)).json()) as any;
      expect(cuerpo.semana).toEqual(SEMANA);
      expect(cuerpo.alcance).toBe("semana");
      expect(cuerpo.partidos.map((p: { id: string }) => p.id)).toEqual(["m2", "m3", "m7", "m6"]);
      expect(cuerpo.partidos[0]).toMatchObject({ id: "m2", local: "River Plate", visitante: "Boca Juniors", status: "finished", resultado: { local: 2, visitante: 1 } });
      const general = (await (await tabla(fixtures.user, "alcance=general")).json()) as any;
      expect(general.partidos).toEqual([]);
      expect(general.semana).toBeNull();
    });
    it("un grupo del piloto (sin ligas) sigue contando solo los cruces curados, sin cambios", async () => {
      await t.db.insert(prodeGroups).values({ id: "g0", name: "Piloto", inviteCode: "PILOTOPILOTOPILOTO123", ownerId: "user-1", createdAt: 1 });
      await t.db.insert(prodeGroupMembers).values(["user-1", "user-2"].map((userId) => ({ groupId: "g0", userId, joinedAt: 1 })));
      expect(resumen(await filas(await tabla(fixtures.user, "alcance=general", undefined, "g0")))).toEqual([[1, "Ana", 4], [2, "Luis", 2]]);
      const { usuarios } = await puntosPorUsuario(t.db, { grupoId: "g0" });
      expect(usuarios.map((u) => [u.userId, u.puntos])).toEqual([["user-1", 4], ["user-2", 2]]);
    });
    it("desde y hasta (ms) acotan puntosPorUsuario", async () => {
      const { usuarios } = await puntosPorUsuario(t.db, { grupoId: "g1", desde: SEMANA.desde, hasta: SEMANA.hasta });
      expect(usuarios.find((u) => u.userId === "user-1")?.puntos).toBe(7);
    });
  });

  describe("resumenGrupo (qué pantalla muestra la página del grupo)", () => {
    it("dice si el grupo tiene ligas, solo a un integrante", async () => {
      expect(await resumenGrupo(t.db, "user-2", "g1")).toEqual({ nombre: "Amigos", conLigas: true });
      await t.db.insert(prodeGroups).values({ id: "g0", name: "Piloto", inviteCode: "PILOTOPILOTOPILOTO123", ownerId: "user-1", createdAt: 1 });
      await t.db.insert(prodeGroupMembers).values({ groupId: "g0", userId: "user-1", joinedAt: 1 });
      expect(await resumenGrupo(t.db, "user-1", "g0")).toEqual({ nombre: "Piloto", conLigas: false });
      expect(await resumenGrupo(t.db, "user-2", "g0")).toBeNull();
      expect(await resumenGrupo(t.db, "user-1", "no-existe")).toBeNull();
    });
  });

  describe("GET /api/prode/grupos/[id]/tabla", () => {
    it("marca esVos solo en la fila propia y nunca expone ids ni emails", async () => {
      const res = await tabla(fixtures.other);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const texto = await res.text();
      expect(texto).not.toMatch(/user-\d|@example|userId/);
      const f = JSON.parse(texto).filas as { nombre: string; esVos: boolean }[];
      expect(f.filter((x) => x.esVos).map((x) => x.nombre)).toEqual(["Luis"]);
      expect(Object.keys(f[0]).sort()).toEqual(["aciertos", "esVos", "exactos", "nombre", "posicion", "puntos"]);
    });
    it("sin sesión 401; un ajeno y un grupo inexistente reciben el mismo 404", async () => {
      expect((await tabla(undefined)).status).toBe(401);
      const ajeno = await tabla({ id: "user-9" });
      const inexistente = await tabla(fixtures.user, "alcance=semana", undefined, "no-existe");
      expect(ajeno.status).toBe(404);
      expect(inexistente.status).toBe(404);
      expect(await ajeno.json()).toEqual(await inexistente.json());
    });
    it("parámetros inválidos dan 400", async () => {
      for (const q of ["alcance=otro", "semana=ayer", "semana=-5", "semana=1.5", "alcance=semana&semana=99999999999999999"]) {
        const res = await tabla(fixtures.user, q);
        expect(res.status, q).toBe(400);
      }
    });
    it("sin parámetros es la semana actual", async () => {
      const cuerpo = (await (await tabla(fixtures.user, "")).json()) as any;
      expect(cuerpo.alcance).toBe("semana");
      expect(cuerpo.semana).toEqual(SEMANA);
    });
  });

  describe("caché de la tabla (D11)", () => {
    function cacheFalsa() {
      const guardado = new Map<string, Response>();
      return {
        guardado,
        match: vi.fn(async (k: Request | string) => guardado.get(typeof k === "string" ? k : k.url)?.clone()),
        put: vi.fn(async (k: Request | string, r: Response) => void guardado.set(typeof k === "string" ? k : k.url, r.clone())),
      };
    }
    let cache: ReturnType<typeof cacheFalsa>;
    beforeEach(() => {
      cache = cacheFalsa();
      vi.stubGlobal("caches", { default: cache });
    });

    const anaPuntos = async (user = fixtures.user, query?: string, env?: Record<string, unknown>) => (await filas(await tabla(user, query, env))).find((f) => f.nombre === "Ana")!.puntos;
    // Cambia un resultado sin tocar las claves de la caché: solo se nota si la lectura salió de la caché
    const corregirM3 = () => t.DB.prepare("UPDATE matches SET home_score = 0, away_score = 2 WHERE id = 'm3'").run();

    it("la segunda lectura sale de la caché y no recalcula", async () => {
      expect(await anaPuntos()).toBe(7);
      expect(cache.put).toHaveBeenCalledTimes(1);
      await corregirM3();
      expect(await anaPuntos()).toBe(7);
      expect(cache.put).toHaveBeenCalledTimes(1);
    });
    it("lo guardado no lleva esVos y cada lector recibe el suyo", async () => {
      await tabla(fixtures.user);
      const guardado = await [...cache.guardado.values()][0].clone().text();
      expect(guardado).not.toContain("esVos");
      const deAna = (await filas(await tabla(fixtures.user))).filter((f) => f.esVos).map((f) => f.nombre);
      const deLuis = (await filas(await tabla(fixtures.other))).filter((f) => f.esVos).map((f) => f.nombre);
      expect([deAna, deLuis]).toEqual([["Ana"], ["Luis"]]);
      expect(cache.put).toHaveBeenCalledTimes(1);
    });
    it("la respuesta al cliente nunca lleva ids aunque salga de la caché", async () => {
      await tabla(fixtures.user);
      const texto = await (await tabla(fixtures.other)).text();
      expect(texto).not.toMatch(/user-\d|@example|userId|ids/);
    });
    it("alcance y semana tienen cada uno su entrada", async () => {
      await tabla(fixtures.user, "alcance=semana&semana=actual");
      await tabla(fixtures.user, "alcance=general");
      await tabla(fixtures.user, `alcance=semana&semana=${SEMANA.desde - DIA_MS}`);
      expect(cache.put).toHaveBeenCalledTimes(3);
      // Dos instantes de la misma semana comparten la entrada
      await tabla(fixtures.user, `alcance=semana&semana=${SEMANA.desde + 1000}`);
      expect(cache.put).toHaveBeenCalledTimes(3);
    });
    it("se invalida cuando entra un integrante nuevo", async () => {
      expect(await anaPuntos()).toBe(7);
      await corregirM3();
      const g = (await t.DB.prepare("SELECT invite_code FROM prode_groups WHERE id = 'g1'").first()) as { invite_code: string };
      await callApi(unirse, t.DB, { user: { ...fixtures.other, id: "user-9" }, method: "POST", body: { codigo: g.invite_code } });
      expect(await anaPuntos()).toBe(3); // m3 ya no es 1-0: se recalculó
    });
    it("se invalida al editar las competencias", async () => {
      expect(await anaPuntos()).toBe(7);
      await callApi(editar, t.DB, { user: fixtures.user, method: "PATCH", params: { id: "g1" }, body: { ligas: ["test-league", "otra"] } });
      expect(await anaPuntos()).toBe(10); // suma m4 (otra liga)
    });
    it("se invalida al registrarse un sync exitoso nuevo, no con uno fallido", async () => {
      await t.DB.prepare("INSERT INTO sync_runs (id, trigger, kind, started_at, status) VALUES ('r1', 'cron', 'prode', 1, 'success')").run();
      expect(await anaPuntos()).toBe(7);
      await corregirM3();
      await t.DB.prepare("INSERT INTO sync_runs (id, trigger, kind, started_at, status) VALUES ('r2', 'cron', 'prode', 2, 'failed')").run();
      await t.DB.prepare("INSERT INTO sync_runs (id, trigger, kind, started_at, status) VALUES ('r3', 'cron', 'calendars', 3, 'success')").run();
      expect(await anaPuntos()).toBe(7);
      await t.DB.prepare("INSERT INTO sync_runs (id, trigger, kind, started_at, status) VALUES ('r4', 'cron', 'leagues', 4, 'success')").run();
      expect(await anaPuntos()).toBe(3);
    });
    it("caduca a los 120 s y no se comparte entre grupos", async () => {
      await tabla(fixtures.user);
      const respuesta = [...cache.guardado.values()][0];
      expect(respuesta.headers.get("Cache-Control")).toBe("public, s-maxage=120");
      expect([...cache.guardado.keys()][0]).toContain("/g1");
    });
    it("HTML_CACHE=off la saltea", async () => {
      expect(await anaPuntos(fixtures.user, undefined, { HTML_CACHE: "off" })).toBe(7);
      await corregirM3();
      expect(await anaPuntos(fixtures.user, undefined, { HTML_CACHE: "off" })).toBe(3);
      expect(cache.put).not.toHaveBeenCalled();
    });
    it("si la caché falla (match o put), se calcula igual", async () => {
      cache.match.mockRejectedValue(new Error("boom"));
      cache.put.mockRejectedValue(new Error("boom"));
      expect(await anaPuntos()).toBe(7);
      await corregirM3();
      expect(await anaPuntos()).toBe(3);
    });
    it("sin Cache API (astro dev) se calcula igual", async () => {
      vi.stubGlobal("caches", undefined);
      expect(await anaPuntos()).toBe(7);
    });
    it("un contenido guardado ilegible se recalcula", async () => {
      await tabla(fixtures.user);
      const [clave] = [...cache.guardado.keys()];
      cache.guardado.set(clave, new Response("no es json"));
      expect(await anaPuntos()).toBe(7);
    });
  });

  describe("GET /api/prode/grupos/[id]/pronosticos (D5)", () => {
    it("antes del cierre da 409 partido_abierto sin datos", async () => {
      const res = await pronosticosDe(fixtures.user, "m6");
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "partido_abierto" });
    });
    it("después del cierre lista los pronósticos de los integrantes, con puntos, sin ids ni emails", async () => {
      const res = await pronosticosDe(fixtures.other, "m2");
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const texto = await res.text();
      expect(texto).not.toMatch(/user-\d|@example|userId/);
      expect(JSON.parse(texto)).toEqual({
        pronosticos: [
          { nombre: "Ana", homeGoals: 2, awayGoals: 1, pasa: null, puntos: 3 },
          { nombre: "Luis", homeGoals: 1, awayGoals: 0, pasa: null, puntos: 1 },
          { nombre: "Beto", homeGoals: 0, awayGoals: 0, pasa: null, puntos: 0 },
          { nombre: "Zoe", homeGoals: 0, awayGoals: 0, pasa: null, puntos: 0 },
        ],
      });
      // El pronóstico de alguien fuera del grupo no aparece
      expect(texto).not.toContain("Ajeno");
    });
    it("un partido que ya empezó pero sin resultado se lista sin puntos", async () => {
      const res = await pronosticosDe(fixtures.user, "m7");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ pronosticos: [{ nombre: "Ana", homeGoals: 0, awayGoals: 0, pasa: null }] });
    });
    it("un cruce con empate incluye quién pasa elegido y suma el extra", async () => {
      await t.db.insert(matches).values(partido("m8", "2026-10-20T12:00:00Z", { source: "manual", homeScore: 1, awayScore: 1, round: "octavos" }));
      await t.db.insert(prodeMatches).values({ matchId: "m8", fase: "octavos", createdAt: en("2026-10-01T00:00:00Z"), pasa: "away" });
      await t.db.insert(prodePredictions).values(pronostico("user-1", "m8", 1, 1, "away"));
      expect(await (await pronosticosDe(fixtures.user, "m8")).json()).toEqual({ pronosticos: [{ nombre: "Ana", homeGoals: 1, awayGoals: 1, pasa: "away", puntos: 4 }] });
    });
    it("un partido que no cuenta en el grupo (otra competencia o anterior al inicio) da 404 sin datos", async () => {
      for (const m of ["m4", "m5"]) {
        const res = await pronosticosDe(fixtures.user, m);
        expect(res.status, m).toBe(404);
        expect(await res.text()).not.toContain("Ana");
      }
    });
    it("valida el partido y la pertenencia con el mismo 404 para los ajenos", async () => {
      expect((await pronosticosDe(undefined, "m2")).status).toBe(401);
      expect((await pronosticosDe(fixtures.user, null)).status).toBe(400);
      expect((await pronosticosDe(fixtures.user, "no-existe")).status).toBe(404);
      const ajeno = await pronosticosDe({ id: "user-9" }, "m2");
      const inexistente = await pronosticosDe(fixtures.user, "m2", "no-existe");
      expect(ajeno.status).toBe(404);
      expect(await ajeno.json()).toEqual(await inexistente.json());
    });
  });
});
