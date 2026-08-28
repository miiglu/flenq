CREATE TABLE `journals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`instance_id` text NOT NULL,
	`node_id` text NOT NULL,
	`success` integer DEFAULT 0 NOT NULL,
	`error` text,
	`output_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_journals_instance` ON `journals` (`instance_id`,`created_at`);