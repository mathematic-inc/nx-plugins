import { posix } from "node:path";

import type { CreateNodes } from "@nx/devkit";
import { z } from "zod";

import { readOptions, runExecutor, versionOption } from "../options.ts";

const optionsSchema = z.strictObject({});

export const createNodes: CreateNodes = [
  "**/tspconfig.yaml",
  (files, pluginOptions) => {
    readOptions("typespec", optionsSchema, pluginOptions);
    return files.map((file) => {
      const root = posix.dirname(file);
      const compile = {
        executor: runExecutor,
        options: { ...versionOption, cwd: root, command: ["tsp", "compile", "."] },
        // Only the compiler can tell which files the emitters write.
        cache: false,
      };
      return [file, { projects: { [root]: { tags: ["typespec"], targets: { compile } } } }];
    });
  },
];
