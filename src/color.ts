/** RGB corrections shared by the canvas preview and FFmpeg export. */
export type ColorCorrection = {
  exposure: number; // stops, -2 to +2
  contrast: number; // percent, -100 to +100
  saturation: number; // percent, 0 to 200
  temperature: number; // cool (-100) to warm (+100)
};
export const neutralColor: Readonly<ColorCorrection> = {
  exposure: 0,
  contrast: 0,
  saturation: 100,
  temperature: 0,
};
export function hasColor(color?: ColorCorrection) {
  return (
    !!color &&
    Object.keys(neutralColor).some(
      (key) =>
        color[key as keyof ColorCorrection] !==
        neutralColor[key as keyof ColorCorrection],
    )
  );
}
export function validateColor(color: ColorCorrection) {
  if (
    !color ||
    ![
      [color.exposure, -2, 2],
      [color.contrast, -100, 100],
      [color.saturation, 0, 200],
      [color.temperature, -100, 100],
    ].every(
      ([value, min, max]) =>
        Number.isFinite(value) && value >= min && value <= max,
    )
  )
    throw Error("Invalid color correction");
}
export function colorParameters(color: ColorCorrection) {
  const contrast = 1 + color.contrast / 100;
  const gain = 2 ** color.exposure * contrast;
  const warmth = color.temperature / 400;
  return {
    gains: [gain * (1 + warmth), gain, gain * (1 - warmth)],
    offset: (255 * (1 - contrast)) / 2,
    saturation: color.saturation / 100,
  };
}
const clamp = (n: number) => Math.max(0, Math.min(255, n));
export function correctPixels(data: Uint8ClampedArray, color: ColorCorrection) {
  const { gains, offset, saturation: s } = colorParameters(color);
  const tables = gains.map((gain) =>
    Uint8Array.from({ length: 256 }, (_, v) =>
      Math.floor(clamp(v * gain + offset)),
    ),
  );
  for (let i = 0; i < data.length; i += 4) {
    const r = tables[0][data[i]],
      g = tables[1][data[i + 1]],
      b = tables[2][data[i + 2]];
    const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    data[i] = clamp(gray + s * (r - gray));
    data[i + 1] = clamp(gray + s * (g - gray));
    data[i + 2] = clamp(gray + s * (b - gray));
  }
}
export function colorFilter(color?: ColorCorrection) {
  if (!hasColor(color)) return "";
  const { gains, offset, saturation: s } = colorParameters(color!);
  const lut = gains
    .map((gain, i) => `${"rgb"[i]}='clip(val*${gain}+(${offset}),0,255)'`)
    .join(":");
  const weights = [0.2126, 0.7152, 0.0722];
  const matrix = weights
    .flatMap((_, row) =>
      weights.map(
        (weight, col) =>
          `${"rgb"[row]}${"rgb"[col]}=${weight * (1 - s) + (row === col ? s : 0)}`,
      ),
    )
    .join(":");
  return `,lutrgb=${lut},colorchannelmixer=${matrix}`;
}
