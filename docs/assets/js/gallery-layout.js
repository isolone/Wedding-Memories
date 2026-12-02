// A run fills the available width at one shared height. Widths are rounded down to
// browser layout units so a subpixel overflow cannot move the last tile to a new line.
export function justifiedWidths(photos, width, gap, compact) {
  if (!width || !photos.length) return [];
  const ratios = photos.map(p => (p.thumbWidth || p.width) / (p.thumbHeight || p.height));
  const target = compact ? Math.min(width * 0.66, 310) : Math.min(325, Math.max(215, width * 0.265));
  const result = [];
  let previousHeight = target;

  for (let first = 0; first < ratios.length;) {
    let count = 1;
    let sum = ratios[first];
    const remaining = ratios.length - first;
    let height = width / sum;
    if (compact) {
      // A pair keeps phone navigation predictable. Finish three small portraits together
      // when they have room, and leave genuinely panoramic frames on their own.
      if (remaining > 1 && sum < 2.4 && ratios[first + 1] < 2.4) count = 2;
      if (remaining === 3 && width >= 340 && ratios.slice(first).every(r => r < 0.85)) count = 3;
      sum = ratios.slice(first, first + count).reduce((a,b) => a + b, 0);
      height = (width - (count - 1) * gap) / sum;
    } else {
      while (count < remaining) {
        const nextSum = sum + ratios[first + count];
        const nextHeight = (width - count * gap) / nextSum;
        if (nextHeight <= 0 || Math.abs(Math.log(nextHeight / target)) >= Math.abs(Math.log(height / target))) break;
        sum = nextSum;
        height = nextHeight;
        count++;
      }
    }
    const last = first + count === ratios.length;
    if (last && (!compact || count === 1)) height = Math.min(height, target, previousHeight);
    for (let i = first; i < first + count; i++) result.push(Math.floor(ratios[i] * height * 64 - 1) / 64);
    previousHeight = height;
    first += count;
  }
  return result;
}
