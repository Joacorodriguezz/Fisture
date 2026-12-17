import { useEffect, useState } from "react";
import { aviso, boton, filaEquipo, golCampo, grupoPasa, leyendaPasa, opcionPasa, radioPasa, suave, texto, tarjeta, tituloEquipo } from "../prode/estilos";
import { formatearCierre, ladoPorMarcador, mensajeDeError, normalizarEstadoPartido, parsearGol, textoJugado, type EstadoPartidoIsla, type Lado } from "../prode/logica";

interface Props {
  matchId: string;
  local: string;
  visitante: string;
  // Login con `next` volviendo a la página del partido + #pronostico (lo arma el servidor: es igual para todos)
  login: string;
  // Sin sesión, invitar a iniciarla solo si el partido se puede pronosticar (lo decide el servidor, igual para todos)
  invitar: boolean;
}

type Carga = { tipo: "cargando" } | { tipo: "sesion" } | { tipo: "error" } | { tipo: "oculto" } | { tipo: "listo"; estado: EstadoPartidoIsla };

interface Aviso {
  tipo: "ok" | "error";
  texto: string;
}

// Pronóstico del prode en la página pública del partido (docs/41 D8). El HTML del servidor es el mismo para todos
// (docs/35: la página anónima sale de la Cache API): acá, ya en el navegador, se pide el estado propio del usuario
// con GET /api/prode/pronosticos?partidos=<id>. Sin sesión (401) invita a iniciarla; si el partido no se puede
// pronosticar ni es del prode, la isla no muestra nada.
export default function ProdePartido({ matchId, local, visitante, login, invitar }: Props) {
  const [carga, setCarga] = useState<Carga>({ tipo: "cargando" });

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const res = await fetch(`/api/prode/pronosticos?partidos=${encodeURIComponent(matchId)}`);
        if (res.status === 401) return void (vivo && setCarga({ tipo: invitar ? "sesion" : "oculto" }));
        if (!res.ok) return void (vivo && setCarga({ tipo: "error" }));
        const estado = normalizarEstadoPartido(await res.json().catch(() => null), matchId);
        if (vivo) setCarga(estado ? { tipo: "listo", estado } : { tipo: "oculto" });
      } catch {
        if (vivo) setCarga({ tipo: "error" });
      }
    })();
    return () => {
      vivo = false;
    };
  }, [matchId, invitar]);

  if (carga.tipo === "oculto") return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 96 }}>
      <h2 id="pronostico-titulo" style={{ margin: 0, font: "400 26px/1.1 var(--font-titular)" }}>Pronóstico del prode</h2>
      {carga.tipo === "cargando" && <p role="status" style={{ ...suave, margin: 0 }}>Cargando tu pronóstico…</p>}
      {carga.tipo === "error" && <p role="alert" style={{ ...texto, margin: 0, color: "var(--alerta, #b00020)" }}>No se pudo cargar tu pronóstico. Probá de nuevo más tarde.</p>}
      {carga.tipo === "sesion" && (
        <p style={{ ...texto, margin: 0 }}>
          <a href={login} className="fp-enlace">Iniciá sesión para pronosticar</a> este partido con tus amigos.
        </p>
      )}
      {carga.tipo === "listo" && <Pronostico estado={carga.estado} matchId={matchId} local={local} visitante={visitante} />}
    </div>
  );
}

