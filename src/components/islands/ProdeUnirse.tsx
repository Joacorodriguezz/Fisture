import { useEffect, useRef, useState } from "react";
import { boton, rotulo, suave, texto } from "../prode/estilos";
import { enviarBorrador, type ResultadoEnvio } from "../../lib/prode/borrador";
import { mensajeDeError, textoResumenEnvio } from "../prode/logica";

// Une al usuario al grupo con el código del enlace (POST /api/prode/grupos/unirse, idempotente) y lo
// lleva al grupo. Si el invitado anotó pronósticos antes de entrar (docs/41 D10), los manda con el PUT normal y
// cuenta el resultado antes de llevarlo al grupo. Cualquier fallo de código da el mismo mensaje: no se revela si el código existe.
export default function ProdeUnirse({ codigo }: { codigo: string }) {
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(true);
  const lanzado = useRef(false);
  const [resumen, setResumen] = useState<{ envio: ResultadoEnvio; destino: string } | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);

  async function unirse() {
    setOcupado(true);
    setError(null);
    try {
      const res = await fetch("/api/prode/grupos/unirse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (res.ok && data.id) {
        const destino = `/prode/grupos/${encodeURIComponent(data.id)}`;
        const envio = await enviarBorrador(codigo, (url, init) => fetch(url, init));
        if (envio.guardados.length + envio.noGuardados.length + envio.pendientes === 0) {
          window.location.replace(destino);
          return;
        }
        setResumen({ envio, destino });
        setOcupado(false);
        return;
      }
      setError(mensajeDeError(res.status, data.error, "unirse"));
    } catch {
      setError("No se pudo completar la operación. Probá de nuevo.");
    }
    setOcupado(false);
  }

  useEffect(() => {
    if (lanzado.current) return;
    lanzado.current = true;
    void unirse();
  }, []);

  // El foco va al resumen: quien usa lector de pantalla se entera de lo que pasó con sus pronósticos
  useEffect(() => {
    if (resumen) titulo.current?.focus();
  }, [resumen]);

  if (resumen) {
    const { titulo: guardados, noGuardados, aviso } = textoResumenEnvio(resumen.envio);
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16 }}>
        <div role="status" aria-live="polite" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h2 ref={titulo} tabIndex={-1} style={{ ...rotulo, margin: 0 }}>Ya estás en el grupo</h2>
          <p style={texto}>{guardados}</p>
          {noGuardados.length > 0 && (
            <>
              <p style={{ ...texto, fontWeight: 700 }}>No se guardaron:</p>
              <ul style={{ ...texto, margin: 0, paddingLeft: 20 }}>
                {noGuardados.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </>
          )}
          {aviso && <p style={{ ...texto, color: "var(--alerta, #b00020)" }}>{aviso}</p>}
        </div>
        <div>
          <a className="tb-boton tb-boton--primario" href={resumen.destino} style={{ ...boton, display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Ir al grupo</a>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16 }}>
      {ocupado ? (
        <p role="status" style={suave}>Uniéndote al grupo…</p>
      ) : (
        <>
          <p role="alert" style={{ ...rotulo, color: "var(--alerta, #b00020)" }}>No pudimos unirte</p>
          <p style={texto}>{error}</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <button type="button" className="tb-boton tb-boton--primario" onClick={() => void unirse()} style={boton}>Reintentar</button>
            <a className="tb-boton" href="/prode/grupos" style={{ ...boton, display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Mis grupos</a>
          </div>
        </>
      )}
    </div>
  );
}
