// Login liviano (docs/41 D6): iniciar sesión no otorga el calendario, y por eso no puede tocar el que ya hay.
// Lo más delicado es que un usuario que ya conectó su calendario no lo pierda al volver a entrar.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { descifrarFilas, ENV_CON_CLAVE, TOKEN_ENCRYPTION_KEY } from "../../helpers/token-key";
import { encryptToken } from "../../../src/lib/auth/token-crypto";
import { useTestDb } from "../../helpers/use-test-db";
import { apiCtx, silenciarConsola } from "../../helpers/ctx";
import { OAUTH_STATE_SECRET, cookieDeEstado, cookiesEnMemoria } from "../../helpers/oauth-state";
import { SCOPE_CON_CALENDARIO, SCOPE_SOLO_LOGIN_GOOGLE, SCOPE_SOLO_LOGIN_MICROSOFT, tokensFalsos } from "../../helpers/id-token";

const { validar } = vi.hoisted(() => ({ validar: vi.fn() }));
vi.mock("../../../src/lib/auth/providers", () => ({
  createGoogleProvider: () => ({ validateAuthorizationCode: validar }),
  createMicrosoftProvider: () => ({ validateAuthorizationCode: validar }),
  isValidProvider: (p: string) => ["google", "microsoft"].includes(p),
}));

import { GET } from "../../../src/pages/api/auth/callback/[provider]";

