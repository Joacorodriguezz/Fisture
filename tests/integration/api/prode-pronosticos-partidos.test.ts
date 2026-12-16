// docs/41 paso 5 (D8): GET /api/prode/pronosticos?partidos=<ids> para la isla de la página del partido.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTestDb } from "../../helpers/use-test-db";
import { AHORA, DIA_MS, relojFijo } from "../../helpers/clock";
import { seedApp } from "../../helpers/fixtures";
import { callApi } from "../../helpers/api";
import { silenciarConsola } from "../../helpers/ctx";
import { leagues, matches, prodeMatches } from "../../../drizzle/schema";
import { GET, PUT } from "../../../src/pages/api/prode/pronosticos";

const H = 3_600_000;

describe("GET /api/prode/pronosticos?partidos=", () => {
  const t = useTestDb();
  let fixtures: Awaited<ReturnType<typeof seedApp>>;
  relojFijo();

  beforeEach(async () => {
    silenciarConsola(vi);
    fixtures = await seedApp(t.db);
  });

  const partido = (id: string, liga: string, inicioMs: number, status = "scheduled", extra: Partial<typeof matches.$inferInsert> = {}) =>
    ({ id, externalId: `x:${id}`, homeTeamId: "river", awayTeamId: "boca", leagueId: liga, dateTime: new Date(inicioMs), status, source: "espn", ...extra }) as typeof matches.$inferInsert;
  const get = async (query: string, env: Record<string, unknown> = {}, user: typeof fixtures.user | undefined = fixtures.user) => {
    const res = await callApi(GET, t.DB, { user, env, path: `/api/prode/pronosticos${query}` });
    return { res, body: (await res.json()) as any };
  };
  const put = (body: unknown) => callApi(PUT, t.DB, { user: fixtures.user, method: "PUT", body });

  it("sin sesión responde 401", async () => {
    expect((await get("?partidos=superclasico", {}, null as never)).res.status).toBe(401);
  });

  it("sin el parámetro, el GET trae la lista de siempre", async () => {
    const { res, body } = await get("");
    expect(res.status).toBe(200);
    expect(Array.isArray(body.partidos)).toBe(true);
  });

  it("un cruce curado abierto: se puede pronosticar y pide quién pasa", async () => {
    await t.db.insert(prodeMatches).values({ matchId: "superclasico", fase: "cuartos", createdAt: AHORA });
    const { res, body } = await get("?partidos=superclasico");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body.partidos).toEqual([
      { id: "superclasico", disponible: true, estado: "abierto", cierre: new Date(AHORA.getTime() + DIA_MS).toISOString(), pidePasa: true, pronostico: null, resultado: null, pasa: null, puntos: null },
    ]);
  });

  it("un partido de liga destacado sin fila es adoptable: abierto y sin quién pasa; la consulta no lo adopta", async () => {
    const { body } = await get("?partidos=superclasico");
    expect(body.partidos[0]).toMatchObject({ id: "superclasico", disponible: true, estado: "abierto", pidePasa: false, pronostico: null });
    expect((await t.DB.prepare("SELECT count(*) AS n FROM prode_matches").first<any>()).n).toBe(0);
  });

  it("un liga ya adoptado devuelve el pronóstico propio", async () => {
    await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 1 });
    const { body } = await get("?partidos=superclasico");
    expect(body.partidos[0]).toMatchObject({ disponible: true, estado: "abierto", pidePasa: false, pronostico: { homeGoals: 2, awayGoals: 1, pasa: null } });
  });

  it("un curado con empate guardado devuelve quién pasa", async () => {
    await t.db.insert(prodeMatches).values({ matchId: "superclasico", fase: "cuartos", createdAt: AHORA });
    await put({ matchId: "superclasico", homeGoals: 1, awayGoals: 1, pasa: "away" });
    const { body } = await get("?partidos=superclasico");
    expect(body.partidos[0].pronostico).toEqual({ homeGoals: 1, awayGoals: 1, pasa: "away" });
  });

  it("empezado sin fila (cerrado): no está disponible", async () => {
    await t.db.insert(matches).values(partido("pasado", "test-league", AHORA.getTime() - H));
    expect((await get("?partidos=pasado")).body.partidos).toEqual([{ id: "pasado", disponible: false }]);
  });

  it("un adoptado cuyo horario ya pasó figura cerrado con el pronóstico propio y sin puntos", async () => {
    await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 1 });
    await t.DB.prepare("UPDATE matches SET date_time = ? WHERE id = 'superclasico'").bind(Math.floor((AHORA.getTime() - H) / 1000)).run();
    const { body } = await get("?partidos=superclasico");
    expect(body.partidos[0]).toMatchObject({ disponible: true, estado: "cerrado", pronostico: { homeGoals: 2, awayGoals: 1 }, resultado: null, puntos: null });
  });

  it("un jugado que puntúa trae resultado y puntos", async () => {
    await put({ matchId: "superclasico", homeGoals: 1, awayGoals: 1 });
    await t.DB.prepare("UPDATE matches SET status = 'finished', date_time = ? WHERE id = 'superclasico'").bind(Math.floor((AHORA.getTime() - DIA_MS) / 1000)).run();
    await t.DB.prepare("UPDATE prode_matches SET auto_home_goals_90 = 1, auto_away_goals_90 = 1, auto_regla = 'A', auto_visto_at = 1, auto_confirmado_at = 2").run();
    const { body } = await get("?partidos=superclasico");
    expect(body.partidos[0]).toMatchObject({
      disponible: true,
      estado: "jugado",
      pronostico: { homeGoals: 1, awayGoals: 1, pasa: null },
      resultado: { local: 1, visitante: 1 },
      puntos: { total: 3, marcador: 3, extra: 0, exacto: true },
    });
  });

  it("un jugado sin pronóstico propio trae el resultado y puntos null", async () => {
    await t.db.insert(prodeMatches).values({ matchId: "superclasico", fase: "liga", createdAt: AHORA, autoHomeGoals90: 2, autoAwayGoals90: 0, autoRegla: "A", autoVistoAt: 1, autoConfirmadoAt: 2 });
    await t.DB.prepare("UPDATE matches SET status = 'finished', date_time = ? WHERE id = 'superclasico'").bind(Math.floor((AHORA.getTime() - DIA_MS) / 1000)).run();
    const { body } = await get("?partidos=superclasico");
    expect(body.partidos[0]).toMatchObject({ estado: "jugado", pronostico: null, resultado: { local: 2, visitante: 0 }, puntos: null });
  });

  it("una competencia no destacada, un cruce manual sin vínculo y un id inexistente: disponible false", async () => {
    await t.db.insert(leagues).values({ id: "copa", externalId: "x:copa", name: "Copa", country: "Argentina", season: 2026, isFeatured: false });
    await t.db.insert(matches).values([
      partido("copa-1", "copa", AHORA.getTime() + DIA_MS),
      partido("manual-1", "test-league", AHORA.getTime() + DIA_MS, "scheduled", { source: "manual" }),
    ]);
    const { body } = await get("?partidos=copa-1,manual-1,no-existe");
    expect(body.partidos).toEqual([
      { id: "copa-1", disponible: false },
      { id: "manual-1", disponible: false },
      { id: "no-existe", disponible: false },
    ]);
  });

  it("un cruce manual con vínculo curado sí está disponible", async () => {
    await t.db.insert(matches).values(partido("manual-2", "test-league", AHORA.getTime() + DIA_MS, "scheduled", { source: "manual" }));
    await t.db.insert(prodeMatches).values({ matchId: "manual-2", fase: "final", createdAt: AHORA });
    expect((await get("?partidos=manual-2")).body.partidos[0]).toMatchObject({ disponible: true, pidePasa: true });
  });

  it("un liga excluido por el admin no está disponible", async () => {
    await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 1 });
    await t.DB.prepare("UPDATE prode_matches SET excluded_at = 1").run();
    expect((await get("?partidos=superclasico")).body.partidos).toEqual([{ id: "superclasico", disponible: false }]);
  });

  it("devuelve en el orden pedido, sin repetidos", async () => {
    await t.db.insert(matches).values(partido("otro", "test-league", AHORA.getTime() + 2 * DIA_MS));
    const { body } = await get("?partidos=otro,superclasico,otro");
    expect(body.partidos.map((p: any) => p.id)).toEqual(["otro", "superclasico"]);
  });

  it("hasta 20 ids; con 21 da 400 y con el parámetro vacío también", async () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`).join(",");
    expect((await get(`?partidos=${ids(20)}`)).res.status).toBe(200);
    const demasiados = await get(`?partidos=${ids(21)}`);
    expect(demasiados.res.status).toBe(400);
    expect(demasiados.body).toEqual({ error: "demasiados_partidos" });
    const vacio = await get("?partidos=");
    expect(vacio.res.status).toBe(400);
    expect(vacio.body).toEqual({ error: "partidos_invalidos" });
  });

  describe("PRODE_AMIGOS=off", () => {
    it("los no curados vienen no disponibles (adoptables y ya adoptados); los curados siguen", async () => {
      await t.db.insert(matches).values([partido("adoptado", "test-league", AHORA.getTime() + 2 * DIA_MS), partido("curado", "test-league", AHORA.getTime() + 3 * DIA_MS)]);
      await t.db.insert(prodeMatches).values([
        { matchId: "adoptado", fase: "liga", createdAt: AHORA },
        { matchId: "curado", fase: "cuartos", createdAt: AHORA },
      ]);
      const { body } = await get("?partidos=superclasico,adoptado,curado", { PRODE_AMIGOS: "off" });
      expect(body.partidos).toMatchObject([
        { id: "superclasico", disponible: false },
        { id: "adoptado", disponible: false },
        { id: "curado", disponible: true, pidePasa: true },
      ]);
      expect(body.partidos[0]).toEqual({ id: "superclasico", disponible: false });
    });
  });

  it("no lleva ids de usuario ni emails", async () => {
    await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 1 });
    const { body } = await get("?partidos=superclasico");
    const texto = JSON.stringify(body);
    for (const prohibido of [fixtures.user.id, fixtures.user.email, fixtures.other.id, fixtures.other.email, "userId", "email"]) {
      expect(texto).not.toContain(prohibido);
    }
  });
});
