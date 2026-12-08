ALTER TABLE hotel_payment_attempt
 ADD expectedAmount INT NULL,
 ADD tenantId INT NULL,
 ADD nextCheck DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 ADD leaseToken CHAR(36) NULL,
 ADD INDEX hotel_attempt_due (nextCheck);
