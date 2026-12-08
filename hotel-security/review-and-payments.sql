CREATE TABLE hotel_history_review (
 reservationId INT PRIMARY KEY, candidate INT NULL, roomId INT NOT NULL,
 operatorId VARCHAR(32), evidence VARCHAR(500), reviewedAt DATETIME NULL
);
CREATE TABLE hotel_payment_attempt (
 reservationId INT PRIMARY KEY, reference VARCHAR(64) NOT NULL UNIQUE,
 channel VARCHAR(16) NOT NULL, response TEXT NULL
);
