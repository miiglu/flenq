CREATE TABLE `agents` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`flow_graph` text,
	`default_config` text DEFAULT '{}' NOT NULL,
	`published` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_agents_owner` ON `agents` (`owner_id`);--> statement-breakpoint
CREATE TABLE `billing_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`tx_ref` text NOT NULL,
	`user_id` text NOT NULL,
	`subscription_id` text,
	`amount` integer NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`event` text NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subscription_id`) REFERENCES `subscriptions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_billing_tx_ref` ON `billing_sessions` (`tx_ref`);--> statement-breakpoint
CREATE INDEX `idx_billing_user` ON `billing_sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `instances` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`flow_graph` text,
	`config` text DEFAULT '{}' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`workflow_name` text,
	`channel` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_instances_agent` ON `instances` (`agent_id`);--> statement-breakpoint
CREATE INDEX `idx_instances_owner` ON `instances` (`owner_id`);--> statement-breakpoint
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
CREATE INDEX `idx_journals_instance` ON `journals` (`instance_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `marketplace_sales` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`developer_id` text NOT NULL,
	`subscriber_id` text NOT NULL,
	`amount` integer NOT NULL,
	`developer_share` integer NOT NULL,
	`paid` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`developer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subscriber_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_sales_developer` ON `marketplace_sales` (`developer_id`);--> statement-breakpoint
CREATE INDEX `idx_sales_template` ON `marketplace_sales` (`template_id`);--> statement-breakpoint
CREATE TABLE `records` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`kind` text NOT NULL,
	`instance_id` text,
	`session_id` text,
	`payload` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_records_owner_kind` ON `records` (`owner_id`,`kind`);--> statement-breakpoint
CREATE INDEX `idx_records_session` ON `records` (`session_id`);--> statement-breakpoint
CREATE TABLE `royalty_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`developer_id` text NOT NULL,
	`period` text NOT NULL,
	`amount_owed` integer NOT NULL,
	`amount_paid` integer DEFAULT 0 NOT NULL,
	`transfer_ref` text,
	`status` text DEFAULT 'open' NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`developer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_ledger_dev_period` ON `royalty_ledger` (`developer_id`,`period`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`template_id` text,
	`plan_code` text,
	`status` text DEFAULT 'active' NOT NULL,
	`amount_monthly` integer NOT NULL,
	`started_at` text DEFAULT (datetime('now')) NOT NULL,
	`canceled_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_subscriptions_user` ON `subscriptions` (`user_id`);--> statement-breakpoint
CREATE TABLE `templates` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`developer_id` text NOT NULL,
	`niche` text NOT NULL,
	`version` text NOT NULL,
	`price_monthly` integer NOT NULL,
	`published_at` text DEFAULT (datetime('now')) NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`developer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_templates_niche_live` ON `templates` (`niche`);--> statement-breakpoint
CREATE INDEX `idx_templates_developer` ON `templates` (`developer_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text,
	`role` text DEFAULT 'user' NOT NULL,
	`niche` text,
	`stripe_customer_id` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_users_email` ON `users` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_users_niche` ON `users` (`niche`);