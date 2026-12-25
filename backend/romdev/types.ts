// Contracts shared by the romdev integration. backend/server.ts wires these together.
import { join } from 'node:path';
import { ROOT, type System } from '../common';

export const ROMDEV_DIR = join(ROOT, 'toolchain', 'romdev');
export const ROMDEV_VERSION = '0.182.0'; // verified with the five classic consoles after pruning
export const ROMDEV_PORT = Number(process.env.ROMDEV_PORT ?? 7331);
/** Consoles the MCP proxy allows. romdev 0.182.0 has these in its bundled packages (AGENTS.md, capabilities.js). Not nds: an on-demand download. */
export const CONSOLES: readonly System[] = ['nes', 'snes', 'gb', 'gbc', 'gba', 'n64'];
export const GENRES = ['platformer', 'shmup', 'puzzle', 'sports', 'racing'] as const;
export type Genre = (typeof GENRES)[number];

/** GET /api/romdev/status; also returned by POST /api/romdev/{start,stop,restart}. */
export type RomdevStatus = { installed: boolean; version?: string; running: boolean; port: number; error?: string };

/** GET /api/opencode/status?project= */
export type OpencodeStatus = {
  /** Path of the opencode CLI, or null when it is not installed. */
  cli: string | null;
  endpoint: string;
  /** Console the proxy is locked to for this project. */
  console?: System;
  configWritten: boolean;
};
/** POST /api/opencode/config {project, smallContext?, write?} */
export type OpencodeConfig = { text: string; path: string; written: boolean };
/** POST /api/opencode/new {name, system, genre, idea?}: makes a project from a romdev example. */
export type NewGame = { project: string; promptFile: string; prompt: string };
/** POST /api/opencode/launch {project}. This PC only. */

/** One toolchain outside romdev. `installed` and `latest` are null when unknown. */
export type ToolchainStatus = { name: string; installed: string | null; latest: string | null; updateAvailable: boolean };

/** GET /api/updates/check[?force=1] */
export type UpdateCheck = {
  currentVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  checkedAt: string;
  changelogUrl: string;
  /** Set when the registry could not be reached. */
  offline?: boolean;
  components: { name: string; version: string | null }[];
  toolchains: ToolchainStatus[];
};
/** POST /api/updates/romdev streams NDJSON like /api/compile: {type:'log'} lines, then {type:'done',version} or {type:'error'}. */
