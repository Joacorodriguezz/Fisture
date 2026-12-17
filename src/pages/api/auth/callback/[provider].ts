import type { APIRoute } from "astro";
import { isValidProvider } from "../../../../lib/auth/providers";
import { leerEstado, nombreCookieEstado } from "../../../../lib/auth/oauth-state";
import { createSession } from "../../../../lib/auth/session";
import { createDb } from "../../../../lib/db";
import { withApi } from "../../../../lib/observability/with-api";
import { errorSeguro } from "../../../../lib/observability/logger";
import { safeNext } from "../../../../lib/auth/guards";
import { obtenerIdentidad } from "../../../../lib/auth/perfil";
import { TokenKeyError } from "../../../../lib/auth/token-crypto";
import {
  agregarIdentidad,
  buscarIdentidad,
  buscarIdentidadDeUsuario,
  buscarUsuario,
  buscarUsuarioLegado,
  buscarUsuarioPorEmail,
  crearIdentidadLegada,
  crearUsuarioConIdentidad,
  decidirVinculo,
  loginLiviano,
  registrarLogin,
} from "../../../../lib/auth/identity";
import { prodeGroups, users } from "../../../../../drizzle/schema";

// ¿El alta llegó por una invitación al prode? Solo si `next` (normalizado por safeNext) es exactamente
// /prode/unirse/<código> y el código existe: un link armado a mano no infla la métrica (docs/41 §3.4)
async function vinoPorInvitacion(db: ReturnType<typeof createDb>, next: string | null | undefined): Promise<boolean> {
  const codigo = /^\/prode\/unirse\/([A-Za-z0-9_-]{1,64})$/.exec(safeNext(next) ?? "")?.[1];
  if (!codigo) return false;
  const grupo = await db.select({ id: prodeGroups.id }).from(prodeGroups).where(eq(prodeGroups.inviteCode, codigo)).get();
  return Boolean(grupo);
}
import { eq } from "drizzle-orm";

