CREATE TABLE invoice_issue_attempt (
 reservationId INT PRIMARY KEY,
 requestKey CHAR(64) NOT NULL,
 providerResponse LONGTEXT NULL
);
