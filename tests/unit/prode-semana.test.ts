// Semana Fisture (docs/41 D4): de martes 00:00 a lunes 23:59:59.999 en hora argentina (UTC-3, sin horario de verano).
import { describe, expect, it } from "vitest";
import { semanaFisture } from "../../src/lib/prode/horario";

const ms = (iso: string) => new Date(iso).getTime();
const iso = (n: number) => new Date(n).toISOString();

describe("semanaFisture", () => {
  it("el martes 00:00 ART abre la semana y dura siete días exactos", () => {
    const s = semanaFisture(ms("2026-12-15T03:00:00.000Z"));
    expect(iso(s.desde)).toBe("2026-12-15T03:00:00.000Z");
    expect(iso(s.hasta)).toBe("2026-12-22T03:00:00.000Z");
  });

  it("el lunes 23:59:59.999 ART todavía es de la semana que empezó el martes anterior", () => {
    const s = semanaFisture(ms("2026-12-22T02:59:59.999Z"));
    expect(iso(s.desde)).toBe("2026-12-15T03:00:00.000Z");
    expect(iso(s.hasta)).toBe("2026-12-22T03:00:00.000Z");
  });

  it("el martes 00:00:00.000 ART ya es la semana siguiente", () => {
    const s = semanaFisture(ms("2026-12-22T03:00:00.000Z"));
    expect(iso(s.desde)).toBe("2026-12-22T03:00:00.000Z");
  });

  it("la madrugada del martes en UTC (lunes a la noche en Argentina) cae en la semana anterior", () => {
    const s = semanaFisture(ms("2026-12-15T02:00:00.000Z")); // lunes 23:00 ART
    expect(iso(s.desde)).toBe("2026-12-08T03:00:00.000Z");
    expect(iso(s.hasta)).toBe("2026-12-15T03:00:00.000Z");
  });

  it("un viernes, un sábado y un domingo comparten la semana del martes anterior", () => {
    for (const dia of ["2026-12-18T22:00:00.000Z", "2026-12-19T15:00:00.000Z", "2026-12-20T23:00:00.000Z"]) {
      expect(iso(semanaFisture(ms(dia)).desde)).toBe("2026-12-15T03:00:00.000Z");
    }
  });

  it("cruza el año: la semana que empieza el 29/12 incluye el 1 y el 4 de enero", () => {
    for (const dia of ["2026-12-29T03:00:00.000Z", "2027-01-01T12:00:00.000Z", "2027-01-05T02:59:59.999Z"]) {
      const s = semanaFisture(ms(dia));
      expect(iso(s.desde)).toBe("2026-12-29T03:00:00.000Z");
      expect(iso(s.hasta)).toBe("2027-01-05T03:00:00.000Z");
    }
  });

  it("hasta es exclusivo: contiene a ms y no al instante hasta", () => {
    const x = ms("2026-12-17T20:00:00.000Z");
    const s = semanaFisture(x);
    expect(s.desde <= x && x < s.hasta).toBe(true);
    expect(semanaFisture(s.hasta).desde).toBe(s.hasta);
  });
});
