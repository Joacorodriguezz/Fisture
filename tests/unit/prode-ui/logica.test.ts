import { describe, expect, it } from "vitest";
import { desglosePuntos, enlaceInvitacion, formatearCierre, filaPropiaAparte, ladoPorMarcador, mensajeDeError, normalizarRanking, normalizarRespuestaRanking, parsearGol, nuevoGol, sumarGol, minutosHasta, textoPie, textoResultado, textoParaCompartir, partidoCerrado, etiquetaSemana, semanaAnterior, semanaSiguiente, normalizarTabla } from "../../../src/components/prode/logica";

describe("mensajeDeError", () => {
  it("muestra 'Cerró el pronóstico' ante pronostico_cerrado", () => {
    expect(mensajeDeError(409, "pronostico_cerrado")).toBe("Cerró el pronóstico");
  });
  it("traduce sesión vencida y límite de tasa", () => {
    expect(mensajeDeError(401)).toMatch(/sesión/);
    expect(mensajeDeError(429)).toMatch(/Esperá/);
  });
  it("no revela si un código de invitación existe", () => {
    expect(mensajeDeError(404, "Invitación inválida", "unirse")).toBe(mensajeDeError(400, "otra cosa", "unirse"));
  });
  it("no muestra códigos técnicos pero sí textos en español del API", () => {
    expect(mensajeDeError(500, "boom")).toMatch(/Probá de nuevo/);
    expect(mensajeDeError(400, "El nombre debe tener entre 3 y 40", "grupo")).toBe("El nombre debe tener entre 3 y 40");
  });
});

describe("formatearCierre", () => {
  it("usa hora argentina", () => {
    expect(formatearCierre("2026-11-22T21:00:00.000-03:00")).toMatch(/22\/11 21:00 hs$/);
    expect(formatearCierre("2026-11-23T00:00:00.000Z")).toMatch(/22\/11 21:00 hs$/);
  });
  it("devuelve vacío con una fecha inválida", () => {
    expect(formatearCierre("nada")).toBe("");
  });
});

describe("parsearGol", () => {
  it("acepta enteros de 0 a 20", () => {
    expect(parsearGol(" 3 ")).toBe(3);
    expect(parsearGol("20")).toBe(20);
  });
  it("rechaza vacío, negativos, decimales y fuera de rango", () => {
    for (const t of ["", "-1", "1.5", "21", "abc", "100"]) expect(parsearGol(t)).toBeNull();
  });
});

describe("enlaceInvitacion", () => {
  it("arma /prode/unirse/<codigo> sin doble barra", () => {
    expect(enlaceInvitacion("https://fisture.pages.dev/", "abc_-")).toBe("https://fisture.pages.dev/prode/unirse/abc_-");
  });
});

describe("normalizarRanking", () => {
  it("descarta filas mal formadas y tolera cuerpos inválidos", () => {
    expect(normalizarRanking(null)).toEqual([]);
    expect(normalizarRanking({ filas: [{ posicion: 1, nombre: "Ana", puntos: 5, esVos: true }, { nombre: "x" }, 3] })).toEqual([
      { posicion: 1, nombre: "Ana", puntos: 5, esVos: true },
    ]);
  });
});

describe("normalizarRespuestaRanking", () => {
  const ana = { posicion: 1, nombre: "Ana", puntos: 5, esVos: false };
  const yo = { posicion: 130, nombre: "Luis", puntos: 0, exactos: 0, esVos: true };

  it("lee filas, total y yo", () => {
    expect(normalizarRespuestaRanking({ filas: [ana], total: 130, yo })).toEqual({ filas: [ana], total: 130, yo });
  });
  it("tolera cuerpos inválidos, yo mal formado y total ausente", () => {
    expect(normalizarRespuestaRanking(null)).toEqual({ filas: [], total: 0, yo: null });
    expect(normalizarRespuestaRanking({ filas: [ana], yo: { nombre: "x" } })).toEqual({ filas: [ana], total: 1, yo: null });
    expect(normalizarRespuestaRanking({ filas: [ana], total: "7" }).total).toBe(1);
  });
});

describe("ladoPorMarcador (docs/40 R6)", () => {
  it("con ganador devuelve el lado que pasa, sin pedir nada", () => {
    expect(ladoPorMarcador(2, 1)).toBe("home");
    expect(ladoPorMarcador(0, 3)).toBe("away");
  });
  it("con empate devuelve 'empate': ahí hay que elegir quién pasa", () => {
    expect(ladoPorMarcador(1, 1)).toBe("empate");
    expect(ladoPorMarcador(0, 0)).toBe("empate");
  });
  it("sin los dos goles cargados no hay nada que mostrar", () => {
    expect(ladoPorMarcador(null, 1)).toBeNull();
    expect(ladoPorMarcador(1, null)).toBeNull();
  });
});

