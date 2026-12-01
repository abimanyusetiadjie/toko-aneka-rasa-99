/// <reference types="vite/client" />

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			user?: import('$lib/server/auth').SessionUser;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

declare module '*.m4a' {
	const src: string;
	export default src;
}

declare module '*.ogg' {
	const src: string;
	export default src;
}

export {};
