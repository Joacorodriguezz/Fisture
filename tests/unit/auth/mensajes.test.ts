// Mensajes de error de autenticación (docs/18 §4.1).
import { describe, expect, it } from "vitest";
import { mensajeErrorAuth, nombreProveedor } from "../../../src/lib/auth/mensajes";

describe("nombreProveedor", () => {
  it.each([
    ["google", "Google"],
    ["microsoft", "Microsoft"],
    ["apple", null],
    [null, null],
  ])("%s -> %s", (p, esperado) => {
    expect(nombreProveedor(p)).toBe(esperado);
  });
});

describe("mensajeErrorAuth", () => {
  it("email_en_uso es genérico: no nombra ningún proveedor aunque llegue en la URL", () => {
    for (const proveedor of ["google", "microsoft", "<script>alert(1)</script>", null]) {
      const m = mensajeErrorAuth("email_en_uso", proveedor)!;
      expect(m).not.toMatch(/Google|Microsoft|script/);
      expect(m).toContain("desde Cuenta");
    }
  });

  it.each(["identidad_en_uso", "email_ausente", "vinculo_sesion", "proveedor_en_uso"])("%s tiene un mensaje", (codigo) => {
    expect(mensajeErrorAuth(codigo, "microsoft")).toEqual(expect.any(String));
  });

  describe("conectar el calendario (docs/41 D6)", () => {
    it.each(["calendario_identidad", "calendario_no_otorgado", "calendario_otro_proveedor", "calendario_no_conectado"])("%s tiene un mensaje", (codigo) => {
      expect(mensajeErrorAuth(codigo, "google")).toEqual(expect.any(String));
    });

    it("calendario_identidad es genérico: no revela de quién es la cuenta ni el proveedor", () => {
      expect(mensajeErrorAuth("calendario_identidad", "microsoft")).not.toMatch(/Google|Microsoft/);
    });

    it("calendario_otro_proveedor nombra el calendario activo y nunca texto libre de la URL", () => {
      expect(mensajeErrorAuth("calendario_otro_proveedor", "google")).toContain("Google");
      expect(mensajeErrorAuth("calendario_otro_proveedor", "<script>")).not.toContain("script");
    });
  });

  it("un código desconocido da null (la página usa su mensaje genérico)", () => {
    expect(mensajeErrorAuth("inventado", null)).toBeNull();
  });
});
