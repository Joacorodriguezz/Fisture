// docs/41 D10: borrador local de pronósticos del invitado (localStorage), tolerante a datos rotos y a storage bloqueado.
import { describe, expect, it } from "vitest";
import { CLAVE_BORRADOR, MAX_ENVIO, MAX_GRUPOS_BORRADOR, almacenDisponible, enviarBorrador, guardarEnBorrador, leerBorrador, limpiarBorrador, quitarDelBorrador, type EntradaBorrador } from "../../../src/lib/prode/borrador";

function almacenFalso(inicial: Record<string, string> = {}) {
  const datos = new Map(Object.entries(inicial));
  return {
    datos,
    getItem: (k: string) => datos.get(k) ?? null,
    setItem: (k: string, v: string) => void datos.set(k, v),
    removeItem: (k: string) => void datos.delete(k),
  };
}

const bloqueado = {
  getItem: () => { throw new Error("SecurityError"); },
  setItem: () => { throw new Error("QuotaExceededError"); },
  removeItem: () => { throw new Error("SecurityError"); },
};

const entrada = (matchId: string, golesLocal = 1, golesVisitante = 0, extra: Partial<EntradaBorrador> = {}): EntradaBorrador => ({ matchId, golesLocal, golesVisitante, titulo: `${matchId} vs otro`, ...extra });
const CODIGO = "A".repeat(22);
const OTRO = "B".repeat(22);

describe("borrador de pronósticos del invitado", () => {
  it("la clave está versionada", () => {
    expect(CLAVE_BORRADOR).toBe("fisture:prode:borrador:v1");
  });

  it("sin nada guardado lee una lista vacía", () => {
    expect(leerBorrador(CODIGO, almacenFalso())).toEqual([]);
  });

  it("guarda y lee, y volver a guardar el mismo partido lo reemplaza", () => {
    const a = almacenFalso();
    expect(guardarEnBorrador(CODIGO, entrada("m1", 2, 1), a)).toBe(true);
    expect(guardarEnBorrador(CODIGO, entrada("m2", 0, 0, { pasa: "home" }), a)).toBe(true);
    expect(guardarEnBorrador(CODIGO, entrada("m1", 3, 3), a)).toBe(true);
    expect(leerBorrador(CODIGO, a)).toEqual([entrada("m2", 0, 0, { pasa: "home" }), entrada("m1", 3, 3)]);
  });

  it("separa por código de grupo", () => {
    const a = almacenFalso();
    guardarEnBorrador(CODIGO, entrada("m1"), a);
    guardarEnBorrador(OTRO, entrada("m2"), a);
    expect(leerBorrador(CODIGO, a).map((e) => e.matchId)).toEqual(["m1"]);
    expect(leerBorrador(OTRO, a).map((e) => e.matchId)).toEqual(["m2"]);
  });

  it("quitar saca solo esos partidos y limpiar borra el grupo sin tocar a los otros", () => {
    const a = almacenFalso();
    for (const id of ["m1", "m2", "m3"]) guardarEnBorrador(CODIGO, entrada(id), a);
    guardarEnBorrador(OTRO, entrada("x"), a);
    quitarDelBorrador(CODIGO, ["m1", "m3"], a);
    expect(leerBorrador(CODIGO, a).map((e) => e.matchId)).toEqual(["m2"]);
    limpiarBorrador(CODIGO, a);
    expect(leerBorrador(CODIGO, a)).toEqual([]);
    expect(leerBorrador(OTRO, a)).toHaveLength(1);
  });

  it("al vaciarse el último grupo no deja la clave", () => {
    const a = almacenFalso();
    guardarEnBorrador(CODIGO, entrada("m1"), a);
    limpiarBorrador(CODIGO, a);
    expect(a.datos.has(CLAVE_BORRADOR)).toBe(false);
  });

  it("JSON roto o de otra forma se ignora sin lanzar", () => {
    for (const crudo of ["{no es json", "null", "[]", '"texto"', JSON.stringify({ v: 2, grupos: {} }), JSON.stringify({ v: 1, grupos: [] })]) {
      const a = almacenFalso({ [CLAVE_BORRADOR]: crudo });
      expect(leerBorrador(CODIGO, a)).toEqual([]);
      // y se puede volver a escribir encima
      expect(guardarEnBorrador(CODIGO, entrada("m1"), a)).toBe(true);
      expect(leerBorrador(CODIGO, a)).toHaveLength(1);
    }
  });

  it("descarta entradas inválidas y conserva las válidas", () => {
    const buenas = entrada("ok", 2, 2, { pasa: "away" });
    const crudo = JSON.stringify({
      v: 1,
      grupos: {
        [CODIGO]: [
          buenas,
          { matchId: "", golesLocal: 1, golesVisitante: 1, titulo: "x" },
          { matchId: "neg", golesLocal: -1, golesVisitante: 1, titulo: "x" },
          { matchId: "grande", golesLocal: 21, golesVisitante: 1, titulo: "x" },
          { matchId: "dec", golesLocal: 1.5, golesVisitante: 1, titulo: "x" },
          { matchId: "str", golesLocal: "1", golesVisitante: 1, titulo: "x" },
          { matchId: "pasa", golesLocal: 1, golesVisitante: 1, titulo: "x", pasa: "otro" },
          { matchId: "sin-titulo", golesLocal: 1, golesVisitante: 1 },
          { matchId: "titulo-largo", golesLocal: 1, golesVisitante: 1, titulo: "x".repeat(201) },
          "texto",
          null,
        ],
      },
    });
    expect(leerBorrador(CODIGO, almacenFalso({ [CLAVE_BORRADOR]: crudo }))).toEqual([buenas]);
  });

  it("storage bloqueado: nada lanza, guardar avisa con false y leer da vacío", () => {
    expect(leerBorrador(CODIGO, bloqueado)).toEqual([]);
    expect(guardarEnBorrador(CODIGO, entrada("m1"), bloqueado)).toBe(false);
    expect(() => quitarDelBorrador(CODIGO, ["m1"], bloqueado)).not.toThrow();
    expect(() => limpiarBorrador(CODIGO, bloqueado)).not.toThrow();
  });

  it("sin storage (null) tampoco lanza", () => {
    expect(leerBorrador(CODIGO, null)).toEqual([]);
    expect(guardarEnBorrador(CODIGO, entrada("m1"), null)).toBe(false);
  });

  it("acota la cantidad de grupos guardados: el más viejo se va", () => {
    const a = almacenFalso();
    const codigos = Array.from({ length: MAX_GRUPOS_BORRADOR + 1 }, (_, i) => String(i).padStart(22, "0"));
    for (const c of codigos) guardarEnBorrador(c, entrada("m"), a);
    expect(leerBorrador(codigos[0], a)).toEqual([]);
    expect(leerBorrador(codigos[codigos.length - 1], a)).toHaveLength(1);
  });
});

