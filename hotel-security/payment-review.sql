ALTER TABLE hotel_payment_attempt
 ADD reviewEvidence VARCHAR(500) NULL,
 ADD reviewedBy VARCHAR(32) NULL,
 ADD reviewedAt DATETIME(3) NULL;
