import { basename, dirname } from "node:path";

import type { CreateNodes, TargetConfiguration } from "@nx/devkit";
import { z } from "zod";

import { readOptions, runExecutor } from "../options.ts";

const optionsSchema = z.strictObject({
  /** The value of `--platform` for each image. Without it, Buildx takes the platform of the builder. */
  platform: z.string().min(1).optional(),
  // The Bash command below holds the other values, so none of them can have a character that Bash
  // expands.
  /** The start of each image's name, such as `registry.example.com/team/`. */
  namePrefix: z
    .string()
    .regex(/^[\w.\/:\-]*$/v)
    .default(""),
  /** The secret that an image gets if its `secretId` option is this `id`. */
  secret: z
    .strictObject({
      id: z.string().regex(/^[\w.\-]+$/v),
      /** The variable that holds the secret. The build of each other image runs without it. */
      env: z.string().regex(/^[A-Za-z_]\w*$/v),
      /** The program that sets the variable and then runs its arguments. */
      program: z.string().regex(/^[\w.\/\-]+$/v),
    })
    .optional(),
});

export const createNodes: CreateNodes = [
  "**/Dockerfile",
  (files, options) => {
    const { platform, namePrefix, secret } = readOptions("buildx", optionsSchema, options);
    const build = [
      'docker buildx build --file "$1" ${IMAGE_STAGE:+--target "$IMAGE_STAGE"}',
      `--output "\${IMAGE_OUTPUT:-type=image,unpack=false},name=${namePrefix}$IMAGE,rewrite-timestamp=true"`,
      '${IMAGE_CACHE_FROM:+--cache-from "${IMAGE_CACHE_FROM//\\{image\\}/$IMAGE}"}',
      '${IMAGE_CACHE_TO:+--cache-to "${IMAGE_CACHE_TO//\\{image\\}/$IMAGE}"}',
    ].join(" ");
    const command = [
      ': "${IMAGE:?Set the option image of this project.}"',
      `case $2 in`,
      ...(secret === undefined
        ? [`'') exec ${build} "\${@:3}" ;;`]
        : [
            `'') exec env -u ${secret.env} ${build} "\${@:3}" ;;`,
            `${secret.id}) exec ${secret.program} ${build} --secret id=${secret.id},env=${secret.env} "\${@:3}" ;;`,
          ]),
      `*) echo "Unknown secretId: $2" >&2; exit 1 ;;`,
      `esac`,
    ].join("\n");
    return files.map((dockerfile) => {
      const root = dirname(dockerfile);
      const image: TargetConfiguration = {
        executor: runExecutor,
        options: {
          cwd: ".",
          // A folder names its image. The root of the workspace has no fixed name.
          image: root === "." ? "" : basename(root),
          stage: "",
          secretId: "",
          env: { IMAGE: "{args.image}", IMAGE_STAGE: "{args.stage}" },
          command: [
            "bash",
            "-euo",
            "pipefail",
            "-c",
            command,
            "buildx",
            dockerfile,
            "{args.secretId}",
            ...(platform === undefined ? [] : ["--platform", platform]),
            "--build-arg",
            "SOURCE_DATE_EPOCH=0",
            ".",
          ],
        },
        inputs: ["default", "^default"],
        cache: false,
      };
      return [dockerfile, { projects: { [root]: { root, targets: { image } } } }];
    });
  },
];
