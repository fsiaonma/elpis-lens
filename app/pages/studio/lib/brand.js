// The Elpis Lens mark as an inline SVG favicon (same drawing as components/BrandMark.vue).
// The page template comes from Elpis and points at the framework's own /static/logo.png,
// which is served ahead of this app's static directory, so the icon is replaced here.
const MARK = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64' fill='none'>
<defs><linearGradient id='g' x1='10' y1='8' x2='54' y2='56' gradientUnits='userSpaceOnUse'><stop stop-color='#41E0D6'/><stop offset='1' stop-color='#8F7BFF'/></linearGradient></defs>
<rect width='64' height='64' rx='15' fill='#0B0F17'/>
<ellipse cx='32' cy='47' rx='21' ry='6.5' stroke='url(#g)' stroke-width='2' opacity='.35'/>
<ellipse cx='32' cy='42.5' rx='17' ry='5.2' stroke='url(#g)' stroke-width='2' opacity='.6'/>
<circle cx='32' cy='28' r='15' stroke='url(#g)' stroke-width='5.5'/>
<circle cx='32' cy='28' r='6' fill='url(#g)'/>
<circle cx='51.5' cy='8.5' r='3' fill='#8F7BFF'/>
<circle cx='12.5' cy='8.5' r='3' fill='#41E0D6'/>
</svg>`;

export const FAVICON_URL = `data:image/svg+xml,${encodeURIComponent(MARK.replace(/\n/g, ''))}`;

/** Point every icon link of the page at the Lens mark. */
export function applyFavicon() {
  if (typeof document === 'undefined') return;
  const links = document.querySelectorAll('link[rel~="icon"]');
  links.forEach((link) => link.remove());
  const link = document.createElement('link');
  link.setAttribute('rel', 'icon');
  link.setAttribute('type', 'image/svg+xml');
  link.setAttribute('href', FAVICON_URL);
  document.head.appendChild(link);
}
