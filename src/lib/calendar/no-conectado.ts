// Usuarios que entraron con el login liviano y todavía no conectaron el calendario (docs/41 D6).
// Las acciones que escriben en un calendario no llaman al proveedor: responden este 409 y la UI ofrece
// "Conectar calendario" (/api/auth/calendario/[provider]).
import type { users } from "../../../drizzle/schema";

export const CALENDARIO_NO_CONECTADO = "calendario_no_conectado";

type UsuarioConCalendario = Pick<typeof users.$inferSelect, "calendarAuthStatus" | "provider">;

export const calendarioNoConectado = (user: Pick<UsuarioConCalendario, "calendarAuthStatus">): boolean => user.calendarAuthStatus === "not_connected";

// `provider` es el del calendario activo: la UI arma con él el enlace para conectarlo
export function respuestaCalendarioNoConectado(user: Pick<UsuarioConCalendario, "provider">): Response {
  return Response.json(
    { error: CALENDARIO_NO_CONECTADO, message: "Todavía no conectaste tu calendario.", provider: user.provider },
    { status: 409 }
  );
}
