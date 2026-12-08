
INSERT INTO tenants(id,nombre,rfc,plan,actualizado_en) VALUES
 (1,'Hotel A de prueba','TEST010101A01','GOLD',NOW()),(2,'Hotel B de prueba','TEST010101B02','SILVER',NOW());
INSERT INTO usuarios(id,nombre,email,password_hash,rol,tenantId,actualizado_en) VALUES
 (1,'Admin A','admin-a@example.invalid','stub','ADMIN',1,NOW()),(2,'Admin B','admin-b@example.invalid','stub','ADMIN',2,NOW()),
 (3,'Huesped sin hotel','guest@example.invalid','stub','HUESPED',NULL,NOW()),(4,'Huesped B','guest-b@example.invalid','stub','HUESPED',2,NOW());
INSERT INTO habitaciones(id,nombre,precio,tenantId) VALUES (11,'A',1000,1),(22,'B',1000,2);
INSERT INTO reservaciones(id,usuarioId,habitacionId,fechaEntrada,fechaSalida,estado,tenantId) VALUES
 (101,3,11,'2027-01-11','2027-01-12','CONFIRMADA',1),(202,4,22,'2027-01-11','2027-01-12','CONFIRMADA',2),
 (203,4,22,'2027-02-11','2027-02-12','APARTADA',2),(204,3,11,'2027-02-11','2027-02-12','APARTADA',1),
 (301,3,11,'2026-11-11','2026-11-12','CONFIRMADA',NULL),(302,3,999,'2026-11-11','2026-11-12','CONFIRMADA',NULL);
INSERT INTO conekta_payments(id,venta_id,reference,conekta_order_id,status,amount,currency,payment_method) VALUES
 (1,101,'fake-pay-a','mock-order-a','paid',119000,'MXN','card'),
 (2,202,'fake-pay-b','mock-order-b','paid',119000,'MXN','card'),(3,301,'fake-pay-legacy',NULL,'paid',119000,'MXN','card');
INSERT INTO configuracion_emisor(id,rfc,nombreRazonSocial,regimenFiscal,codigoPostal,cerBase64,keyBase64,contrasenaKey,fechaActualizacion)
 VALUES (1,'DEMO010101Z99','Emisor historico','601','00000','fixture','fixture','fixture',NOW());
INSERT INTO facturas(id,reservacionId,rfcReceptor,nombreReceptor,usoCfdi,montoTotal,uuid,xmlTimbrado) VALUES
 (11,101,'DEMO010101C01','Cliente A','G03',1190,'invoice-a','<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" LugarExpedicion="00000"><cfdi:Emisor Rfc="TEST010101A01" Nombre="Hotel A" RegimenFiscal="601"/></cfdi:Comprobante>'),
 (33,301,'DEMO010101C01','Cliente historico','G03',1190,'invoice-legacy','<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" LugarExpedicion="00000"><cfdi:Emisor Rfc="DEMO010101Z99" Nombre="Legado" RegimenFiscal="601"/></cfdi:Comprobante>');


UPDATE reservaciones SET expiracionPago=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 15 MINUTE) WHERE estado='APARTADA';
