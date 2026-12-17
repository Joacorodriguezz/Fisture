import type { APIRoute } from "astro";
import { createDb } from "../../../lib/db";
import { withApi } from "../../../lib/observability/with-api";
import { listarParaPronosticar } from "../../../lib/prode/pronosticos";
import { prodeAmigosHabilitado, resultadoAutoHabilitado } from "../../../lib/prode/puntos";

// Partidos para pronosticar del usuario con sesión (docs/41 D7): los cruces curados, los de liga que ya
// pronosticó y los próximos 10 días de las competencias de sus grupos y de los equipos que sigue (tope 60),
// con el pronóstico propio si existe. Sin ids de usuario ni datos de administración.
// Con PRODE_AMIGOS=off, solo los cruces curados.
const headers = { "Cache-Control": "no-store" };

export const GET: APIRoute = withApi(async ({ locals }) => {
  const user = locals.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const env = locals.runtime.env;
  const partidos = await listarParaPronosticar(createDb(env.DB), user.id, new Date(), resultadoAutoHabilitado(env), prodeAmigosHabilitado(env));
  return Response.json({ partidos }, { headers });
}, { rateLimit: ["prode_lectura"] });
