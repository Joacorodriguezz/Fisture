import { useEffect, useRef, useState } from "react";
import { aviso, boton, campo, fila, rotulo, suave, texto } from "../prode/estilos";
import { enlaceInvitacion, mensajeDeError } from "../prode/logica";

interface GrupoResumen {
  id: string;
  name: string;
  esDueno: boolean;
  integrantes: number;
}

interface Liga {
  id: string;
  name: string;
}

interface GrupoDetalle {
  id: string;
  name: string;
  esDueno: boolean;
  premio: string | null;
  ligas: Liga[];
  inviteCode?: string;
  integrantes: { nombre: string; esDueno: boolean; esVos: boolean }[];
}

// Igual a MAX_LIGAS de lib/prode/grupos.ts (no se importa: arrastraría la base al bundle del cliente)
const MAX_LIGAS = 15;

interface Props {
  // Con id muestra el detalle de ese grupo; sin id, la lista y el formulario para crear uno
  grupoId?: string;
}

export default function ProdeGrupos({ grupoId }: Props) {
  return grupoId ? <Detalle id={grupoId} /> : <Lista />;
}

function useLigas() {
  const [datos, setDatos] = useState<{ ligas: Liga[]; sugeridas: string[] } | null>(null);
  const [fallo, setFallo] = useState(false);
  useEffect(() => {
    let vivo = true;
    fetch("/api/prode/ligas")
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { ligas?: Liga[]; sugeridas?: string[] };
        if (!vivo) return;
        if (!res.ok || !Array.isArray(data.ligas)) setFallo(true);
        else setDatos({ ligas: data.ligas, sugeridas: Array.isArray(data.sugeridas) ? data.sugeridas : [] });
      })
      .catch(() => vivo && setFallo(true));
    return () => {
      vivo = false;
    };
  }, []);
  return { datos, fallo };
}

