// ID tokens falsos (JWT sin firma válida) para simular lo que devuelve el proveedor en los tests.
// Arctic solo decodifica el payload (decodeIdToken): la firma se verifica en el intercambio del code, que se mockea.

function base64Url(texto: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(texto)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function idToken(claims: Record<string, unknown>): string {
  return `${base64Url(JSON.stringify({ alg: "none", typ: "JWT" }))}.${base64Url(JSON.stringify(claims))}.firma`;
}

// Scopes que devuelve el proveedor (docs/41 D6). Por defecto los tests simulan que se otorgó el calendario, que es lo que
// pasaba siempre antes del login liviano; los del login liviano piden SCOPE_SOLO_LOGIN_* o `scope: null` (sin el campo)
export const SCOPE_CON_CALENDARIO = "openid email profile User.Read Calendars.ReadWrite offline_access https://www.googleapis.com/auth/calendar.events";
export const SCOPE_SOLO_LOGIN_GOOGLE = "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile";
export const SCOPE_SOLO_LOGIN_MICROSOFT = "openid profile email User.Read";

// Lo que devuelve validateAuthorizationCode (la parte que usa la app)
export function tokensFalsos(
  opciones: { idToken?: Record<string, unknown> | null; access?: string; refresh?: string | null; expira?: Date; scope?: string | null } = {}
) {
  const { idToken: claims, access = "at-1", refresh = "rt-1", expira = new Date("2027-01-01T00:00:00Z"), scope = SCOPE_CON_CALENDARIO } = opciones;
  return {
    hasScopes: () => scope !== null,
    scopes: () => {
      if (scope === null) throw new Error("Missing or invalid 'scope' field");
      return scope.split(" ");
    },
    accessToken: () => access,
    refreshToken: () => {
      if (refresh === null) throw new Error("Missing or invalid 'refresh_token' field");
      return refresh;
    },
    accessTokenExpiresAt: () => expira,
    idToken: () => {
      if (!claims) throw new Error("Missing or invalid 'id_token' field");
      return idToken(claims);
    },
  };
}
