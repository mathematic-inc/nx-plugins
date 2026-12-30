import { posix } from "node:path";

import type { CreateNodes } from "@nx/devkit";
import { z } from "zod";

import { readOptions, runExecutor, versionOption } from "../options.ts";

const optionsSchema = z.strictObject({
  /** The command that starts the CLI of Tauri. */
  cli: z.array(z.string()).min(1).default(["tauri"]),
});

export const createNodes: CreateNodes = [
  "**/{tauri.conf.json,tauri.conf.json5,Tauri.toml}",
  (files, pluginOptions) => {
    const { cli } = readOptions("tauri", optionsSchema, pluginOptions);
    return files.map((file) => {
      const root = posix.dirname(file);
      const target = (command: string) => ({
        executor: runExecutor,
        options: { ...versionOption, cwd: root, command: [...cli, command] },
        cache: false,
      });
      const targets = { dev: { ...target("dev"), continuous: true }, bundle: target("build") };
      return [file, { projects: { [root]: { tags: ["tauri"], targets } } }];
    });
  },
];
