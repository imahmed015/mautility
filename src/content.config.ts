import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// Guides: plain-English explainers in src/content/guides/*.md. Each file's name becomes its
// URL (/guides/<file-name>/). New guides default to draft: true — drafts show up when you
// run `npm run dev` so they can be reviewed, but never in a production build. Set
// `draft: false` to publish.
//
// Compliance: guides inform, they never quote. No prices, price ranges or savings figures —
// the site's rule is that pricing only follows a conversation and a Letter of Authority.
const guides = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/guides' }),
  schema: z.object({
    title: z.string(),
    // Optional shorter title for the browser tab and search results (about 60 characters
    // including " | MA Utility Solutions"). The page heading always uses `title`.
    seoTitle: z.string().optional(),
    description: z.string(),
    // First published date (structured data). Falls back to `updated` if left out.
    published: z.coerce.date().optional(),
    updated: z.coerce.date(),
    draft: z.boolean().default(true),
  }),
});

export const collections = { guides };
