// Textos legales del prode entre amigos (docs/41 D13): leen el código fuente de las páginas.
// Si cambian la redacción, estos tests tienen que seguir diciendo lo mismo con otras palabras.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const texto = (ruta: string) =>
  readFileSync(ruta, "utf8")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ");

describe("/terminos", () => {
  const terminos = texto("src/pages/terminos.astro");

  it("dice que el prode es gratis, sin apuestas, y que Fisture no da ni garantiza premios", () => {
    expect(terminos).toMatch(/prode.*gratuito/i);
    expect(terminos).toMatch(/sin apuestas/i);
    expect(terminos).toMatch(/Fisture no da ni garantiza premios/);
    expect(terminos).toMatch(/por fuera de Fisture/);
  });

  it("fija reglas de convivencia: contenido no ofensivo, admin que saca integrantes y borrado de contenido", () => {
    expect(terminos).toMatch(/no ofensivos/);
    expect(terminos).toMatch(/admin.*puede sacar integrantes/);
    expect(terminos).toMatch(/Fisture puede borrar/);
  });
});

describe("/privacidad", () => {
  const privacidad = texto("src/pages/privacidad.astro");

  it("explica cuándo se ven los pronósticos de los demás integrantes", () => {
    expect(privacidad).toMatch(/pronósticos de los demás integrantes.*solo se ven cuando se cierran los pronósticos/);
  });

  it("explica qué ven los integrantes, que los grupos son privados, qué se borra y que el admin puede sacar integrantes", () => {
    expect(privacidad).toMatch(/nombre visible/);
    expect(privacidad).toMatch(/puntos y posición/);
    expect(privacidad).toMatch(/privados.*enlace de invitación/);
    expect(privacidad).toMatch(/Al eliminar tu cuenta.*pronósticos/);
    expect(privacidad).toMatch(/administrador del grupo puede sacar integrantes/);
  });
});
