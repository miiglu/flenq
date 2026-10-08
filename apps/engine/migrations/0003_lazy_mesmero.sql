CREATE TABLE `runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`instance_id` text NOT NULL,
	`agent_id` text,
	`owner_id` text,
	`status` text DEFAULT 'success' NOT NULL,
	`error` text,
	`failed_node` text,
	`turn` integer DEFAULT 0 NOT NULL,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`started_at` text NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_runs_instance` ON `runs` (`instance_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_runs_agent` ON `runs` (`agent_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_runs_owner` ON `runs` (`owner_id`,`created_at`);