ALTER TABLE temporadas ADD tenantId INT NULL, ADD INDEX temporada_hotel (tenantId,activa,fechaInicio), ADD FOREIGN KEY (tenantId) REFERENCES tenants(id);
ALTER TABLE cupones ADD tenantId INT NULL, ADD INDEX cupon_hotel (tenantId,activo), ADD FOREIGN KEY (tenantId) REFERENCES tenants(id);
ALTER TABLE cupones ADD UNIQUE INDEX cupon_hotel_codigo (tenantId,codigo), DROP INDEX cupones_codigo_key;