// Casillas de competencias. Con el tope alcanzado, las no marcadas se deshabilitan
function SelectorLigas({ prefijo, ligas, elegidas, sugeridas, onChange }: { prefijo: string; ligas: Liga[]; elegidas: string[]; sugeridas: string[]; onChange: (ids: string[]) => void }) {
  const lleno = elegidas.length >= MAX_LIGAS;
  return (
    <fieldset style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }}>
      <legend style={{ ...rotulo, padding: 0, marginBottom: 6 }}>Competencias</legend>
      <span id={`${prefijo}-ligas-ayuda`} style={suave}>
        Los partidos de estas competencias cuentan en el grupo. {elegidas.length} de {MAX_LIGAS} elegidas.
      </span>
      <div style={{ display: "flex", flexDirection: "column", marginTop: 6 }}>
        {ligas.map((l) => {
          const marcada = elegidas.includes(l.id);
          return (
            <label key={l.id} style={{ ...texto, display: "flex", alignItems: "center", gap: 10, minHeight: 44, overflowWrap: "anywhere" }}>
              <input
                type="checkbox"
                checked={marcada}
                disabled={!marcada && lleno}
                aria-describedby={`${prefijo}-ligas-ayuda`}
                onChange={(e) => onChange(e.target.checked ? [...elegidas, l.id] : elegidas.filter((x) => x !== l.id))}
                style={{ flex: "none", width: 22, height: 22, margin: 0, accentColor: "var(--rojo)" }}
              />
              <span>
                {l.name}
                {sugeridas.includes(l.id) ? <span style={suave}> (sugerida)</span> : null}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function Lista() {
  const [grupos, setGrupos] = useState<GrupoResumen[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nombre, setNombre] = useState("");
  const [premio, setPremio] = useState("");
  const [elegidas, setElegidas] = useState<string[]>([]);
  const [hidratado, setHidratado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const { datos: opciones, fallo: falloLigas } = useLigas();
  const sugeridasAplicadas = useRef(false);

  useEffect(() => {
    // Las sugeridas llegan una vez y quedan marcadas; después manda lo que el usuario elija
    if (opciones && !sugeridasAplicadas.current) {
      sugeridasAplicadas.current = true;
      setElegidas(opciones.sugeridas);
    }
  }, [opciones]);

  useEffect(() => {
    setHidratado(true);
    let vivo = true;
    fetch("/api/prode/grupos")
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { grupos?: GrupoResumen[]; error?: string };
        if (!vivo) return;
        if (!res.ok || !Array.isArray(data.grupos)) setError(mensajeDeError(res.status, data.error, "grupo"));
        else setGrupos(data.grupos);
      })
      .catch(() => vivo && setError("No se pudieron cargar tus grupos. Probá de nuevo."));
    return () => {
      vivo = false;
    };
  }, []);

  async function crear(e: React.FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    setOcupado(true);
    setMensaje(null);
    try {
      const res = await fetch("/api/prode/grupos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nombre, ...(premio.trim() ? { premio } : {}), ...(elegidas.length > 0 ? { ligas: elegidas } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !data.id) {
        setMensaje(mensajeDeError(res.status, data.error, "grupo"));
        return;
      }
      window.location.assign(`/prode/grupos/${encodeURIComponent(data.id)}`);
    } catch {
      setMensaje("No se pudo crear el grupo. Probá de nuevo.");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div>
      <form noValidate onSubmit={crear} style={{ ...fila, margin: "16px 0", border: "2px solid var(--tinta)", padding: 16 }}>
        <label htmlFor="grupo-nombre" style={rotulo}>Nuevo grupo</label>
        <span id="grupo-nombre-ayuda" style={suave}>Entre 3 y 40 caracteres. Después compartís el enlace de invitación.</span>
        <input
          id="grupo-nombre"
          type="text"
          value={nombre}
          disabled={!hidratado}
          maxLength={80}
          autoComplete="off"
          aria-describedby="grupo-nombre-ayuda grupo-nombre-mensaje"
          aria-invalid={mensaje !== null}
          onChange={(e) => setNombre(e.target.value)}
          style={{ ...campo, width: "100%", boxSizing: "border-box" }}
        />
        <label htmlFor="grupo-premio" style={rotulo}>Premio (opcional)</label>
        <span id="grupo-premio-ayuda" style={suave}>Hasta 80 caracteres. Fisture no entrega premios: es un acuerdo entre ustedes.</span>
        <input
          id="grupo-premio"
          type="text"
          value={premio}
          disabled={!hidratado}
          maxLength={80}
          autoComplete="off"
          aria-describedby="grupo-premio-ayuda"
          onChange={(e) => setPremio(e.target.value)}
          style={{ ...campo, width: "100%", boxSizing: "border-box" }}
        />
        {opciones ? (
          <SelectorLigas prefijo="nuevo" ligas={opciones.ligas} elegidas={elegidas} sugeridas={opciones.sugeridas} onChange={setElegidas} />
        ) : falloLigas ? (
          <span style={suave}>No se pudieron cargar las competencias. Podés crear el grupo y elegirlas después.</span>
        ) : (
          <span role="status" style={suave}>Cargando competencias…</span>
        )}
        <div>
          <button type="submit" className="tb-boton tb-boton--primario" disabled={!hidratado || ocupado || (!opciones && !falloLigas)} style={boton}>
            {ocupado ? "Creando…" : "Crear grupo"}
          </button>
        </div>
        <span id="grupo-nombre-mensaje" role="alert" style={aviso("error")}>{mensaje ?? ""}</span>
      </form>

      <h2 style={{ ...rotulo, padding: "16px 12px 4px", margin: 0 }}>Mis grupos</h2>
      {error ? (
        <p role="alert" style={{ ...texto, padding: 12, color: "var(--alerta, #b00020)" }}>{error}</p>
      ) : !grupos ? (
        <p role="status" style={{ ...suave, padding: 12 }}>Cargando grupos…</p>
      ) : grupos.length === 0 ? (
        <p style={{ ...suave, padding: 12 }}>Todavía no estás en ningún grupo. Creá uno o abrí un enlace de invitación.</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {grupos.map((g) => (
            <li key={g.id} style={{ borderBottom: "1px solid var(--linea)" }}>
              <a href={`/prode/grupos/${encodeURIComponent(g.id)}`} style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6, minHeight: 44, padding: "12px", color: "inherit", textDecoration: "none" }}>
                <span style={rotulo}>{g.name}</span>
                <span style={suave}>
                  {g.integrantes} {g.integrantes === 1 ? "integrante" : "integrantes"}
                  {g.esDueno ? " · Dueño" : ""}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Detalle({ id }: { id: string }) {
  const [grupo, setGrupo] = useState<GrupoDetalle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiado, setCopiado] = useState<"ok" | "error" | null>(null);
  const [editando, setEditando] = useState(false);
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const { datos: opciones, fallo: falloLigas } = useLigas();
  const [nombre, setNombre] = useState("");
  const [premio, setPremio] = useState("");
  const [elegidas, setElegidas] = useState<string[]>([]);
  const botonEditar = useRef<HTMLButtonElement>(null);
  const campoNombre = useRef<HTMLInputElement>(null);

  async function cargar(): Promise<GrupoDetalle | null> {
    const res = await fetch(`/api/prode/grupos/${encodeURIComponent(id)}`);
    const data = (await res.json().catch(() => ({}))) as GrupoDetalle & { error?: string };
    if (res.status === 404) setError("No encontramos ese grupo o no sos integrante.");
    else if (!res.ok || !Array.isArray(data.integrantes)) setError(mensajeDeError(res.status, data.error, "grupo"));
    else {
      setGrupo(data);
      return data;
    }
    return null;
  }

  useEffect(() => {
    let vivo = true;
    cargar().catch(() => vivo && setError("No se pudo cargar el grupo. Probá de nuevo."));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (editando) campoNombre.current?.focus();
  }, [editando]);

  async function copiar(enlace: string) {
    try {
      await navigator.clipboard.writeText(enlace);
      setCopiado("ok");
    } catch {
      setCopiado("error");
    }
  }

  function abrirEdicion(g: GrupoDetalle) {
    setNombre(g.name);
    setPremio(g.premio ?? "");
    setElegidas(g.ligas.map((l) => l.id));
    setMensaje(null);
    setEditando(true);
  }

  function cerrarEdicion() {
    setEditando(false);
    setTimeout(() => botonEditar.current?.focus(), 0);
  }

  async function patch(cuerpo: Record<string, unknown>): Promise<GrupoDetalle | null> {
    setOcupado(true);
    setMensaje(null);
    try {
      const res = await fetch(`/api/prode/grupos/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
      });
      const data = (await res.json().catch(() => ({}))) as GrupoDetalle & { error?: string };
      if (!res.ok || !Array.isArray(data.integrantes)) {
        setMensaje({ tipo: "error", texto: mensajeDeError(res.status, data.error, "grupo") });
        return null;
      }
      setGrupo(data);
      return data;
    } catch {
      setMensaje({ tipo: "error", texto: "No se pudo guardar. Probá de nuevo." });
      return null;
    } finally {
      setOcupado(false);
    }
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    // Sin competencias elegidas el servidor conserva las que había: avisar en vez de decir "guardado"
    if (elegidas.length === 0 && (grupo?.ligas.length ?? 0) > 0) {
      setMensaje({ tipo: "error", texto: "Elegí al menos una competencia." });
      return;
    }
    const r = await patch({ nombre, premio: premio.trim() ? premio : null, ...(elegidas.length > 0 ? { ligas: elegidas } : {}) });
    if (r) {
      setMensaje({ tipo: "ok", texto: "Cambios guardados." });
      cerrarEdicion();
    }
  }

  async function regenerar() {
    setConfirmando(null);
    const r = await patch({ regenerarCodigo: true });
    if (r) {
      setCopiado(null);
      setMensaje({ tipo: "ok", texto: "Código nuevo generado. El enlace anterior ya no funciona." });
    }
  }

  // n es la posición en la lista; el nombre viaja para que el servidor detecte que la lista cambió
  async function quitar(n: number, nombreIntegrante: string, salir: boolean) {
    setConfirmando(null);
    setOcupado(true);
    setMensaje(null);
    try {
      const res = await fetch(`/api/prode/grupos/${encodeURIComponent(id)}/integrantes/${n}?nombre=${encodeURIComponent(nombreIntegrante)}`, { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) {
        if (salir) {
          window.location.assign("/prode/grupos");
          return;
        }
        await cargar();
        setMensaje({ tipo: "ok", texto: `${nombreIntegrante} ya no está en el grupo.` });
        // El botón confirmado desaparece de la lista: el foco vuelve a "Editar grupo"
        setTimeout(() => botonEditar.current?.focus(), 0);
        return;
      }
      setMensaje({ tipo: "error", texto: mensajeDeError(res.status, data.error, "grupo") });
      if (res.status === 409) await cargar();
    } catch {
      setMensaje({ tipo: "error", texto: "No se pudo completar. Probá de nuevo." });
    } finally {
      setOcupado(false);
    }
  }

  if (error) return <p role="alert" style={{ ...texto, padding: 16, color: "var(--alerta, #b00020)" }}>{error}</p>;
  if (!grupo) return <p role="status" style={{ ...suave, padding: 16 }}>Cargando grupo…</p>;

  const enlace = grupo.inviteCode ? enlaceInvitacion(window.location.origin, grupo.inviteCode) : null;

  return (
    <div>
      <h2 style={{ ...rotulo, padding: "16px 12px 4px", margin: 0, overflowWrap: "anywhere" }}>{grupo.name}</h2>
      {grupo.premio && <p style={{ ...texto, padding: "0 12px", margin: "4px 0", overflowWrap: "anywhere" }}>Premio: {grupo.premio}</p>}
      <p style={{ ...suave, padding: "0 12px", margin: "4px 0" }}>
        {grupo.ligas.length > 0 ? `Competencias: ${grupo.ligas.map((l) => l.name).join(", ")}.` : "Cuentan solo los cruces de playoffs del prode."}
      </p>
      <div role="status" aria-live="polite" style={{ ...aviso(mensaje?.tipo ?? "ok"), padding: "0 12px" }}>{mensaje?.texto ?? ""}</div>

      {enlace && (
        <div style={fila}>
          <label htmlFor="grupo-enlace" style={rotulo}>Enlace de invitación</label>
          <span style={suave}>Quien lo abra, con sesión iniciada, entra al grupo. Compartilo solo con quienes quieras.</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <input id="grupo-enlace" readOnly value={enlace} onFocus={(e) => e.currentTarget.select()} style={{ ...campo, flex: 1, minWidth: 0 }} />
            <button type="button" className="tb-boton" onClick={() => copiar(enlace)} style={boton}>Copiar enlace</button>
          </div>
          <span role="status" aria-live="polite" style={aviso(copiado === "error" ? "error" : "ok")}>
            {copiado === "ok" ? "Enlace copiado." : copiado === "error" ? "No se pudo copiar. Seleccionalo y copialo a mano." : ""}
          </span>
          {confirmando === "regenerar" ? (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
              <span style={suave}>El enlace anterior dejará de funcionar. ¿Seguro?</span>
              <button type="button" className="tb-boton tb-boton--primario" disabled={ocupado} onClick={regenerar} style={boton}>Sí, generar código nuevo</button>
              <button type="button" className="tb-boton" onClick={() => setConfirmando(null)} style={boton}>Cancelar</button>
            </div>
          ) : (
            <div>
              <button type="button" className="tb-boton" disabled={ocupado} onClick={() => setConfirmando("regenerar")} style={boton}>Generar código nuevo</button>
            </div>
          )}
        </div>
      )}

      {grupo.esDueno && !editando && (
        <div style={fila}>
          <div>
            <button ref={botonEditar} type="button" className="tb-boton" onClick={() => abrirEdicion(grupo)} style={boton}>Editar grupo</button>
          </div>
        </div>
      )}

      {grupo.esDueno && editando && (
        <form noValidate onSubmit={guardar} style={{ ...fila, margin: "16px 0", border: "2px solid var(--tinta)", padding: 16 }} aria-label="Editar grupo">
          <label htmlFor="editar-nombre" style={rotulo}>Nombre</label>
          <input id="editar-nombre" ref={campoNombre} type="text" value={nombre} maxLength={80} autoComplete="off" onChange={(e) => setNombre(e.target.value)} style={{ ...campo, width: "100%", boxSizing: "border-box" }} />
          <label htmlFor="editar-premio" style={rotulo}>Premio (opcional)</label>
          <input id="editar-premio" type="text" value={premio} maxLength={80} autoComplete="off" onChange={(e) => setPremio(e.target.value)} style={{ ...campo, width: "100%", boxSizing: "border-box" }} />
          {opciones ? (
            <>
              <SelectorLigas prefijo="editar" ligas={opciones.ligas} elegidas={elegidas} sugeridas={[]} onChange={setElegidas} />
              <span style={suave}>Cambiar las competencias reordena la tabla: los puntos se calculan al leer.</span>
            </>
          ) : falloLigas ? (
            <span role="alert" style={aviso("error")}>No se pudieron cargar las competencias. Se guardan el nombre y el premio.</span>
          ) : (
            <span role="status" style={suave}>Cargando competencias…</span>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <button type="submit" className="tb-boton tb-boton--primario" disabled={ocupado} style={boton}>{ocupado ? "Guardando…" : "Guardar"}</button>
            <button type="button" className="tb-boton" onClick={cerrarEdicion} style={boton}>Cancelar</button>
          </div>
        </form>
      )}

      <h3 style={{ ...rotulo, padding: "16px 12px 4px", margin: 0 }}>Integrantes ({grupo.integrantes.length})</h3>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {grupo.integrantes.map((i, n) => {
          const puedeSacar = grupo.esDueno && !i.esDueno;
          const puedeSalir = !grupo.esDueno && i.esVos;
          const clave = `quitar-${n}`;
          return (
            <li key={n} style={{ ...texto, display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 12px", borderBottom: "1px solid var(--linea)", fontWeight: i.esVos ? 700 : 400 }}>
              <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{i.nombre}{i.esVos ? " (vos)" : ""}</span>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {i.esDueno && <span style={suave}>Dueño</span>}
                {(puedeSacar || puedeSalir) &&
                  (confirmando === clave ? (
                    <>
                      <button type="button" className="tb-boton tb-boton--primario" disabled={ocupado} onClick={() => quitar(n, i.nombre, puedeSalir)} style={boton}>
                        {puedeSalir ? "Sí, salir" : "Sí, sacar"}
                      </button>
                      <button type="button" className="tb-boton" onClick={() => setConfirmando(null)} style={boton}>Cancelar</button>
                    </>
                  ) : (
                    <button type="button" className="tb-boton" disabled={ocupado} onClick={() => setConfirmando(clave)} aria-label={puedeSalir ? "Salir del grupo" : `Sacar a ${i.nombre}`} style={boton}>
                      {puedeSalir ? "Salir del grupo" : "Sacar"}
                    </button>
                  ))}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
