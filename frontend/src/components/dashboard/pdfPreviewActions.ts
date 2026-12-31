export function printPdfFrame(frame: Pick<HTMLIFrameElement, "contentWindow"> | null): boolean {
  const printWindow = frame?.contentWindow;
  if (!printWindow) return false;

  try {
    printWindow.focus();
    printWindow.print();
    return true;
  } catch {
    // Embedded previews may be blocked or not yet ready; callers can show a fallback.
    return false;
  }
}
