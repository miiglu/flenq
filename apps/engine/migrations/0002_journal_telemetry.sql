ALTER TABLE `journals` ADD `status` text DEFAULT 'success' NOT NULL;
--> statement-breakpoint
ALTER TABLE `journals` ADD `started_at` text;
--> statement-breakpoint
ALTER TABLE `journals` ADD `from_edge` text;
--> statement-breakpoint
ALTER TABLE `journals` ADD `turn` integer DEFAULT 0 NOT NULL;