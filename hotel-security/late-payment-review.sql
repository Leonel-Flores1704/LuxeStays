CREATE TABLE hotel_late_payment_review (
  paymentId INT PRIMARY KEY,
  tenantId INT NOT NULL,
  operatorId VARCHAR(32) NOT NULL,
  disposition VARCHAR(32) NOT NULL,
  evidence VARCHAR(500) NOT NULL,
  reviewedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (paymentId) REFERENCES conekta_payments(id),
  FOREIGN KEY (tenantId) REFERENCES tenants(id)
);
