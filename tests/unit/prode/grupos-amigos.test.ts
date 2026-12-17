import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { leagues, prodeGroupLeagues, prodeGroups, teams, userTeams, users } from "../../../drizzle/schema";
import { useTestDb } from "../../helpers/use-test-db";
import { seedApp } from "../../helpers/fixtures";
import {
  LIGA_POR_DEFECTO,
  MAX_INTEGRANTES,
  MAX_LIGAS,
  PREMIO_MAX,
  actualizarGrupo,
  crearGrupo,
  detalleGrupo,
  ligasElegibles,
  ligasSugeridas,
  normalizarPremio,
  quitarIntegrante,
  unirseConCodigo,
  validarLigas,
} from "../../../src/lib/prode/grupos";

describe("prode entre amigos: grupos con ligas, premio y tope", () => {
  const t = useTestDb();
  let fixtures: Awaited<ReturnType<typeof seedApp>>;

  beforeEach(async () => {
    fixtures = await seedApp(t.db);
  });

  async function ligaNueva(id: string, opciones: { destacada?: boolean; externalId?: string } = {}) {
    await t.db.insert(leagues).values({ id, externalId: opciones.externalId ?? `ext:${id}`, name: `Liga ${id}`, country: "Argentina", season: 2026, isFeatured: opciones.destacada ?? true });
  }

  describe("normalizarPremio", () => {
    it("vacío, null o ausente es sin premio", () => {
      for (const v of [undefined, null, "", "   "]) expect(normalizarPremio(v), String(v)).toEqual({ ok: true, premio: null });
    });
    it("recorta y colapsa espacios; acepta hasta 80 code points", () => {
      expect(normalizarPremio("  Una   pizza ")).toEqual({ ok: true, premio: "Una pizza" });
      expect(normalizarPremio("x".repeat(PREMIO_MAX))).toMatchObject({ ok: true });
      expect(normalizarPremio("x".repeat(PREMIO_MAX + 1))).toEqual({ ok: false });
      expect(normalizarPremio("😀".repeat(PREMIO_MAX))).toMatchObject({ ok: true });
    });
    it("rechaza URLs, emails, invisibles, bidi y lo que no es texto", () => {
      for (const v of ["https://sitio.com", "www.sitio", "mi-sitio.com.ar", "a@b.com", "una​pizza", "una‮pizza", "una\npizza", 42, {}]) {
        expect(normalizarPremio(v), String(v)).toEqual({ ok: false });
      }
    });
  });

  describe("validarLigas", () => {
    it("acepta ligas destacadas y quita repetidas", async () => {
      expect(await validarLigas(t.db, ["test-league", "test-league"])).toEqual(["test-league"]);
    });
    it("rechaza vacío, no lista, no destacadas, inexistentes y más de 15", async () => {
      await ligaNueva("copa", { destacada: false });
      expect(await validarLigas(t.db, [])).toBeNull();
      expect(await validarLigas(t.db, "test-league")).toBeNull();
      expect(await validarLigas(t.db, [1])).toBeNull();
      expect(await validarLigas(t.db, ["copa"])).toBeNull();
      expect(await validarLigas(t.db, ["test-league", "copa"])).toBeNull();
      expect(await validarLigas(t.db, ["no-existe"])).toBeNull();
      const muchas = Array.from({ length: MAX_LIGAS + 1 }, (_, i) => `l${i}`);
      expect(await validarLigas(t.db, muchas)).toBeNull();
    });
    it("15 ligas destacadas pasan", async () => {
      const ids = Array.from({ length: MAX_LIGAS }, (_, i) => `l${i}`);
      for (const id of ids) await ligaNueva(id);
      expect(await validarLigas(t.db, ids)).toHaveLength(MAX_LIGAS);
    });
  });

  describe("ligas sugeridas", () => {
    it("las destacadas de los equipos que sigue el usuario", async () => {
      await ligaNueva("otra");
      await ligaNueva("copa", { destacada: false });
      await t.db.insert(teams).values([
        { id: "t-otra", externalId: "x:otra", name: "Otro", leagueId: "otra" },
        { id: "t-copa", externalId: "x:copa", name: "De copa", leagueId: "copa" },
      ]);
      await t.db.insert(userTeams).values([
        { userId: fixtures.user.id, teamId: "river" },
        { userId: fixtures.user.id, teamId: "boca" },
        { userId: fixtures.user.id, teamId: "t-otra" },
        { userId: fixtures.user.id, teamId: "t-copa" },
      ]);
      expect((await ligasSugeridas(t.db, fixtures.user.id)).sort()).toEqual(["otra", "test-league"]);
    });
    it("sin equipos, Liga Profesional", async () => {
      await ligaNueva("lpf", { externalId: LIGA_POR_DEFECTO });
      expect(await ligasSugeridas(t.db, fixtures.user.id)).toEqual(["lpf"]);
    });
    it("sin equipos y sin Liga Profesional, ninguna", async () => {
      expect(await ligasSugeridas(t.db, fixtures.user.id)).toEqual([]);
    });
    it("las elegibles son solo las destacadas, por nombre", async () => {
      await ligaNueva("copa", { destacada: false });
      expect((await ligasElegibles(t.db)).map((l) => l.id)).toEqual(["test-league"]);
    });
  });

  describe("crearGrupo", () => {
    it("guarda premio, ligas, start_at y updated_at (la creación)", async () => {
      const g = (await crearGrupo(t.db, fixtures.user.id, "Amigos", { premio: "Una pizza", ligas: ["test-league"] }, 123456))!;
      const [fila] = await t.db.select().from(prodeGroups).where(eq(prodeGroups.id, g.id));
      expect(fila).toMatchObject({ prize: "Una pizza", startAt: 123456, updatedAt: 123456, createdAt: 123456 });
      expect(await t.db.select().from(prodeGroupLeagues).where(eq(prodeGroupLeagues.groupId, g.id))).toEqual([{ groupId: g.id, leagueId: "test-league" }]);
      const d = await detalleGrupo(t.db, fixtures.user.id, g.id);
      expect(d).toMatchObject({ premio: "Una pizza", ligas: [{ id: "test-league", name: "Liga de prueba" }] });
    });
    it("sin opciones se crea como en el piloto: sin premio ni ligas", async () => {
      const g = (await crearGrupo(t.db, fixtures.user.id, "Amigos"))!;
      const d = await detalleGrupo(t.db, fixtures.user.id, g.id);
      expect(d).toMatchObject({ premio: null, ligas: [] });
    });
    it("al llegar al tope de grupos no deja ligas huérfanas", async () => {
      for (let i = 0; i < 10; i++) await crearGrupo(t.db, fixtures.user.id, `Grupo ${i + 1}`);
      expect(await crearGrupo(t.db, fixtures.user.id, "De más", { ligas: ["test-league"] })).toBe("limite");
      expect(await t.db.select().from(prodeGroupLeagues)).toEqual([]);
    });
  });

  describe("tope de integrantes", () => {
    async function grupoCasiLleno(integrantes: number) {
      const g = (await crearGrupo(t.db, fixtures.user.id, "Grande"))!;
      const sentencias = [];
      for (let i = 0; i < integrantes - 1; i++) {
        sentencias.push(t.DB.prepare("INSERT INTO users (id, provider, provider_id, email, name) VALUES (?1, 'google', ?1, ?2, 'Relleno')").bind(`fill-${i}`, `fill-${i}@example.test`));
        sentencias.push(t.DB.prepare("INSERT INTO prode_group_members (group_id, user_id, joined_at) VALUES (?1, ?2, ?3)").bind(g.id, `fill-${i}`, 10 + i));
      }
      await t.DB.batch(sentencias);
      return g;
    }

    it("el integrante 201 no entra: lleno; quien ya estaba sigue entrando (idempotente)", async () => {
      const g = await grupoCasiLleno(MAX_INTEGRANTES);
      expect(await unirseConCodigo(t.db, fixtures.other.id, g.inviteCode)).toBe("lleno");
      expect(await unirseConCodigo(t.db, "fill-0", g.inviteCode)).toEqual({ id: g.id, name: "Grande" });
      expect(await unirseConCodigo(t.db, fixtures.user.id, g.inviteCode)).toEqual({ id: g.id, name: "Grande" });
      expect((await detalleGrupo(t.db, fixtures.user.id, g.id))?.integrantes).toHaveLength(MAX_INTEGRANTES);
    });

    it("dos uniones simultáneas con 199 integrantes no pasan de 200", async () => {
      const g = await grupoCasiLleno(MAX_INTEGRANTES - 1);
      await t.DB.prepare("INSERT INTO users (id, provider, provider_id, email, name) VALUES ('user-3', 'google', 'p3', 'eva@example.test', 'Eva')").run();
      const r = await Promise.all([unirseConCodigo(t.db, fixtures.other.id, g.inviteCode), unirseConCodigo(t.db, "user-3", g.inviteCode)]);
      expect(r.filter((x) => x === "lleno")).toHaveLength(1);
      expect((await detalleGrupo(t.db, fixtures.user.id, g.id))?.integrantes).toHaveLength(MAX_INTEGRANTES);
    });

    it("unirse actualiza updated_at una vez; repetir no lo toca", async () => {
      const g = (await crearGrupo(t.db, fixtures.user.id, "Amigos", {}, 1000))!;
      await unirseConCodigo(t.db, fixtures.other.id, g.inviteCode, 2000);
      await unirseConCodigo(t.db, fixtures.other.id, g.inviteCode, 3000);
      const [fila] = await t.db.select({ u: prodeGroups.updatedAt }).from(prodeGroups).where(eq(prodeGroups.id, g.id));
      expect(fila.u).toBe(2000);
    });
  });

  describe("actualizarGrupo", () => {
    it("solo el dueño: un integrante o un ajeno no cambia nada", async () => {
      const g = (await crearGrupo(t.db, fixtures.user.id, "Amigos"))!;
      await unirseConCodigo(t.db, fixtures.other.id, g.inviteCode);
      expect(await actualizarGrupo(t.db, fixtures.other.id, g.id, { nombre: "Robado" })).toBe(false);
      expect(await actualizarGrupo(t.db, fixtures.user.id, "no-existe", { nombre: "Nada" })).toBe(false);
      expect((await detalleGrupo(t.db, fixtures.user.id, g.id))?.name).toBe("Amigos");
    });
    it("cambia nombre, premio y ligas, y marca updated_at", async () => {
      await ligaNueva("otra");
      const g = (await crearGrupo(t.db, fixtures.user.id, "Amigos", { premio: "Pizza", ligas: ["test-league"] }, 1000))!;
      expect(await actualizarGrupo(t.db, fixtures.user.id, g.id, { nombre: "Nuevo", premio: null, ligas: ["otra"] }, 5000)).toBe(true);
      const d = await detalleGrupo(t.db, fixtures.user.id, g.id);
      expect(d).toMatchObject({ name: "Nuevo", premio: null, ligas: [{ id: "otra" }] });
      const [fila] = await t.db.select({ u: prodeGroups.updatedAt, s: prodeGroups.startAt }).from(prodeGroups).where(eq(prodeGroups.id, g.id));
      expect(fila).toEqual({ u: 5000, s: 1000 });
    });
    it("regenerar el código invalida el anterior", async () => {
      const g = (await crearGrupo(t.db, fixtures.user.id, "Amigos"))!;
      await actualizarGrupo(t.db, fixtures.user.id, g.id, { regenerarCodigo: true });
      const nuevo = (await detalleGrupo(t.db, fixtures.user.id, g.id))!.inviteCode!;
      expect(nuevo).not.toBe(g.inviteCode);
      expect(await unirseConCodigo(t.db, fixtures.other.id, g.inviteCode)).toBeNull();
      expect(await unirseConCodigo(t.db, fixtures.other.id, nuevo)).toMatchObject({ id: g.id });
    });
    it("un cambio solo de nombre no toca las ligas", async () => {
      const g = (await crearGrupo(t.db, fixtures.user.id, "Amigos", { ligas: ["test-league"] }))!;
      await actualizarGrupo(t.db, fixtures.user.id, g.id, { nombre: "Otro nombre" });
      expect((await detalleGrupo(t.db, fixtures.user.id, g.id))?.ligas).toHaveLength(1);
    });
  });

  describe("quitarIntegrante", () => {
    async function grupoDeTres() {
      await t.DB.prepare("INSERT INTO users (id, provider, provider_id, email, name, display_name) VALUES ('user-3', 'google', 'p3', 'eva@example.test', 'Eva', 'Eva V')").run();
      await t.db.update(users).set({ displayName: "Dueña" }).where(eq(users.id, fixtures.user.id));
      await t.db.update(users).set({ displayName: "Luis L" }).where(eq(users.id, fixtures.other.id));
      const g = (await crearGrupo(t.db, fixtures.user.id, "Amigos", {}, 1000))!;
      await unirseConCodigo(t.db, fixtures.other.id, g.inviteCode, 2000);
      await unirseConCodigo(t.db, "user-3", g.inviteCode, 3000);
      return g;
    }
    const nombres = async (g: { id: string }) => (await detalleGrupo(t.db, fixtures.user.id, g.id))!.integrantes.map((i) => i.nombre);

    it("el dueño saca a un integrante por su posición", async () => {
      const g = await grupoDeTres();
      expect(await nombres(g)).toEqual(["Dueña", "Luis L", "Eva V"]);
      expect(await quitarIntegrante(t.db, fixtures.user.id, g.id, 1, "Luis L", 9000)).toBe("ok");
      expect(await nombres(g)).toEqual(["Dueña", "Eva V"]);
      const [fila] = await t.db.select({ u: prodeGroups.updatedAt }).from(prodeGroups).where(eq(prodeGroups.id, g.id));
      expect(fila.u).toBe(9000);
    });
    it("un integrante sale solo a sí mismo; sacar a otro es no_permitido", async () => {
      const g = await grupoDeTres();
      expect(await quitarIntegrante(t.db, fixtures.other.id, g.id, 2)).toBe("no_permitido");
      expect(await quitarIntegrante(t.db, fixtures.other.id, g.id, 0)).toBe("dueno_no_sale");
      expect(await quitarIntegrante(t.db, fixtures.other.id, g.id, 1)).toBe("ok");
      expect(await nombres(g)).toEqual(["Dueña", "Eva V"]);
    });
    it("el dueño no sale: dueno_no_sale", async () => {
      const g = await grupoDeTres();
      expect(await quitarIntegrante(t.db, fixtures.user.id, g.id, 0)).toBe("dueno_no_sale");
      expect(await nombres(g)).toHaveLength(3);
    });
    it("un ajeno al grupo, una posición fuera de rango o un grupo inexistente dan no_encontrado", async () => {
      const g = await grupoDeTres();
      await t.DB.prepare("INSERT INTO users (id, provider, provider_id, email, name) VALUES ('user-4', 'google', 'p4', 'x@example.test', 'X')").run();
      expect(await quitarIntegrante(t.db, "user-4", g.id, 1)).toBe("no_encontrado");
      expect(await quitarIntegrante(t.db, fixtures.user.id, g.id, 3)).toBe("no_encontrado");
      expect(await quitarIntegrante(t.db, fixtures.user.id, g.id, -1)).toBe("no_encontrado");
      expect(await quitarIntegrante(t.db, fixtures.user.id, "no-existe", 1)).toBe("no_encontrado");
    });
    it("si el nombre esperado ya no coincide, integrante_cambio y no borra", async () => {
      const g = await grupoDeTres();
      expect(await quitarIntegrante(t.db, fixtures.user.id, g.id, 1, "Eva V")).toBe("integrante_cambio");
      expect(await nombres(g)).toHaveLength(3);
    });
    it("el orden es estable con joined_at iguales (desempata por id)", async () => {
      const g = (await crearGrupo(t.db, fixtures.user.id, "Amigos", {}, 1000))!;
      await unirseConCodigo(t.db, fixtures.other.id, g.inviteCode, 1000);
      const a = (await detalleGrupo(t.db, fixtures.user.id, g.id))!.integrantes.map((i) => i.esVos);
      const b = (await detalleGrupo(t.db, fixtures.user.id, g.id))!.integrantes.map((i) => i.esVos);
      expect(a).toEqual(b);
    });
  });
});
