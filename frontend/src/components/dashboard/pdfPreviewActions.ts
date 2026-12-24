export function printPdfFrame(
  frame: Pick<HTMLIFrameElement, "contentWindow"> | null,
): boolean {
  const printWindow = frame?.contentWindow;
  if (!printWindow) return false;

  printWindow.focus();
  printWindow.print();
  return true;
}
