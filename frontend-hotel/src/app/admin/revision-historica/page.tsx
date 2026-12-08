"use client";
import { useCallback, useEffect, useState } from "react";
import { authenticatedFetch } from "@/lib/authenticated-fetch";

type Review = { reservationId:number; roomId:number; candidate:number|null; evidence:string|null; reviewedAt:string|null };
const endpoint = (process.env.NEXT_PUBLIC_PAGOS_API_URL || "http://localhost:4004") + "/api/revision-historica";

export default function HistoryReview() {
  const [rows,setRows] = useState<Review[]>([]);
  const [selected,setSelected] = useState<number|null>(null);
  const [evidence,setEvidence] = useState("");
  const [message,setMessage] = useState("Cargando reservas…");
  const [busy,setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const response = await authenticatedFetch(endpoint);
      if (!response.ok) throw new Error();
      setRows(await response.json());
      setMessage("");
    } catch { setRows([]); setMessage("No se pudo abrir la revisión. Comprueba la sesión de operador y la conexión a la copia."); }
  },[]);
  useEffect(()=>{void load();},[load]);
  async function approve() {
    setBusy(true);
    try {
      const response = await authenticatedFetch(endpoint+"/"+selected,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({evidence})});
      if (!response.ok) throw new Error();
      setSelected(null); setEvidence(""); await load();
    } catch { setMessage("No se confirmó la asignación. Actualiza la lista antes de repetirla."); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-4xl space-y-5 p-6">
    <h1 className="text-2xl font-bold">Revisión de reservas históricas</h1>
    <p>Confirma el hotel con evidencia de la fecha de estancia. Los casos sin habitación identificable quedan pendientes.</p>
    <p role="status">{message || rows.filter(r=>r.candidate && !r.reviewedAt).length+" candidatas · "+rows.filter(r=>!r.candidate).length+" pendientes · "+rows.filter(r=>r.reviewedAt).length+" asignadas"}</p>
    <button onClick={load} className="underline">Actualizar lista</button>
    <table className="w-full text-left"><thead><tr><th>Reserva</th><th>Habitación</th><th>Hotel candidato</th><th>Revisión</th></tr></thead>
    <tbody>{rows.map(r=><tr className="border-t" key={r.reservationId}><td>{r.reservationId}</td><td>{r.roomId}</td><td>{r.candidate ?? "Sin identificar"}</td><td className="py-2">{r.reviewedAt ? "Asignada · "+r.evidence : r.candidate ? <button className="underline" onClick={()=>{setSelected(r.reservationId);setEvidence("");}}>Revisar {r.reservationId}</button> : "Pendiente de evidencia"}</td></tr>)}</tbody></table>
    {selected && <section className="space-y-3 rounded border p-4"><label className="block">Evidencia para asignar la reserva {selected}<textarea className="block w-full border p-2" value={evidence} maxLength={500} onChange={e=>setEvidence(e.target.value)}/></label>
    <button className="mr-4 rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-50" disabled={busy || evidence.trim().length<3} onClick={approve}>Confirmar asignación</button><button disabled={busy} onClick={()=>setSelected(null)}>Cancelar</button></section>}
  </main>;
}
