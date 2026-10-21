// What an export is (DEPTH-CONTRACT 3, PACKAGING-CONTRACT 4.2): one file of a released version, as
// the server writes it beside the database and the app offers it for download.

/** One file of a version's export. `path` is relative to the version's folder, with no leading slash. */
export interface ExportFile {
  path: string;
  kind: 'index' | 'diagram' | 'skill' | 'manual';
  /**
   * What the app lists the file as: `<stage> (SKILL.md)`, `Delivery manual: <role>`,
   * `Index (README.md)`, `Journey diagram (Mermaid)`.
   */
  title: string;
  text: string;
}
