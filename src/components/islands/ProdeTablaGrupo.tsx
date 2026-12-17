import { useEffect, useState } from "react";
import { aviso, boton, fila, rotulo, soloLectores, suave, texto } from "../prode/estilos";
import { etiquetaSemana, formatearCierre, mensajeDeError, normalizarTabla, partidoCerrado, semanaAnterior, semanaSiguiente, textoParaCompartir, type PartidoTabla, type Tabla } from "../prode/logica";

interface Props {
  grupoId: string;
  grupoNombre: string;
}

type Alcance = "semana" | "general";

interface Pronostico {
  nombre: string;
  homeGoals: number;
  awayGoals: number;
  pasa: "home" | "away" | null;
  puntos?: number;
}

type Detalle = { estado: "cargando" } | { estado: "error"; mensaje: string } | { estado: "ok"; pronosticos: Pronostico[] };

const celda = { padding: "10px 6px" } as const;
const numero = { ...celda, textAlign: "right" } as const;

// Tabla del grupo con competencias (docs/41 D4, D5 y D9): semana de martes a lunes o general, los partidos de la
// semana con "Ver pronósticos" una vez cerrados, y el texto para compartir por WhatsApp.
export default function ProdeTablaGrupo({ grupoId, grupoNombre }: Props) {
  const [alcance, setAlcance] = useState<Alcance>("semana");
  // Un instante dentro de la semana pedida; null = la actual
  const [instante, setInstante] = useState<number | null>(null);
  const [tabla, setTabla] = useState<Tabla | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detalles, setDetalles] = useState<Record<string, Detalle>>({});
  const [abierto, setAbierto] = useState<string | null>(null);
  const [aviso1, setAviso1] = useState("");

  useEffect(() => {
    let vivo = true;
    setError(null);
    setDetalles({});
    setAbierto(null);
    const query = new URLSearchParams({ alcance, ...(alcance === "semana" ? { semana: instante === null ? "actual" : String(instante) } : {}) });
    fetch(`/api/prode/grupos/${encodeURIComponent(grupoId)}/tabla?${query}`)
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!vivo) return;
        if (res.status === 404) setError("No encontramos ese grupo o no sos integrante.");
        else if (!res.ok) setError(mensajeDeError(res.status, (data as { error?: string } | null)?.error, "grupo"));
        else setTabla(normalizarTabla(data));
      })
      .catch(() => vivo && setError("No se pudo cargar la tabla. Probá de nuevo."));
    return () => {
      vivo = false;
    };
  }, [grupoId, alcance, instante]);

  const semana = tabla?.semana ?? null;
  const siguiente = semana ? semanaSiguiente(semana, Date.now()) : null;

  function elegir(nuevo: Alcance) {
    if (nuevo === alcance) return;
    setTabla(null);
    setAlcance(nuevo);
    setInstante(null);
  }

  function irA(ms: number | null) {
    setTabla(null);
    setInstante(ms);
  }

  async function verPronosticos(partido: PartidoTabla) {
    if (abierto === partido.id) {
      setAbierto(null);
      return;
    }
    setAbierto(partido.id);
    if (detalles[partido.id]?.estado === "ok") return;
    setDetalles((d) => ({ ...d, [partido.id]: { estado: "cargando" } }));
    try {
      const res = await fetch(`/api/prode/grupos/${encodeURIComponent(grupoId)}/pronosticos?partido=${encodeURIComponent(partido.id)}`);
      const data = (await res.json().catch(() => ({}))) as { pronosticos?: Pronostico[]; error?: string };
      if (res.ok && Array.isArray(data.pronosticos)) setDetalles((d) => ({ ...d, [partido.id]: { estado: "ok", pronosticos: data.pronosticos! } }));
      else setDetalles((d) => ({ ...d, [partido.id]: { estado: "error", mensaje: data.error === "partido_abierto" ? "Los pronósticos se ven cuando empieza el partido." : mensajeDeError(res.status, data.error, "grupo") } }));
    } catch {
      setDetalles((d) => ({ ...d, [partido.id]: { estado: "error", mensaje: "No se pudieron cargar los pronósticos. Probá de nuevo." } }));
    }
  }

  async function compartir() {
    if (!tabla) return;
    const mensaje = textoParaCompartir(tabla.filas, { grupo: grupoNombre, semana: alcance === "semana" ? semana : null, enlace: `${window.location.origin}/prode/grupos/${encodeURIComponent(grupoId)}` });
    setAviso1("");
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ text: mensaje });
        return;
      }
    } catch (e) {
      // Cerrar el panel de compartir no es un error
      if ((e as Error)?.name === "AbortError") return;
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(mensaje)}`, "_blank", "noopener");
    setAviso1("Se abrió WhatsApp con la tabla.");
  }

  const hoy = Date.now();
  const botonAlcance = (valor: Alcance, etiqueta: string) => (
    <button
      type="button"
      className="tb-boton"
      aria-pressed={alcance === valor}
      onClick={() => elegir(valor)}
      style={{ ...boton, flex: 1, background: alcance === valor ? "var(--tinta)" : "var(--papel)", color: alcance === valor ? "var(--papel)" : "var(--tinta)" }}
    >
      {etiqueta}
    </button>
  );

  return (
    <div>
      <div role="group" aria-label="Alcance de la tabla" style={{ display: "flex", gap: 8, margin: "16px 0" }}>
        {botonAlcance("semana", "Semana")}
        {botonAlcance("general", "General")}
      </div>

      {alcance === "semana" && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12 }}>
          <button type="button" className="tb-boton" disabled={!semana} onClick={() => semana && irA(semanaAnterior(semana))} aria-label="Semana anterior" style={boton}>
            &larr;
          </button>
          <span style={{ ...rotulo, textAlign: "center" }}>{semana ? `Semana ${etiquetaSemana(semana)}` : "Cargando semana…"}</span>
          <button type="button" className="tb-boton" disabled={siguiente === null} onClick={() => siguiente !== null && irA(siguiente)} aria-label="Semana siguiente" style={boton}>
            &rarr;
          </button>
        </div>
      )}

      <div aria-live="polite">
        {error ? (
          <p role="alert" style={{ ...texto, padding: 12, color: "var(--alerta, #b00020)" }}>{error}</p>
        ) : !tabla ? (
          <p style={{ ...suave, padding: 12 }}>Cargando posiciones…</p>
        ) : (
          <>
            <p style={soloLectores}>{alcance === "semana" && semana ? `Tabla de la semana ${etiquetaSemana(semana)}` : "Tabla general"}: {tabla.filas.length} participantes.</p>
            <table className="tb-tabla" style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed" }}>
              <caption style={soloLectores}>{alcance === "semana" ? "Posiciones de la semana" : "Posiciones generales"}</caption>
              <thead style={{ background: "var(--celeste)", color: "var(--tinta)" }}>
                <tr>
                  <th scope="col" style={{ ...celda, textAlign: "left", width: "13%" }}>Pos.</th>
                  <th scope="col" style={{ ...celda, textAlign: "left" }}>Nombre</th>
                  <th scope="col" style={{ ...numero, width: "17%" }}>Pts.</th>
                  <th scope="col" style={{ ...numero, width: "15%" }}><abbr title="Resultados exactos">Ex.</abbr></th>
                  <th scope="col" style={{ ...numero, width: "15%" }}><abbr title="Aciertos de ganador o empate">Ac.</abbr></th>
                </tr>
              </thead>
              <tbody>
                {tabla.filas.map((f, n) => (
                  <tr key={n} aria-current={f.esVos ? "true" : undefined} style={f.esVos ? { background: "var(--amarillo)", color: "var(--on-amarillo)", fontWeight: 700 } : undefined}>
                    <td style={celda}>{f.posicion}</td>
                    <th scope="row" style={{ ...celda, textAlign: "left", fontWeight: "inherit", overflowWrap: "anywhere" }}>{f.nombre}{f.esVos ? " (vos)" : ""}</th>
                    <td style={numero}>{f.puntos}</td>
                    <td style={numero}>{f.exactos ?? 0}</td>
                    <td style={numero}>{f.aciertos ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {tabla.filas.length === 0 && <p style={{ ...suave, padding: 12 }}>Todavía no hay posiciones para mostrar.</p>}
            <div style={{ ...fila, borderBottom: 0 }}>
              <div>
                <button type="button" className="tb-boton tb-boton--primario" onClick={compartir} style={boton}>Compartir tabla</button>
              </div>
              <span role="status" aria-live="polite" style={aviso("ok")}>{aviso1}</span>
            </div>

            {alcance === "semana" && (
              <section aria-label="Partidos de la semana">
                <h3 style={{ ...rotulo, padding: "8px 6px", margin: 0 }}>Partidos de la semana</h3>
                {tabla.partidos.length === 0 ? (
                  <p style={{ ...suave, padding: "4px 6px" }}>Nadie del grupo pronosticó partidos de esta semana todavía.</p>
                ) : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {tabla.partidos.map((p) => {
                      const cerrado = partidoCerrado(p.inicio, p.status, hoy);
                      const detalle = detalles[p.id];
                      const idDetalle = `pronosticos-${p.id}`;
                      return (
                        <li key={p.id} style={{ ...fila, gap: 6 }}>
                          <span style={{ ...texto, overflowWrap: "anywhere" }}>
                            {p.local} {p.resultado ? `${p.resultado.local} - ${p.resultado.visitante}` : "vs"} {p.visitante}
                          </span>
                          <span style={suave}>{formatearCierre(p.inicio)}</span>
                          {cerrado ? (
                            <div>
                              <button type="button" className="tb-boton" aria-expanded={abierto === p.id} aria-controls={idDetalle} onClick={() => verPronosticos(p)} style={boton}>
                                {abierto === p.id ? "Ocultar pronósticos" : "Ver pronósticos"}
                              </button>
                            </div>
                          ) : (
                            <span style={suave}>Los pronósticos se ven cuando empieza el partido.</span>
                          )}
                          <div id={idDetalle} aria-live="polite">
                            {abierto === p.id && detalle?.estado === "cargando" && <span style={suave}>Cargando pronósticos…</span>}
                            {abierto === p.id && detalle?.estado === "error" && <span role="alert" style={aviso("error")}>{detalle.mensaje}</span>}
                            {abierto === p.id && detalle?.estado === "ok" &&
                              (detalle.pronosticos.length === 0 ? (
                                <span style={suave}>Nadie pronosticó este partido.</span>
                              ) : (
                                <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                                  {detalle.pronosticos.map((q, i) => (
                                    <li key={i} style={{ ...texto, overflowWrap: "anywhere" }}>
                                      {q.nombre}: {q.homeGoals} - {q.awayGoals}
                                      {q.pasa ? ` (pasa ${q.pasa === "home" ? p.local : p.visitante})` : ""}
                                      {q.puntos !== undefined ? ` · ${q.puntos} ${q.puntos === 1 ? "pt" : "pts"}` : ""}
                                    </li>
                                  ))}
                                </ul>
                              ))}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