describe("callback: login liviano y calendario", () => {
  const t = useTestDb();
  let cookies: ReturnType<typeof cookiesEnMemoria>;

  const entrar = async (provider: "google" | "microsoft", env: Record<string, unknown> = {}) => {
    const { nombre, valor } = await cookieDeEstado({ provider });
    cookies.valores.set(nombre, valor);
    return GET(
      apiCtx({
        url: `https://fisture.test/api/auth/callback/${provider}?code=c&state=st-1`,
        params: { provider },
        env: { ENVIRONMENT: "production", DB: t.DB, OAUTH_STATE_SECRET, TOKEN_ENCRYPTION_KEY, ...env },
        over: { cookies, redirect: (d: string) => new Response(null, { status: 302, headers: { Location: d } }) },
      })
    );
  };
  const respuestaGoogle = (opciones: Parameters<typeof tokensFalsos>[0] = {}) =>
    validar.mockResolvedValue(
      tokensFalsos({
        idToken: { sub: "g-1", email: "ana@example.com", email_verified: true, name: "Ana Nueva", picture: "https://img/ana.png" },
        scope: SCOPE_SOLO_LOGIN_GOOGLE,
        access: "at-liviano",
        refresh: null,
        ...opciones,
      })
    );
  const respuestaMicrosoft = (opciones: Parameters<typeof tokensFalsos>[0] = {}) => {
    validar.mockResolvedValue(tokensFalsos({ idToken: { oid: "m-1", tid: "tenant-1" }, scope: SCOPE_SOLO_LOGIN_MICROSOFT, access: "at-liviano", refresh: null, ...opciones }));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ id: "m-1", displayName: "Beto Nuevo", mail: "beto@example.com" })));
  };

  // Usuario que ya conectó su calendario: tokens cifrados con el AAD de cada fila, en users e identidad
  const sembrar = async (p: "google" | "microsoft", estado = "ok", { legado = false, reconciliado = 777 } = {}) => {
    const providerId = p === "google" ? "g-1" : "m-1";
    const email = p === "google" ? "ana@example.com" : "beto@example.com";
    const access = await encryptToken(ENV_CON_CLAVE, "at-calendario", "u1:access_token");
    const refresh = await encryptToken(ENV_CON_CLAVE, "rt-calendario", "u1:refresh_token");
    await t.DB.prepare(
      "INSERT INTO users (id, email, name, provider, provider_id, access_token, refresh_token, token_expires_at, calendar_auth_status, calendar_reconciled_at) VALUES ('u1', ?1, 'Nombre', ?2, ?3, ?4, ?5, 111, ?6, ?7)"
    )
      .bind(email, p, providerId, access, refresh, estado, reconciliado)
      .run();
    if (!legado) {
      await t.DB.prepare(
        "INSERT INTO oauth_identities (id, user_id, provider, provider_id, email, access_token, refresh_token, token_expires_at) VALUES ('u1', 'u1', ?1, ?2, ?3, ?4, ?5, 111)"
      )
        .bind(p, providerId, email, access, refresh)
        .run();
    }
  };
  const crudo = async (sql: string) => (await t.DB.prepare(sql).all<any>()).results;
  const usuario = async () => (await crudo("SELECT * FROM users"))[0];
  const identidad = async () => (await crudo("SELECT * FROM oauth_identities"))[0];
  const claros = async (fila: any) => (await descifrarFilas([fila]))[0];

  beforeEach(() => {
    silenciarConsola(vi);
    cookies = cookiesEnMemoria();
    validar.mockReset();
  });

  describe("usuario nuevo", () => {
    it.each([
      ["google", respuestaGoogle],
      ["microsoft", respuestaMicrosoft],
    ] as const)("%s: queda not_connected, sin tokens de calendario, y entra igual", async (provider, preparar) => {
      preparar();
      const res = await entrar(provider);

      expect(res.headers.get("Location")).toBe("/ligas");
      expect(await usuario()).toMatchObject({ calendar_auth_status: "not_connected", access_token: null, refresh_token: null, token_expires_at: null });
      expect(await identidad()).toMatchObject({ access_token: null, refresh_token: null, token_expires_at: null });
      expect((await crudo("SELECT COUNT(*) AS n FROM sessions"))[0].n).toBe(1);
    });

    it("si el proveedor otorgó el calendario (el usuario ya lo había dado), queda ok con sus tokens", async () => {
      respuestaGoogle({ scope: SCOPE_CON_CALENDARIO, access: "at-con", refresh: "rt-con" });
      await entrar("google");

      expect(await claros(await usuario())).toMatchObject({ calendar_auth_status: "ok", access_token: "at-con", refresh_token: "rt-con" });
      expect(await claros(await identidad())).toMatchObject({ access_token: "at-con", refresh_token: "rt-con" });
    });
  });

  describe("usuario existente con calendario conectado", () => {
    it.each([
      ["google", respuestaGoogle],
      ["microsoft", respuestaMicrosoft],
    ] as const)("%s: seguir ok y sus tokens cifrados quedan idénticos si el login no otorga calendario", async (provider, preparar) => {
      await sembrar(provider);
      const antesUsuario = await usuario();
      const antesIdentidad = await identidad();
      preparar();

      const res = await entrar(provider);

      expect(res.headers.get("Location")).toBe("/ligas");
      const u = await usuario();
      const i = await identidad();
      // Mismo texto cifrado, byte a byte: no se reescribió nada
      for (const col of ["access_token", "refresh_token", "token_expires_at"]) {
        expect(u[col]).toBe(antesUsuario[col]);
        expect(i[col]).toBe(antesIdentidad[col]);
      }
      expect(u).toMatchObject({ calendar_auth_status: "ok", calendar_reconciled_at: 777 });
      expect(await claros(u)).toMatchObject({ access_token: "at-calendario", refresh_token: "rt-calendario" });
    });

    it("el login liviano sí actualiza el perfil (nombre) y la fecha del último ingreso de la identidad", async () => {
      await sembrar("google");
      respuestaGoogle();
      await entrar("google");

      expect(await usuario()).toMatchObject({ name: "Ana Nueva" });
      expect((await identidad()).last_login_at).not.toBeNull();
    });

    it("si el proveedor otorga el calendario conserva el comportamiento actual: tokens nuevos, ok y vuelve a la cola", async () => {
      await sembrar("google", "ok");
      respuestaGoogle({ scope: SCOPE_CON_CALENDARIO, access: "at-nuevo", refresh: null });

      await entrar("google");

      // El proveedor no reenvió refresh token: se conserva el anterior (D10). Sin refresh nuevo no vuelve a la cola
      expect(await claros(await usuario())).toMatchObject({ access_token: "at-nuevo", refresh_token: "rt-calendario", calendar_auth_status: "ok", calendar_reconciled_at: 777 });
      expect(await claros(await identidad())).toMatchObject({ access_token: "at-nuevo", refresh_token: "rt-calendario" });
    });

    it("con un refresh token nuevo vuelve a ok y a la cola", async () => {
      await sembrar("google", "reauth_required", { reconciliado: 555 });
      respuestaGoogle({ scope: SCOPE_CON_CALENDARIO, access: "at-nuevo", refresh: "rt-nuevo" });
      await entrar("google");
      expect(await claros(await usuario())).toMatchObject({ refresh_token: "rt-nuevo", calendar_auth_status: "ok", calendar_reconciled_at: null });
    });

    it("un usuario legado (sin identidad) conserva los tokens de calendario de users: la identidad nueva los hereda", async () => {
      await sembrar("google", "ok", { legado: true });
      respuestaGoogle();

      await entrar("google");

      expect(await claros(await usuario())).toMatchObject({ access_token: "at-calendario", refresh_token: "rt-calendario", calendar_auth_status: "ok", calendar_reconciled_at: 777 });
      expect(await claros(await identidad())).toMatchObject({ access_token: "at-calendario", refresh_token: "rt-calendario" });
    });
  });

  describe("estados que el login liviano no debe cambiar", () => {
    it("reauth_required sigue reauth_required y no vuelve a la cola", async () => {
      await sembrar("google", "reauth_required", { reconciliado: 555 });
      respuestaGoogle();

      await entrar("google");

      expect(await usuario()).toMatchObject({ calendar_auth_status: "reauth_required", calendar_reconciled_at: 555 });
    });

    it("reauth_required con el scope ya otorgado pero sin refresh token nuevo (Google con include_granted_scopes) no pasa a ok", async () => {
      await sembrar("google", "reauth_required", { reconciliado: 555 });
      respuestaGoogle({ scope: SCOPE_CON_CALENDARIO, access: "at-nuevo", refresh: null });

      await entrar("google");

      expect(await usuario()).toMatchObject({ calendar_auth_status: "reauth_required", calendar_reconciled_at: 555 });
    });

    it("not_connected sigue not_connected y sin tokens", async () => {
      await t.DB.prepare("INSERT INTO users (id, email, name, provider, provider_id, calendar_auth_status) VALUES ('u1', 'ana@example.com', 'Ana', 'google', 'g-1', 'not_connected')").run();
      await t.DB.prepare("INSERT INTO oauth_identities (id, user_id, provider, provider_id, email) VALUES ('u1', 'u1', 'google', 'g-1', 'ana@example.com')").run();
      respuestaGoogle();

      await entrar("google");

      expect(await usuario()).toMatchObject({ calendar_auth_status: "not_connected", access_token: null });
      expect(await identidad()).toMatchObject({ access_token: null, refresh_token: null });
    });
  });

  describe("LOGIN_LIVIANO=off (rollback)", () => {
    it("vuelve al comportamiento de antes aunque el proveedor no informe scopes: reauth_required pasa a ok y se guardan los tokens", async () => {
      await sembrar("google", "reauth_required", { reconciliado: 555 });
      respuestaGoogle({ scope: null, access: "at-off", refresh: "rt-off" });

      await entrar("google", { LOGIN_LIVIANO: "off" });

      expect(await claros(await usuario())).toMatchObject({ calendar_auth_status: "ok", calendar_reconciled_at: null, access_token: "at-off", refresh_token: "rt-off" });
      expect(await claros(await identidad())).toMatchObject({ access_token: "at-off" });
    });

    it("un usuario nuevo queda ok con sus tokens", async () => {
      respuestaGoogle({ scope: null, access: "at-off", refresh: "rt-off" });
      await entrar("google", { LOGIN_LIVIANO: "off" });
      expect(await claros(await usuario())).toMatchObject({ calendar_auth_status: "ok", access_token: "at-off" });
    });
  });

  describe("las reglas de identidad no cambian", () => {
    it("email_en_uso: un login liviano con el email de otra cuenta no abre sesión ni crea nada", async () => {
      await sembrar("microsoft");
      await t.DB.prepare("UPDATE users SET email = 'ana@example.com'").run();
      respuestaGoogle();

      const res = await entrar("google");

      expect(res.headers.get("Location")).toBe("/login?error=email_en_uso");
      expect((await crudo("SELECT COUNT(*) AS n FROM users"))[0].n).toBe(1);
      expect((await crudo("SELECT COUNT(*) AS n FROM oauth_identities"))[0].n).toBe(1);
      expect((await crudo("SELECT COUNT(*) AS n FROM sessions"))[0].n).toBe(0);
    });
  });
});
