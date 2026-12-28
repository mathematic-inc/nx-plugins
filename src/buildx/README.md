# buildx

Adds `image` to each folder that has a `Dockerfile`. The build context is the
root of the workspace. The plugin does not name the project, so the folder also
needs a file that does, such as `project.json`.

| Option | Meaning |
| --- | --- |
| `platform` | The value of `--platform`. Without it, Buildx takes the platform of the builder |
| `namePrefix` | The start of each image's name, such as `registry.example.com/team/` |
| `secret` | A build secret: its `id`, the `env` variable that holds it, and the `program` that sets the variable and then runs its arguments |

A project can set the options `image` (the name of the image; the default is the
name of the folder, and a `Dockerfile` at the root needs one), `stage` (the
stage to build) and `secretId` (the `id` of the secret that the build gets). The
target reads these variables:

| Variable | Meaning |
| --- | --- |
| `IMAGE_OUTPUT` | The value of `--output` before the name. The default is `type=image,unpack=false` |
| `IMAGE_CACHE_FROM`, `IMAGE_CACHE_TO` | The values of `--cache-from` and `--cache-to`. `{image}` in a value becomes the name of the image, so that each image has its own cache |

Each build sets `SOURCE_DATE_EPOCH=0`, so the same content always gives the same
image, and each image has the date 1970-01-01.
