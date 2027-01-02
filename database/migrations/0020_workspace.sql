CREATE TABLE `workspace_favorites` (
	`user_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`paths` json NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	CONSTRAINT `workspace_favorites_user_id_pk` PRIMARY KEY(`user_id`)
);
--> statement-breakpoint
CREATE TABLE `workspace_posts` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`author` char(36) character set ascii collate ascii_bin NOT NULL,
	`kind` varchar(12) character set ascii collate ascii_bin NOT NULL,
	`day` date NOT NULL,
	`title` varchar(120) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`body` varchar(1500) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `workspace_posts_id_pk` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `workspace_favorites` ADD CONSTRAINT `workspace_favorites_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `ix_posts_author` ON `workspace_posts` (`author`);--> statement-breakpoint
CREATE INDEX `ix_posts_kind_day` ON `workspace_posts` (`kind`,`day`,`created_at`,`id`);
--> statement-breakpoint
ALTER TABLE `workspace_posts` ADD CONSTRAINT `workspace_posts_author_users_id_fk` FOREIGN KEY (`author`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
INSERT INTO permissions (code) VALUES ('workspace.read'),('workspace.publish');