// ¿Qué scopes otorgó el proveedor en este login? (docs/41 D6). Función pura sobre la respuesta de tokens de Arctic.
import { OAuth2Tokens } from "arctic";
import { describe, expect, it } from "vitest";
import { otorgaCalendario } from "../../../src/lib/auth/identity";

const respuesta = (scope?: string) => new OAuth2Tokens(scope === undefined ? {} : { scope });

describe("otorgaCalendario", () => {
  it.each([
    ["Google con calendar.events", "google", "openid email profile https://www.googleapis.com/auth/calendar.events", true],
    ["Google con el calendario completo", "google", "openid https://www.googleapis.com/auth/calendar", true],
    ["Google solo con login", "google", "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile", false],
    ["Google con un scope parecido (solo lectura)", "google", "openid https://www.googleapis.com/auth/calendar.readonly", false],
    ["Microsoft con Calendars.ReadWrite", "microsoft", "openid profile email User.Read Calendars.ReadWrite offline_access", true],
    ["Microsoft con el scope en minúsculas y con prefijo de Graph", "microsoft", "https://graph.microsoft.com/calendars.readwrite User.Read", true],
    ["Microsoft solo con login", "microsoft", "openid profile email User.Read", false],
    ["Microsoft con Calendars.Read (solo lectura)", "microsoft", "User.Read Calendars.Read", false],
  ] as const)("%s", (_nombre, provider, scope, esperado) => {
    expect(otorgaCalendario(provider, respuesta(scope))).toBe(esperado);
  });

  it.each(["google", "microsoft"] as const)("%s: una respuesta sin scope no cuenta como calendario otorgado", (provider) => {
    expect(otorgaCalendario(provider, respuesta())).toBe(false);
  });

  it("el scope de un proveedor no vale para el otro", () => {
    expect(otorgaCalendario("google", respuesta("Calendars.ReadWrite"))).toBe(false);
    expect(otorgaCalendario("microsoft", respuesta("https://www.googleapis.com/auth/calendar.events"))).toBe(false);
  });
});
