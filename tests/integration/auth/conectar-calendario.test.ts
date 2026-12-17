// "Conectar calendario" (docs/41 D6): autorización incremental de un usuario con sesión, en dos pasos:
// GET /api/auth/calendario/[provider] (inicio) y el callback con intent "calendar".
import { beforeEach, describe, expect, it, vi } from "vitest";
import { descifrarFilas, ENV_CON_CLAVE, TOKEN_ENCRYPTION_KEY } from "../../helpers/token-key";
import { encryptToken } from "../../../src/lib/auth/token-crypto";
import { useTestDb } from "../../helpers/use-test-db";
import { apiCtx, silenciarConsola } from "../../helpers/ctx";
import { OAUTH_STATE_SECRET, cookieDeEstado, cookiesEnMemoria, payloadDe } from "../../helpers/oauth-state";
import { SCOPE_CON_CALENDARIO, SCOPE_SOLO_LOGIN_GOOGLE, tokensFalsos } from "../../helpers/id-token";

const { validar } = vi.hoisted(() => ({ validar: vi.fn() }));
vi.mock("../../../src/lib/auth/providers", async () => {
  const real = await vi.importActual<typeof import("../../../src/lib/auth/providers")>("../../../src/lib/auth/providers");
  return {
    // El inicio usa los proveedores reales (arma la URL); el callback, el intercambio simulado
    createGoogleProvider: (env: Env) => Object.assign(real.createGoogleProvider(env), { validateAuthorizationCode: validar }),
    createMicrosoftProvider: (env: Env) => Object.assign(real.createMicrosoftProvider(env), { validateAuthorizationCode: validar }),
    isValidProvider: real.isValidProvider,
  };
});

import { GET as iniciar } from "../../../src/pages/api/auth/calendario/[provider]";
import { GET as callback } from "../../../src/pages/api/auth/callback/[provider]";

const APP = "https://fisture.test";
const redirect = (d: string) => new Response(null, { status: 302, headers: { Location: d } });

