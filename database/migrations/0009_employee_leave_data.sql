CREATE TABLE `employee_leave_data_history` (
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`employee_version` int unsigned NOT NULL,
	`section` varchar(12) character set ascii collate ascii_bin NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`reason` varchar(300) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`before_json` json,
	`after_json` json NOT NULL,
	CONSTRAINT `pk_employee_leave_data_history` PRIMARY KEY(`employee_id`,`employee_version`,`section`)
);
--> statement-breakpoint
CREATE TABLE `employee_leave_openings` (
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`mode` varchar(12) character set ascii collate ascii_bin NOT NULL,
	`covered_through` date,
	`source_ref` varchar(160) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`matched` boolean NOT NULL,
	`sources` json NOT NULL,
	CONSTRAINT `pk_employee_leave_openings` PRIMARY KEY(`employee_id`)
);
--> statement-breakpoint
CREATE TABLE `employee_prior_bookings` (
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`reference_key` varchar(160) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`source_ref` varchar(160) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`starts_on` date NOT NULL,
	`ends_on` date NOT NULL,
	`days` decimal(8,2) NOT NULL,
	`included` boolean NOT NULL,
	CONSTRAINT `pk_employee_prior_bookings` PRIMARY KEY(`employee_id`,`reference_key`)
);
--> statement-breakpoint
CREATE TABLE `employee_rest_schedules` (
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`temporary` boolean NOT NULL,
	`starts_on` date NOT NULL,
	`ends_on` date,
	`weekdays` json NOT NULL,
	`reason` varchar(300) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	CONSTRAINT `pk_employee_rest_schedules` PRIMARY KEY(`employee_id`,`temporary`,`starts_on`)
);
--> statement-breakpoint
CREATE TABLE `employee_service_periods` (
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`starts_on` date NOT NULL,
	`ends_on` date,
	`source_ref` varchar(160) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	CONSTRAINT `pk_employee_service_periods` PRIMARY KEY(`employee_id`,`starts_on`)
);
--> statement-breakpoint
CREATE TABLE `employee_status_changes` (
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`starts_on` date NOT NULL,
	`status` varchar(8) character set ascii collate ascii_bin NOT NULL,
	`source_ref` varchar(160) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	CONSTRAINT `pk_employee_status_changes` PRIMARY KEY(`employee_id`,`starts_on`)
);
--> statement-breakpoint
CREATE INDEX `ix_leave_history_actor` ON `employee_leave_data_history` (`actor_id`);
--> statement-breakpoint
ALTER TABLE `employee_leave_data_history` ADD CONSTRAINT `employee_leave_data_history_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `employee_leave_data_history` ADD CONSTRAINT `fk_leave_history_actor` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `employee_leave_openings` ADD CONSTRAINT `employee_leave_openings_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `employee_prior_bookings` ADD CONSTRAINT `employee_prior_bookings_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `employee_rest_schedules` ADD CONSTRAINT `employee_rest_schedules_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `employee_service_periods` ADD CONSTRAINT `employee_service_periods_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `employee_status_changes` ADD CONSTRAINT `employee_status_changes_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
INSERT INTO `permissions` (`code`) VALUES ('employees.service.manage'), ('employees.rest.manage'), ('employees.opening.document'), ('employees.opening.correct');
--> statement-breakpoint
INSERT INTO `role_permissions` (`role_id`, `permission_code`)
SELECT r.id, p.code FROM `roles` r CROSS JOIN `permissions` p
WHERE r.code IN ('hr','system_admin') AND p.code IN ('employees.service.manage', 'employees.rest.manage', 'employees.opening.document', 'employees.opening.correct');