describe("desglosePuntos", () => {
  it("muestra marcador + extra cuando hay extra", () => {
    expect(desglosePuntos(3, 1)).toBe("3 + 1");
    expect(desglosePuntos(0, 1)).toBe("0 + 1");
  });
  it("sin extra no hay desglose", () => {
    expect(desglosePuntos(3, 0)).toBeNull();
    expect(desglosePuntos(0, 0)).toBeNull();
  });
});

describe("textoResultado (partido terminado)", () => {
  it("con resultado muestra el marcador a 90' y quién pasó", () => {
    expect(textoResultado({ local: 1, visitante: 1 }, "Boca")).toBe("Resultado: 1 - 1. Pasó: Boca. ");
  });
  it("sin resultado que puntúe no muestra nada", () => {
    expect(textoResultado(null, null)).toBe("");
    expect(textoResultado({ local: 1, visitante: 1 }, null)).toBe("");
    expect(textoResultado(null, "Boca")).toBe("");
  });
});

describe("mensajeDeError de quién pasa", () => {
  it("pide elegir el equipo ante falta_quien_pasa", () => {
    expect(mensajeDeError(400, "falta_quien_pasa")).toMatch(/qué equipo pasa/);
  });
});

describe("filaPropiaAparte", () => {
  const visible = { posicion: 1, nombre: "Ana", puntos: 5, esVos: false };
  const yo = { posicion: 130, nombre: "Luis", puntos: 0, esVos: true };

  it("devuelve yo cuando no está entre las filas visibles", () => {
    expect(filaPropiaAparte([visible], yo)).toEqual(yo);
  });
  it("no la repite si ya está visible o si no hay yo", () => {
    expect(filaPropiaAparte([visible, { ...yo, posicion: 2 }], yo)).toBeNull();
    expect(filaPropiaAparte([visible], null)).toBeNull();
  });
});

describe("botones de goles y cierre", () => {
  it("nuevoGol parte de vacío y acota a 0..20", () => {
    expect(nuevoGol(1, "")).toBe("0");
    expect(nuevoGol(-1, "")).toBe("0");
    expect(nuevoGol(1, "2")).toBe("3");
    expect(nuevoGol(-1, "0")).toBe("0");
    expect(nuevoGol(1, "20")).toBe("20");
  });

  it("sumarGol deja en 0 el otro lado si estaba vacío", () => {
    const calls: string[] = [];
    sumarGol(1, "", "", (v) => calls.push(`a${v}`), (v) => calls.push(`b${v}`));
    expect(calls).toEqual(["a0", "b0"]);
    const c2: string[] = [];
    sumarGol(1, "1", "3", (v) => c2.push(`a${v}`), (v) => c2.push(`b${v}`));
    expect(c2).toEqual(["a2"]);
  });

  it("minutosHasta redondea hacia arriba y no baja de 0", () => {
    const t = Date.UTC(2026, 10, 22, 20, 0, 0);
    expect(minutosHasta(new Date(t + 61_000).toISOString(), t)).toBe(2);
    expect(minutosHasta(new Date(t - 5_000).toISOString(), t)).toBe(0);
    expect(minutosHasta("no-es-fecha", t)).toBe(0);
  });
});

describe("textoPie", () => {
  const base = { editable: true, guardado: true, sinCambios: true, sinElegir: false };
  it("pide elegir quién pasa con un empate sin elegir, guardado o nuevo", () => {
    expect(textoPie({ ...base, sinElegir: true })).toBe("Elegí qué equipo pasa.");
    expect(textoPie({ ...base, guardado: false, sinCambios: false, sinElegir: true })).toBe("Elegí qué equipo pasa.");
  });
  it("sin empate pendiente, informa lo guardado", () => {
    expect(textoPie(base)).toBe("Podés cambiarlo hasta que empiece");
    expect(textoPie({ ...base, sinCambios: false })).toBe("Cambios sin guardar");
    expect(textoPie({ ...base, guardado: false, sinCambios: false })).toBe("Todavía no pronosticaste");
  });
  it("una tarjeta que no se edita no muestra pie", () => {
    expect(textoPie({ ...base, editable: false, sinElegir: true })).toBe("");
  });
});

