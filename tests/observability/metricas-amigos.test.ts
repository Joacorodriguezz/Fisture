// Métricas del prode entre amigos (docs/41 §3.4): agregadas, sin ids, nombres ni códigos de grupo.
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { useTestDb } from "../helpers/use-test-db";
import { seedApp } from "../helpers/fixtures";
import { AHORA, DIA_MS, HORA_MS } from "../helpers/clock";
import { leagues, matches, prodeGroupLeagues, prodeGroupMembers, prodeGroups, prodeMatches, prodePredictions, users } from "../../drizzle/schema";
import { getMetricas } from "../../src/lib/observability/metricas";
import { semanaFisture } from "../../src/lib/prode/horario";

describe("getMetricas: prode entre amigos", () => {
  const t = useTestDb();
  const ahora = AHORA.getTime();
  const semana = semanaFisture(ahora);
  const semanaAnterior = semanaFisture(semana.desde - 1);

  async function sembrar() {
    const { user, other } = await seedApp(t.db);
    const extra = ["u3", "u4", "u5", "u6"];
    await t.db.insert(users).values(extra.map((id) => ({ id, provider: "google", providerId: `p-${id}`, email: `${id}@example.test`, name: `Nombre ${id}` })));
    const base = { homeTeamId: "river", awayTeamId: "boca", leagueId: "test-league", source: "espn" };
    await t.db.insert(matches).values([
      { ...base, id: "m-act", externalId: "t:act", status: "scheduled", dateTime: new Date(semana.desde + HORA_MS) },
      { ...base, id: "m-ant", externalId: "t:ant", status: "finished", dateTime: new Date(semanaAnterior.desde + HORA_MS) },
      // Dos semanas atrás: no cuenta para ninguna de las dos
      { ...base, id: "m-vieja", externalId: "t:vieja", status: "finished", dateTime: new Date(semanaAnterior.desde - DIA_MS) },
    ]);
    await t.db.insert(prodeMatches).values(["m-act", "m-ant", "m-vieja"].map((matchId) => ({ matchId, fase: "liga", createdAt: AHORA })));
    const p = (userId: string, matchId: string) => ({ userId, matchId, homeGoals: 1, awayGoals: 0, createdAt: AHORA, updatedAt: AHORA });
    await t.db.insert(prodePredictions).values([
      // Esta semana: user, other, u3, u5, u6 (cinco personas); la anterior: user, u3, u4; u5 solo hace dos semanas
      ...[user.id, other.id, "u3", "u5", "u6"].map((u) => p(u, "m-act")),
      ...[user.id, "u3", "u4"].map((u) => p(u, "m-ant")),
      p("u5", "m-vieja"),
    ]);
    await t.db.insert(prodeGroups).values(["gA", "gB", "gC", "gD", "gE"].map((id) => ({ id, name: `Grupo secreto ${id}`, inviteCode: `COD-${id}`, ownerId: user.id, createdAt: ahora, startAt: id === "gE" ? semana.desde + 2 * HORA_MS : null })));
    const miembros = (groupId: string, ids: string[]) => ids.map((userId) => ({ groupId, userId, joinedAt: ahora }));
    await t.db.insert(prodeGroupMembers).values([
      // gA: 4 integrantes, 3 con pronóstico esta semana -> activo (la mediana cuenta a los 4)
      ...miembros("gA", [user.id, other.id, "u3", "u4"]),
      // gB: solo 2 pronosticaron esta semana (u4 pronosticó la anterior) -> no activo
      ...miembros("gB", [user.id, other.id, "u4"]),
      // gC: sin competencias (piloto), aunque tenga 3 que pronosticaron -> no cuenta
      ...miembros("gC", [user.id, other.id, "u3"]),
      // gD: 5 integrantes con pronóstico -> activo
      ...miembros("gD", [user.id, other.id, "u3", "u5", "u6"]),
      // gE: arrancó (start_at) después del partido de la semana: esos pronósticos no cuentan en el grupo -> no activo
      ...miembros("gE", [user.id, other.id, "u3"]),
    ]);
    await t.db.insert(prodeGroupLeagues).values(["gA", "gB", "gD", "gE"].map((groupId) => ({ groupId, leagueId: "test-league" })));
    return { user, other };
  }

  it("grupos con competencias, grupos activos y mediana de integrantes de los activos", async () => {
    await sembrar();
    const { prode } = await getMetricas(t.db, ahora);
    expect(prode.amigos.gruposConCompetencias).toBe(4);
    expect(prode.amigos.gruposActivos).toBe(2);
    // Activos de 4 y 5 integrantes (todos, no solo los que pronosticaron): la mediana de un par es el promedio
    expect(prode.amigos.medianaIntegrantesActivos).toBe(4.5);
  });

  it("un pronóstico de una competencia que el grupo no juega no lo vuelve activo; tampoco uno de un partido excluido", async () => {
    await sembrar();
    await t.db.insert(leagues).values({ id: "otra", externalId: "t:otra", name: "Otra", country: "Argentina", season: 2026 });
    await t.db.update(prodeGroupLeagues).set({ leagueId: "otra" }).where(eq(prodeGroupLeagues.groupId, "gD"));
    expect((await getMetricas(t.db, ahora)).prode.amigos.gruposActivos).toBe(1);
    await t.db.update(prodeMatches).set({ excludedAt: ahora }).where(eq(prodeMatches.matchId, "m-act"));
    expect((await getMetricas(t.db, ahora)).prode.amigos.gruposActivos).toBe(0);
  });

  it("personas que pronosticaron en la semana Fisture y cuántas también la anterior", async () => {
    await sembrar();
    const { prode } = await getMetricas(t.db, ahora);
    expect(prode.amigos.semana).toEqual({ personas: 5, tambienSemanaAnterior: 2 });
  });

  it("la semana la define el inicio del partido, no cuándo se cargó el pronóstico", async () => {
    await sembrar();
    // Mismo estado visto una semana después: lo de "esta semana" pasa a ser la anterior
    const { prode } = await getMetricas(t.db, semana.hasta + HORA_MS);
    expect(prode.amigos.semana).toEqual({ personas: 0, tambienSemanaAnterior: 0 });
    expect(prode.amigos.gruposActivos).toBe(0);
    expect(prode.amigos.medianaIntegrantesActivos).toBe(0);
  });

  it("altas por invitación: total y de los últimos 7 días", async () => {
    await seedApp(t.db);
    const base = { provider: "google", signupSource: "invitacion" };
    await t.db.insert(users).values([
      { ...base, id: "i1", providerId: "i1", email: "i1@example.test", createdAt: new Date(ahora - DIA_MS) },
      { ...base, id: "i2", providerId: "i2", email: "i2@example.test", createdAt: new Date(ahora - 40 * DIA_MS) },
      { provider: "google", id: "n1", providerId: "n1", email: "n1@example.test", createdAt: new Date(ahora - DIA_MS) },
    ]);
    expect((await getMetricas(t.db, ahora)).prode.amigos.altasPorInvitacion).toEqual({ total: 2, ultimos7Dias: 1 });
  });

  it("partidos de liga adoptados y en espera, aparte de los del piloto", async () => {
    await seedApp(t.db);
    const base = { homeTeamId: "river", awayTeamId: "boca", leagueId: "test-league", source: "espn", dateTime: new Date(ahora - DIA_MS) };
    await t.db.insert(matches).values([
      { ...base, id: "l-espera", externalId: "t:l1", status: "finished" },
      { ...base, id: "l-ok", externalId: "t:l2", status: "finished" },
      { ...base, id: "l-futuro", externalId: "t:l3", status: "scheduled", dateTime: new Date(ahora + DIA_MS) },
      { ...base, id: "l-excluido", externalId: "t:l4", status: "finished" },
      { ...base, id: "c-espera", externalId: "t:c1", status: "finished" },
    ]);
    await t.db.insert(prodeMatches).values([
      { matchId: "l-espera", fase: "liga", createdAt: AHORA },
      { matchId: "l-ok", fase: "liga", createdAt: AHORA, homeGoals90: 2, awayGoals90: 1 },
      { matchId: "l-futuro", fase: "liga", createdAt: AHORA },
      { matchId: "l-excluido", fase: "liga", createdAt: AHORA, excludedAt: 5 },
      { matchId: "c-espera", fase: "cuartos", createdAt: AHORA },
    ]);
    const { automatizacion } = (await getMetricas(t.db, ahora)).prode;
    expect(automatizacion.liga).toEqual({ adoptados: 3, enEspera: 1 });
    // Los números del piloto no se mezclan con los de liga
    expect(automatizacion.enEspera).toBe(1);
  });

  it("no expone ids, códigos, nombres ni emails", async () => {
    const { user, other } = await sembrar();
    const json = JSON.stringify((await getMetricas(t.db, ahora)).prode);
    for (const dato of [user.id, other.id, "u3", "u5", "gA", "gD", "Grupo secreto", "COD-", "Nombre u", "@example.test"]) expect(json).not.toContain(dato);
  });
});
