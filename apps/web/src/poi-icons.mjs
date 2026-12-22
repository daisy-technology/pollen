const PIXEL_RATIO = 2;
const SIZE = 19;

const toSvg = (glyph, color) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE * PIXEL_RATIO}" height="${SIZE * PIXEL_RATIO}" viewBox="0 0 38 38">` +
  `<rect x="1" y="1" width="36" height="36" rx="7" fill="#fff" stroke="${color}" stroke-width="2"/>` +
  `<path transform="translate(7 7)" d="${glyph}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export async function loadPoiIcons(pois, colors) {
  return Promise.all(
    Object.entries(pois).map(async ([id, { glyph }]) => {
      const image = new Image();
      image.src = `data:image/svg+xml,${encodeURIComponent(toSvg(glyph, colors[id]))}`;
      await image.decode();
      return { id, image, options: { pixelRatio: PIXEL_RATIO } };
    }),
  );
}
