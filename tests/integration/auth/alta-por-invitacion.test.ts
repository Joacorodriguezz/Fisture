// Altas que llegan por una invitación al prode (docs/41 §3.4): el primer login con `next` a /prode/unirse/...
// deja `users.signup_source = 'invitacion'`. Solo el alta; un usuario que ya existe no cambia.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TOKEN_ENCRYPTION_KEY } from "../../helpers/token-key";
import { useTestDb } from "../../helpers/use-test-db";
import { apiCtx, silenciarConsola } from "../../helpers/ctx";
import { OAUTH_STATE_SECRET, cookieDeEstado, cookiesEnMemoria } from "../../helpers/oauth-state";
import { SCOPE_SOLO_LOGIN_GOOGLE, tokensFalsos } from "../../helpers/id-token";

const { validar } = vi.hoisted(() => ({ validar: vi.fn() }));
vi.mock("../../../src/lib/auth/providers", () => ({
  createGoogleProvider: () => ({ validateAuthorizationCode: validar }),
  createMicrosoftProvider: () => ({ validateAuthorizationCode: validar }),
  isValidProvider: (p: string) => ["google", "microsoft"].includes(p),
}));

import { GET } from "../../../src/pages/api/auth/callback/[provider]";

describe("callback: origen del alta", () => {
  const t = useTestDb();
  let cookies: ReturnType<typeof cookiesEnMemoria>;

  const entrar = async (next: string | null) => {
    const { nombre, valor } = await cookieDeEstado({ provider: "google", next });
    cookies.valores.set(nombre, valor);
    return GET(
      apiCtx({
        url: "https://fisture.test/api/auth/callback/google?code=c&state=st-1",
        params: { provider: "google" },
        env: { ENVIRONMENT: "production", DB: t.DB, OAUTH_STATE_SECRET, TOKEN_ENCRYPTION_KEY },
        over: { cookies, redirect: (d: string) => new Response(null, { status: 302, headers: { Location: d } }) },
      })
    );
  };
  const origen = async () => (await t.DB.prepare("SELECT signup_source AS s FROM users WHERE id <> 'dueno'").all<{ s: string | null }>()).results.map((r) => r.s);

  beforeEach(() => {
    silenciarConsola(vi);
    cookies = cookiesEnMemoria();
    validar.mockReset();
    validar.mockResolvedValue(
      tokensFalsos({ idToken: { sub: "g-1", email: "ana@example.com", email_verified: true, name: "Ana" }, scope: SCOPE_SOLO_LOGIN_GOOGLE, access: "at", refresh: null })
    );
  });

  // Un grupo real con el código de la invitación: solo un código que existe marca el alta
  const sembrarGrupo = async () => {
    await t.DB.prepare("INSERT INTO users (id, email, name, provider, provider_id) VALUES ('dueno', 'dueno@example.com', 'Dueño', 'google', 'g-dueno')").run();
    await t.DB.prepare("INSERT INTO prode_groups (id, name, invite_code, owner_id, created_at) VALUES ('g1', 'Grupo', 'ABCD2345', 'dueno', 1)").run();
  };

  it("el alta con next a /prode/unirse/<codigo> queda como invitacion", async () => {
    await sembrarGrupo();
    expect((await entrar("/prode/unirse/ABCD2345")).headers.get("Location")).toBe("/prode/unirse/ABCD2345");
    expect(await origen()).toEqual(["invitacion"]);
  });

  it("un código que no existe (o una ruta que no es exactamente la invitación) no cuenta como invitación", async () => {
    await sembrarGrupo();
    await entrar("/prode/unirse/NOEXISTE");
    cookies = cookiesEnMemoria();
    validar.mockResolvedValue(
      tokensFalsos({ idToken: { sub: "g-2", email: "beto@example.com", email_verified: true, name: "Beto" }, scope: SCOPE_SOLO_LOGIN_GOOGLE, access: "at", refresh: null })
    );
    await entrar("/prode/unirse/ABCD2345/otra");
    expect(await origen()).toEqual([null, null]);
  });

  it("un alta sin next o con otro destino queda sin origen", async () => {
    await entrar("/partidos/superclasico#pronostico");
    expect(await origen()).toEqual([null]);
  });

  it("un usuario que ya existía no cambia al volver por una invitación", async () => {
    await sembrarGrupo();
    await entrar(null);
    cookies = cookiesEnMemoria();
    await entrar("/prode/unirse/ABCD2345");
    expect(await origen()).toEqual([null]);
  });
});
