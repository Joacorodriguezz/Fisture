import type { APIRoute } from "astro";
import { createDb } from "../../../lib/db";
import { ligasElegibles, ligasSugeridas } from "../../../lib/prode/grupos";
import { withApi } from "../../../lib/observability/with-api";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Competencias entre las que se elige al crear o editar un grupo, y cuáles se sugieren (docs/41 D3)
export const GET: APIRoute = withApi(async ({ locals }) => {
  const user = locals.user;
  if (!user) return json({ error: "Unauthorized" }, 401);

  const db = createDb(locals.runtime.env.DB);
  const [ligas, sugeridas] = await Promise.all([ligasElegibles(db), ligasSugeridas(db, user.id)]);
  return json({ ligas, sugeridas });
}, { rateLimit: [] });
