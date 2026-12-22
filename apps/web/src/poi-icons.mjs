const GLYPHS = {
  place_of_worship: 'M12 2.5v3M5 20v-8l7-6 7 6v8zM10 20v-4a2 2 0 0 1 4 0v4',
  hospital: 'M7.5 5v14M16.5 5v14M7.5 12h9',
  clinic: 'M12 5v14M5 12h14',
  pharmacy: 'M5.5 13.5l8-8a3.5 3.5 0 0 1 5 5l-8 8a3.5 3.5 0 0 1-5-5zM9.5 9.5l5 5',
  hotel: 'M3 6v13M3 16h18v3M21 16v-2a3 3 0 0 0-3-3h-7v5M5.8 12a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0',
  mall: 'M5.5 8.5h13l1 11.5h-15zM9 11V7a3 3 0 0 1 6 0v4',
  marketplace: 'M4 9.5L6 5h12l2 4.5zM4 9.5a2.7 2.7 0 0 0 5.3 0a2.7 2.7 0 0 0 5.4 0a2.7 2.7 0 0 0 5.3 0M6 13v7h12v-7',
  bank: 'M3 7h18v10H3zM9.5 12a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
  fuel: 'M5 20V5h9v15M3.5 20h12M7.5 8.5h4v3.5h-4zM14 11h2v5a1.7 1.7 0 0 0 3.4 0V8.5L17 6',
  police: 'M12 3l7 3v5c0 5-3 8-7 10c-4-2-7-5-7-10V6z',
};

const PIXEL_RATIO = 2;
const SIZE = 19;

const toSvg = (path, color) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE * PIXEL_RATIO}" height="${SIZE * PIXEL_RATIO}" viewBox="0 0 38 38">` +
  `<rect x="1" y="1" width="36" height="36" rx="7" fill="#fff" stroke="${color}" stroke-width="2"/>` +
  `<path transform="translate(7 7)" d="${path}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export const ICON_KINDS = Object.keys(GLYPHS);

export async function loadPoiIcons(colors) {
  return Promise.all(
    ICON_KINDS.map(async (kind) => {
      const image = new Image();
      image.src = `data:image/svg+xml,${encodeURIComponent(toSvg(GLYPHS[kind], colors[kind]))}`;
      await image.decode();
      return { id: kind, image, options: { pixelRatio: PIXEL_RATIO } };
    }),
  );
}