describe("conectar calendario", () => {
  const t = useTestDb();
  let cookies: ReturnType<typeof cookiesEnMemoria>;

  const env = (extra: Record<string, unknown> = {}) => ({
    ENVIRONMENT: "production",
    PUBLIC_APP_URL: APP,
    GOOGLE_CLIENT_ID: "gid",
    GOOGLE_CLIENT_SECRET: "gsecret",
    MICROSOFT_CLIENT_ID: "mid",
    MICROSOFT_CLIENT_SECRET: "msecret",
    OAUTH_STATE_SECRET,
    TOKEN_ENCRYPTION_KEY,
    DB: t.DB,
    ...extra,
  });

  // Usuario con identidad de Google y calendario en `estado`; `ms` suma una identidad de Microsoft (vinculada)
  const sembrar = async (estado: string, { ms = false, tokens = false, id = "u1", sub = "g-1" } = {}) => {
    const access = tokens ? await encryptToken(ENV_CON_CLAVE, "at-viejo", `${id}:access_token`) : null;
    const refresh = tokens ? await encryptToken(ENV_CON_CLAVE, "rt-viejo", `${id}:refresh_token`) : null;
    await t.DB.prepare(
      "INSERT INTO users (id, email, name, provider, provider_id, access_token, refresh_token, calendar_auth_status, calendar_reconciled_at) VALUES (?1, ?2, 'Ana', 'google', ?3, ?4, ?5, ?6, 777)"
    )
      .bind(id, `${id}@example.com`, sub, access, refresh, estado)
      .run();
    await t.DB.prepare("INSERT INTO oauth_identities (id, user_id, provider, provider_id, email, access_token, refresh_token) VALUES (?1, ?1, 'google', ?2, ?3, ?4, ?5)")
      .bind(id, sub, `${id}@example.com`, access, refresh)
      .run();
    if (ms) await t.DB.prepare("INSERT INTO oauth_identities (id, user_id, provider, provider_id, email) VALUES (?1, ?2, 'microsoft', 'm-1', ?3)").bind(`ms-${id}`, id, `${id}@example.com`).run();
  };
  // Lo que el middleware deja en locals.user (camelCase), leído de D1
  const usuarioSesion = async (id = "u1") => {
    const u = (await t.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<any>())!;
    return { id: u.id, provider: u.provider, calendarAuthStatus: u.calendar_auth_status };
  };
  const crudo = async (sql: string) => (await t.DB.prepare(sql).all<any>()).results;

  beforeEach(() => {
    silenciarConsola(vi);
    cookies = cookiesEnMemoria();
    validar.mockReset();
  });

  describe("inicio: GET /api/auth/calendario/[provider]", () => {
    const llamar = async (provider: string, { sesion = true, query = "", userId = "u1", extraEnv = {} }: { sesion?: boolean; query?: string; userId?: string; extraEnv?: Record<string, unknown> } = {}) =>
      iniciar(
        apiCtx({
          url: `${APP}/api/auth/calendario/${provider}${query}`,
          params: { provider },
          user: sesion ? await usuarioSesion(userId) : null,
          env: env(extraEnv),
          over: { cookies, redirect },
        })
      );
    const destino = (res: Response) => new URL(res.headers.get("Location")!, APP);

    it("sin sesión manda al login y vuelve a la misma página", async () => {
      const res = await llamar("google", { sesion: false, query: "?next=%2Fpartidos%2Fp1" });
      expect(res.headers.get("Location")).toBe("/login?next=%2Fpartidos%2Fp1");
      expect(cookies.set).not.toHaveBeenCalled();
    });

    it("un proveedor no soportado responde 400", async () => {
      await sembrar("not_connected");
      expect((await llamar("github")).status).toBe(400);
      expect(cookies.set).not.toHaveBeenCalled();
    });

    it("sin OAUTH_STATE_SECRET falla cerrado y vuelve a Cuenta", async () => {
      await sembrar("not_connected");
      const res = await llamar("google", { extraEnv: { OAUTH_STATE_SECRET: undefined } });
      expect(res.headers.get("Location")).toBe("/cuenta?error=oauth_unavailable");
      expect(cookies.set).not.toHaveBeenCalled();
    });

    it("Google: pide calendar.events con include_granted_scopes, offline y consent", async () => {
      await sembrar("not_connected");
      const res = await llamar("google");
      const d = destino(res);

      expect(d.origin).toBe("https://accounts.google.com");
      expect(d.searchParams.get("scope")!.split(" ")).toEqual(expect.arrayContaining(["openid", "email", "profile", "https://www.googleapis.com/auth/calendar.events"]));
      expect(d.searchParams.get("include_granted_scopes")).toBe("true");
      expect(d.searchParams.get("access_type")).toBe("offline");
      expect(d.searchParams.get("prompt")).toBe("consent");
    });

    it("Microsoft: pide Calendars.ReadWrite, offline_access y User.Read", async () => {
      await sembrar("not_connected", { ms: true });
      const d = destino(await llamar("microsoft"));
      expect(d.host).toBe("login.microsoftonline.com");
      expect(d.searchParams.get("scope")!.split(" ")).toEqual(expect.arrayContaining(["Calendars.ReadWrite", "offline_access", "User.Read"]));
    });

    it("el estado firmado lleva intent calendar, el usuario y el next validado (con el ancla)", async () => {
      await sembrar("not_connected");
      await llamar("google", { query: `?next=${encodeURIComponent("/partidos/p1#pronostico")}` });
      expect(payloadDe(cookies.valores.get("oauth_state_google")!)).toMatchObject({ intent: "calendar", userId: "u1", provider: "google", next: "/partidos/p1#pronostico" });
    });

    it.each(["https://evil.com", "//evil.com", "/api/auth/logout"])("un next inseguro (%s) se descarta", async (next) => {
      await sembrar("not_connected");
      await llamar("google", { query: `?next=${encodeURIComponent(next)}` });
      expect(payloadDe(cookies.valores.get("oauth_state_google")!).next).toBeNull();
    });

    it("un usuario con calendario ok no cambia de proveedor por esta vía: no se pide nada al proveedor", async () => {
      await sembrar("ok", { ms: true, tokens: true });
      const res = await llamar("microsoft");
      expect(res.headers.get("Location")).toBe("/cuenta?error=calendario_otro_proveedor&proveedor=google");
      expect(cookies.set).not.toHaveBeenCalled();
    });

    it("sin una identidad suya de ese proveedor no se inicia nada", async () => {
      await sembrar("not_connected");
      const res = await llamar("microsoft");
      expect(res.headers.get("Location")).toBe("/cuenta?error=calendario_identidad");
      expect(cookies.set).not.toHaveBeenCalled();
    });

    it("reauth_required reconecta el mismo proveedor", async () => {
      await sembrar("reauth_required", { tokens: true });
      expect(destino(await llamar("google")).origin).toBe("https://accounts.google.com");
    });
  });

  describe("callback con intent calendar", () => {
    const claimsG = (sub = "g-1") => ({ sub, email: "u1@example.com", email_verified: true, name: "Ana", picture: "https://img/a.png" });
    const respuesta = (o: Parameters<typeof tokensFalsos>[0] = {}) => validar.mockResolvedValue(tokensFalsos({ idToken: claimsG(), access: "at-nuevo", refresh: "rt-nuevo", scope: SCOPE_CON_CALENDARIO, ...o }));

    const volver = async (provider: "google" | "microsoft", { userId = "u1", sesion = "u1" as string | null, next = null as string | null, extraEnv = {} } = {}) => {
      const { nombre, valor } = await cookieDeEstado({ provider, intent: "calendar", userId, next });
      cookies.valores.set(nombre, valor);
      return callback(
        apiCtx({
          url: `${APP}/api/auth/callback/${provider}?code=c&state=st-1`,
          params: { provider },
          user: sesion ? await usuarioSesion(sesion) : null,
          env: env(extraEnv),
          over: { cookies, redirect },
        })
      );
    };
    const destino = (res: Response) => res.headers.get("Location");
    const claros = async (tabla: string, id: string) => (await descifrarFilas(await crudo(`SELECT * FROM ${tabla} WHERE id = '${id}'`)))[0];

    it.each(["not_connected", "reauth_required", "ok"])("desde %s: queda ok, con los tokens cifrados en identidad y users, y vuelve a la cola", async (estado) => {
      await sembrar(estado, { tokens: estado !== "not_connected" });
      respuesta();

      const res = await volver("google");

      expect(destino(res)).toBe("/cuenta?calendario=conectado");
      expect(await claros("users", "u1")).toMatchObject({ calendar_auth_status: "ok", calendar_reconciled_at: null, access_token: "at-nuevo", refresh_token: "rt-nuevo", provider: "google" });
      expect(await claros("oauth_identities", "u1")).toMatchObject({ access_token: "at-nuevo", refresh_token: "rt-nuevo" });
      const crudoUsuario = await crudo("SELECT access_token FROM users");
      expect(crudoUsuario[0].access_token).toMatch(/^enc:v1:/);
    });

    it("no abre una sesión nueva ni cambia la cuenta: solo conecta", async () => {
      await sembrar("not_connected");
      respuesta();
      await volver("google");
      expect(cookies.set).not.toHaveBeenCalledWith("session", expect.anything(), expect.anything());
      expect((await crudo("SELECT COUNT(*) AS n FROM sessions"))[0].n).toBe(0);
    });

    it("vuelve al next validado, con el ancla", async () => {
      await sembrar("not_connected");
      respuesta();
      expect(destino(await volver("google", { next: "/partidos/p1#pronostico" }))).toBe("/partidos/p1#pronostico");
    });

    it("un next inseguro guardado en el estado se descarta", async () => {
      await sembrar("not_connected");
      respuesta();
      expect(destino(await volver("google", { next: "//evil.com" }))).toBe("/cuenta?calendario=conectado");
    });

    it("una identidad que no es del usuario da un error genérico y no cambia nada", async () => {
      await sembrar("not_connected");
      await sembrar("ok", { id: "otro", sub: "g-2", tokens: true });
      const antes = await crudo("SELECT * FROM users ORDER BY id");
      const antesIdentidades = await crudo("SELECT * FROM oauth_identities ORDER BY id");
      validar.mockResolvedValue(tokensFalsos({ idToken: claimsG("g-2"), access: "at-ajeno", refresh: "rt-ajeno", scope: SCOPE_CON_CALENDARIO }));

      const res = await volver("google");

      expect(destino(res)).toBe("/cuenta?error=calendario_identidad");
      expect(await crudo("SELECT * FROM users ORDER BY id")).toEqual(antes);
      expect(await crudo("SELECT * FROM oauth_identities ORDER BY id")).toEqual(antesIdentidades);
    });

    it("una identidad desconocida tampoco crea usuario ni identidad", async () => {
      await sembrar("not_connected");
      validar.mockResolvedValue(tokensFalsos({ idToken: claimsG("g-nueva"), scope: SCOPE_CON_CALENDARIO }));

      expect(destino(await volver("google"))).toBe("/cuenta?error=calendario_identidad");
      expect((await crudo("SELECT COUNT(*) AS n FROM users"))[0].n).toBe(1);
      expect((await crudo("SELECT COUNT(*) AS n FROM oauth_identities"))[0].n).toBe(1);
      expect((await usuarioSesion()).calendarAuthStatus).toBe("not_connected");
    });

    it("si el usuario destildó el calendario en el consentimiento no cambia nada", async () => {
      await sembrar("not_connected");
      respuesta({ scope: SCOPE_SOLO_LOGIN_GOOGLE });

      expect(destino(await volver("google"))).toBe("/cuenta?error=calendario_no_otorgado&proveedor=google");
      expect(await claros("users", "u1")).toMatchObject({ calendar_auth_status: "not_connected", access_token: null });
    });

    it("un usuario legado (sin identidad) que destilda el calendario no gana una identidad con tokens sin calendario", async () => {
      await sembrar("reauth_required", { tokens: true });
      await t.DB.prepare("DELETE FROM oauth_identities").run();
      respuesta({ scope: SCOPE_SOLO_LOGIN_GOOGLE, refresh: null });

      expect(destino(await volver("google"))).toBe("/cuenta?error=calendario_no_otorgado&proveedor=google");
      expect((await crudo("SELECT COUNT(*) AS n FROM oauth_identities"))[0].n).toBe(0);
      expect(await claros("users", "u1")).toMatchObject({ access_token: "at-viejo", refresh_token: "rt-viejo" });
    });

    it("si el proveedor no informa scopes se confía en lo que este flujo pidió", async () => {
      await sembrar("not_connected");
      respuesta({ scope: null });
      expect(destino(await volver("google"))).toBe("/cuenta?calendario=conectado");
      expect(await claros("users", "u1")).toMatchObject({ calendar_auth_status: "ok", access_token: "at-nuevo" });
    });

    it("sin sesión redirige al login y no intercambia el código", async () => {
      await sembrar("not_connected");
      expect(destino(await volver("google", { sesion: null }))).toBe("/login?error=vinculo_sesion");
      expect(validar).not.toHaveBeenCalled();
    });

    it("con la sesión de otro usuario no conecta nada", async () => {
      await sembrar("not_connected");
      await sembrar("ok", { id: "otro", sub: "g-2" });
      expect(destino(await volver("google", { sesion: "otro" }))).toBe("/cuenta?error=vinculo_sesion");
      expect(validar).not.toHaveBeenCalled();
    });

    describe("proveedor distinto del activo", () => {
      const respuestaMs = () => {
        validar.mockResolvedValue(tokensFalsos({ idToken: { oid: "m-1", tid: "t" }, access: "at-ms", refresh: "rt-ms", scope: "User.Read Calendars.ReadWrite" }));
        vi.stubGlobal("fetch", vi.fn(async () => Response.json({ id: "m-1", displayName: "Ana", mail: "u1@example.com" })));
      };

      it("sin calendario conectado, el proveedor conectado pasa a ser el activo y se guardan sus tokens también en users", async () => {
        await sembrar("not_connected", { ms: true });
        respuestaMs();

        expect(destino(await volver("microsoft"))).toBe("/cuenta?calendario=conectado");

        expect(await claros("users", "u1")).toMatchObject({ provider: "microsoft", provider_id: "m-1", calendar_auth_status: "ok", access_token: "at-ms", refresh_token: "rt-ms" });
        expect(await claros("oauth_identities", "ms-u1")).toMatchObject({ access_token: "at-ms", refresh_token: "rt-ms" });
        // La identidad de Google no se toca
        expect(await claros("oauth_identities", "u1")).toMatchObject({ access_token: null });
      });

      it("con calendario conectado no cambia de proveedor (cambiar de calendario queda fuera de esta versión)", async () => {
        await sembrar("ok", { ms: true, tokens: true });
        respuestaMs();
        const antes = await crudo("SELECT * FROM users");

        expect(destino(await volver("microsoft"))).toBe("/cuenta?error=calendario_otro_proveedor&proveedor=google");
        expect(validar).not.toHaveBeenCalled();
        expect(await crudo("SELECT * FROM users")).toEqual(antes);
      });
    });
  });
});
