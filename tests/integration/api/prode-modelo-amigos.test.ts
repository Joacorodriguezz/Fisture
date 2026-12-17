// Migración 0024 (docs/41 §5.1): competencias por grupo, premio, inicio y marca de cambio. Solo aditiva.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { useTestDb } from "../../helpers/use-test-db";
import { AHORA } from "../../helpers/clock";
import { seedApp } from "../../helpers/fixtures";
import { silenciarConsola } from "../../helpers/ctx";
import { leagues, prodeGroupLeagues, prodeGroups } from "../../../drizzle/schema";

describe("modelo del prode entre amigos (migración 0024)", () => {
  const t = useTestDb();

  beforeEach(async () => {
    silenciarConsola(vi);
    await seedApp(t.db);
  });

  const grupo = (id: string, extra: Partial<typeof prodeGroups.$inferInsert> = {}) =>
    ({ id, name: "Amigos", inviteCode: `COD-${id}`, ownerId: "user-1", createdAt: AHORA.getTime(), ...extra });

  it("un grupo del piloto queda con premio, inicio y marca de cambio en NULL", async () => {
    await t.db.insert(prodeGroups).values(grupo("g1"));
    const [g] = await t.db.select().from(prodeGroups).where(eq(prodeGroups.id, "g1"));
    expect(g).toMatchObject({ prize: null, startAt: null, updatedAt: null });
  });

  it("guarda premio, inicio y marca de cambio", async () => {
    await t.db.insert(prodeGroups).values(grupo("g1", { prize: "Un asado", startAt: 1000, updatedAt: 2000 }));
    const [g] = await t.db.select().from(prodeGroups).where(eq(prodeGroups.id, "g1"));
    expect(g).toMatchObject({ prize: "Un asado", startAt: 1000, updatedAt: 2000 });
  });

  it("la competencia de un grupo es única, y se va con el grupo o con la liga", async () => {
    await t.db.insert(leagues).values({ id: "otra-liga", externalId: "test:otra", name: "Otra liga", country: "Argentina", season: 2026 });
    await t.db.insert(prodeGroups).values([grupo("g1"), grupo("g2")]);
    await t.db.insert(prodeGroupLeagues).values([{ groupId: "g1", leagueId: "test-league" }, { groupId: "g2", leagueId: "otra-liga" }]);
    await expect(t.db.insert(prodeGroupLeagues).values({ groupId: "g1", leagueId: "test-league" })).rejects.toThrow();

    await t.db.delete(prodeGroups).where(eq(prodeGroups.id, "g1"));
    expect((await t.db.select().from(prodeGroupLeagues)).map((r) => r.groupId)).toEqual(["g2"]);

    await t.db.delete(leagues).where(eq(leagues.id, "otra-liga"));
    expect(await t.db.select().from(prodeGroupLeagues)).toEqual([]);
  });

  it("rechaza una competencia o un grupo inexistentes", async () => {
    await t.db.insert(prodeGroups).values(grupo("g1"));
    await expect(t.db.insert(prodeGroupLeagues).values({ groupId: "g1", leagueId: "no-existe" })).rejects.toThrow();
    await expect(t.db.insert(prodeGroupLeagues).values({ groupId: "no-existe", leagueId: "test-league" })).rejects.toThrow();
  });
});
