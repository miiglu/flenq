/**
 * Gmail brand mark, loaded from the shared SVG asset (public/gmail.svg).
 * Distinct from the generic Email/SMTP connector — this is Google's Gmail.
 */

export function GmailBrand({ size = 16 }: { size?: number }) {
  return <img src="/gmail.svg" width={size} height={size} alt="Gmail" role="img" />;
}