// docs/41 D8: la descripción de los eventos nuevos y el .ics suman "Pronosticá: <URL del partido>#pronostico".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lineaPronostico } from "../../../src/lib/calendar/enlace-pronostico";
import { formatMatchForGoogle } from "../../../src/lib/calendar/google";
import { formatMatchForMicrosoft } from "../../../src/lib/calendar/microsoft";
import { matchToIcsEvent } from "../../../src/lib/calendar/ics-match";
import { generateICS } from "../../../src/lib/calendar/ics";
import { getClient, type MatchDetail } from "../../../src/lib/calendar/clients";

const LINEA = "Pronosticá: https://fisture.com/partidos/m1#pronostico";
const fecha = new Date("2026-10-25T20:00:00Z");

describe("lineaPronostico", () => {
  it("arma la URL pública del partido (rutaPublica) con la base de PUBLIC_APP_URL", () => {
    expect(lineaPronostico({ PUBLIC_APP_URL: "https://fisture.com" }, "m1")).toBe(LINEA);
  });

  it("tolera la barra final de la base y codifica el id como rutaPublica", () => {
    expect(lineaPronostico({ PUBLIC_APP_URL: "https://fisture.com/" }, "m1")).toBe(LINEA);
    expect(lineaPronostico({ PUBLIC_APP_URL: "https://fisture.com" }, "espn:a b")).toBe("Pronosticá: https://fisture.com/partidos/espn%3Aa%20b#pronostico");
  });

  it("con PRODE_AMIGOS=off no hay línea", () => {
    expect(lineaPronostico({ PUBLIC_APP_URL: "https://fisture.com", PRODE_AMIGOS: "off" }, "m1")).toBeUndefined();
    expect(lineaPronostico({ PUBLIC_APP_URL: "https://fisture.com", PRODE_AMIGOS: " OFF " }, "m1")).toBeUndefined();
  });

  it("sin PUBLIC_APP_URL no hay línea (nunca una URL relativa)", () => {
    expect(lineaPronostico({}, "m1")).toBeUndefined();
  });
});

describe("descripción de los eventos", () => {
  it("Google: con la línea la suma entre la competencia y la firma; sin ella, queda como siempre", () => {
    expect(formatMatchForGoogle("Boca", "River", "Liga", fecha, null, [], "scheduled", LINEA).description).toBe(`Liga\n\n${LINEA}\n\nAgregado con FISTURE - Fixture Sync`);
    expect(formatMatchForGoogle("Boca", "River", "Liga", fecha, null, []).description).toBe("Liga\n\nAgregado con FISTURE - Fixture Sync");
  });

  it("Microsoft: con la línea la suma al cuerpo; sin ella, queda como siempre", () => {
    expect(formatMatchForMicrosoft("Boca", "River", "Liga", fecha, null, [], "scheduled", LINEA).body?.content).toBe(`Liga\n\n${LINEA}\n\nAgregado con FISTURE - Fixture Sync`);
    expect(formatMatchForMicrosoft("Boca", "River", "Liga", fecha, null, []).body?.content).toBe("Liga\n\nAgregado con FISTURE - Fixture Sync");
  });

  it(".ics: la descripción lleva la línea; sin ella, queda como siempre", () => {
    const partido = { id: "m1", dateTime: fecha, venue: null, status: "scheduled", updatedAt: null };
    const con = generateICS([matchToIcsEvent(partido, "Boca", "River", "Liga", LINEA)]);
    expect(con).toContain("DESCRIPTION:Liga\\n\\nPronosticá: https://fisture.com/partidos/m1#pronostico\\n\\nGenerado con FISTURE");
    expect(generateICS([matchToIcsEvent(partido, "Boca", "River", "Liga")])).toContain("DESCRIPTION:Liga\\n\\nGenerado con FISTURE");
  });
});

describe("los clientes la usan solo al crear", () => {
  const fetchMock = vi.fn();
  const prefs = { reminder60: true, reminder15: true, theme: "papel" as const };
  const partido = { match: { id: "m1", dateTime: fecha, venue: null, status: "scheduled" }, homeTeam: { name: "Boca" }, awayTeam: { name: "River" }, league: { name: "Liga" } } as unknown as MatchDetail;
  const cuerpo = (i: number) => JSON.parse((fetchMock.mock.calls[i] as [string, RequestInit])[1].body as string);
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async () => Response.json({ id: "e1", value: [] }));
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("Google: crear con la línea la manda en la descripción", async () => {
    await getClient("google").create("tok", partido, prefs, { userId: "u1", pronostico: LINEA });
    expect(cuerpo(0).description).toContain(LINEA);
  });

  it("Google: crear sin la línea no la manda", async () => {
    await getClient("google").create("tok", partido, prefs, { userId: "u1" });
    expect(cuerpo(0).description).not.toContain("Pronosticá");
  });

  it("Google: actualizar nunca toca la descripción (es del usuario, docs/17 D3)", async () => {
    await getClient("google").update("tok", "e1", partido, prefs);
    expect(cuerpo(0)).not.toHaveProperty("description");
  });

  it("Microsoft: crear con la línea la manda en el cuerpo", async () => {
    await getClient("microsoft").create("tok", partido, prefs, { userId: "u1", pronostico: LINEA });
    expect(cuerpo(1).body.content).toContain(LINEA);
  });
});
