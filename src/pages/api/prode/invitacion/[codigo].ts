import type { APIRoute } from "astro";
import { createDb } from "../../../../lib/db";
import { withApi } from "../../../../lib/observability/with-api";
import { invitacionPublica } from "../../../../lib/prode/grupos";
import { partidosDeInvitacion } from "../../../../lib/prode/pronosticos";
import { prodeAmigosHabilitado } from "../../../../lib/prode/puntos";

// Público (docs/41 D10): lo que ve quien llega a /prode/unirse/[codigo] sin cuenta. Nombre del grupo, premio,
// competencias y los próximos partidos de esas competencias para pronosticar. Nunca integrantes ni ids de usuario.
// Un código que no existe, que no tiene el formato o con PRODE_AMIGOS=off da el mismo 404: no revela nada.
const headers = { "Cache-Control": "no-store" };

export const GET: APIRoute = withApi(async ({ params, locals }) => {
  const env = locals.runtime.env;
  const db = createDb(env.DB);
  const invitacion = prodeAmigosHabilitado(env) ? await invitacionPublica(db, params.codigo) : null;
  if (!invitacion) {
    locals.logger?.warn("prode_invitacion_invalida");
    return Response.json({ error: "Invitación inválida" }, { status: 404, headers });
  }
  const partidos = await partidosDeInvitacion(db, invitacion.id, new Date());
  return Response.json({ grupo: { nombre: invitacion.nombre, premio: invitacion.premio, ligas: invitacion.ligas }, partidos }, { headers });
}, { rateLimit: ["prode_invitacion_ip"] });
