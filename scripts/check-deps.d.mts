export type Platform = { os: string; cpu: string; libc?: string };
export type LockEntry = { version?: string; optional?: boolean; os?: string[]; cpu?: string[]; libc?: string[]; integrity?: string; resolved?: string };
export type Lockfile = { packages?: Record<string, LockEntry> };
export type Difference = { name: string; expected: string | undefined; installed: string | undefined; reason?: 'integrity' | 'resolved' };

export const currentPlatform: () => Platform;
export const builtForPlatform: (entry: LockEntry, platform: Platform) => boolean;
export function compareLockfiles(lockfile: Lockfile, installed: Lockfile, platform?: Platform): Difference[];
export function report(differences: Difference[], fix: string): string;
export function fixCommand(root: string, cwd?: string): string;
export function check(root: string): string;
