import type { APIRoute } from "astro";
import { createDb } from "../../../../lib/db";
import { actualizarGrupo, detalleGrupo, normalizarNombre, normalizarPremio, NOMBRE_MAX, NOMBRE_MIN, validarLigas, type CambiosGrupo } from "../../../../lib/prode/grupos";
import { withApi } from "../../../../lib/observability/with-api";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Detalle e integrantes. Un grupo ajeno o inexistente da el mismo 404 (no revela que existe)
export const GET: APIRoute = withApi(async ({ params, locals }) => {
  const user = locals.user;
  if (!user) return json({ error: "Unauthorized" }, 401);

  const db = createDb(locals.runtime.env.DB);
  const grupo = params.id ? await detalleGrupo(db, user.id, params.id) : null;
  if (!grupo) return json({ error: "Not found" }, 404);
  return json(grupo);
}, { rateLimit: [] });

// Edita el grupo (solo el dueño): { nombre?, premio?, ligas?, regenerarCodigo? }. `premio: null` o "" lo quita;
// `ligas` reemplaza el conjunto. Devuelve el detalle actualizado. Un ajeno o un grupo inexistente dan el mismo 404
export const PATCH: APIRoute = withApi(async ({ params, request, locals }) => {
  const user = locals.user;
  if (!user) return json({ error: "Unauthorized" }, 401);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return json({ error: "Solicitud inválida" }, 400);
  const db = createDb(locals.runtime.env.DB);
  const id = params.id;
  // El 404 uniforme va primero: quien no es dueño no aprende nada de la validación
  const actual = id ? await detalleGrupo(db, user.id, id) : null;
  if (!id || !actual || !actual.esDueno) return json({ error: "Not found" }, 404);

  const cambios: CambiosGrupo = {};
  if (body.nombre !== undefined) {
    const nombre = normalizarNombre(body.nombre);
    if (nombre === null) return json({ error: `El nombre debe tener entre ${NOMBRE_MIN} y ${NOMBRE_MAX} caracteres, sin emails ni direcciones web` }, 400);
    cambios.nombre = nombre;
  }
  if (body.premio !== undefined) {
    const premio = normalizarPremio(body.premio);
    if (!premio.ok) return json({ error: "premio_invalido" }, 400);
    cambios.premio = premio.premio;
  }
  if (body.ligas !== undefined) {
    const ligas = await validarLigas(db, body.ligas);
    if (!ligas) return json({ error: "ligas_invalidas" }, 400);
    cambios.ligas = ligas;
  }
  if (body.regenerarCodigo !== undefined) {
    if (body.regenerarCodigo !== true) return json({ error: "Solicitud inválida" }, 400);
    cambios.regenerarCodigo = true;
  }
  if (Object.keys(cambios).length === 0) return json({ error: "sin_cambios" }, 400);

  const editado = await actualizarGrupo(db, user.id, id, cambios);
  if (editado === "ligas_invalidas") return json({ error: "ligas_invalidas" }, 409);
  if (!editado) return json({ error: "Not found" }, 404);
  locals.logger?.info("prode_grupo_editado");
  return json(await detalleGrupo(db, user.id, id));
}, { rateLimit: ["mutation_ip", "mutation"] });
