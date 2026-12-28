CREATE TABLE `leave_request_steps` (
	`request_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`action` varchar(16) character set ascii collate ascii_bin NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	`note` varchar(500) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`role_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`backup_id` char(36) character set ascii collate ascii_bin,
	`deadline` date,
	`reminder` date,
	`calculation` json NOT NULL,
	`allocations` json NOT NULL,
	`basis` varchar(64) character set ascii collate ascii_bin NOT NULL,
	CONSTRAINT `leave_request_steps_request_id_revision_pk` PRIMARY KEY(`request_id`,`revision`)
);
--> statement-breakpoint
CREATE INDEX `ix_step_actor` ON `leave_request_steps` (`actor_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_step_route` ON `leave_request_steps` (`role_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_step_backup` ON `leave_request_steps` (`backup_id`);
--> statement-breakpoint
CREATE INDEX `ix_step_reminder` ON `leave_request_steps` (`reminder`,`deadline`);
--> statement-breakpoint
ALTER TABLE `leave_request_steps` ADD CONSTRAINT `leave_request_steps_request_id_leave_requests_id_fk` FOREIGN KEY (`request_id`) REFERENCES `leave_requests`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_request_steps` ADD CONSTRAINT `leave_request_steps_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_request_steps` ADD CONSTRAINT `leave_request_steps_role_id_roles_id_fk` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_request_steps` ADD CONSTRAINT `leave_request_steps_backup_id_users_id_fk` FOREIGN KEY (`backup_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
INSERT INTO permissions (code) VALUES ('leave.requests.read'), ('leave.requests.submit'), ('leave.requests.withdraw'), ('leave.annual.approve'), ('leave.annual.reject'), ('leave.annual.return'), ('leave.requests.retroactive'), ('settlements.read');
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code) SELECT r.id,p.code FROM roles r CROSS JOIN permissions p WHERE r.code='hr' AND p.code IN ('leave.requests.read','leave.requests.submit','leave.requests.withdraw','settlements.read');
