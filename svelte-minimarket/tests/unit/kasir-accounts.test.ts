import { describe, it, expect } from 'vitest';
import * as bcrypt from 'bcryptjs';

const TETIK_PASSWORD_HASH = '$2b$10$uqPoOitGwKv2Si5JS8KxneP2IIEeEcuyGPNfO7kb5ILTrD/IV.E1K';
const NUR_PASSWORD_HASH = '$2b$10$zHozvE8qm7FlbLDR6sd0BuKmA2OdGKwMnrwFGgKTwL94pSdGRCU1S';

describe('Unit Tests: Akun Kasir Resmi (tetik & nur)', () => {
	it('Verifies bcrypt hash for kasir tetik (password 2002) and rejects wrong passwords', () => {
		expect(bcrypt.compareSync('2002', TETIK_PASSWORD_HASH)).toBe(true);
		expect(bcrypt.compareSync('2001', TETIK_PASSWORD_HASH)).toBe(false);
		expect(bcrypt.compareSync('minimarket123*', TETIK_PASSWORD_HASH)).toBe(false);
	});

	it('Verifies bcrypt hash for kasir nur (password 2001) and rejects wrong passwords', () => {
		expect(bcrypt.compareSync('2001', NUR_PASSWORD_HASH)).toBe(true);
		expect(bcrypt.compareSync('2002', NUR_PASSWORD_HASH)).toBe(false);
		expect(bcrypt.compareSync('minimarket123*', NUR_PASSWORD_HASH)).toBe(false);
	});
});
