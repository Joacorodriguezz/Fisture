import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTestDb } from "../../helpers/use-test-db";
import { seedApp } from "../../helpers/fixtures";
import { callApi } from "../../helpers/api";
import { silenciarConsola } from "../../helpers/ctx";
import { POST as crear } from "../../../src/pages/api/prode/grupos/index";
import { POST as unirse } from "../../../src/pages/api/prode/grupos/unirse";
import { GET as detalle, PATCH as editar } from "../../../src/pages/api/prode/grupos/[id]";
import { DELETE as quitar } from "../../../src/pages/api/prode/grupos/[id]/integrantes/[n]";
import { GET as ligas } from "../../../src/pages/api/prode/ligas";
import { MAX_INTEGRANTES } from "../../../src/lib/prode/grupos";

describe("API de grupos del prode entre amigos", () => {
  const t = useTestDb();
  let fixtures: Awaited<ReturnType<typeof seedApp>>;

  beforeEach(async () => {
    silenciarConsola(vi);
    fixtures = await seedApp(t.db);
    await t.DB.prepare("INSERT INTO leagues (id, external_id, name, country, season, is_featured) VALUES ('copa', 'x:copa', 'Copa', 'Argentina', 2026, 0), ('otra', 'x:otra', 'Otra liga', 'Argentina', 2026, 1)").run();
  });

  const crearCon = (body: unknown, user = fixtures.user) => callApi(crear, t.DB, { user, method: "POST", body });
  const detalleDe = async (id: string, user = fixtures.user) => (await (await callApi(detalle, t.DB, { user, params: { id } })).json()) as Record<string, any>;
  const editarCon = (id: string, body: unknown, user = fixtures.user) => callApi(editar, t.DB, { user, method: "PATCH", params: { id }, body });
  // Sin query, manda el nombre que quien llama ve en esa posición (como la UI); fuera de rango, uno cualquiera
  const quitarN = async (id: string, n: string, user = fixtures.user, query?: string) => {
    if (query === undefined) {
      const res = await callApi(detalle, t.DB, { user, params: { id } });
      const lista = res.ok ? (((await res.json()) as any).integrantes as { nombre: string }[]) : [];
      query = `?nombre=${encodeURIComponent(lista[Number(n)]?.nombre ?? "Nadie")}`;
    }
    return callApi(quitar, t.DB, { user, method: "DELETE", params: { id, n }, path: `/api/prode/grupos/${id}/integrantes/${n}${query}` });
  };

  async function grupoConDos() {
    const g = (await (await crearCon({ nombre: "Amigos" })).json()) as { id: string; inviteCode: string };
    await callApi(unirse, t.DB, { user: fixtures.other, method: "POST", body: { codigo: g.inviteCode } });
    return g;
  }

  describe("POST /api/prode/grupos", () => {
    it("crea con ligas y premio, y el detalle los muestra", async () => {
      const res = await crearCon({ nombre: "Amigos", ligas: ["test-league", "otra"], premio: "Una pizza" });
      expect(res.status).toBe(201);
      const { id } = (await res.json()) as { id: string };
      const d = await detalleDe(id);
      expect(d.premio).toBe("Una pizza");
      expect(d.ligas).toEqual([{ id: "test-league", name: "Liga de prueba" }, { id: "otra", name: "Otra liga" }]);
    });
    it("sin ligas se crea como en el piloto", async () => {
      const { id } = (await (await crearCon({ nombre: "Amigos" })).json()) as { id: string };
      expect(await detalleDe(id)).toMatchObject({ premio: null, ligas: [] });
    });
    it("ligas no destacadas, inexistentes, vacías o más de 15: 400 ligas_invalidas, sin crear nada", async () => {
      const muchas = Array.from({ length: 16 }, (_, i) => `l${i}`);
      for (const ligasMalas of [["copa"], ["test-league", "no-existe"], [], "test-league", muchas]) {
        const res = await crearCon({ nombre: "Amigos", ligas: ligasMalas });
        expect(res.status, JSON.stringify(ligasMalas)).toBe(400);
        expect(await res.json()).toEqual({ error: "ligas_invalidas" });
      }
      expect(((await t.DB.prepare("SELECT count(*) AS n FROM prode_groups").first()) as { n: number }).n).toBe(0);
    });
    it("premio inválido: 400 premio_invalido", async () => {
      for (const premio of ["https://sitio.com", "x".repeat(81), "a@b.com", 7]) {
        const res = await crearCon({ nombre: "Amigos", premio });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: "premio_invalido" });
      }
    });
    it("guarda start_at y updated_at con la creación", async () => {
      const antes = Date.now();
      const { id } = (await (await crearCon({ nombre: "Amigos" })).json()) as { id: string };
      const fila = (await t.DB.prepare("SELECT start_at, updated_at, created_at FROM prode_groups WHERE id = ?").bind(id).first()) as Record<string, number>;
      expect(fila.start_at).toBeGreaterThanOrEqual(antes);
      expect(fila.start_at).toBe(fila.created_at);
      expect(fila.updated_at).toBe(fila.created_at);
    });
  });

  describe("unirse con el grupo lleno", () => {
    it("409 grupo_lleno al llegar a 200; quien ya estaba sigue entrando", async () => {
      const g = (await (await crearCon({ nombre: "Grande" })).json()) as { id: string; inviteCode: string };
      const sentencias = [];
      for (let i = 0; i < MAX_INTEGRANTES - 1; i++) {
        sentencias.push(t.DB.prepare("INSERT INTO users (id, provider, provider_id, email, name) VALUES (?1, 'google', ?1, ?2, 'Relleno')").bind(`fill-${i}`, `fill-${i}@example.test`));
        sentencias.push(t.DB.prepare("INSERT INTO prode_group_members (group_id, user_id, joined_at) VALUES (?1, ?2, ?3)").bind(g.id, `fill-${i}`, 10 + i));
      }
      await t.DB.batch(sentencias);
      const res = await callApi(unirse, t.DB, { user: fixtures.other, method: "POST", body: { codigo: g.inviteCode } });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "grupo_lleno" });
      expect((await callApi(unirse, t.DB, { user: fixtures.user, method: "POST", body: { codigo: g.inviteCode } })).status).toBe(200);
      // Un código inválido sigue dando el mismo 404 genérico
      expect((await callApi(unirse, t.DB, { user: fixtures.other, method: "POST", body: { codigo: "x".repeat(22) } })).status).toBe(404);
    });
  });

  describe("PATCH /api/prode/grupos/[id]", () => {
    it("el dueño edita nombre, premio y ligas; responde el detalle", async () => {
      const { id } = (await (await crearCon({ nombre: "Amigos", ligas: ["test-league"], premio: "Pizza" })).json()) as { id: string };
      const res = await editarCon(id, { nombre: "Nuevo nombre", premio: "", ligas: ["otra"] });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ name: "Nuevo nombre", premio: null, ligas: [{ id: "otra" }], esDueno: true });
    });
    it("un integrante o un ajeno reciben el mismo 404 que un grupo inexistente", async () => {
      const g = await grupoConDos();
      const ajeno = { ...fixtures.other, id: "user-9" };
      const respuestas = await Promise.all([
        editarCon(g.id, { nombre: "Robado" }, fixtures.other),
        editarCon(g.id, { nombre: "Robado" }, ajeno),
        editarCon("no-existe", { nombre: "Robado" }),
      ]);
      for (const r of respuestas) expect(r.status).toBe(404);
      expect(await respuestas[0].json()).toEqual(await respuestas[2].json());
      expect((await detalleDe(g.id)).name).toBe("Amigos");
    });
    it("valida cada campo y rechaza un cuerpo sin cambios", async () => {
      const { id } = (await (await crearCon({ nombre: "Amigos" })).json()) as { id: string };
      expect((await editarCon(id, { nombre: "a" })).status).toBe(400);
      expect(await (await editarCon(id, { premio: "https://x.com" })).json()).toEqual({ error: "premio_invalido" });
      expect(await (await editarCon(id, { ligas: ["copa"] })).json()).toEqual({ error: "ligas_invalidas" });
      expect(await (await editarCon(id, {})).json()).toEqual({ error: "sin_cambios" });
      expect((await editarCon(id, { regenerarCodigo: false })).status).toBe(400);
      expect((await callApi(editar, t.DB, { user: fixtures.user, method: "PATCH", params: { id }, rawBody: "{no json" })).status).toBe(400);
    });
    it("sin sesión, 401", async () => {
      expect((await callApi(editar, t.DB, { method: "PATCH", params: { id: "g" }, body: { nombre: "Amigos" } })).status).toBe(401);
    });
    it("regenerar el código invalida el anterior y devuelve el nuevo al dueño", async () => {
      const g = await grupoConDos();
      const nuevo = ((await (await editarCon(g.id, { regenerarCodigo: true })).json()) as { inviteCode: string }).inviteCode;
      expect(nuevo).not.toBe(g.inviteCode);
      expect((await callApi(unirse, t.DB, { user: { ...fixtures.other, id: "user-9" }, method: "POST", body: { codigo: g.inviteCode } })).status).toBe(404);
    });
  });

  describe("DELETE /api/prode/grupos/[id]/integrantes/[n]", () => {
    it("el dueño saca al integrante en la posición n y el integrante deja de ver el grupo", async () => {
      const g = await grupoConDos();
      const lista = (await detalleDe(g.id)).integrantes as { esVos: boolean }[];
      const n = lista.findIndex((i) => !i.esVos);
      expect((await quitarN(g.id, String(n))).status).toBe(200);
      expect((await callApi(detalle, t.DB, { user: fixtures.other, params: { id: g.id } })).status).toBe(404);
      expect((await detalleDe(g.id)).integrantes).toHaveLength(1);
    });
    it("un integrante sale solo; no puede sacar a otro", async () => {
      const g = await grupoConDos();
      const lista = (await detalleDe(g.id, fixtures.other)).integrantes as { esVos: boolean }[];
      const yo = lista.findIndex((i) => i.esVos);
      const otro = lista.findIndex((i) => !i.esVos);
      expect(otro).toBe(0);
      expect((await quitarN(g.id, String(otro), fixtures.other)).status).toBe(400); // es el dueño
      expect((await quitarN(g.id, String(yo), fixtures.other)).status).toBe(200);
      expect((await detalleDe(g.id)).integrantes).toHaveLength(1);
    });
    it("el dueño no puede salir ni sacarse: 400 dueno_no_sale", async () => {
      const g = await grupoConDos();
      const res = await quitarN(g.id, "0");
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "dueno_no_sale" });
    });
    it("un integrante que saca a otro integrante: 403", async () => {
      const g = await grupoConDos();
      await t.DB.prepare("INSERT INTO users (id, provider, provider_id, email, name) VALUES ('user-3', 'google', 'p3', 'e@example.test', 'Eva')").run();
      const codigo = ((await detalleDe(g.id)) as { inviteCode: string }).inviteCode;
      const eva = { ...fixtures.other, id: "user-3" };
      await callApi(unirse, t.DB, { user: eva, method: "POST", body: { codigo } });
      const lista = (await detalleDe(g.id, eva)).integrantes as { esVos: boolean }[];
      const objetivo = lista.findIndex((i, n) => !i.esVos && n !== 0);
      expect((await quitarN(g.id, String(objetivo), eva)).status).toBe(403);
    });
    it("el nombre esperado distinto da 409 integrante_cambio y no borra", async () => {
      const g = await grupoConDos();
      const res = await quitarN(g.id, "1", fixtures.user, "?nombre=Otra%20persona");
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "integrante_cambio" });
      expect((await detalleDe(g.id)).integrantes).toHaveLength(2);
      expect((await quitarN(g.id, "1", fixtures.user, "?nombre=Participante")).status).toBe(200);
    });
    it("sin el nombre esperado: 400 falta_nombre y no borra", async () => {
      const g = await grupoConDos();
      const res = await quitarN(g.id, "1", fixtures.user, "");
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "falta_nombre" });
      expect((await detalleDe(g.id)).integrantes).toHaveLength(2);
    });
    it("posición inválida, fuera de rango, grupo ajeno o inexistente: 404; sin sesión: 401", async () => {
      const g = await grupoConDos();
      for (const n of ["5", "-1", "abc", "1.5"]) expect((await quitarN(g.id, n)).status, n).toBe(404);
      expect((await quitarN("no-existe", "1")).status).toBe(404);
      expect((await quitarN(g.id, "1", { ...fixtures.other, id: "user-9" })).status).toBe(404);
      expect((await callApi(quitar, t.DB, { method: "DELETE", params: { id: g.id, n: "1" } })).status).toBe(401);
    });
  });

  describe("GET /api/prode/ligas", () => {
    it("lista las destacadas y las sugeridas", async () => {
      await t.DB.prepare("INSERT INTO user_teams (id, user_id, team_id) VALUES ('ut', ?, 'river')").bind(fixtures.user.id).run();
      const res = await callApi(ligas, t.DB, { user: fixtures.user });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        ligas: [{ id: "test-league", name: "Liga de prueba" }, { id: "otra", name: "Otra liga" }],
        sugeridas: ["test-league"],
      });
      expect((await callApi(ligas, t.DB)).status).toBe(401);
    });
  });

  it("ningún payload lleva ids de usuario ni emails", async () => {
    const g = await grupoConDos();
    const textos = [JSON.stringify(await detalleDe(g.id)), JSON.stringify(await detalleDe(g.id, fixtures.other)), await (await callApi(ligas, t.DB, { user: fixtures.user })).text()];
    for (const texto of textos) {
      expect(texto).not.toContain("@");
      for (const id of [fixtures.user.id, fixtures.other.id]) expect(texto).not.toContain(id);
    }
  });
});
