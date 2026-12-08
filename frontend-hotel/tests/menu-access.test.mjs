import assert from "node:assert/strict";
import test from "node:test";
import { GET } from "../src/app/api/menu/route.ts";
test("El menú requiere reserva del hotel y plan con room service",async t=>{
  process.env.RESTAURANTE_API_URL_1="https://restaurant.invalid";
  process.env.RESTAURANTE_MENU_TOKEN_1="restaurant-fixture";
  process.env.AUTH_GRAPHQL_URL="https://auth.invalid";
  process.env.RESERVACIONES_GRAPHQL_URL="https://reservations.invalid";
  let reads=0;
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    if(url==="https://restaurant.invalid/dishes"){
      reads++;
      assert.equal(options.headers.Authorization,"Bearer restaurant-fixture");
      return Response.json({data:[{id:4,name:"Sopa",available:true,priceCents:5000}]});
    }
    const {hotel}=JSON.parse(options.body).variables;
    assert.equal(options.headers.authorization,"Bearer cliente");
    if(url==="https://auth.invalid")return Response.json({data:{obtenerHotelPublico:{features:{roomService:hotel===1}}}});
    if(url==="https://reservations.invalid")return Response.json({data:{obtenerMisReservaciones:[{id:hotel,hotelId:hotel,estado:"CONFIRMADA"}]}});
    throw Error("Sin acceso externo");
  });
  const call=(hotel,reserva)=>GET(new Request(`http://panel.invalid/api/menu?hotel=${hotel}&reserva=${reserva}`,{headers:{authorization:"Bearer cliente"}}));
  assert.equal((await call(2,2)).status,403);
  assert.equal((await call(1,2)).status,403);
  assert.equal(reads,0);
  const response=await call(1,1);
  assert.equal(response.status,200);
  assert.equal((await response.json()).data[0].name,"Sopa");
  assert.equal(reads,1);
});
