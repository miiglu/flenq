CREATE TABLE `webhook_routes` (
	`path` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`instance_id` text NOT NULL,
	`event_type` text DEFAULT 'webhook' NOT NULL,
	`table_name` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_webhook_routes_instance` ON `webhook_routes` (`instance_id`);