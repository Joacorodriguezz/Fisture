// Tabla del grupo del prode entre amigos (docs/41 D4, D5 y D9) con datos del escenario `prode-tabla` de
// scripts/e2e-server.mjs: un grupo con una competencia, un partido de liga terminado 2-1 en la semana actual,
// el pronóstico 2-1 del dueño (3 puntos) y el 1-0 de un amigo (1 punto).
import { test, expect, type TestInfo } from "@playwright/test";

const ORIGEN = "http://127.0.0.1:4322";

test.beforeEach(async ({ context }) => {
  await context.route(/https?:\/\//, (route) => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
});

const idDueno = (info: TestInfo) => `${info.project.name}-prode-tabla-${info.retry}`;

test("prode: la tabla de la semana ordena el grupo, muestra los pronósticos del partido cerrado y se comparte", async ({ page }, info) => {
  const id = idDueno(info);
  await page.context().addCookies([{ name: "session", value: `e2e-${id}`, url: ORIGEN, httpOnly: true }]);
  // Sin Web Share (como un navegador de escritorio): cae a wa.me. Se captura el destino en vez de abrirlo
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    (window as unknown as { abierto: string[] }).abierto = [];
    window.open = ((url: string) => {
      (window as unknown as { abierto: string[] }).abierto.push(String(url));
      return null;
    }) as typeof window.open;
  });

  await page.goto(`/prode/grupos/grupo-${id}`);
  const tabla = page.getByRole("table", { name: "Posiciones de la semana" });
  await expect(tabla).toBeVisible();
  const filas = tabla.locator("tbody tr");
  await expect(filas).toHaveCount(2);
  await expect(filas.nth(0)).toContainText(`Tabla ${id} (vos)`);
  // Celdas de datos: posición, puntos, exactos y aciertos (el nombre es el encabezado de la fila)
  await expect(filas.nth(0).getByRole("cell").nth(0)).toHaveText("1");
  await expect(filas.nth(0).getByRole("cell").nth(1)).toHaveText("3");
  await expect(filas.nth(1)).toContainText(`Amigo ${id}`);
  await expect(filas.nth(1).getByRole("cell").nth(1)).toHaveText("1");
  await expect(page.getByRole("columnheader", { name: "Nombre" })).toBeVisible();

  // Sin scroll horizontal (también en móvil)
  const medidas = await page.evaluate(() => ({ ancho: document.documentElement.scrollWidth, ventana: window.innerWidth }));
  expect(medidas.ancho).toBeLessThanOrEqual(medidas.ventana);

  // La semana siguiente no existe (no se navega al futuro) y la anterior está vacía
  await expect(page.getByRole("button", { name: "Semana siguiente" })).toBeDisabled();
  await page.getByRole("button", { name: "Semana anterior" }).click();
  await expect(page.getByText("Nadie del grupo pronosticó partidos de esta semana todavía.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Semana siguiente" })).toBeEnabled();
  await page.getByRole("button", { name: "Semana siguiente" }).click();
  await expect(filas).toHaveCount(2);

  // Pronósticos de los demás, solo porque el partido ya terminó
  await page.getByRole("button", { name: "Ver pronósticos" }).click();
  await expect(page.getByText(`Tabla ${id}: 2 - 1 · 3 pts`)).toBeVisible();
  await expect(page.getByText(`Amigo ${id}: 1 - 0 · 1 pt`)).toBeVisible();
  await page.getByRole("button", { name: "Ocultar pronósticos" }).click();
  await expect(page.getByText(`Amigo ${id}: 1 - 0`)).toHaveCount(0);

  // General
  await page.getByRole("button", { name: "General" }).click();
  await expect(page.getByRole("table", { name: "Posiciones generales" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Semana anterior" })).toHaveCount(0);
  await page.getByRole("button", { name: "Semana", exact: true }).click();
  await expect(tabla).toBeVisible();

  // Compartir: texto con el grupo y el link del grupo, nunca el código de invitación
  await page.getByRole("button", { name: "Compartir tabla" }).click();
  await expect(page.getByText("Se abrió WhatsApp con la tabla.")).toBeVisible();
  const abierto = await page.evaluate(() => (window as unknown as { abierto: string[] }).abierto);
  expect(abierto).toHaveLength(1);
  expect(abierto[0]).toMatch(/^https:\/\/wa\.me\/\?text=/);
  const mensaje = decodeURIComponent(abierto[0].split("text=")[1]);
  expect(mensaje).toContain(`Prode Grupo tabla ${id} - semana`);
  expect(mensaje).toContain(`1. Tabla ${id} - 3 pts`);
  expect(mensaje).toContain(`/prode/grupos/grupo-${id}`);
  expect(mensaje).not.toContain("/prode/unirse");
});

test("prode: un grupo sin competencias conserva la pantalla del piloto", async ({ page }, info) => {
  // El grupo sembrado del escenario `prode` no tiene competencias
  await page.context().addCookies([{ name: "session", value: `e2e-${info.project.name}-prode-${info.retry}`, url: ORIGEN, httpOnly: true }]);
  await page.goto(`/prode/grupos/grupo-${info.project.name}-prode-${info.retry}`);
  await expect(page.getByRole("tab", { name: "Octavos" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Compartir tabla" })).toHaveCount(0);
});