function Pronostico({ estado: inicial, matchId, local: nombreLocal, visitante: nombreVisitante }: { estado: EstadoPartidoIsla; matchId: string; local: string; visitante: string }) {
  const [guardado, setGuardado] = useState(inicial.pronostico);
  const [local, setLocal] = useState(inicial.pronostico ? String(inicial.pronostico.homeGoals) : "");
  const [visitante, setVisitante] = useState(inicial.pronostico ? String(inicial.pronostico.awayGoals) : "");
  const [pasa, setPasa] = useState<Lado | null>(inicial.pronostico?.pasa ?? null);
  const [cerradoServidor, setCerradoServidor] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState<Aviso | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const estado = inicial.estado === "jugado" ? "jugado" : inicial.estado === "cerrado" || cerradoServidor || ahora >= new Date(inicial.cierre).getTime() ? "cerrado" : "abierto";
  const editable = estado === "abierto";
  const nombreDe = (l: Lado) => (l === "home" ? nombreLocal : nombreVisitante);

  const lado = ladoPorMarcador(parsearGol(local), parsearGol(visitante));
  const pidePasa = inicial.pidePasa && lado === "empate";
  const sinElegir = pidePasa && pasa === null;
  const pasaCargado = pidePasa ? pasa : null;
  const sinCambios = guardado !== null && String(guardado.homeGoals) === local.trim() && String(guardado.awayGoals) === visitante.trim() && guardado.pasa === pasaCargado;

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (ocupado || !editable) return;
    const homeGoals = parsearGol(local);
    const awayGoals = parsearGol(visitante);
    if (homeGoals === null || awayGoals === null) return setMensaje({ tipo: "error", texto: mensajeDeError(400, "marcador_invalido") });
    const pasaEnviado = inicial.pidePasa && homeGoals === awayGoals ? pasa : null;
    if (inicial.pidePasa && homeGoals === awayGoals && pasaEnviado === null) return setMensaje({ tipo: "error", texto: mensajeDeError(400, "falta_quien_pasa") });
    setOcupado(true);
    setMensaje(null);
    try {
      const res = await fetch("/api/prode/pronosticos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matchId, homeGoals, awayGoals, ...(pasaEnviado ? { pasa: pasaEnviado } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        if (data.error === "pronostico_cerrado") setCerradoServidor(true);
        return setMensaje({ tipo: "error", texto: mensajeDeError(res.status, data.error) });
      }
      setGuardado({ homeGoals, awayGoals, pasa: pasaEnviado });
      setMensaje({ tipo: "ok", texto: "Pronóstico guardado." });
    } catch {
      setMensaje({ tipo: "error", texto: "No se pudo guardar. Probá de nuevo." });
    } finally {
      setOcupado(false);
    }
  }

  const equipos = [
    { nombre: nombreLocal, sufijo: "l", valor: local, poner: setLocal },
    { nombre: nombreVisitante, sufijo: "v", valor: visitante, poner: setVisitante },
  ];
  const ladoGuardado = guardado ? ladoPorMarcador(guardado.homeGoals, guardado.awayGoals) : null;
  const pasaGuardado = guardado && inicial.pidePasa ? (ladoGuardado === "empate" ? guardado.pasa : ladoGuardado) : null;

  return (
    <form noValidate onSubmit={guardar} aria-labelledby="pronostico-titulo" style={tarjeta}>
      <span style={suave}>{editable ? `Cierra ${formatearCierre(inicial.cierre)}. Podés cambiarlo hasta que empiece.` : estado === "cerrado" ? "Cerró el pronóstico." : "Partido jugado."}</span>
      {equipos.map((e) => (
        <div key={e.sufijo} style={{ ...filaEquipo, flexWrap: "wrap" }}>
          <label htmlFor={`pronostico-${e.sufijo}`} style={{ ...tituloEquipo, flex: "1 1 8em" }}>{e.nombre}</label>
          <input
            id={`pronostico-${e.sufijo}`}
            inputMode="numeric"
            autoComplete="off"
            placeholder="–"
            disabled={!editable}
            value={e.valor}
            onChange={(ev) => { e.poner(ev.target.value); setMensaje(null); }}
            style={editable ? golCampo : { ...golCampo, background: "var(--papel-2)" }}
          />
        </div>
      ))}
      {editable && pidePasa && (
        <fieldset style={grupoPasa} disabled={ocupado}>
          <legend style={leyendaPasa}>¿Quién pasa?</legend>
          {(["home", "away"] as const).map((l) => (
            <label key={l} style={opcionPasa(pasa === l)}>
              <input type="radio" name="pronostico-pasa" value={l} checked={pasa === l} onChange={() => { setPasa(l); setMensaje(null); }} style={radioPasa} />
              <span>{nombreDe(l)}</span>
            </label>
          ))}
        </fieldset>
      )}
      {editable && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <span style={suave}>{sinElegir ? "Elegí qué equipo pasa." : guardado ? "" : "Todavía no pronosticaste"}</span>
          <button type="submit" className="tb-boton tb-boton--primario" disabled={ocupado || sinCambios || sinElegir} style={boton}>
            {ocupado ? "Guardando…" : guardado ? "Cambiar" : "Guardar"}
          </button>
        </div>
      )}
      {estado === "cerrado" && !guardado && <span style={texto}>No cargaste pronóstico.</span>}
      {!editable && guardado && pasaGuardado && <span style={suave}>En tu pronóstico pasa: {nombreDe(pasaGuardado)}.</span>}
      {estado === "jugado" && (
        <span style={texto}>{textoJugado({ resultado: inicial.resultado, puntos: inicial.puntos, tienePronostico: guardado !== null, pasaNombre: inicial.pasa ? nombreDe(inicial.pasa) : null })}</span>
      )}
      <span role="status" aria-live="polite" style={aviso(mensaje?.tipo ?? "ok")}>
        {mensaje?.texto ?? ""}
      </span>
    </form>
  );
}
