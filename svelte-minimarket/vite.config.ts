import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	assetsInclude: ['**/*.m4a', '**/*.ogg'],
	build: {
		assetsInlineLimit: 0,
		chunkSizeWarningLimit: 1000
	}
});
