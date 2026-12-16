import type { APIRoute } from "astro";
import { createDb } from "../../../../../../lib/db";
import { quitarIntegrante } from "../../../../../../lib/prode/grupos";
import { withApi } from "../../../../../../lib/observability/with-api";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Salir del grupo o sacar a alguien. `n` es la posición del integrante en la lista del detalle (nunca un id de
// usuario, docs/39 D7). `?nombre=` (opcional) es el nombre que el cliente vio ahí: si cambió, 409 integrante_cambio.
// El dueño saca a cualquiera menos a sí mismo (400 dueno_no_sale); un integrante solo a sí mismo (403)
export const DELETE: APIRoute = withApi(async ({ params, request, locals }) => {
  const user = locals.user;
  if (!user) return json({ error: "Unauthorized" }, 401);

  const n = params.n && /^\d{1,4}$/.test(params.n) ? Number(params.n) : null;
  if (!params.id || n === null) return json({ error: "Not found" }, 404);
  // Obligatorio: sin él, un corrimiento de la lista podría sacar a otra persona
  const nombre = new URL(request.url).searchParams.get("nombre");
  if (!nombre) return json({ error: "falta_nombre" }, 400);

  const db = createDb(locals.runtime.env.DB);
  const r = await quitarIntegrante(db, user.id, params.id, n, nombre);
  if (r === "no_encontrado") return json({ error: "Not found" }, 404);
  if (r === "no_permitido") return json({ error: "no_permitido" }, 403);
  if (r === "dueno_no_sale") return json({ error: "dueno_no_sale" }, 400);
  if (r === "integrante_cambio") return json({ error: "integrante_cambio" }, 409);

  locals.logger?.info("prode_integrante_quitado");
  return json({ ok: true });
}, { rateLimit: ["mutation_ip", "mutation"] });
