import { conectarCalendarioHref } from "../../lib/auth/guards";

interface Props {
  // Proveedor del calendario activo (lo informa el 409 calendario_no_conectado)
  provider: string | null;
  alineado?: "izquierda" | "derecha";
}

// Lo que ve quien todavía no conectó su calendario (login liviano, docs/41 D6) al intentar agregar un partido.
// Solo se monta tras la acción, en el navegador: vuelve a la página actual (con su ancla) al terminar de conectar.
export default function AvisoConectarCalendario({ provider, alineado = "izquierda" }: Props) {
  const href = conectarCalendarioHref(provider ?? "google", location.pathname + location.search + location.hash);
  return (
    <div className="sp-conectar" role="alert" style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: alineado === "derecha" ? "flex-end" : "flex-start" }}>
      <span style={{ font: "400 14px/19px var(--font-texto)", color: "var(--tinta-suave)", maxWidth: 320, textAlign: alineado === "derecha" ? "right" : "left" }}>
        Para agregar partidos tenés que conectar tu calendario. Entrar a FISTURE no le da acceso.
      </span>
      <a href={href} className="tb-boton tb-boton--primario">
        Conectar calendario
      </a>
    </div>
  );
}