describe("textoParaCompartir", () => {
  // Martes 20/10/2026 00:00 ART a lunes 26/10 (hasta es exclusivo: martes 27/10 00:00 ART)
  const semana = { desde: Date.parse("2026-10-20T03:00:00Z"), hasta: Date.parse("2026-10-27T03:00:00Z") };
  const fila = (posicion: number, nombre: string, puntos: number) => ({ posicion, nombre, puntos, esVos: false });
  const opciones = { grupo: "Amigos del barrio", semana, enlace: "https://fisture.test/prode/grupos/g1" };

  it("arma el título con el grupo y la semana de martes a lunes, y las posiciones compartidas", () => {
    const texto = textoParaCompartir([fila(1, "Ana", 9), fila(2, "Álvaro", 5), fila(2, "beto", 5), fila(4, "Luis", 1)], opciones);
    expect(texto.split("\n")).toEqual([
      "Prode Amigos del barrio - semana 20/10 a 26/10",
      "1. Ana - 9 pts",
      "2. Álvaro - 5 pts",
      "2. beto - 5 pts",
      "4. Luis - 1 pt",
      "Mirá la tabla completa: https://fisture.test/prode/grupos/g1",
    ]);
  });
  it("sin semana es la tabla general", () => {
    expect(textoParaCompartir([fila(1, "Ana", 3)], { ...opciones, semana: null }).split("\n")[0]).toBe("Prode Amigos del barrio - tabla general");
  });
  it("muestra solo los 10 primeros y cuántos quedan afuera", () => {
    const tabla = Array.from({ length: 13 }, (_, i) => fila(i + 1, `Jugador ${i + 1}`, 20 - i));
    const lineas = textoParaCompartir(tabla, opciones).split("\n");
    expect(lineas).toContain("10. Jugador 10 - 11 pts");
    expect(lineas.some((l) => l.includes("Jugador 11"))).toBe(false);
    expect(lineas).toContain("y 3 más");
  });
  it("una tabla vacía no inventa filas", () => {
    expect(textoParaCompartir([], opciones)).not.toMatch(/\d\. /);
  });
  it("lleva el link del grupo y nunca un código de invitación", () => {
    const texto = textoParaCompartir([fila(1, "Ana", 3)], opciones);
    expect(texto).toContain("/prode/grupos/g1");
    expect(texto).not.toContain("/prode/unirse");
  });
});

describe("partidoCerrado", () => {
  const ahora = Date.parse("2026-10-21T15:00:00Z");
  it("cierra al llegar la hora o si ya no está sin empezar", () => {
    expect(partidoCerrado("2026-10-21T16:00:00Z", "scheduled", ahora)).toBe(false);
    expect(partidoCerrado("2026-10-21T15:00:00Z", "scheduled", ahora)).toBe(true);
    expect(partidoCerrado("2026-10-21T16:00:00Z", "live", ahora)).toBe(true);
    expect(partidoCerrado("2026-10-21T16:00:00Z", "finished", ahora)).toBe(true);
  });
});

describe("navegación de semanas", () => {
  const DIA = 86_400_000;
  const semana = { desde: Date.parse("2026-10-20T03:00:00Z"), hasta: Date.parse("2026-10-27T03:00:00Z") };
  it("etiqueta la semana de martes a lunes", () => {
    expect(etiquetaSemana(semana)).toBe("20/10 a 26/10");
    // Cambio de año
    expect(etiquetaSemana({ desde: Date.parse("2026-12-29T03:00:00Z"), hasta: Date.parse("2027-01-05T03:00:00Z") })).toBe("29/12 a 04/01");
  });
  it("la anterior cae dentro de la semana previa", () => {
    expect(semanaAnterior(semana)).toBe(semana.desde - 1);
  });
  it("la siguiente es el inicio de la próxima semana, salvo que sea futura", () => {
    expect(semanaSiguiente(semana, semana.hasta)).toBe(semana.hasta); // la próxima ya empezó
    expect(semanaSiguiente(semana, semana.hasta - 1)).toBeNull(); // todavía es la semana actual
    expect(semanaSiguiente(semana, semana.desde + 2 * DIA)).toBeNull();
  });
});

describe("normalizarTabla", () => {
  const cuerpo = {
    alcance: "semana",
    semana: { desde: 1, hasta: 2 },
    total: 2,
    filas: [{ posicion: 1, nombre: "Ana", puntos: 7, exactos: 2, aciertos: 2, esVos: true }, { nombre: "roto" }],
    partidos: [
      { id: "m1", local: "River", visitante: "Boca", inicio: "2026-10-20T18:00:00.000Z", status: "finished", resultado: { local: 2, visitante: 1 } },
      { id: 3 },
    ],
  };
  it("descarta lo que no tiene forma y conserva lo demás", () => {
    const t = normalizarTabla(cuerpo);
    expect(t.filas).toEqual([{ posicion: 1, nombre: "Ana", puntos: 7, exactos: 2, aciertos: 2, esVos: true }]);
    expect(t.partidos).toEqual([cuerpo.partidos[0]]);
    expect(t.semana).toEqual({ desde: 1, hasta: 2 });
  });
  it("tolera cualquier cosa", () => {
    expect(normalizarTabla(null)).toEqual({ semana: null, filas: [], partidos: [] });
    expect(normalizarTabla({ semana: { desde: "x" } }).semana).toBeNull();
  });
});
