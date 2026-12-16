// Edición de las competencias de un grupo bajo carrera (docs/41 D3): o se aplica el conjunto pedido completo o no
// cambia nada, y el grupo nunca queda sin ligas (un grupo sin ligas se leería como uno del piloto).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTestDb } from "../../helpers/use-test-db";
import { seedApp } from "../../helpers/fixtures";
import { callApi } from "../../helpers/api";
import { silenciarConsola } from "../../helpers/ctx";
import { prodeGroupLeagues, prodeGroupMembers, prodeGroups } from "../../../drizzle/schema";
import { PATCH as editar } from "../../../src/pages/api/prode/grupos/[id]";
import { actualizarGrupo } from "../../../src/lib/prode/grupos";

describe("carrera de ligas al editar un grupo", () => {
  const t = useTestDb();
  let fixtures: Awaited<ReturnType<typeof seedApp>>;

  beforeEach(async () => {
    silenciarConsola(vi);
    fixtures = await seedApp(t.db);
    await t.DB.prepare("INSERT INTO leagues (id, external_id, name, country, season, is_featured) VALUES ('otra', 'x:otra', 'Otra liga', 'Argentina', 2026, 1)").run();
    await t.db.insert(prodeGroups).values({ id: "g1", name: "Amigos", inviteCode: "ABC123ABC123ABC123ABC1", ownerId: "user-1", createdAt: 1, startAt: 1, updatedAt: 1 });
    await t.db.insert(prodeGroupLeagues).values({ groupId: "g1", leagueId: "test-league" });
    await t.db.insert(prodeGroupMembers).values({ groupId: "g1", userId: "user-1", joinedAt: 1 });
  });

  it("si una liga deja de ser válida durante el batch, no cambia nada y responde 409 ligas_invalidas", async () => {
    // Simula la carrera: la liga pedida deja de ser destacada entre la validación y la escritura
    await t.DB.prepare("CREATE TRIGGER carrera BEFORE UPDATE ON prode_groups BEGIN UPDATE leagues SET is_featured = 0 WHERE id = 'otra'; END").run();
    const res = await callApi(editar, t.DB, { user: fixtures.user, method: "PATCH", params: { id: "g1" }, body: { ligas: ["otra"] } });
    // El trigger vive en la D1 compartida del archivo: se quita antes de afirmar
    await t.DB.prepare("DROP TRIGGER carrera").run();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "ligas_invalidas" });
    const ligas = await t.DB.prepare("SELECT league_id FROM prode_group_leagues WHERE group_id = 'g1'").all();
    expect(ligas.results).toEqual([{ league_id: "test-league" }]);
  });
  it("con el mismo conjunto de ligas, si una dejó de ser válida tras la validación, no responde ok y el nombre no cambia", async () => {
    // La validación del endpoint ya pasó; la liga deja de ser destacada antes del batch
    await t.DB.prepare("UPDATE leagues SET is_featured = 0 WHERE id = 'test-league'").run();
    expect(await actualizarGrupo(t.db, "user-1", "g1", { nombre: "Otro nombre", ligas: ["test-league"] })).toBe("ligas_invalidas");
    expect(((await t.DB.prepare("SELECT name FROM prode_groups WHERE id = 'g1'").first()) as { name: string }).name).toBe("Amigos");
  });
  it("actualizarGrupo con una liga no destacada devuelve ligas_invalidas y conserva el conjunto y el resto", async () => {
    const r = await actualizarGrupo(t.db, "user-1", "g1", { nombre: "Otro nombre", ligas: ["otra", "no-existe"] });
    expect(r).toBe("ligas_invalidas");
    expect(((await t.DB.prepare("SELECT name FROM prode_groups WHERE id = 'g1'").first()) as { name: string }).name).toBe("Amigos");
    expect((await t.DB.prepare("SELECT league_id FROM prode_group_leagues WHERE group_id = 'g1'").all()).results).toEqual([{ league_id: "test-league" }]);
  });
  it("reemplazar el conjunto nunca deja el grupo sin ligas y quita las que sobran", async () => {
    expect(await actualizarGrupo(t.db, "user-1", "g1", { ligas: ["otra"] })).toBe(true);
    expect((await t.DB.prepare("SELECT league_id FROM prode_group_leagues WHERE group_id = 'g1'").all()).results).toEqual([{ league_id: "otra" }]);
    expect(await actualizarGrupo(t.db, "user-1", "g1", { ligas: ["otra", "test-league"] })).toBe(true);
    expect((await t.DB.prepare("SELECT count(*) AS n FROM prode_group_leagues WHERE group_id = 'g1'").first())).toEqual({ n: 2 });
  });
  it("un ajeno sigue recibiendo false", async () => {
    expect(await actualizarGrupo(t.db, "user-2", "g1", { nombre: "Robado" })).toBe(false);
  });
});
