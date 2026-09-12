CREATE TABLE `flow_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`snapshot` text NOT NULL,
	`summary` text,
	`pinned` integer DEFAULT false NOT NULL,
	`created_by` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_flow_versions_agent` ON `flow_versions` (`agent_id`,`created_at`);