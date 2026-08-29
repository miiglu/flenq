CREATE TABLE `data_quota` (
	`owner_id` text PRIMARY KEY NOT NULL,
	`bytes_used` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `data_records` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner_id` text NOT NULL,
	`table_name` text NOT NULL,
	`record_json` text NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_data_owner_table` ON `data_records` (`owner_id`,`table_name`);