import { describe, it, expect } from 'vitest';
import {
	SYSTEM_DEFAULT_CATEGORY_ID,
	canManageCategories,
	generateUniqueCategorySlug,
	isProtectedSystemCategory,
	normalizeCategoryName,
	validateCategoryDeletion,
	validateCategoryName
} from '$lib/services/category-manager';

const mockCategories = [
	{ id: 'cat-getas', slug: 'getas-bangka', name: 'GETAS BANGKA', product_count: 8 },
	{ id: 'cat-kopi', slug: 'kopi-bangka', name: 'KOPI BANGKA', product_count: 0 },
	{ id: SYSTEM_DEFAULT_CATEGORY_ID, slug: 'umum', name: 'Umum', product_count: 15 }
];

describe('category-manager service', () => {
	it('membatasi pengelolaan kategori hanya untuk Owner (role_id === 1)', () => {
		expect(canManageCategories({ role_id: 1, username: 'owner' })).toBe(true);
		expect(canManageCategories({ role_id: 1, username: 'owner_revaldo' })).toBe(true);
		expect(canManageCategories({ role_id: 2, username: 'tetik' })).toBe(false);
		expect(canManageCategories({ role_id: 2, username: 'nur' })).toBe(false);
		expect(canManageCategories({ role_id: 2, username: 'kasir_owner_fake' })).toBe(false);
		expect(canManageCategories(null)).toBe(false);
	});

	it('menormalisasi spasi dan menolak nama kosong, terlalu pendek, atau duplikat case-insensitive', () => {
		expect(normalizeCategoryName('  Snack   Ringan  ')).toBe('Snack Ringan');

		const emptyRes = validateCategoryName('   ', mockCategories);
		expect(emptyRes.valid).toBe(false);

		const shortRes = validateCategoryName('A', mockCategories);
		expect(shortRes.valid).toBe(false);

		const dupRes = validateCategoryName('getas bangka', mockCategories);
		expect(dupRes.valid).toBe(false);

		// Mengedit nama kategori sendiri dengan variasi kapitalisasi diperbolehkan
		const selfRename = validateCategoryName('Getas Bangka', mockCategories, 'cat-getas');
		expect(selfRename).toEqual({ valid: true, normalizedName: 'Getas Bangka' });

		// Nama baru unik lolos validasi
		const validNew = validateCategoryName('Sambal & Kecap Khas', mockCategories);
		expect(validNew).toEqual({ valid: true, normalizedName: 'Sambal & Kecap Khas' });
	});

	it('menghasilkan slug unik bebas bentrok walaupun nama mirip secara simbol', () => {
		const existing = ['kue-khas', 'kue-khas-2', 'umum'];
		expect(generateUniqueCategorySlug('Kue Khas', existing)).toBe('kue-khas-3');
		expect(generateUniqueCategorySlug('Kue / Khas!', existing)).toBe('kue-khas-3');
		expect(generateUniqueCategorySlug('Minuman Segar', existing)).toBe('minuman-segar');
		expect(generateUniqueCategorySlug('!!!', existing)).toBe('kategori');
	});

	it('mengunci kategori sistem Umum agar tidak pernah bisa dihapus', () => {
		expect(isProtectedSystemCategory(SYSTEM_DEFAULT_CATEGORY_ID)).toBe(true);
		expect(isProtectedSystemCategory('cat-getas')).toBe(false);

		const delUmum = validateCategoryDeletion({
			categoryId: SYSTEM_DEFAULT_CATEGORY_ID,
			targetCategoryId: 'cat-getas',
			categories: mockCategories,
			activeProductCount: 0
		});
		expect(delUmum.valid).toBe(false);
	});

	it('memvalidasi penghapusan dengan migrasi produk ke kategori tujuan yang valid', () => {
		// Menolak target = diri sendiri
		const selfTarget = validateCategoryDeletion({
			categoryId: 'cat-getas',
			targetCategoryId: 'cat-getas',
			categories: mockCategories,
			activeProductCount: 8
		});
		expect(selfTarget.valid).toBe(false);

		// Menolak target yang tidak ada di daftar
		const missingTarget = validateCategoryDeletion({
			categoryId: 'cat-getas',
			targetCategoryId: 'cat-ghost',
			categories: mockCategories,
			activeProductCount: 8
		});
		expect(missingTarget.valid).toBe(false);

		// Valid: pindahkan 8 produk dari GETAS BANGKA ke KOPI BANGKA
		const mergeMove = validateCategoryDeletion({
			categoryId: 'cat-getas',
			targetCategoryId: 'cat-kopi',
			categories: mockCategories,
			activeProductCount: 8
		});
		expect(mergeMove.valid).toBe(true);
		if (mergeMove.valid) {
			expect(mergeMove.source.id).toBe('cat-getas');
			expect(mergeMove.target.id).toBe('cat-kopi');
		}

		// Valid: hapus kategori kosong tanpa target manual -> otomatis diarahkan ke Umum (untuk produk soft-deleted jika ada)
		const emptyDelete = validateCategoryDeletion({
			categoryId: 'cat-kopi',
			targetCategoryId: null,
			categories: mockCategories,
			activeProductCount: 0
		});
		expect(emptyDelete.valid).toBe(true);
		if (emptyDelete.valid) {
			expect(emptyDelete.target.id).toBe(SYSTEM_DEFAULT_CATEGORY_ID);
		}
	});
});
