async function graph(url:string,authorization:string,query:string,hotel:number) {
  const response=await fetch(url,{method:"POST",headers:{authorization,"Content-Type":"application/json"},
    body:JSON.stringify({query,variables:{hotel}}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(2500)});
  if(!response.ok) throw Error("Servicio no disponible");
  const result=await response.json();
  return result.errors ? null : result.data;
}
export async function GET(req:Request) {
  const params=new URL(req.url).searchParams;
  const hotel=Number(params.get("hotel")), reservation=Number(params.get("reserva"));
  if(![hotel,reservation].every(id=>Number.isSafeInteger(id)&&id>0)) return new Response(null,{status:400});
  const authorization=req.headers.get("authorization");
  if(!authorization?.startsWith("Bearer ")) return new Response(null,{status:401});
  try {
    const [bookings,features]=await Promise.all([
      graph(process.env.RESERVACIONES_GRAPHQL_URL||"http://localhost:4002/",authorization,
        "query($hotel:Int!){obtenerMisReservaciones(hotelId:$hotel){id hotelId estado}}",hotel),
      graph(process.env.AUTH_GRAPHQL_URL||"http://localhost:4001/",authorization,
        "query($hotel:Int!){obtenerHotelPublico(hotelId:$hotel){id features{roomService}}}",hotel)
    ]);
    if(features?.obtenerHotelPublico?.features?.roomService!==true ||
       !bookings?.obtenerMisReservaciones?.some((r:{id:number;hotelId:number;estado:string})=>
         r.id===reservation && r.hotelId===hotel && r.estado==="CONFIRMADA")) return new Response(null,{status:403});
  } catch { return new Response(null,{status:503}); }
  try {
    const endpoint=process.env["RESTAURANTE_API_URL_"+hotel];
    const token=process.env["RESTAURANTE_MENU_TOKEN_"+hotel];
    if(!endpoint||!token) return new Response(null,{status:503});
    const response=await fetch(endpoint.replace(/\/+$/,"")+"/dishes",{headers:{Authorization:"Bearer "+token},
      signal:AbortSignal.timeout(2000),redirect:"error",cache:"no-store"});
    if(!response.ok) throw Error("Restaurante no disponible");
    const {data}=await response.json();
    if(!Array.isArray(data)) throw Error("Respuesta inválida");
    return Response.json({data:data.filter(d=>d.available===true).map(({id,name,category,priceCents,available})=>({id,name,category,priceCents,available}))},{headers:{"Cache-Control":"no-store"}});
  } catch {return new Response(null,{status:502,headers:{"X-Menu-Cache":"allowed"}});}
}
