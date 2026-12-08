ALTER TABLE `habitaciones`
  ADD COLUMN `tenantId` INTEGER NULL,
  ADD INDEX `habitaciones_tenantId_idx` (`tenantId`);

ALTER TABLE `reservaciones`
  ADD COLUMN `tenantId` INTEGER NULL,
  ADD COLUMN `usuarioNombre` VARCHAR(201) NULL,
  ADD COLUMN `usuarioEmail` VARCHAR(150) NULL,
  ADD COLUMN `checkInAt` DATETIME(3) NULL,
  ADD INDEX `reservaciones_tenantId_idx` (`tenantId`),
  ADD INDEX `res_tenant_room_state_dates_idx`
    (`tenantId`, `habitacionId`, `estado`, `fechaEntrada`, `fechaSalida`);
