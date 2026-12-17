// docs/41 paso 2: adopción perezosa (D1), `liga` sin quién pasa (D2), GET /api/prode/partidos (D7) e interruptor (D12).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTestDb } from "../../helpers/use-test-db";
import { AHORA, DIA_MS } from "../../helpers/clock";
import { relojFijo } from "../../helpers/clock";
import { seedApp } from "../../helpers/fixtures";
import { callApi } from "../../helpers/api";
import { silenciarConsola } from "../../helpers/ctx";
import { leagues, matches, prodeGroupLeagues, prodeGroupMembers, prodeGroups, prodeMatches, teams, userTeams } from "../../../drizzle/schema";
import { GET as GET_PRONOSTICOS, PUT } from "../../../src/pages/api/prode/pronosticos";
import { GET as GET_PARTIDOS } from "../../../src/pages/api/prode/partidos";
import { GET as GET_MIS_PUNTOS } from "../../../src/pages/api/prode/mis-puntos";
import { listarCruces } from "../../../src/lib/prode/partidos";
import { guardarPronostico } from "../../../src/lib/prode/pronosticos";

const H = 3_600_000;

describe("prode entre amigos: adopción y partidos", () => {
  const t = useTestDb();
  let fixtures: Awaited<ReturnType<typeof seedApp>>;
  relojFijo();

  beforeEach(async () => {
    silenciarConsola(vi);
    fixtures = await seedApp(t.db);
  });

  const put = (body: unknown, env: Record<string, unknown> = {}, user = fixtures.user) => callApi(PUT, t.DB, { user, method: "PUT", body, env });
  const vinculos = async () => (await t.DB.prepare("SELECT match_id, fase FROM prode_matches ORDER BY match_id").all<any>()).results;
  const predicciones = async () => (await t.DB.prepare("SELECT match_id, home_goals, pasa FROM prode_predictions").all<any>()).results;
  const partido = (id: string, liga: string, inicioMs: number, status = "scheduled", extra: Partial<typeof matches.$inferInsert> = {}) =>
    ({ id, externalId: `x:${id}`, homeTeamId: "river", awayTeamId: "boca", leagueId: liga, dateTime: new Date(inicioMs), status, source: "espn", ...extra }) as typeof matches.$inferInsert;

  describe("adopción perezosa en PUT", () => {
    it("pronosticar un partido destacado futuro crea la fila liga y el pronóstico", async () => {
      expect(await vinculos()).toEqual([]);
      const res = await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 1 });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ pronostico: { matchId: "superclasico", homeGoals: 2, awayGoals: 1, pasa: null } });
      expect(await vinculos()).toEqual([{ match_id: "superclasico", fase: "liga" }]);
      expect(await predicciones()).toHaveLength(1);
    });

    it("repetir no duplica la fila ni el pronóstico, y otro usuario reutiliza la fila", async () => {
      await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 1 });
      await put({ matchId: "superclasico", homeGoals: 0, awayGoals: 0 });
      await put({ matchId: "superclasico", homeGoals: 1, awayGoals: 3 }, {}, fixtures.other);
      expect(await vinculos()).toHaveLength(1);
      expect(await predicciones()).toHaveLength(2);
    });

    it("el empate en un liga se guarda sin quién pasa", async () => {
      expect((await put({ matchId: "superclasico", homeGoals: 1, awayGoals: 1 })).status).toBe(200);
      expect(await predicciones()).toEqual([{ match_id: "superclasico", home_goals: 1, pasa: null }]);
    });

    it("pasa en un liga da 400 pasa_no_aplica y no crea nada (también con un ganador)", async () => {
      for (const marcador of [[1, 1], [2, 0]]) {
        const res = await put({ matchId: "superclasico", homeGoals: marcador[0], awayGoals: marcador[1], pasa: "home" });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: "pasa_no_aplica" });
      }
      expect(await vinculos()).toEqual([]);
      expect(await predicciones()).toEqual([]);
    });

    it("pasa en un liga ya adoptado también da 400", async () => {
      await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 0 });
      expect((await put({ matchId: "superclasico", homeGoals: 1, awayGoals: 1, pasa: "away" })).status).toBe(400);
    });

    it("un partido de una competencia no destacada da 409 y no crea la fila", async () => {
      await t.db.insert(leagues).values({ id: "copa", externalId: "x:copa", name: "Copa", country: "Argentina", season: 2026, isFeatured: false });
      await t.db.insert(matches).values(partido("copa-1", "copa", AHORA.getTime() + DIA_MS));
      const res = await put({ matchId: "copa-1", homeGoals: 1, awayGoals: 0 });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "pronostico_cerrado" });
      expect(await vinculos()).toEqual([]);
    });

    it("empezado, en vivo, terminado o cancelado: 409 sin fila", async () => {
      await t.db.insert(matches).values([
        partido("pasado", "test-league", AHORA.getTime() - H),
        partido("vivo", "test-league", AHORA.getTime() + H, "live"),
        partido("terminado", "test-league", AHORA.getTime() + H, "finished"),
        partido("cancelado", "test-league", AHORA.getTime() + H, "cancelled"),
      ]);
      for (const matchId of ["pasado", "vivo", "terminado", "cancelado"]) {
        const res = await put({ matchId, homeGoals: 1, awayGoals: 0 });
        expect([matchId, res.status]).toEqual([matchId, 409]);
      }
      expect(await vinculos()).toEqual([]);
    });

    it("un partido postergado a futuro se adopta", async () => {
      await t.db.insert(matches).values(partido("posterg", "test-league", AHORA.getTime() + DIA_MS, "postponed"));
      expect((await put({ matchId: "posterg", homeGoals: 1, awayGoals: 0 })).status).toBe(200);
    });

    it("un partido inexistente da 404", async () => {
      expect((await put({ matchId: "no-existe", homeGoals: 1, awayGoals: 0 })).status).toBe(404);
      expect(await vinculos()).toEqual([]);
    });

    it("un cruce curado no cambia de fase y sigue exigiendo quién pasa", async () => {
      await t.db.insert(prodeMatches).values({ matchId: "superclasico", fase: "cuartos", createdAt: AHORA });
      expect((await put({ matchId: "superclasico", homeGoals: 1, awayGoals: 1 })).status).toBe(400);
      expect((await put({ matchId: "superclasico", homeGoals: 1, awayGoals: 1, pasa: "home" })).status).toBe(200);
      expect(await vinculos()).toEqual([{ match_id: "superclasico", fase: "cuartos" }]);
    });

    it("un cruce manual sin vínculo no se adopta (404 como en el piloto)", async () => {
      await t.db.insert(matches).values(partido("manual-1", "test-league", AHORA.getTime() + DIA_MS, "scheduled", { source: "manual" }));
      expect((await put({ matchId: "manual-1", homeGoals: 1, awayGoals: 0 })).status).toBe(404);
      expect(await vinculos()).toEqual([]);
    });

    it("el adoptado cerrado definitivamente (closed_at) no acepta cambios", async () => {
      await put({ matchId: "superclasico", homeGoals: 1, awayGoals: 0 });
      await t.DB.prepare("UPDATE prode_matches SET closed_at = 1").run();
      expect((await put({ matchId: "superclasico", homeGoals: 3, awayGoals: 0 })).status).toBe(409);
    });

    it("un liga excluido por el admin no acepta pronósticos", async () => {
      await put({ matchId: "superclasico", homeGoals: 1, awayGoals: 0 });
      await t.DB.prepare("UPDATE prode_matches SET excluded_at = 1").run();
      expect((await put({ matchId: "superclasico", homeGoals: 3, awayGoals: 0 })).status).toBe(409);
      expect(await predicciones()).toEqual([{ match_id: "superclasico", home_goals: 1, pasa: null }]);
    });
  });

  describe("PRODE_AMIGOS=off", () => {
    it("no adopta: un partido sin fila responde como en el piloto", async () => {
      const res = await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 1 }, { PRODE_AMIGOS: "off" });
      expect(res.status).toBe(404);
      expect(await vinculos()).toEqual([]);
    });

    it("un cruce curado sigue funcionando", async () => {
      await t.db.insert(prodeMatches).values({ matchId: "superclasico", fase: "cuartos", createdAt: AHORA });
      expect((await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 1 }, { PRODE_AMIGOS: " OFF " })).status).toBe(200);
    });

    it("un liga ya adoptado tampoco acepta pronósticos (vuelve el piloto)", async () => {
      await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 1 });
      const res = await put({ matchId: "superclasico", homeGoals: 0, awayGoals: 0 }, { PRODE_AMIGOS: "off" });
      expect(res.status).toBe(404);
      expect(await predicciones()).toEqual([{ match_id: "superclasico", home_goals: 2, pasa: null }]);
    });

    it("guardarPronostico lo recibe como parámetro", async () => {
      const r = await guardarPronostico(t.db, fixtures.user.id, { matchId: "superclasico", homeGoals: 1, awayGoals: 0 }, undefined, false);
      expect(r).toMatchObject({ ok: false, status: 404 });
    });
  });

  describe("listados que reconocen liga", () => {
    const liga = async (extra: Partial<typeof prodeMatches.$inferInsert> = {}, status = "finished") => {
      await t.DB.prepare("UPDATE matches SET status = ?, home_score = 3, away_score = 2, date_time = ? WHERE id = 'superclasico'")
        .bind(status, Math.floor((AHORA.getTime() - DIA_MS) / 1000))
        .run();
      await t.db.insert(prodeMatches).values({ matchId: "superclasico", fase: "liga", createdAt: AHORA, ...extra });
      await t.DB.prepare("INSERT INTO prode_predictions (user_id, match_id, home_goals, away_goals, created_at, updated_at) VALUES ('user-1', 'superclasico', 1, 1, 1, 1)").run();
    };
    const AUTO = { autoHomeGoals90: 1, autoAwayGoals90: 1, autoRegla: "A", autoVistoAt: 1, autoConfirmadoAt: 2 };
    const ver = async (env: Record<string, unknown> = {}) => {
      const { partidos } = (await (await callApi(GET_PRONOSTICOS, t.DB, { user: fixtures.user, env })).json()) as any;
      return partidos.find((p: any) => p.id === "superclasico");
    };

    it("mis-puntos con fase=liga trae los puntos del liga; sin fase no los cuenta", async () => {
      await liga(AUTO);
      const mis = async (q: string) => (await callApi(GET_MIS_PUNTOS, t.DB, { user: fixtures.user, path: `/api/prode/mis-puntos${q}` })).json() as Promise<any>;
      expect(await mis("?fase=liga")).toMatchObject({ puntos: 3, exactos: 1, partidos: [{ matchId: "superclasico", fase: "liga", puntos: 3, extra: 0 }] });
      expect(await mis("")).toMatchObject({ puntos: 0, partidos: [] });
    });

    it("un liga empatado y terminado puntúa: muestra el resultado sin pedir quién pasó", async () => {
      await liga(AUTO);
      expect(await ver()).toMatchObject({ fase: "liga", estado: "jugado", resultado: { local: 1, visitante: 1 }, pasa: null, pronostico: { homeGoals: 1, awayGoals: 1, pasa: null } });
    });

    it("un liga sin resultado efectivo no muestra nada", async () => {
      await liga({ ...AUTO, autoConfirmadoAt: null });
      expect(await ver()).toMatchObject({ resultado: null });
    });

    it("el listado de pronósticos no trae los liga ajenos (sin pronóstico propio)", async () => {
      await liga();
      await t.DB.prepare("DELETE FROM prode_predictions").run();
      expect(await ver()).toBeUndefined();
    });

    it("con PRODE_AMIGOS=off el listado de pronósticos muestra solo los cruces curados", async () => {
      await liga(AUTO);
      expect(await ver({ PRODE_AMIGOS: "off" })).toBeUndefined();
    });

    it("listarCruces (admin) muestra los liga con fase 'liga' y su competencia", async () => {
      await liga(AUTO);
      const [p] = await listarCruces(t.db);
      expect(p).toMatchObject({ id: "superclasico", fase: "liga", faseEtiqueta: null, competencia: "Liga de prueba" });
    });
  });

  describe("GET /api/prode/partidos", () => {
    const get = async (env: Record<string, unknown> = {}, user: typeof fixtures.user | undefined = fixtures.user) => {
      const res = await callApi(GET_PARTIDOS, t.DB, { user, env });
      return { res, body: (await res.json()) as any };
    };
    const ids = (body: any) => body.partidos.map((p: any) => p.id);

    beforeEach(async () => {
      // Otra competencia destacada con equipos propios; el usuario no sigue a nadie todavía
      await t.db.insert(leagues).values([
        { id: "copa-x", externalId: "x:copa-x", name: "Copa X", country: "Argentina", season: 2026 },
        { id: "no-dest", externalId: "x:nd", name: "No destacada", country: "Argentina", season: 2026, isFeatured: false },
      ]);
      await t.db.insert(matches).values([
        partido("x-futuro", "copa-x", AHORA.getTime() + 2 * DIA_MS),
        partido("x-lejano", "copa-x", AHORA.getTime() + 11 * DIA_MS),
        partido("x-pasado", "copa-x", AHORA.getTime() - H),
        partido("nd-futuro", "no-dest", AHORA.getTime() + DIA_MS),
      ]);
    });

    const seguirRiver = () => t.db.insert(userTeams).values({ userId: "user-1", teamId: "river" });
    const grupoConCopaX = async (ligaId = "copa-x") => {
      await t.db.insert(prodeGroups).values({ id: "g1", name: "Amigos", inviteCode: "ABC123", ownerId: "user-1", createdAt: AHORA.getTime() });
      await t.db.insert(prodeGroupMembers).values({ groupId: "g1", userId: "user-1", joinedAt: AHORA.getTime() });
      await t.db.insert(prodeGroupLeagues).values({ groupId: "g1", leagueId: ligaId });
    };

    it("sin sesión responde 401", async () => {
      expect((await get({}, null as never)).res.status).toBe(401);
    });

    it("sin grupos ni equipos seguidos solo trae los cruces curados", async () => {
      await t.db.insert(prodeMatches).values({ matchId: "x-futuro", fase: "cuartos", createdAt: AHORA });
      expect(ids((await get()).body)).toEqual(["x-futuro"]);
    });

    it("incluye los partidos de las ligas del grupo (con o sin fila) y excluye pasados, lejanos y no destacados", async () => {
      await grupoConCopaX();
      const { res, body } = await get();
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(ids(body)).toEqual(["x-futuro"]);
      expect(body.partidos[0]).toMatchObject({ fase: "liga", estado: "abierto", competencia: "Copa X", pronostico: null, local: { nombre: "River Plate" } });
    });

    it("incluye los partidos de las ligas de los equipos que sigue, ordenados por horario", async () => {
      await seguirRiver();
      expect(ids((await get()).body)).toEqual(["superclasico"]);
    });

    it("suma curados y liga ordenados por horario, con el pronóstico propio", async () => {
      await seguirRiver();
      await t.db.insert(prodeMatches).values({ matchId: "x-futuro", fase: "semifinal", createdAt: AHORA });
      await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 0 });
      const { body } = await get();
      expect(ids(body)).toEqual(["superclasico", "x-futuro"]);
      expect(body.partidos[0]).toMatchObject({ fase: "liga", pronostico: { homeGoals: 2, awayGoals: 0, pasa: null } });
      expect(body.partidos[1]).toMatchObject({ fase: "semifinal" });
    });

    it("un partido ya adoptado por otro usuario aparece sin pronóstico propio", async () => {
      await seguirRiver();
      await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 0 }, {}, fixtures.other);
      expect((await get()).body.partidos[0]).toMatchObject({ id: "superclasico", pronostico: null });
    });

    it("no trae los partidos cerrados de forma definitiva ni los excluidos", async () => {
      await seguirRiver();
      await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 0 }, {}, fixtures.other);
      await t.DB.prepare("UPDATE prode_matches SET closed_at = 1 WHERE match_id = 'superclasico'").run();
      expect(ids((await get()).body)).toEqual([]);
    });

    it("topa los partidos de liga en 60", async () => {
      await grupoConCopaX();
      // Máximo de parámetros por sentencia de D1: de a 7 filas
      const filas = Array.from({ length: 70 }, (_, i) => partido(`bulk-${i}`, "copa-x", AHORA.getTime() + H * (i + 1)));
      for (let i = 0; i < filas.length; i += 7) await t.db.insert(matches).values(filas.slice(i, i + 7));
      const { body } = await get();
      expect(body.partidos).toHaveLength(60);
      expect(ids(body)[0]).toBe("bulk-0");
    });

    it("no expone ids de usuario ni emails", async () => {
      await seguirRiver();
      await put({ matchId: "superclasico", homeGoals: 2, awayGoals: 0 });
      const texto = JSON.stringify((await get()).body);
      for (const dato of ["user-1", "user-2", "ana@example.test", "luis@example.test"]) expect(texto).not.toContain(dato);
      for (const campo of ["automatico", "excluido", "enEspera", "pasadaEn"]) expect(texto).not.toContain(campo);
    });

    it("con PRODE_AMIGOS=off solo trae los cruces curados", async () => {
      await grupoConCopaX();
      await seguirRiver();
      await t.db.insert(prodeMatches).values({ matchId: "x-futuro", fase: "cuartos", createdAt: AHORA });
      expect(ids((await get({ PRODE_AMIGOS: "off" })).body)).toEqual(["x-futuro"]);
    });
  });
});
