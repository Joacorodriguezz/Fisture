import type { APIRoute } from "astro";
import { createDb } from "../../../../../lib/db";
import { withApi } from "../../../../../lib/observability/with-api";
import { resultadoAutoHabilitado } from "../../../../../lib/prode/puntos";
import { pronosticosDelPartido } from "../../../../../lib/prode/tabla";

// Pronósticos de los integrantes del grupo en un partido (docs/41 D5): `?partido=<matchId>`. Solo después del
// cierre; antes, 409 partido_abierto sin datos. Solo para integrantes (404 uniforme). Sin ids ni emails.
const headers = { "Cache-Control": "no-store" };

export const GET: APIRoute = withApi(async ({ params, url, locals }) => {
  const user = locals.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401, headers });

  const partido = url.searchParams.get("partido");
  if (!partido || partido.length > 100) return Response.json({ error: "partido_invalido" }, { status: 400, headers });
  if (!params.id) return Response.json({ error: "Not found" }, { status: 404, headers });

  const r = await pronosticosDelPartido(createDb(locals.runtime.env.DB), user.id, params.id, partido, new Date(), resultadoAutoHabilitado(locals.runtime.env));
  if (!r.ok) {
    if (r.error === "no_encontrado") return Response.json({ error: "Not found" }, { status: 404, headers });
    if (r.error === "partido_abierto") return Response.json({ error: "partido_abierto" }, { status: 409, headers });
    return Response.json({ error: "partido_inexistente" }, { status: 404, headers });
  }
  locals.logger?.info("prode_pronosticos_grupo", { total: r.pronosticos.length });
  return Response.json({ pronosticos: r.pronosticos }, { headers });
}, { rateLimit: ["prode_lectura"] });
