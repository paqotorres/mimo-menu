import type { APIRoute } from 'astro';

// Páginas que los buscadores deben indexar
const paginas = [
  { path: '/', prioridad: '1.0' },
  { path: '/menu/', prioridad: '0.8' },
];

export const GET: APIRoute = ({ site }) => {
  const hoy = new Date().toISOString().slice(0, 10);
  const urls = paginas
    .map(
      (p) => `  <url>
    <loc>${new URL(p.path, site).href}</loc>
    <lastmod>${hoy}</lastmod>
    <priority>${p.prioridad}</priority>
  </url>`
    )
    .join('\n');
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`,
    { headers: { 'Content-Type': 'application/xml; charset=utf-8' } }
  );
};
