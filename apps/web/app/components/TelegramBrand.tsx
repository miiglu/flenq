/**
 * Telegram brand mark, loaded from the shared SVG asset (public/telegram.svg).
 * @lobehub/icons (used for AI-model brands in the editor, see ModelPicker) does
 * not ship a Telegram icon, so we keep our own. Same asset is used by the
 * Integrations tab, the block palette, and the canvas nodes.
 */

export function TelegramBrand({ size = 16 }: { size?: number }) {
  return <img src="/telegram.svg" width={size} height={size} alt="Telegram" role="img" />;
}