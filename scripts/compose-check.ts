// Validates the README's reference compose.yaml with `docker compose config`.
import { $ } from "bun";

const readme = await Bun.file(`${import.meta.dir}/../README.md`).text();
const compose = /^```yaml compose\.yaml\n(.*?)^```/ms.exec(readme)?.[1];
if (!compose) throw new Error("no compose.yaml block in README.md");
await $`docker compose -f - config --quiet < ${new Response(compose)}`;