// Quién es el usuario lo decide (provider, provider_id) y nunca el email (docs/18).
// El email solo sirve para unir una cuenta nueva a una existente cuando ambos lados están verificados.
export const GET: APIRoute = withApi(async ({ params, url, redirect, cookies, locals }) => {
  const { provider } = params;
  const env = locals.runtime.env;

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  if (!code || !state) {
    return redirect("/login?error=missing_params");
  }

  if (!provider || !isValidProvider(provider)) {
    return redirect("/login?error=unsupported_provider");
  }

  if (!env.OAUTH_STATE_SECRET) {
    locals.logger?.error("oauth_state_secret_missing", { provider });
    return redirect("/login?error=oauth_unavailable");
  }

  const nombreCookie = nombreCookieEstado(provider);
  const estado = await leerEstado(env.OAUTH_STATE_SECRET, cookies.get(nombreCookie)?.value, { state, provider });
  // Se borra siempre: un intento se consume tenga éxito o no el intercambio del code
  cookies.delete(nombreCookie, { path: "/api/auth" });
  if (!estado) {
    return redirect("/login?error=invalid_state");
  }

  const { codeVerifier, next } = estado;

  // Vincular y conectar el calendario exigen la sesión vigente del mismo usuario que inició el intento (V-10)
  if (estado.intent === "link" || estado.intent === "calendar") {
    if (!locals.user) return redirect("/login?error=vinculo_sesion");
    if (locals.user.id !== estado.userId) return redirect("/cuenta?error=vinculo_sesion");
  }

  try {
    const db = createDb(env.DB);
    // Conectar el calendario de otro proveedor solo si no hay calendario conectado (no se cambia de proveedor con
    // eventos creados). Se corta antes de gastar el código en el proveedor.
    if (estado.intent === "calendar") {
      const dueno = await buscarUsuario(db, estado.userId!);
      if (dueno && provider !== dueno.provider && dueno.calendarAuthStatus !== "not_connected") {
        locals.logger?.warn("oauth_identity_conflict", { provider, code: "calendario_otro_proveedor" });
        return redirect(`/cuenta?error=calendario_otro_proveedor&proveedor=${dueno.provider}`);
      }
    }
    const { perfil, tokens, otorgaCalendario, scopesInformados } = await obtenerIdentidad(env, provider, code, codeVerifier);
    // Login liviano (docs/41 D6): sin permiso de calendario en este login no se tocan los tokens ni el estado del
    // calendario. Con LOGIN_LIVIANO=off vale siempre, como antes de este cambio.
    const calendario = !loginLiviano(env) || otorgaCalendario;
    // El proveedor de la URL es el del intento actual. Nunca el de la otra cuenta: no se revela (email_en_uso)
    const conflicto = (codigo: string, destino: string, proveedor?: string) => {
      locals.logger?.warn("oauth_identity_conflict", { provider, code: codigo });
      return redirect(`${destino}?error=${codigo}${proveedor ? `&proveedor=${proveedor}` : ""}`);
    };

    // ---------- Conectar el calendario (docs/41 D6) ----------
    if (estado.intent === "calendar") {
      const userId = estado.userId!;
      const dueno = await buscarUsuario(db, userId);
      if (!dueno) return redirect("/login?error=vinculo_sesion");
      // El usuario pudo destildar el calendario en la pantalla de consentimiento. Se corta antes de tocar identidades:
      // si no, la identidad legada nacería con un access token sin calendario que taparía los tokens de users.*.
      // Si el proveedor no informó scopes (no debería pasar) se confía en que lo pidió este mismo flujo
      if (scopesInformados && !otorgaCalendario) return conflicto("calendario_no_otorgado", "/cuenta", provider);
      // La identidad devuelta tiene que ser una de este usuario: nunca se crea ni se vincula nada acá
      let identidad = await buscarIdentidad(db, provider, perfil.providerId);
      if (!identidad) {
        const legado = await buscarUsuarioLegado(db, provider, perfil.providerId);
        if (legado?.id === userId) identidad = await crearIdentidadLegada(env, db, legado, perfil, tokens);
      }
      if (!identidad || identidad.userId !== userId) return conflicto("calendario_identidad", "/cuenta");

      let activo = dueno;
      if (provider !== dueno.provider) {
        // Sin calendario conectado no hay eventos que quedarían huérfanos: el proveedor conectado pasa a ser el activo
        await db.update(users).set({ provider, providerId: perfil.providerId }).where(eq(users.id, userId));
        activo = { ...dueno, provider, providerId: perfil.providerId };
      }
      await registrarLogin(env, db, identidad, activo, perfil, tokens, { calendario: true });
      locals.logger?.info("calendar_connected", { provider, cambioProveedor: provider !== dueno.provider });
      return redirect(safeNext(next) ?? "/cuenta?calendario=conectado");
    }

    // ---------- Vincular desde Configuración ----------
    if (estado.intent === "link") {
      const userId = estado.userId!;
      const existente = await buscarIdentidad(db, provider, perfil.providerId);
      if (existente && existente.userId !== userId) return conflicto("identidad_en_uso", "/cuenta", provider);

      if (existente) {
        const dueno = await buscarUsuario(db, userId);
        if (!dueno) return redirect("/login?error=vinculo_sesion");
        await registrarLogin(env, db, existente, dueno, perfil, tokens, { calendario });
      } else {
        // En esta versión hay una identidad por proveedor y usuario
        if (await buscarIdentidadDeUsuario(db, userId, provider)) return conflicto("proveedor_en_uso", "/cuenta", provider);
        await agregarIdentidad(env, db, userId, perfil, tokens, undefined, { calendario });
      }
      return redirect(`/cuenta?vinculado=${provider}`);
    }

    // ---------- Login ----------
    let userId: string;
    const identidad = await buscarIdentidad(db, provider, perfil.providerId);

    if (identidad) {
      userId = identidad.userId;
      const dueno = await buscarUsuario(db, userId);
      if (!dueno) throw new Error("identity_without_user");
      await registrarLogin(env, db, identidad, dueno, perfil, tokens, { calendario });
    } else {
      const legado = await buscarUsuarioLegado(db, provider, perfil.providerId);
      if (legado) {
        userId = legado.id;
        const creada = await crearIdentidadLegada(env, db, legado, perfil, tokens, { calendario });
        await registrarLogin(env, db, creada, legado, perfil, tokens, { calendario });
      } else {
        // Sin email no hay con qué decidir si ya existe una cuenta: no se crea nada
        if (!perfil.email) return conflicto("email_ausente", "/login", provider);

        const cuenta = (await buscarUsuarioPorEmail(db, perfil.email)) ?? null;
        const decision = decidirVinculo({
          identidadExistente: false,
          identidadVerificada: perfil.emailVerified,
          cuenta,
          autoVincular: env.AUTO_VINCULAR_EMAIL_VERIFICADO === "true",
        });

        if (decision === "crear") {
          userId = await crearUsuarioConIdentidad(env, db, perfil, tokens, {
            calendario,
            origen: (await vinoPorInvitacion(db, next)) ? "invitacion" : null,
          });
        } else if (decision === "vincular" && cuenta && !(await buscarIdentidadDeUsuario(db, cuenta.id, provider))) {
          userId = cuenta.id;
          await agregarIdentidad(env, db, userId, perfil, tokens, undefined, { calendario });
        } else {
          // Hay una cuenta con ese email y no se puede unir sola: no se abre sesión ni se toca nada
          return conflicto("email_en_uso", "/login");
        }
      }
    }

    const sessionId = await createSession(db, userId);

    cookies.set("session", sessionId, {
      path: "/",
      httpOnly: true,
      // Staging también se sirve por HTTPS (docs/26)
      secure: env.ENVIRONMENT === "production" || env.ENVIRONMENT === "staging",
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 30,
    });

    // next se validó al iniciar el login y se vuelve a validar acá antes de redirigir
    return redirect(safeNext(next) ?? "/ligas");
  } catch (error) {
    // Sin clave de cifrado no se guarda nada: el login falla cerrado (docs/15 D4)
    if (error instanceof TokenKeyError) locals.logger?.error("token_key_missing", { provider: params.provider, motivo: error.message });
    locals.logger?.error("oauth_failed", { provider: params.provider, err: errorSeguro(error) });
    return redirect("/login?error=oauth_failed");
  }
}, { rateLimit: ["oauth_callback"], rateLimitRedirect: "/login?error=rate_limited" });
