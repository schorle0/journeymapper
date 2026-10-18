import { layoutGrid, LEVEL_METRICS, routeConnectors } from '@journeymapper/model';
import type { JourneySnapshot } from '@journeymapper/model';

import { buildJourneySvg, downloadBlob, exportFilename, svgToPng } from '../export';

// Exporting the focus journey (docs/APP-CONTRACT.md 10, B27): always drawn at level 1 metrics,
// whatever level is on screen, so the file shows the whole journey. Everything happens in the
// browser; the fonts come from the app's own files.

export type ExportFormat = 'svg' | 'png';

/**
 * Builds the journey's SVG with the fonts from `fontCss`, turns it into a PNG when asked, and
 * saves it under the journey's file name. Rejects with the export's own message when a step fails.
 */
export async function exportJourney(
  snapshot: JourneySnapshot,
  format: ExportFormat,
  fontCss: () => Promise<string>,
): Promise<void> {
  const layout = layoutGrid(snapshot, { metrics: LEVEL_METRICS[1] });
  const connectors = routeConnectors(layout, Object.values(snapshot.links));
  const svg = buildJourneySvg({ snapshot, layout, connectors, fontCss: await fontCss() });
  const blob = format === 'svg' ? new Blob([svg], { type: 'image/svg+xml' }) : await svgToPng(svg);
  downloadBlob(blob, exportFilename(snapshot.journey.name, format));
}

/** An error's message for the status area. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
