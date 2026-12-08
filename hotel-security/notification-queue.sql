CREATE TABLE hotel_notification_queue (
 eventKey VARCHAR(191) PRIMARY KEY, payload LONGTEXT NOT NULL,
 nextAttempt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX (nextAttempt)
);
