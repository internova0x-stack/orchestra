// Alexis's replies are plain text everywhere they go (the app chat, the website widget, WhatsApp, email, the Channel
// API, the console): none of them shows formatting, so stray Markdown marks reach people as raw "**" (Dec 1). This
// removes bold, italic-underscore and heading marks, and keeps "- " list lines, which read fine as plain text.
export function plainText(text: string): string {
  return text
    .replace(/\*\*([^*\n]+?)\*\*/g, "$1")
    .replace(/__([^_\n]+?)__/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)\*\s+/gm, "$1- ")
    .replace(/\*\*/g, "");
}
