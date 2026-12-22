// Which floating trail names fit on screen. Pure, so the overlap rule is testable without WebGL.
export interface LabelBox { id: string; x: number; y: number; width: number; height: number; priority: number }

/** Ids to show: highest priority first, dropping any label that would cover one already placed. */
export function visibleLabels(boxes: readonly LabelBox[], gap = 4): Set<string> {
  const placed: LabelBox[] = []
  for (const b of [...boxes].sort((p, q) => q.priority - p.priority)) {
    const clash = placed.some(o =>
      b.x < o.x + o.width + gap && o.x < b.x + b.width + gap
      && b.y < o.y + o.height + gap && o.y < b.y + b.height + gap)
    if (!clash) placed.push(b)
  }
  return new Set(placed.map(b => b.id))
}
