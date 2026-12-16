// Pronóstico en la página pública del partido (docs/41 D8) con el partido `partido-prode` del escenario
// `prode-partido` de scripts/e2e-server.mjs: un partido de ESPN futuro de una competencia destacada, sin fila en el prode.
// La página anónima sigue saliendo de la Cache API (docs/35) y su HTML no depende del usuario.
import { test, expect, type Page, type TestInfo } from "@playwright/test";

const ORIGEN = "http://127.0.0.1:4322";
const RUTA = "/partidos/partido-prode";

test.beforeEach(async ({ context }) => {
  await context.route(/https?:\/\//, (route) => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
});

const idUsuario = (info: TestInfo) => `${info.project.name}-prode-partido-${info.retry}`;

// La sección del pronóstico tal como la manda el servidor; el uid de la isla cambia con el render y no es contenido
// La isla es client:visible: se hidrata al entrar en pantalla, como cuando la persona baja (o llega por #pronostico)
const verSeccion = (page: Page) => page.locator("#pronostico").scrollIntoViewIfNeeded();

const seccion = (html: string) => html.match(/<section id="pronostico"[\s\S]*?<\/section>/)?.[0]?.replace(/uid="[^"]*"/g, "") ?? "";

test("prode: pronostica desde la página del partido y lo ve al recargar", async ({ page }, info) => {
  await page.context().addCookies([{ name: "session", value: `e2e-${idUsuario(info)}`, url: ORIGEN, httpOnly: true }]);
  await page.goto(RUTA);
  await verSeccion(page);
  const zona = page.locator("#pronostico");
  const local = zona.getByLabel("Pronóstico Alfa");
  const visitante = zona.getByLabel("Pronóstico Beta");
  await expect(local).toBeEnabled();
  await expect(local).toHaveAttribute("inputmode", "numeric");

  // Un empate en un partido de liga no pide quién pasa
  await local.fill("1");
  await visitante.fill("1");
  await expect(zona.getByRole("group", { name: "¿Quién pasa?" })).toHaveCount(0);
  // El usuario se comparte entre los tests del archivo: si ya tiene pronóstico, el botón dice "Cambiar"
  await zona.getByRole("button", { name: /^(Guardar|Cambiar)$/ }).click();
  await expect(zona.getByText("Pronóstico guardado.")).toBeVisible();

  await local.fill("2");
  await zona.getByRole("button", { name: "Cambiar" }).click();
  await expect(zona.getByText("Pronóstico guardado.")).toBeVisible();

  await page.reload();
  await expect(zona.getByLabel("Pronóstico Alfa")).toHaveValue("2");
  await expect(zona.getByLabel("Pronóstico Beta")).toHaveValue("1");

  const medidas = await page.evaluate(() => ({ ancho: document.documentElement.scrollWidth, ventana: window.innerWidth }));
  expect(medidas.ancho).toBeLessThanOrEqual(medidas.ventana);
});

test("prode: un goles inválido se informa sin guardar", async ({ page }, info) => {
  await page.context().addCookies([{ name: "session", value: `e2e-${idUsuario(info)}`, url: ORIGEN, httpOnly: true }]);
  await page.goto(RUTA);
  await verSeccion(page);
  const zona = page.locator("#pronostico");
  await expect(zona.getByLabel("Pronóstico Alfa")).toBeEnabled();
  await zona.getByLabel("Pronóstico Alfa").fill("99");
  await zona.getByLabel("Pronóstico Beta").fill("0");
  // Comparte usuario y partido con el test anterior: si ese ya guardó, el botón dice "Cambiar"
  await zona.getByRole("button", { name: /^(Guardar|Cambiar)$/ }).click();
  await expect(zona.getByRole("status").filter({ hasText: "goles enteros" })).toBeVisible();
});

test("prode: en un partido ya jugado el anónimo no ve la invitación a pronosticar", async ({ page }) => {
  await page.goto("/partidos/partido-jugado");
  await verSeccion(page);
  await expect(page.locator("#pronostico").getByText("Iniciá sesión para pronosticar")).toHaveCount(0);
  await expect(page.locator("#pronostico").getByText("Cargando tu pronóstico…")).toHaveCount(0);
});

test("prode: el anónimo ve la invitación a iniciar sesión y la página sigue saliendo de la caché sin datos de usuario", async ({ page, request }, info) => {
  await page.goto(RUTA);
  await verSeccion(page);
  const enlace = page.locator("#pronostico").getByRole("link", { name: "Iniciá sesión para pronosticar" });
  await expect(enlace).toBeVisible();
  await expect(enlace).toHaveAttribute("href", "/login?next=%2Fpartidos%2Fpartido-prode%23pronostico");

  // El segundo GET anónimo sale de la caché (el put va en waitUntil: se reintenta un momento)
  await request.get(RUTA);
  await expect.poll(async () => (await request.get(RUTA)).headers()["x-fisture-cache"], { timeout: 10_000 }).toBe("HIT");
  const anonimo = await (await request.get(RUTA)).text();
  expect(anonimo).toContain('id="pronostico"');
  expect(anonimo).not.toContain("example.test");
  expect(anonimo).not.toContain("Persona E2E");

  // La sección es la misma con sesión (no se lee la sesión en el servidor) y la respuesta con sesión no pasa por la caché
  const conSesion = await request.get(RUTA, { headers: { Cookie: `session=e2e-${idUsuario(info)}` } });
  expect(conSesion.headers()["x-fisture-cache"]).toBeUndefined();
  expect(seccion(await conSesion.text())).toBe(seccion(anonimo));
  expect(seccion(anonimo)).not.toBe("");
});
