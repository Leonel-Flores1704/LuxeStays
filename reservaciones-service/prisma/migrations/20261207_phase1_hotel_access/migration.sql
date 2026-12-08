-- Add ownership for fiscal issuers. Existing issuers stay unassigned until verified.
ALTER TABLE configuracion_emisor
  ADD COLUMN tenantId INT NULL,
  ADD UNIQUE INDEX configuracion_emisor_tenantId_key (tenantId),
  ADD CONSTRAINT configuracion_emisor_tenantId_fkey FOREIGN KEY (tenantId) REFERENCES tenants(id) ON DELETE RESTRICT,
  MODIFY cerBase64 LONGTEXT NULL,
  MODIFY keyBase64 LONGTEXT NULL,
  MODIFY contrasenaKey VARCHAR(255) NULL;

ALTER TABLE facturas
  ADD CONSTRAINT facturas_reservacionId_fkey FOREIGN KEY (reservacionId) REFERENCES reservaciones(id) ON DELETE RESTRICT;

CREATE INDEX conekta_payments_reservation_status_idx ON conekta_payments (venta_id, status);
