import { journeyMermaid } from '@journeymapper/exports';
import { layoutGrid, LEVEL_METRICS, routeConnectors } from '@journeymapper/model';
import type { JourneySnapshot } from '@journeymapper/model';

import { fetchBackup } from '../api/client';
import { backupFilename, buildJourneySvg, downloadBlob, exportFilename, svgToPng } from '../export';

// What the top bar's Export menu saves (docs/APP-CONTRACT.md 10, PACKAGING-CONTRACT 3.5 and 4.3,
// B27): the focus journey, always drawn at level 1 metrics whatever level is on screen, so the
// file shows the whole journey; and a backup of the whole database. Everything happens in the
// browser; the fonts come from the app's own files, and the backup from the app's own server.

export type ExportFormat = 'svg' | 'png' | 'mermaid';

/** What a Mermaid file is saved as (PACKAGING-CONTRACT 4.3). */
const MERMAID_TYPE = 'text/vnd.mermaid;charset=utf-8';
/** What a backup is saved as (PACKAGING-CONTRACT 3.5). */
const BACKUP_TYPE = 'application/json;charset=utf-8';

/**
 * Saves the journey under its file name: as Mermaid text, or as an SVG built with the fonts from
 * `fontCss`, or as that SVG turned into a PNG. Rejects with the export's own message when a step
 * fails; nothing is saved then.
 */
export async function exportJourney(
  snapshot: JourneySnapshot,
  format: ExportFormat,
  fontCss: () => Promise<string>,
): Promise<void> {
  if (format === 'mermaid') {
    // Text only: no layout, no fonts.
    const diagram = new Blob([journeyMermaid(snapshot)], { type: MERMAID_TYPE });
    downloadBlob(diagram, exportFilename(snapshot.journey.name, 'mmd'));
    return;
  }
  const layout = layoutGrid(snapshot, { metrics: LEVEL_METRICS[1] });
  const connectors = routeConnectors(layout, Object.values(snapshot.links));
  const svg = buildJourneySvg({ snapshot, layout, connectors, fontCss: await fontCss() });
  const blob = format === 'svg' ? new Blob([svg], { type: 'image/svg+xml' }) : await svgToPng(svg);
  downloadBlob(blob, exportFilename(snapshot.journey.name, format));
}

/**
 * Fetches the backup of the whole database from the server and saves it as pretty JSON under the
 * name the date it was written gives. Rejects with the server's message, as it is, when the
 * request fails; nothing is saved then.
 */
export async function exportBackup(): Promise<void> {
  const result = await fetchBackup();
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  const backup = result.value;
  const text = `${JSON.stringify(backup, null, 2)}\n`;
  downloadBlob(new Blob([text], { type: BACKUP_TYPE }), backupFilename(backup.exportedAt));
}

/** An error's message for the status area. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
