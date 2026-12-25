import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { viteFormulaPlugin } from './src/lib/vite-formula-plugin.ts';

export default defineConfig({
	resolve: {
		alias: {
			$lib: new URL('./src/lib', import.meta.url).pathname
		}
	},
	plugins: [
		viteFormulaPlugin(),
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter()
		})
	],
	optimizeDeps: {
		include: ['svelte/reactivity', 'animejs', 'three']
	},
	ssr: {
		optimizeDeps: {
			include: ['svelte/reactivity', 'animejs', 'three']
		}
	},
	server: {
		port: 5200
	}
});
