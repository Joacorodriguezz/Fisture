// Línea "Pronosticá: <URL del partido>#pronostico" de la descripción de los eventos nuevos y del .ics (docs/41 D8).
// La URL se arma con rutaPublica y la base de PUBLIC_APP_URL; el ancla #pronostico (y no una query) mantiene al
// anónimo en la caché del HTML (docs/35). Con PRODE_AMIGOS=off (docs/41 D12) no hay línea.
import { baseUrl, rutaPublica } from "../seo";
import { prodeAmigosHabilitado } from "../prode/puntos";

export function lineaPronostico(env: { PUBLIC_APP_URL?: string; PRODE_AMIGOS?: string } | undefined, matchId: string): string | undefined {
  if (!env?.PUBLIC_APP_URL || !prodeAmigosHabilitado(env)) return undefined;
  return `Pronosticá: ${baseUrl(env.PUBLIC_APP_URL)}${rutaPublica("partidos", matchId)}#pronostico`;
}

// Descripción de un evento: la competencia, la línea de pronóstico si hay y la firma
export function descripcionEvento(competencia: string, firma: string, pronostico?: string): string {
  return [competencia, ...(pronostico ? [pronostico] : []), firma].join("\n\n");
}
