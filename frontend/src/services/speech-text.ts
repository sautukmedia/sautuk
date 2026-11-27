// Plain text for speech: entities decoded, pauses after blocks, hidden markup dropped.
export function speechText(title: string, html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, template').forEach((node) => node.remove());
  doc.querySelectorAll('p, li, h1, h2, h3, h4, blockquote, figcaption, br').forEach((node) => node.after('. '));
  const text = (doc.body.textContent || '').replace(/\s+/g, ' ').replace(/(\.\s*){2,}/g, '. ').trim();
  return `${title}. ${text}`;
}
