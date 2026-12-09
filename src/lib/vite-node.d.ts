// Minimal ambient types for Node built-ins used exclusively by the build-time Vite plugin
// (`src/lib/vite-formula-plugin.ts`), keeping the client tsconfig free of full Node globals.
declare module 'node:fs' {
	const fs: {
		existsSync(path: string): boolean;
		readFileSync(path: string): Uint8Array;
		readFileSync(path: string, encoding: 'utf8'): string;
		writeFileSync(path: string, data: string, encoding?: 'utf8'): void;
		mkdirSync(path: string, options?: { recursive?: boolean }): void;
		readdirSync(path: string): string[];
		unlinkSync(path: string): void;
	};
	export default fs;
}

declare module 'node:crypto' {
	const crypto: {
		createHash(algorithm: 'sha1' | 'sha256'): {
			update(data: string | Uint8Array): unknown;
			digest(encoding: 'hex'): string;
		};
	};
	export default crypto;
}

declare module 'node:url' {
	export function fileURLToPath(url: string): string;
}

declare module 'node:path' {
	const path: {
		join(...paths: string[]): string;
		dirname(p: string): string;
		basename(p: string): string;
	};
	export default path;
}

declare module 'node:process' {
	const process: {
		cwd(): string;
	};
	export default process;
}
