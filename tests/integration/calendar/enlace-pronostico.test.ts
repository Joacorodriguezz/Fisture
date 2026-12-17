// docs/41 D8: la línea "Pronosticá" solo entra en los eventos que se crean; los existentes no se reescriben
// y su falta nunca los marca como desactualizados (la reconciliación compara fecha, estado y sede, no la descripción).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTestDb } from "../../helpers/use-test-db";
import { relojFijo } from "../../helpers/clock";
import { ENV_VACIO, seedApp } from "../../helpers/fixtures";
import { calendarHttp } from "../../helpers/calendar-http";
import { calendarSyncs } from "../../../drizzle/schema";
import { markOutdatedEvents, syncMatches } from "../../../src/lib/calendar/sync-service";

const LINEA = "Pronosticá: https://fisture.test/partidos/superclasico#pronostico";

describe.each(["google", "microsoft"])("línea de pronóstico en el calendario (%s)", (provider) => {
  const t = useTestDb();
  let fixtures: Awaited<ReturnType<typeof seedApp>>;
  let http: ReturnType<typeof calendarHttp>;
  relojFijo();
  beforeEach(async () => {
    fixtures = await seedApp(t.db);
    http = calendarHttp();
    vi.stubGlobal("fetch", http.fetch);
  });

  const usuario = () => (provider === "google" ? fixtures.user : fixtures.other);
  const env = (extra: Record<string, string> = {}) => ({ ...ENV_VACIO, PUBLIC_APP_URL: "https://fisture.test", ...extra }) as Env;
  const sincronizar = (e: Env) => syncMatches(t.db, e, usuario(), ["superclasico"]);
  const textoEvento = () => {
    const evento = [...http.events.values()][0];
    return provider === "google" ? evento.description : evento.body.content;
  };

  it("el evento nuevo la lleva con la URL pública del partido", async () => {
    await sincronizar(env());
    expect(textoEvento()).toContain(LINEA);
  });

  it("con PRODE_AMIGOS=off no la lleva", async () => {
    await sincronizar(env({ PRODE_AMIGOS: "off" }));
    expect(textoEvento()).not.toContain("Pronosticá");
  });

  it("un evento existente sin la línea no se reescribe ni queda desactualizado", async () => {
    await sincronizar(env({ PRODE_AMIGOS: "off" }));
    const pedidos = http.requests.length;
    expect(await sincronizar(env())).toEqual([{ matchId: "superclasico", success: true }]);
    expect(http.requests).toHaveLength(pedidos);
    expect(textoEvento()).not.toContain("Pronosticá");
    expect(await markOutdatedEvents(t.db, usuario().id)).toBe(0);
    expect((await t.db.select().from(calendarSyncs))[0].status).toBe("synced");
  });

  it("una actualización por otro motivo no agrega la línea al evento existente", async () => {
    await sincronizar(env({ PRODE_AMIGOS: "off" }));
    await t.DB.prepare("UPDATE matches SET venue = 'Otra sede'").run();
    await markOutdatedEvents(t.db, usuario().id);
    await sincronizar(env());
    expect(http.requests.filter((r) => r.method === "PATCH")).toHaveLength(1);
    expect(textoEvento()).not.toContain("Pronosticá");
  });
});
