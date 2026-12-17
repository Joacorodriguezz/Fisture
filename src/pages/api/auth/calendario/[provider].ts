import type { APIRoute } from "astro";
import { isValidProvider } from "../../../../lib/auth/providers";
import { withApi } from "../../../../lib/observability/with-api";
import { loginHref, safeNext } from "../../../../lib/auth/guards";
import { iniciarAutorizacion } from "../../../../lib/auth/iniciar";
import { buscarIdentidadDeUsuario } from "../../../../lib/auth/identity";
import { createDb } from "../../../../lib/db";

// "Conectar calendario" (docs/41 D6): autorización incremental de un usuario con sesión. Es el mismo callback del
// login; el estado firmado lleva intent "calendar" y el usuario que lo inició. GET (como el login): lleva a la
// pantalla de consentimiento del proveedor y no cambia nada hasta que el usuario vuelve del callback.
export const GET: APIRoute = withApi(async ({ params, url, redirect, cookies, locals }) => {
  const { provider } = params;
  const env = locals.runtime.env;

  if (!provider || !isValidProvider(provider)) {
    return new Response("Provider not supported", { status: 400 });
  }

  const next = safeNext(url.searchParams.get("next"));
  const user = locals.user;
  // /api/auth es público para el middleware: la sesión se exige acá
  if (!user) return redirect(loginHref(next));

  if (!env.OAUTH_STATE_SECRET) {
    locals.logger?.error("oauth_state_secret_missing", { provider });
    return redirect("/cuenta?error=oauth_unavailable");
  }

  if (provider !== user.provider) {
    // Un usuario con calendario conectado (o por reconectar) no cambia de proveedor por esta vía
    if (user.calendarAuthStatus !== "not_connected") {
      return redirect(`/cuenta?error=calendario_otro_proveedor&proveedor=${user.provider}`);
    }
    // Solo se conecta el calendario de una identidad que ya es del usuario
    if (!(await buscarIdentidadDeUsuario(createDb(env.DB), user.id, provider))) {
      return redirect("/cuenta?error=calendario_identidad");
    }
  }

  return redirect(await iniciarAutorizacion({ env, secret: env.OAUTH_STATE_SECRET, cookies, provider, next, intent: "calendar", userId: user.id }));
}, { rateLimit: ["login"], rateLimitRedirect: "/cuenta?error=rate_limited" });
