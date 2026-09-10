/**
 * WhatsApp brand mark, loaded from the shared SVG asset (public/whatsapp.svg).
 * Same asset is used anywhere WhatsApp needs a real logo (Integrations tab,
 * future canvas blocks).
 */

export function WhatsAppBrand({ size = 16 }: { size?: number }) {
  return <img src="/whatsapp.svg" width={size} height={size} alt="WhatsApp" role="img" />;
}