export const SYSTEM_DEFAULT_CATEGORY_ID = '55555555-5555-5555-5555-555555555555';
export const SYSTEM_DEFAULT_CATEGORY_SLUG = 'umum';
export const SYSTEM_DEFAULT_CATEGORY_NAME = 'Umum';

export const CATEGORY_NAME_MIN_LENGTH = 2;
export const CATEGORY_NAME_MAX_LENGTH = 80;

export interface MinimalCategoryRef {
	id: string | number;
	name: string;
	slug?: string;
	product_count?: number;
}

export interface CategoryAuthUser {
	role_id?: number | null;
	username?: string | null;
}

/**
 * Hanya Owner (role_id === 1) yang diperbolehkan menambah, mengedit, atau menghapus kategori master.
 */
export function canManageCategories(user: CategoryAuthUser | null | undefined): boolean {
	if (!user) return false;
	return Number(user.role_id) === 1;
}

export function isProtectedSystemCategory(id: string | number | null | undefined): boolean {
	if (id === null || id === undefined) return false;
	return String(id).trim().toLowerCase() === SYSTEM_DEFAULT_CATEGORY_ID;
}

export function normalizeCategoryName(raw: unknown): string {
	return String(raw ?? '')
		.trim()
		.replace(/\s+/g, ' ');
}

export function slugifyCategoryBase(name: string): string {
	const cleaned = normalizeCategoryName(name)
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 80);

	return cleaned || 'kategori';
}

export function generateUniqueCategorySlug(name: string, existingSlugs: Iterable<string>): string {
	const used = new Set<string>();
	for (const s of existingSlugs) {
		const norm = String(s || '').trim().toLowerCase();
		if (norm) used.add(norm);
	}

	const base = slugifyCategoryBase(name);
	if (!used.has(base)) return base;

	let counter = 2;
	while (counter < 10_000) {
		const suffix = `-${counter}`;
		const candidate = `${base.slice(0, 95 - suffix.length)}${suffix}`;
		if (!used.has(candidate)) return candidate;
		counter += 1;
	}

	return `${base.slice(0, 75)}-${Date.now().toString(36)}`;
}

export function validateCategoryName(
	rawName: unknown,
	existingCategories: MinimalCategoryRef[],
	excludeCategoryId?: string | number | null
): { valid: true; normalizedName: string } | { valid: false; error: string } {
	const normalizedName = normalizeCategoryName(rawName);
	if (!normalizedName) {
		return { valid: false, error: 'Nama kategori wajib diisi.' };
	}
	if (normalizedName.length < CATEGORY_NAME_MIN_LENGTH) {
		return {
			valid: false,
			error: `Nama kategori minimal ${CATEGORY_NAME_MIN_LENGTH} karakter.`
		};
	}
	if (normalizedName.length > CATEGORY_NAME_MAX_LENGTH) {
		return {
			valid: false,
			error: `Nama kategori maksimal ${CATEGORY_NAME_MAX_LENGTH} karakter.`
		};
	}

	const excludeKey =
		excludeCategoryId !== undefined && excludeCategoryId !== null
			? String(excludeCategoryId).trim().toLowerCase()
			: null;
	const targetLower = normalizedName.toLowerCase();

	const duplicate = (existingCategories || []).find((cat) => {
		const catId = String(cat.id).trim().toLowerCase();
		if (excludeKey && catId === excludeKey) return false;
		return normalizeCategoryName(cat.name).toLowerCase() === targetLower;
	});

	if (duplicate) {
		return {
			valid: false,
			error: `Kategori "${duplicate.name}" sudah ada. Gunakan nama lain.`
		};
	}

	return { valid: true, normalizedName };
}

export function validateCategoryDeletion(options: {
	categoryId: string;
	targetCategoryId?: string | null;
	categories: MinimalCategoryRef[];
	activeProductCount: number;
	totalProductCount?: number;
}):
	| {
			valid: true;
			source: MinimalCategoryRef;
			target: MinimalCategoryRef;
	  }
	| {
			valid: false;
			error: string;
	  } {
	const sourceId = String(options.categoryId || '').trim();
	if (!sourceId) {
		return { valid: false, error: 'ID kategori yang akan dihapus tidak valid.' };
	}

	if (isProtectedSystemCategory(sourceId)) {
		return {
			valid: false,
			error: 'Kategori sistem "Umum" terkunci dan tidak boleh dihapus karena dipakai sebagai kategori cadangan sistem.'
		};
	}

	const list = options.categories || [];
	const source = list.find((c) => String(c.id).trim() === sourceId);
	if (!source) {
		return { valid: false, error: 'Kategori tidak ditemukan atau sudah dihapus.' };
	}

	const remaining = list.filter((c) => String(c.id).trim() !== sourceId);
	if (remaining.length === 0) {
		return { valid: false, error: 'Minimal harus tersisa 1 kategori aktif di sistem.' };
	}

	const requestedTargetId = String(options.targetCategoryId || '').trim();
	const activeCount = Math.max(0, Number(options.activeProductCount || 0));

	if (requestedTargetId && requestedTargetId === sourceId) {
		return {
			valid: false,
			error: 'Kategori tujuan pemindahan tidak boleh sama dengan kategori yang akan dihapus.'
		};
	}

	let target: MinimalCategoryRef | undefined;

	if (requestedTargetId) {
		target = remaining.find((c) => String(c.id).trim() === requestedTargetId);
		if (!target) {
			return { valid: false, error: 'Kategori tujuan pemindahan produk tidak ditemukan.' };
		}
	} else {
		if (activeCount > 0) {
			// Wajib ada kategori tujuan jelas untuk memindahkan produk aktif
			target = remaining.find((c) => isProtectedSystemCategory(c.id));
			if (!target) {
				return {
					valid: false,
					error: `Pilih kategori tujuan untuk memindahkan ${activeCount} produk sebelum menghapus kategori ini.`
				};
			}
		} else {
			// Untuk produk soft-deleted (jika ada), default ke Umum atau kategori tersisa pertama
			target = remaining.find((c) => isProtectedSystemCategory(c.id)) || remaining[0];
		}
	}

	return { valid: true, source, target };
}
