// Copy of the response shapes in backend/romdev/types.ts, which the browser build cannot import
// (it pulls in node:path). Keep the two in step; moving them to shared/ would remove this file.
import type { System } from '../../api';

export const GENRES = ['platformer', 'shmup', 'puzzle', 'sports', 'racing'] as const;
export type Genre = (typeof GENRES)[number];
export type RomdevStatus = { installed: boolean; version?: string; running: boolean; port: number; error?: string };
export type OpencodeStatus = { cli: string | null; endpoint: string; console?: System; configWritten: boolean };
export type OpencodeConfig = { text: string; path: string; written: boolean };
export type NewGame = { project: string; promptFile: string; prompt: string };
export type UpdateCheck = {
  currentVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  changelogUrl: string;
  offline?: boolean;
};
