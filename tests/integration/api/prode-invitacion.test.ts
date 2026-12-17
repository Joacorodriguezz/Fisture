// docs/41 D10: GET /api/prode/invitacion/[codigo], público. Muestra a un anónimo el grupo y sus partidos para pronosticar.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTestDb } from "../../helpers/use-test-db";
import { AHORA, DIA_MS, relojFijo } from "../../helpers/clock";
import { seedApp } from "../../helpers/fixtures";
import { apiCtx, silenciarConsola } from "../../helpers/ctx";
import { reiniciarMemoria } from "../../../src/lib/rate-limit/memory";
import { reiniciarConfig } from "../../../src/lib/rate-limit/config";
import { POLICIES } from "../../../src/lib/rate-limit/policies";
import { leagues, matches, prodeGroupLeagues, prodeGroupMembers, prodeGroups, prodeMatches } from "../../../drizzle/schema";
import { GET } from "../../../src/pages/api/prode/invitacion/[codigo]";

const APP = "https://fisture.test";
const CODIGO = "Zq3Zq3Zq3Zq3Zq3Zq3Zq3Z";
const H = 3_600_000;

describe("GET /api/prode/invitacion/[codigo]", () => {
  const t = useTestDb();
  relojFijo();
  let fixtures: Awaited<ReturnType<typeof seedApp>>;

  const partido = (id: string, liga: string, inicioMs: number, status = "scheduled", extra: Partial<typeof matches.$inferInsert> = {}) =>
    ({ id, externalId: `x:${id}`, homeTeamId: "river", awayTeamId: "boca", leagueId: liga, dateTime: new Date(inicioMs), status, source: "espn", ...extra }) as typeof matches.$inferInsert;

  beforeEach(async () => {
    silenciarConsola(vi);
    reiniciarMemoria();
    reiniciarConfig();
    fixtures = await seedApp(t.db);
    await t.db.insert(leagues).values([
      { id: "copa-x", externalId: "x:copa-x", name: "Copa X", country: "Argentina", season: 2026 },
      { id: "otra", externalId: "x:otra", name: "Otra liga", country: "Argentina", season: 2026 },
      { id: "no-dest", externalId: "x:nd", name: "No destacada", country: "Argentina", season: 2026, isFeatured: false },
    ]);
    await t.db.insert(matches).values([
      partido("x-1", "copa-x", AHORA.getTime() + 2 * DIA_MS),
      partido("x-0", "copa-x", AHORA.getTime() + DIA_MS),
      partido("x-lejano", "copa-x", AHORA.getTime() + 11 * DIA_MS),
      partido("x-pasado", "copa-x", AHORA.getTime() - H),
      partido("x-vivo", "copa-x", AHORA.getTime() + H, "live"),
      partido("o-1", "otra", AHORA.getTime() + DIA_MS),
      partido("nd-1", "no-dest", AHORA.getTime() + DIA_MS),
    ]);
    await t.db.insert(prodeGroups).values({ id: "g1", name: "Amigos del barrio", inviteCode: CODIGO, ownerId: "user-1", createdAt: AHORA.getTime(), prize: "Un asado" });
    await t.db.insert(prodeGroupMembers).values({ groupId: "g1", userId: "user-1", joinedAt: AHORA.getTime() });
    await t.db.insert(prodeGroupLeagues).values({ groupId: "g1", leagueId: "copa-x" });
  });

  const get = async (codigo: string, env: Record<string, unknown> = {}, ip = "203.0.113.7") => {
    const res = await GET(apiCtx({
      url: `${APP}/api/prode/invitacion/${codigo}`,
      headers: { "cf-connecting-ip": ip },
      params: { codigo },
      env: { DB: t.DB, ENVIRONMENT: "test", PUBLIC_APP_URL: APP, RATE_LIMIT_SALT: "sal", ...env },
    }));
    return { res, texto: await res.clone().text(), body: (await res.json()) as any };
  };

  it("un anónimo ve el nombre, el premio, las competencias y los partidos de esas competencias", async () => {
    const { res, body } = await get(CODIGO);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body.grupo).toEqual({ nombre: "Amigos del barrio", premio: "Un asado", ligas: ["Copa X"] });
    // Solo próximos 10 días, sin empezar, destacados y de las ligas del grupo; por horario
    expect(body.partidos.map((p: any) => p.id)).toEqual(["x-0", "x-1"]);
    expect(body.partidos[0]).toMatchObject({ fase: "liga", estado: "abierto", competencia: "Copa X", pronostico: null, local: { nombre: "River Plate" }, visitante: { nombre: "Boca Juniors" } });
  });

  it("no filtra integrantes, ids de usuario ni el código", async () => {
    const { texto } = await get(CODIGO);
    for (const secreto of ["user-1", fixtures.user.email, "integrantes", CODIGO, "owner", "inviteCode"]) expect(texto).not.toContain(secreto);
    expect(Object.keys(JSON.parse(texto))).toEqual(["grupo", "partidos"]);
  });

  it("no ofrece los partidos excluidos ni los ya cerrados definitivamente", async () => {
    await t.db.insert(prodeMatches).values([
      { matchId: "x-0", fase: "liga", createdAt: AHORA, excludedAt: 1 },
      { matchId: "x-1", fase: "liga", createdAt: AHORA, closedAt: 1 },
    ]);
    expect((await get(CODIGO)).body.partidos).toEqual([]);
  });

  it("un grupo sin competencias (del piloto) lista solo el grupo, sin partidos", async () => {
    await t.DB.prepare("DELETE FROM prode_group_leagues").run();
    const { res, body } = await get(CODIGO);
    expect(res.status).toBe(200);
    expect(body.grupo.ligas).toEqual([]);
    expect(body.partidos).toEqual([]);
  });

  it("código inexistente o con formato inválido da el mismo 404 genérico", async () => {
    const a = await get("Y".repeat(22));
    const b = await get("corto");
    const c = await get("ñ".repeat(22));
    for (const r of [a, b, c]) expect(r.res.status).toBe(404);
    expect(a.texto).toBe(b.texto);
    expect(a.texto).toBe(c.texto);
    expect(a.body).toEqual({ error: "Invitación inválida" });
  });

  it("PRODE_AMIGOS=off responde como un código inexistente", async () => {
    const { res, body } = await get(CODIGO, { PRODE_AMIGOS: "off" });
    expect(res.status).toBe(404);
    expect(body).toEqual({ error: "Invitación inválida" });
  });

  it("política prode_invitacion_ip: pasado el límite da 429, y otra IP no se ve afectada", async () => {
    expect(POLICIES.prode_invitacion_ip).toEqual({ limit: 60, windowSec: 600, scope: "ip" });
    for (let i = 0; i < 60; i++) expect((await get(CODIGO)).res.status).toBe(200);
    const res = await get(CODIGO);
    expect(res.res.status).toBe(429);
    expect(res.res.headers.get("Retry-After")).toBeTruthy();
    expect((await get(CODIGO, {}, "203.0.113.99")).res.status).toBe(200);
  });
});
