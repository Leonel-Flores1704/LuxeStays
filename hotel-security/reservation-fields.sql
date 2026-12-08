-- Fields and relationships owned by the reservation, notification and billing services.
ALTER TABLE reservaciones ADD usuarioNombre VARCHAR(201), ADD usuarioEmail VARCHAR(150), ADD checkInAt DATETIME(3);
ALTER TABLE notificaciones ADD FOREIGN KEY (reservacionId) REFERENCES reservaciones(id);
ALTER TABLE facturas ADD FOREIGN KEY (reservacionId) REFERENCES reservaciones(id);
