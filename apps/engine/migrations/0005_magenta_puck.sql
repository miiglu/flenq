CREATE TABLE `db_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner_id` text,
	`connection` text DEFAULT 'platform' NOT NULL,
	`action` text NOT NULL,
	`table_name` text,
	`ok` integer DEFAULT 1 NOT NULL,
	`error` text,
	`at` text NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_db_events_owner` ON `db_events` (`owner_id`,`at`);