import type { APIRoute } from "astro";
import { createDb } from "../../../../lib/db";
import { crearGrupo, MAX_GRUPOS_POR_DUENO, misGrupos, normalizarNombre, normalizarPremio, NOMBRE_MAX, NOMBRE_MIN, validarLigas } from "../../../../lib/prode/grupos";
import { withApi } from "../../../../lib/observability/with-api";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Grupos del prode donde participa el usuario
export const GET: APIRoute = withApi(async ({ locals }) => {
  const user = locals.user;
  if (!user) return json({ error: "Unauthorized" }, 401);

  const db = createDb(locals.runtime.env.DB);
  return json({ grupos: await misGrupos(db, user.id) });
}, { rateLimit: [] });

// Crea un grupo con { nombre, premio?, ligas? }. Devuelve el código de invitación para armar el enlace.
// Sin `ligas` se crea como en el piloto (sin competencias)
export const POST: APIRoute = withApi(async ({ request, locals }) => {
  const user = locals.user;
  if (!user) return json({ error: "Unauthorized" }, 401);

  const body = (await request.json().catch(() => null)) as { nombre?: unknown; premio?: unknown; ligas?: unknown } | null;
  const db = createDb(locals.runtime.env.DB);
  if (normalizarNombre(body?.nombre) === null) {
    return json({ error: `El nombre debe tener entre ${NOMBRE_MIN} y ${NOMBRE_MAX} caracteres, sin emails ni direcciones web` }, 400);
  }
  const premio = normalizarPremio(body?.premio);
  if (!premio.ok) return json({ error: "premio_invalido" }, 400);
  let ligas: string[] | undefined;
  if (body?.ligas !== undefined) {
    const validas = await validarLigas(db, body.ligas);
    if (!validas) return json({ error: "ligas_invalidas" }, 400);
    ligas = validas;
  }
  const grupo = await crearGrupo(db, user.id, body?.nombre, { premio: premio.premio, ligas });
  if (grupo === "limite") return json({ error: "limite_de_grupos", max: MAX_GRUPOS_POR_DUENO }, 409);
  if (!grupo) return json({ error: "No se pudo crear el grupo" }, 400);

  locals.logger?.info("prode_grupo_creado");
  return json(grupo, 201);
}, { rateLimit: ["prode_grupo_crear_ip", "prode_grupo_crear"] });
