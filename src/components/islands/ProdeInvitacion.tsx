import { useEffect, useMemo, useState } from "react";
import { almacenDisponible, guardarEnBorrador, leerBorrador } from "../../lib/prode/borrador";
import { boton, rotulo, suave, texto } from "../prode/estilos";
import { mensajeDeError } from "../prode/logica";
import { TarjetaPartido, type Aviso, type ModoInvitado, type Partido } from "./ProdePronosticos";

interface Invitacion {
  grupo: { nombre: string; premio: string | null; ligas: string[] };
  partidos: Partido[];
}

// Invitación a un grupo del prode vista sin cuenta (docs/41 D10). Muestra el grupo y sus próximos partidos con la
// misma tarjeta que /prode; lo que se anota queda solo en este navegador (borrador local) y se manda al volver del
// login, con el flujo de ProdeUnirse. El servidor no recibe nada hasta entonces.
export default function ProdeInvitacion({ codigo, login }: { codigo: string; login: string }) {
  const [datos, setDatos] = useState<Invitacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const [guarda, setGuarda] = useState(true);
  const [anotados, setAnotados] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    setGuarda(almacenDisponible());
    setAnotados(leerBorrador(codigo).length);
    let vivo = true;
    (async () => {
      try {
        const res = await fetch(`/api/prode/invitacion/${encodeURIComponent(codigo)}`);
        const cuerpo = (await res.json().catch(() => ({}))) as Partial<Invitacion> & { error?: string };
        if (!res.ok || !cuerpo.grupo || !Array.isArray(cuerpo.partidos)) {
          if (vivo) setError(mensajeDeError(res.status, cuerpo.error, "unirse"));
          return;
        }
        if (vivo) setDatos({ grupo: cuerpo.grupo, partidos: cuerpo.partidos });
      } catch {
        if (vivo) setError("No se pudo cargar la invitación. Probá de nuevo.");
      }
    })();
    return () => {
      vivo = false;
    };
  }, [codigo]);

  // Los pronósticos ya anotados en este navegador vuelven a aparecer en cada tarjeta
  const partidos = useMemo(() => {
    if (!datos) return [];
    const borrador = new Map(leerBorrador(codigo).map((e) => [e.matchId, e]));
    return datos.partidos.map((p) => {
      const e = borrador.get(p.id);
      return e ? { ...p, pronostico: { homeGoals: e.golesLocal, awayGoals: e.golesVisitante, pasa: e.pasa ?? null } } : p;
    });
  }, [datos, codigo]);

  const invitado: ModoInvitado = {
    anotar(partido, p): Aviso {
      const ok = guardarEnBorrador(codigo, {
        matchId: partido.id,
        golesLocal: p.homeGoals,
        golesVisitante: p.awayGoals,
        ...(p.pasa ? { pasa: p.pasa } : {}),
        titulo: `${partido.local.nombre} vs ${partido.visitante.nombre}`,
      });
      if (!ok) {
        setGuarda(false);
        return { tipo: "error", texto: "No pudimos anotarlo en este navegador: no se va a guardar al entrar." };
      }
      setAnotados(leerBorrador(codigo).length);
      return { tipo: "ok", texto: "Anotado en este navegador. Se guarda cuando entres." };
    },
  };

  if (error) {
    return (
      <p role="alert" style={{ ...texto, padding: 16, color: "var(--alerta, #b00020)" }}>
        {error}
      </p>
    );
  }
  if (!datos) return <p role="status" style={{ ...suave, padding: 16 }}>Cargando la invitación…</p>;

  const { grupo } = datos;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section aria-labelledby="invitacion-grupo" style={{ display: "flex", flexDirection: "column", gap: 6, padding: 16, border: "2px solid var(--tinta)", background: "var(--celeste-claro)" }}>
        <span style={rotulo}>Te invitaron al grupo</span>
        <h2 id="invitacion-grupo" style={{ margin: 0, font: "400 28px/1.1 var(--font-titular)", textTransform: "uppercase", overflowWrap: "anywhere" }}>{grupo.nombre}</h2>
        {grupo.ligas.length > 0 && <p style={{ ...texto, margin: 0 }}>Competencias: {grupo.ligas.join(", ")}.</p>}
        {grupo.premio && <p style={{ ...texto, margin: 0 }}>Premio: {grupo.premio}</p>}
      </section>

      <p style={{ ...texto, margin: 0 }}>
        Podés ir probando tus pronósticos ahora. Quedan solo en este navegador: se guardan recién cuando entrás con tu cuenta.
      </p>
      {!guarda && (
        <p role="alert" style={{ ...texto, margin: 0, color: "var(--alerta, #b00020)" }}>
          Este navegador no deja guardar datos: lo que cargues no se va a guardar al entrar. Podés entrar igual y pronosticar después.
        </p>
      )}

      {partidos.length === 0 ? (
        <p style={suave}>Todavía no hay partidos abiertos en este grupo. Entrá y los vas a ver apenas se carguen.</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 14 }}>
          {partidos.map((p) => (
            <li key={p.id}>
              <TarjetaPartido partido={p} ahora={ahora} invitado={invitado} />
            </li>
          ))}
        </ul>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
        <a className="tb-boton tb-boton--primario" href={login} style={{ ...boton, display: "inline-flex", alignItems: "center", textDecoration: "none" }}>
          Entrar para guardar
        </a>
        <span role="status" aria-live="polite" style={suave}>
          {anotados > 0 ? `${anotados} ${anotados === 1 ? "pronóstico anotado" : "pronósticos anotados"} en este navegador.` : ""}
        </span>
      </div>
    </div>
  );
}
