"use client";
import Link from "next/link";
import {useCallback,useEffect,useState} from "react";
import {authenticatedFetch} from "@/lib/authenticated-fetch";

type Attempt = {paymentId:number|null; disposition:string|null;issue:string|null;reservationId:number; reference:string; tenantId:number|null; reservationHotel:number|null; expectedAmount:number|null; reviewedAt:string|null; reviewEvidence:string|null};
const api=(process.env.NEXT_PUBLIC_PAGOS_API_URL || "http://localhost:4004")+"/api/revision-pagos";

export default function PaymentReview(){
  const [rows,setRows]=useState<Attempt[]>([]);
  const [selected,setSelected]=useState<Attempt|null>(null);
  const [amount,setAmount]=useState("");
  const [disposition,setDisposition]=useState("DEVOLUCION_DOCUMENTADA");
  const [evidence,setEvidence]=useState("");
  const [message,setMessage]=useState("Cargando…");
  const [busy,setBusy]=useState(false);
  const load=useCallback(async()=>{
    try {
      const response=await authenticatedFetch(api);
      if(!response.ok) throw new Error();
      const list=await response.json() as Attempt[];
      setRows(list);setMessage(list.length ? "" : "No hay intentos para revisión.");
    }catch{setRows([]);setSelected(null);setMessage("Se requiere acceso de operador a la copia.");}
  },[]);
  useEffect(()=>{void load();},[load]);
  const cents=/^\d+(\.\d{1,2})?$/.test(amount)? Math.round(Number(amount)*100):0;
  async function save(){
    if(!selected)return;
    setBusy(true);
    try{
      const late=selected.issue==="paid_requires_review";
      const response=await authenticatedFetch(api+"/"+(late?"tardios/"+selected.paymentId:selected.reservationId),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({hotel:selected.reservationHotel,cents,evidence,disposition})});
      if(!response.ok)throw new Error();
      setSelected(null);await load();setMessage(late?"Resolución documentada.":"Evidencia registrada. La conciliación verificará la orden.");
    }catch{setMessage("No se pudo registrar la revisión. Comprueba los datos y actualiza la lista.");}
    finally{setBusy(false);}
  }
  return <main className="mx-auto max-w-4xl space-y-5 p-6"><Link href="/admin/dashboard">Volver al panel</Link>
    <h1 className="text-2xl font-bold">Conciliación de pagos pendientes</h1>
    <p>Verifica el importe contra el comprobante de la orden. El hotel se obtiene de la reserva.</p>
    <p role="status">{message}</p>
    {rows.map(row=><section key={row.reference+(row.issue??"")} className="rounded border p-4">
      <strong>Reserva {row.reservationId}</strong><p>Referencia {row.reference}</p><p>Hotel {row.reservationHotel ?? "sin identificar"} · Importe {row.expectedAmount===null?"sin documentar":(row.expectedAmount/100).toFixed(2)+" MXN"}</p>
      {row.issue==="paid_requires_review"&&<p>Pago recibido con reserva vencida o inactiva. {row.disposition==="DEVOLUCION_DOCUMENTADA"?"Devolución documentada.":row.disposition==="AJUSTE_DOCUMENTADO"?"Ajuste documentado.":"Verifica el destino del importe."}</p>}
      {row.reviewedAt?<p>Evidencia registrada · {row.reviewEvidence}</p>:<button disabled={!row.reservationHotel||busy} className="underline" onClick={()=>{setSelected(row);setDisposition("DEVOLUCION_DOCUMENTADA");setEvidence("");setAmount(row.expectedAmount===null?"":(row.expectedAmount/100).toFixed(2));}}>{row.issue==="paid_requires_review"?"Documentar resolución de la reserva":"Revisar reserva"} {row.reservationId}</button>}
    </section>)}
    {selected&&<form className="space-y-3 rounded border p-4" onSubmit={e=>{e.preventDefault();void save();}}>
      <h2>Reserva {selected.reservationId} · Hotel {selected.reservationHotel}</h2>
      <label className="block">Importe documentado en MXN<input className="block border" value={amount} readOnly={selected.expectedAmount!==null} onChange={e=>setAmount(e.target.value)} inputMode="decimal"/></label>
      {selected.issue==="paid_requires_review"&&<label className="block">Resultado acreditado<select value={disposition} onChange={e=>setDisposition(e.target.value)}><option value="DEVOLUCION_DOCUMENTADA">Devolución ya efectuada</option><option value="AJUSTE_DOCUMENTADO">Ajuste ya efectuado</option></select></label>}
      <label className="block">{selected.issue==="paid_requires_review"?"Referencia del comprobante y motivo":"Evidencia del importe y del hotel"}<textarea className="block w-full border" maxLength={500} value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>
      <button className="mr-4 rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-50" disabled={busy||cents<=0||cents>2147483647||evidence.trim().length<8}>Registrar evidencia</button><button type="button" disabled={busy} onClick={()=>setSelected(null)}>Cancelar</button>
    </form>}</main>;
}
