import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";
import { base, repoUrl, sources, sync } from "./sync.ts";

/** Copies the repo's Markdown into the content folder, and again when it changes under `astro dev`. */
const repoDocs = {
  name: "kestrel-repo-docs",
  hooks: {
    "astro:config:setup": () => sync(),
    "astro:server:setup": ({ server }) => {
      server.watcher.add(sources);
      server.watcher.on("change", (file) => {
        if (sources.some((s) => file.startsWith(s))) sync();
      });
    },
  },
};

export default defineConfig({
  // GitHub Pages serves a project site under /<repo>/.
  site: "https://hyprsh.github.io",
  base,
  integrations: [
    repoDocs,
    starlight({
      title: "Kestrel",
      description:
        "Kestrel finds, downloads and files movies and series, in place of Radarr and Sonarr.",
      logo: {
        light: "../docs/guide/images/logo-light.svg",
        dark: "../docs/guide/images/logo-dark.svg",
      },
      social: [{ icon: "github", label: "GitHub", href: repoUrl }],
      // The API reference is its own page (public/), so the validator cannot see it.
      plugins: [
        starlightLinksValidator({
          exclude: [`${base}api/reference/`],
          errorOnLocalLinks: false,
        }),
      ],
      sidebar: [
        {
          label: "Getting started",
          items: ["guide/getting-started", "guide/configuration"],
        },
        {
          label: "Guides",
          items: [
            "guide/concepts",
            "guide/moving-from-radarr-and-sonarr",
            "guide/troubleshooting",
          ],
        },
        {
          label: "Reference",
          items: [
            "guide/api",
            { label: "API reference", link: "/api/reference/" },
          ],
        },
        { label: "Project", items: ["development/contributing", "changelog"] },
      ],
    }),
  ],
});
