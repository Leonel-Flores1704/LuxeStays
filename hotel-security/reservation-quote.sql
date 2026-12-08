CREATE TABLE reservation_quote (
 reservationId INT PRIMARY KEY,
 snapshot LONGTEXT NOT NULL,
 CONSTRAINT reservation_quote_reservation_fk FOREIGN KEY (reservationId) REFERENCES reservaciones(id)
);
