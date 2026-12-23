/** ChemRxiv answers servers with a browser check, so its papers come in as files. */
export function ChemrxivHint({ page }: { page: string }) {
  return (
    <p className="field-hint" role="status">
      ChemRxiv does not let apps download its papers. <a href={page} target="_blank" rel="noopener noreferrer">Open this paper</a>, save its PDF, then add that file.
    </p>
  );
}
