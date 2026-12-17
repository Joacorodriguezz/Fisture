// Pronosticar antes del login (docs/41 D10) con los escenarios `prode-previo` y `prode-previo-cerrado` de
// scripts/e2e-server.mjs: un grupo ajeno con la competencia pp-liga (partido `partido-prode`, futuro) y su invitación.
// El E2E no pasa por OAuth: "entrar" es poner la cookie de sesión del usuario sembrado.
import { createHash } from "node:crypto";
import { test, expect, type Page, type TestInfo } from "@playwright/test";

const ORIGEN = "http://127.0.0.1:4322";
const CLAVE = "fisture:prode:borrador:v1";

test.beforeEach(async ({ context }) => {
  await context.route(/https?:\/\//, (route) => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
});

const idUsuario = (info: TestInfo, escenario: string) => `${info.project.name}-${escenario}-${info.retry}`;
const codigoDe = (id: string) => createHash("sha256").update(`invitacion-${id}`).digest("base64url").slice(0, 22);
const entrar = (page: Page, id: string) => page.context().addCookies([{ name: "session", value: `e2e-${id}`, url: ORIGEN, httpOnly: true }]);

async function sinScrollHorizontal(page: Page) {
  const medidas = await page.evaluate(() => ({ ancho: document.documentElement.scrollWidth, ventana: window.innerWidth }));
  expect(medidas.ancho).toBeLessThanOrEqual(medidas.ventana);
}

test("prode previo: un anónimo anota un pronóstico, entra y queda unido con el pronóstico guardado", async ({ page }, info) => {
  const id = idUsuario(info, "prode-previo");
  const codigo = codigoDe(id);
  await page.goto(`/prode/unirse/${codigo}`);

  // Ve el grupo, sus competencias y premio, y los partidos; no a los integrantes
  await expect(page.getByRole("heading", { name: `Grupo previo ${id}` })).toBeVisible();
  await expect(page.getByText("Competencias: Liga Pronóstico E2E.")).toBeVisible();
  await expect(page.getByText("Premio: Un asado E2E")).toBeVisible();
  await expect(page.getByText(/se guardan recién cuando entrás/)).toBeVisible();
  await expect(page.getByText(`Amigo ${id}`)).toHaveCount(0);

  const local = page.getByLabel("Goles de Pronóstico Alfa");
  const visitante = page.getByLabel("Goles de Pronóstico Beta");
  await expect(local).toBeEnabled();
  await local.fill("2");
  await visitante.fill("1");
  await page.getByRole("button", { name: "Anotar" }).click();
  await expect(page.getByText("Anotado en este navegador. Se guarda cuando entres.")).toBeVisible();
  await expect(page.getByText("1 pronóstico anotado en este navegador.")).toBeVisible();

  // Nada llegó al servidor todavía: sin sesión no hay forma de leerlo, y el borrador sobrevive a la recarga
  await page.reload();
  await expect(page.getByLabel("Goles de Pronóstico Alfa")).toHaveValue("2");
  await expect(page.getByLabel("Goles de Pronóstico Beta")).toHaveValue("1");
  await sinScrollHorizontal(page);

  // "Entrar para guardar" lleva al login y vuelve a la invitación
  const enlace = page.getByRole("link", { name: "Entrar para guardar" });
  await expect(enlace).toHaveAttribute("href", `/login?next=${encodeURIComponent(`/prode/unirse/${codigo}`)}`);
  await enlace.click();
  await expect(page).toHaveURL(/\/login\?next=/);

  // Vuelve del login con sesión: se une y manda el borrador
  await entrar(page, id);
  await page.goto(`/prode/unirse/${codigo}`);
  await expect(page.getByRole("heading", { name: "Ya estás en el grupo" })).toBeFocused();
  await expect(page.getByText("Guardamos 1 pronóstico.")).toBeVisible();
  await expect(page.getByText("No se guardaron:")).toHaveCount(0);
  expect(await page.evaluate((k) => localStorage.getItem(k), CLAVE)).toBeNull();

  await page.getByRole("link", { name: "Ir al grupo" }).click();
  await expect(page).toHaveURL(/\/prode\/grupos\/[^/]+$/);
  await expect(page.getByRole("heading", { name: "Integrantes (2)" })).toBeVisible();

  const { partidos } = (await (await page.request.get("/api/prode/pronosticos")).json()) as { partidos: { id: string; pronostico: { homeGoals: number; awayGoals: number } | null }[] };
  expect(partidos.find((p) => p.id === "partido-prode")?.pronostico).toMatchObject({ homeGoals: 2, awayGoals: 1 });
});

test("prode previo: un partido que cerró entre medio se informa como no guardado y el resto se guarda", async ({ page }, info) => {
  const id = idUsuario(info, "prode-previo-cerrado");
  const codigo = codigoDe(id);
  await entrar(page, id);
  // Borrador de antes del login: uno abierto y un cruce que ya empezó (prode-cerrado, hace 1 h)
  await page.goto("/api/health");
  await page.evaluate(([clave, c]) => {
    localStorage.setItem(clave, JSON.stringify({
      v: 1,
      grupos: {
        [c]: [
          { matchId: "partido-prode", golesLocal: 3, golesVisitante: 0, titulo: "Pronóstico Alfa vs Pronóstico Beta" },
          { matchId: "prode-cerrado", golesLocal: 1, golesVisitante: 0, titulo: "Prode Alfa vs Prode Beta" },
        ],
      },
    }));
  }, [CLAVE, codigo]);

  await page.goto(`/prode/unirse/${codigo}`);
  await expect(page.getByRole("heading", { name: "Ya estás en el grupo" })).toBeFocused();
  await expect(page.getByText("Guardamos 1 pronóstico.")).toBeVisible();
  await expect(page.getByText("No se guardaron:")).toBeVisible();
  await expect(page.getByText("Prode Alfa vs Prode Beta: cerró antes de que entraras.")).toBeVisible();
  await expect(page.locator("[aria-live=polite]").filter({ hasText: "cerró antes de que entraras" })).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), CLAVE)).toBeNull();
  await sinScrollHorizontal(page);

  const { partidos } = (await (await page.request.get("/api/prode/pronosticos")).json()) as { partidos: { id: string; pronostico: { homeGoals: number } | null }[] };
  expect(partidos.find((p) => p.id === "partido-prode")?.pronostico).toMatchObject({ homeGoals: 3 });
  expect(partidos.find((p) => p.id === "prode-cerrado")?.pronostico ?? null).toBeNull();
});

test("prode previo: un código inválido no revela nada", async ({ page }) => {
  await page.goto(`/prode/unirse/${"x".repeat(22)}`);
  await expect(page.getByRole("alert")).toContainText("La invitación no es válida");
  await expect(page.getByText("Competencias")).toHaveCount(0);
});
