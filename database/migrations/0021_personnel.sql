CREATE TABLE `personnel_cases` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`issuance_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`kind` varchar(20) character set ascii collate ascii_bin NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin,
	`related_employee_id` char(36) character set ascii collate ascii_bin,
	`title` varchar(150) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`starts_on` date NOT NULL,
	`due_on` date NOT NULL,
	`stage` varchar(20) character set ascii collate ascii_bin NOT NULL,
	`details` json NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `personnel_cases_id_pk` PRIMARY KEY(`id`),
	CONSTRAINT `uq_personnel_number` UNIQUE(`issuance_id`)
);
--> statement-breakpoint
CREATE TABLE `personnel_history` (
	`case_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL DEFAULT 1,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin,
	`stage` varchar(20) character set ascii collate ascii_bin NOT NULL,
	`note` varchar(1000) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`occurred_at` datetime(3) NOT NULL,
	CONSTRAINT `personnel_history_case_id_revision_pk` PRIMARY KEY(`case_id`,`revision`)
);
--> statement-breakpoint
CREATE INDEX `ix_personnel_employee` ON `personnel_cases` (`employee_id`,`kind`,`starts_on`);
--> statement-breakpoint
CREATE INDEX `ix_personnel_related` ON `personnel_cases` (`related_employee_id`);
--> statement-breakpoint
CREATE INDEX `ix_personnel_due` ON `personnel_cases` (`kind`,`stage`,`due_on`,`id`);
--> statement-breakpoint
CREATE INDEX `ix_personnel_history_actor` ON `personnel_history` (`actor_id`,`occurred_at`);
--> statement-breakpoint
CREATE INDEX `ix_personnel_history_employee` ON `personnel_history` (`employee_id`,`occurred_at`);
--> statement-breakpoint
ALTER TABLE `personnel_cases` ADD CONSTRAINT `personnel_cases_issuance_id_numbering_issuances_id_fk` FOREIGN KEY (`issuance_id`) REFERENCES `numbering_issuances`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `personnel_cases` ADD CONSTRAINT `personnel_cases_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `personnel_cases` ADD CONSTRAINT `personnel_cases_related_employee_id_employees_id_fk` FOREIGN KEY (`related_employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `personnel_history` ADD CONSTRAINT `personnel_history_case_id_personnel_cases_id_fk` FOREIGN KEY (`case_id`) REFERENCES `personnel_cases`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `personnel_history` ADD CONSTRAINT `personnel_history_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `personnel_history` ADD CONSTRAINT `personnel_history_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
INSERT INTO permissions (code) VALUES ('personnel.birthdays'),('personnel.bulk.read'),('personnel.bulk.create'),('personnel.join.read'),('personnel.join.create'),('personnel.join.decide'),('personnel.exit.read'),('personnel.exit.create'),('personnel.exit.decide'),('personnel.confirm.read'),('personnel.confirm.create'),('personnel.confirm.decide'),('personnel.suspend.read'),('personnel.suspend.create'),('personnel.suspend.decide'),('personnel.successor.read'),('personnel.successor.create'),('personnel.successor.decide'),('personnel.insurance.read'),('personnel.insurance.create'),('personnel.insurance.decide'),('personnel.residence.read'),('personnel.residence.create'),('personnel.residence.decide'),('personnel.form.read'),('personnel.form.create'),('personnel.form.decide'),('personnel.request.read'),('personnel.request.create'),('personnel.request.decide'),('personnel.discipline.read'),('personnel.discipline.create'),('personnel.discipline.decide'),('personnel.vacancy.read'),('personnel.vacancy.create'),('personnel.vacancy.decide');
