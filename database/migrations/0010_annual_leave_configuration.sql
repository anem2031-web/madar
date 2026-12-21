CREATE TABLE `annual_policies` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`definition_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`definition_json` json NOT NULL,
	`rules_json` json NOT NULL,
	`effective_on` date,
	`cancelled` boolean NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	CONSTRAINT `annual_policies_id_pk` PRIMARY KEY(`id`),
	CONSTRAINT `uq_annual_effective` UNIQUE(`effective_on`)
);
--> statement-breakpoint
CREATE TABLE `leave_config_history` (
	`revision` int unsigned NOT NULL,
	`section` varchar(16) character set ascii collate ascii_bin NOT NULL,
	`action` varchar(16) character set ascii collate ascii_bin NOT NULL,
	`entity_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`reason` varchar(300) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`before_json` json,
	`after_json` json,
	CONSTRAINT `leave_config_history_revision_pk` PRIMARY KEY(`revision`)
);
--> statement-breakpoint
CREATE TABLE `user_employee_links` (
	`user_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	CONSTRAINT `user_employee_links_user_id_pk` PRIMARY KEY(`user_id`)
);
--> statement-breakpoint
CREATE TABLE `holiday_exceptions` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`holiday_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`original_day` date NOT NULL,
	`replacement_day` date NOT NULL,
	`starts_on` date NOT NULL,
	`ends_on` date,
	`reason` varchar(300) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	CONSTRAINT `holiday_exceptions_id_pk` PRIMARY KEY(`id`),
	CONSTRAINT `uq_exception_source` UNIQUE(`employee_id`,`holiday_id`,`original_day`),
	CONSTRAINT `uq_exception_replacement` UNIQUE(`employee_id`,`replacement_day`)
);
--> statement-breakpoint
CREATE TABLE `leave_holidays` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`branch_id` char(36) character set ascii collate ascii_bin,
	`name` varchar(150) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`name_en` varchar(150) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`starts_on` date NOT NULL,
	`ends_on` date NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	CONSTRAINT `leave_holidays_id_pk` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `leave_routing` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`scope_code` varchar(16) character set ascii collate ascii_bin NOT NULL,
	`approver_role` char(36) character set ascii collate ascii_bin NOT NULL,
	`reviewer_role` char(36) character set ascii collate ascii_bin NOT NULL,
	`approver_backup` char(36) character set ascii collate ascii_bin,
	`reviewer_backup` char(36) character set ascii collate ascii_bin,
	`options_json` json NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	CONSTRAINT `leave_routing_id_pk` PRIMARY KEY(`id`),
	CONSTRAINT `uq_leave_routing_scope` UNIQUE(`scope_code`)
);
--> statement-breakpoint
CREATE INDEX `ix_annual_definition` ON `annual_policies` (`definition_id`);
--> statement-breakpoint
CREATE INDEX `ix_config_history_actor` ON `leave_config_history` (`actor_id`);
--> statement-breakpoint
CREATE INDEX `ix_config_history_section` ON `leave_config_history` (`section`,`revision`);
--> statement-breakpoint
CREATE INDEX `ix_config_history_entity` ON `leave_config_history` (`entity_id`,`revision`);
--> statement-breakpoint
CREATE INDEX `ix_links_employee_user` ON `user_employee_links` (`employee_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX `ix_exception_period` ON `holiday_exceptions` (`employee_id`,`starts_on`,`ends_on`);
--> statement-breakpoint
CREATE INDEX `ix_exception_holiday` ON `holiday_exceptions` (`holiday_id`);
--> statement-breakpoint
CREATE INDEX `ix_holidays_branch_period` ON `leave_holidays` (`branch_id`,`starts_on`,`ends_on`);
--> statement-breakpoint
CREATE INDEX `ix_routing_approver` ON `leave_routing` (`approver_role`);
--> statement-breakpoint
CREATE INDEX `ix_routing_reviewer` ON `leave_routing` (`reviewer_role`);
--> statement-breakpoint
CREATE INDEX `ix_routing_alt_approval` ON `leave_routing` (`approver_backup`);
--> statement-breakpoint
CREATE INDEX `ix_routing_alt_review` ON `leave_routing` (`reviewer_backup`);
--> statement-breakpoint
ALTER TABLE `annual_policies` ADD CONSTRAINT `annual_policies_definition_id_leave_type_definitions_id_fk` FOREIGN KEY (`definition_id`) REFERENCES `leave_type_definitions`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_config_history` ADD CONSTRAINT `leave_config_history_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `user_employee_links` ADD CONSTRAINT `user_employee_links_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `user_employee_links` ADD CONSTRAINT `user_employee_links_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `holiday_exceptions` ADD CONSTRAINT `holiday_exceptions_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `holiday_exceptions` ADD CONSTRAINT `holiday_exceptions_holiday_id_leave_holidays_id_fk` FOREIGN KEY (`holiday_id`) REFERENCES `leave_holidays`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_holidays` ADD CONSTRAINT `leave_holidays_branch_id_branches_id_fk` FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_routing` ADD CONSTRAINT `leave_routing_approver_role_roles_id_fk` FOREIGN KEY (`approver_role`) REFERENCES `roles`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_routing` ADD CONSTRAINT `leave_routing_reviewer_role_roles_id_fk` FOREIGN KEY (`reviewer_role`) REFERENCES `roles`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_routing` ADD CONSTRAINT `leave_routing_approver_backup_users_id_fk` FOREIGN KEY (`approver_backup`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_routing` ADD CONSTRAINT `leave_routing_reviewer_backup_users_id_fk` FOREIGN KEY (`reviewer_backup`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
INSERT INTO permissions (code) VALUES ('users.link_employee'), ('leave.annual.read'), ('leave.annual.prepare'), ('leave.annual.activate'), ('leave.routing.manage'), ('leave.holidays.manage'), ('leave.holidays.exception');
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code) SELECT r.id, p.code FROM roles r CROSS JOIN permissions p WHERE r.code = 'hr' AND p.code IN ('leave.annual.read', 'leave.annual.prepare', 'leave.holidays.exception');
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code) SELECT r.id, p.code FROM roles r CROSS JOIN permissions p WHERE r.code = 'system_admin' AND p.code IN ('users.link_employee', 'leave.annual.read', 'leave.annual.activate', 'leave.routing.manage', 'leave.holidays.manage');