describe("enviar el borrador al volver del login", () => {
  const respuesta = (status: number, cuerpo: unknown = {}) => new Response(JSON.stringify(cuerpo), { status });
  const cargar = (a: ReturnType<typeof almacenFalso>, ids: string[]) => ids.forEach((id) => guardarEnBorrador(CODIGO, entrada(id, 2, 1), a));

  it("manda un PUT por partido con el cuerpo normal y borra lo guardado", async () => {
    const a = almacenFalso();
    guardarEnBorrador(CODIGO, entrada("m1", 2, 1), a);
    guardarEnBorrador(CODIGO, entrada("m2", 1, 1, { pasa: "away" }), a);
    const llamadas: { url: string; init: RequestInit }[] = [];
    const r = await enviarBorrador(CODIGO, async (url, init) => { llamadas.push({ url: String(url), init: init! }); return respuesta(200); }, a);
    expect(llamadas.map((l) => [l.url, l.init.method, JSON.parse(String(l.init.body))])).toEqual([
      ["/api/prode/pronosticos", "PUT", { matchId: "m1", homeGoals: 2, awayGoals: 1 }],
      ["/api/prode/pronosticos", "PUT", { matchId: "m2", homeGoals: 1, awayGoals: 1, pasa: "away" }],
    ]);
    expect(new Headers(llamadas[0].init.headers).get("Content-Type")).toBe("application/json");
    expect(r.guardados.map((e) => e.matchId)).toEqual(["m1", "m2"]);
    expect(r.noGuardados).toEqual([]);
    expect(r.pendientes).toBe(0);
    expect(leerBorrador(CODIGO, a)).toEqual([]);
  });

  it("un partido cerrado (409) y otro error no reintentable se informan y salen del borrador", async () => {
    const a = almacenFalso();
    cargar(a, ["ok", "cerrado", "invalido"]);
    const r = await enviarBorrador(CODIGO, async (_u, init) => {
      const id = JSON.parse(String(init!.body)).matchId;
      if (id === "cerrado") return respuesta(409, { error: "pronostico_cerrado" });
      if (id === "invalido") return respuesta(404, { error: "partido_inexistente" });
      return respuesta(200);
    }, a);
    expect(r.guardados.map((e) => e.matchId)).toEqual(["ok"]);
    expect(r.noGuardados.map((n) => [n.entrada.matchId, n.motivo])).toEqual([["cerrado", "cerrado"], ["invalido", "error"]]);
    expect(r.pendientes).toBe(0);
    expect(leerBorrador(CODIGO, a)).toEqual([]);
  });

  it("un 429 corta el envío y deja el resto en el borrador para reintentar", async () => {
    const a = almacenFalso();
    cargar(a, ["m1", "m2", "m3"]);
    let n = 0;
    const r = await enviarBorrador(CODIGO, async () => (++n === 2 ? respuesta(429) : respuesta(200)), a);
    expect(n).toBe(2);
    expect(r.guardados.map((e) => e.matchId)).toEqual(["m1"]);
    expect(r.pendientes).toBe(2);
    expect(leerBorrador(CODIGO, a).map((e) => e.matchId)).toEqual(["m2", "m3"]);
  });

  it("un 5xx o un fallo de red deja ese partido pendiente y sigue con los demás", async () => {
    const a = almacenFalso();
    cargar(a, ["m1", "m2", "m3"]);
    const r = await enviarBorrador(CODIGO, async (_u, init) => {
      const id = JSON.parse(String(init!.body)).matchId;
      if (id === "m1") throw new TypeError("red");
      if (id === "m2") return respuesta(500);
      return respuesta(200);
    }, a);
    expect(r.guardados.map((e) => e.matchId)).toEqual(["m3"]);
    expect(r.pendientes).toBe(2);
    expect(leerBorrador(CODIGO, a).map((e) => e.matchId)).toEqual(["m1", "m2"]);
  });

  it("cada PUT lleva un timeout: un pedido colgado no deja la pantalla esperando para siempre", async () => {
    const a = almacenFalso();
    cargar(a, ["m1"]);
    const señales: (AbortSignal | null | undefined)[] = [];
    await enviarBorrador(CODIGO, async (_u, init) => { señales.push(init!.signal); return respuesta(200); }, a);
    expect(señales[0]).toBeInstanceOf(AbortSignal);
  });

  it("un 401 corta y conserva todo el borrador", async () => {
    const a = almacenFalso();
    cargar(a, ["m1", "m2"]);
    let n = 0;
    const r = await enviarBorrador(CODIGO, async () => (n++, respuesta(401)), a);
    expect(n).toBe(1);
    expect(r.sesionVencida).toBe(true);
    expect(r.pendientes).toBe(2);
    expect(leerBorrador(CODIGO, a)).toHaveLength(2);
  });

  it("manda como mucho MAX_ENVIO y avisa del resto, que queda en el borrador", async () => {
    const a = almacenFalso();
    const ids = Array.from({ length: MAX_ENVIO + 5 }, (_, i) => `m${i}`);
    cargar(a, ids);
    let n = 0;
    const r = await enviarBorrador(CODIGO, async () => (n++, respuesta(200)), a);
    expect(n).toBe(MAX_ENVIO);
    expect(r.guardados).toHaveLength(MAX_ENVIO);
    expect(r.pendientes).toBe(5);
    expect(r.excedido).toBe(true);
    expect(leerBorrador(CODIGO, a).map((e) => e.matchId)).toEqual(ids.slice(MAX_ENVIO));
  });

  it("sin borrador no llama a nadie", async () => {
    let n = 0;
    const r = await enviarBorrador(CODIGO, async () => (n++, respuesta(200)), almacenFalso());
    expect(n).toBe(0);
    expect(r).toMatchObject({ guardados: [], noGuardados: [], pendientes: 0, excedido: false, sesionVencida: false });
  });
});

describe("almacenDisponible", () => {
  it("true si se puede escribir y no deja rastro; false si está bloqueado o falta", () => {
    const a = almacenFalso();
    expect(almacenDisponible(a)).toBe(true);
    expect(a.datos.size).toBe(0);
    expect(almacenDisponible(bloqueado)).toBe(false);
    expect(almacenDisponible(null)).toBe(false);
  });
});
