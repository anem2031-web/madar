/** English names may be absent on pre-expansion records until they are completed. */
export type Branch = { id: string; name: string; nameEn: string | null; version: number };
export type Department = Branch & { branchId: string };

