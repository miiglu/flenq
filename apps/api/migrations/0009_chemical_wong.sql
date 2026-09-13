CREATE TABLE `chat_conversation` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`visitor_id` text NOT NULL,
	`title` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `page_config`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_chat_conversation_page_visitor` ON `chat_conversation` (`page_id`,`visitor_id`);--> statement-breakpoint
CREATE INDEX `idx_chat_conversation_updated` ON `chat_conversation` (`updated_at`);