import type { APIRoute } from "astro";
import type { CacheLike } from "../../../../../lib/cache-publico";
import { createDb } from "../../../../../lib/db";
import { errorSeguro, rootLogger } from "../../../../../lib/observability/logger";
import { withApi } from "../../../../../lib/observability/with-api";
import { resultadoAutoHabilitado } from "../../../../../lib/prode/puntos";
import { tablaDelGrupo, type Alcance } from "../../../../../lib/prode/tabla";

// Tabla de un grupo del prode entre amigos (docs/41 D4 y D11): `?alcance=semana|general` (por defecto semana) y
// `?semana=<ms>|actual` (cualquier instante de la semana pedida). Solo para integrantes: un grupo ajeno o
// inexistente da el mismo 404 que el detalle. Sin ids de usuario ni emails. La caché (Cache API, 120 s) se apaga
// con HTML_CACHE=off, el mismo interruptor del HTML público (docs/35).
const headers = { "Cache-Control": "no-store" };
const noEncontrado = () => Response.json({ error: "Not found" }, { status: 404, headers });
const invalido = (error: string) => Response.json({ error }, { status: 400, headers });

export const GET: APIRoute = withApi(async ({ params, url, locals }) => {
  const user = locals.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401, headers });

  const alcance = url.searchParams.get("alcance") ?? "semana";
  if (alcance !== "semana" && alcance !== "general") return invalido("alcance_invalido");
  const semana = url.searchParams.get("semana");
  let semanaMs: number | undefined;
  if (semana !== null && semana !== "actual") {
    semanaMs = /^\d{1,16}$/.test(semana) ? Number(semana) : NaN;
    if (!Number.isSafeInteger(semanaMs) || semanaMs > 8.64e15) return invalido("semana_invalida");
  }
  if (!params.id) return noEncontrado();

  const runtime = locals.runtime;
  const env = runtime.env;
  const tabla = await tablaDelGrupo({
    db: createDb(env.DB),
    grupoId: params.id,
    userId: user.id,
    alcance: alcance as Alcance,
    semanaMs,
    ahora: Date.now(),
    auto: resultadoAutoHabilitado(env),
    cache: typeof caches === "undefined" ? undefined : (caches as unknown as { default?: CacheLike }).default,
    waitUntil: runtime.ctx?.waitUntil ? (promesa) => runtime.ctx.waitUntil(promesa) : undefined,
    buildId: typeof __BUILD_ID__ === "undefined" ? "dev" : __BUILD_ID__,
    apagado: env.HTML_CACHE === "off",
    onError: (operacion, error) => rootLogger.warn("Falla de la caché de la tabla del prode", { operacion, ...errorSeguro(error) }),
  });
  if (!tabla) return noEncontrado();
  locals.logger?.info("prode_tabla", { alcance, filas: tabla.total });
  return Response.json(tabla, { headers });
}, { rateLimit: ["prode_lectura"] });
